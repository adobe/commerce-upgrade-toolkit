#!/usr/bin/env node
/*
Copyright 2026 Adobe. All rights reserved.
This file is licensed to you under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License. You may obtain a copy
of the License at http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software distributed under
the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
OF ANY KIND, either express or implied. See the License for the specific language
governing permissions and limitations under the License.
SPDX-License-Identifier: Apache-2.0
*/

// Dependency-free, read-only helpers for /upgrade-hop and /upgrade-hop-execute. Output is JSON on stdout, with
// < > & escaped. Inputs are untrusted data: parsed as JSON only, never executed.
//
// Usage:
//   node assess_tools.mjs diff-uct <baseline.json> <target.json>
//   node assess_tools.mjs rollup   <upgrade-assessment.json>
//   node assess_tools.mjs validate <upgrade-assessment.json> [--require-summary]
//   node assess_tools.mjs module-findings <upgrade-assessment.json>
//   node assess_tools.mjs toolkit-version <projectDir> [--agent claude-code|github-copilot]
//   node assess_tools.mjs report-path <projectDir> --date YYYY-MM-DD [--target X.Y.Z[-pN]] [--agent claude-code|github-copilot]   (with --target, a report for the same target is updated in place; a different target gets the next version)
//   node assess_tools.mjs assess-progress <upgrade-assessment.partial.json> [--target X.Y.Z[-pN]]   (Assess checkpoint: the next unresolved step, approvals being waited on and gaps; a missing file means start fresh; reads only; exit 0 = complete, 3 = more to do or waiting)
//   node assess_tools.mjs uct-prerequisite <live-probe-results.json>
//   node assess_tools.mjs uct-platform <uctDir> [--php X.Y.Z]   (PHP floor an installed UCT needs, from its composer.json and composer.lock; with --php says container or external-runner; reads only)
//   node assess_tools.mjs next-steps <projectDir> [--agent claude-code|github-copilot] [--text]
//   node assess_tools.mjs installed-version <projectDir> [--cli X.Y.Z[-pN]]   (Commerce version from composer.lock product entry; never the Cloud metapackage)
//   node assess_tools.mjs upgrade-method --from X.Y.Z[-pN] --target X.Y.Z[-pN] --edition cloud|enterprise|community --composer X.Y.Z --require-commerce yes|no [--plugin-unavailable]   (picks the Composer upgrade method; prints argv, runs nothing)
//   node assess_tools.mjs cloud-metapackage <X.Y.Z[-pN]> --versions <composer_probe --op versions output|array>   (resolves the Cloud metapackage by base version to the latest published -pN; reads only)
//   node assess_tools.mjs frontend-inventory <projectDir>   (storefront implementation type and custom theme override counts; reads only; exit 0 = type detected, 2 = ambiguous or unknown)
//   node assess_tools.mjs docker-flavor <docker-ps-output-file> [--warden-env-file yes|no] [--markshust-compose yes|no]   (classify dockerType from one `docker ps --format '{{.Names}}\t{{.Image}}'` listing)
//   node assess_tools.mjs recommend-target <facts.json>   (validates a requested target and recommends a version from verified facts; prints options, decides nothing for the user)
//   node assess_tools.mjs plan-tasks <upgrade-assessment.json> [--fingerprint <sha256>]   (derives the ordered upgrade task list from the assessment; prints it, writes nothing)
//   node assess_tools.mjs next-task <upgrade-tasks.json> [--task ID]   (the next runnable task, progress and what is blocked; reads only; exit 0 = a task is ready, 3 = all done, 2 = nothing runnable)
//   node assess_tools.mjs validate-tasks <upgrade-tasks.json> [--assessment <upgrade-assessment.json>]   (checks the task list; exit 2 on errors)
//   node assess_tools.mjs fingerprint <projectDir> --target X --uct-version V --target-php X.Y [--uct-flags "--a --b=c"] [--check] [--agent claude-code|github-copilot]   (evidence fingerprint; --check compares with the one recorded in upgrade-state.md; exit 2 unless reusable and unchanged)
//   node assess_tools.mjs state-validate <projectDir> [--agent claude-code|github-copilot]   (checks gate, backup-reference and current-hop fields; exit 2 on errors)
//   node assess_tools.mjs gates <projectDir> [--agent claude-code|github-copilot]   (pre-execution gate status; exit 2 unless every gate passed in order)
//   node assess_tools.mjs patches <projectDir> --target <X.Y.Z> [--tree <dir> --tree-kind upgraded-project|vanilla] [--qpt-info <patches-info.json>] [--resolution <file>]
//   node assess_tools.mjs tree-plan <projectDir> --target <X.Y.Z>   (prints the exact commands to build a target tree; runs nothing)
//   node assess_tools.mjs custom-modules <projectDir>
//   node assess_tools.mjs phpstan-plan --current <X.Y> --target <X.Y>   (prints the exact PHPStan config files and commands; runs nothing)
//   node assess_tools.mjs phpstan-diff <phpstan-current.json> <phpstan-target.json>   (findings introduced by the PHP change)
//   node assess_tools.mjs third-party <projectDir> [--php 8.5.0] [--assessment <upgrade-assessment.json>] [--resolution <file>]
//
// Exit codes: 0 = ok, 1 = validation errors or unreadable input, 2 = bad usage.

import { readFileSync, statSync, lstatSync, realpathSync, readdirSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join, sep, resolve, isAbsolute, relative } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const MAX_BYTES = 64 * 1024 * 1024
export const LEVELS = ['Low', 'Medium', 'High', 'UNKNOWN']
const PATCH_ACTIONS = ['REVIEW', 'DROP', 'KEEP', 'KEEP_AND_REBASE', 'REWORK', 'REPLACE_WITH_VENDOR_RELEASE',
  'REPLACE_WITH_NEWER_PATCH', 'UPGRADE_PACKAGE']
export const PATCH_RECOMMENDATIONS = ['RETAIN', 'REMOVE', 'REPLACE', 'ADAPT', 'MANUAL_REVIEW']
export const VALIDATION_OUTCOMES = ['APPLICABLE', 'CONFLICT', 'ALREADY_APPLIED_IN_TREE', 'POSSIBLY_OBSOLETE', 'UNABLE_TO_VALIDATE']
const ACTION_TO_RECOMMENDATION = { KEEP: 'RETAIN', KEEP_AND_REBASE: 'ADAPT', REWORK: 'ADAPT', DROP: 'REMOVE',
  REPLACE_WITH_VENDOR_RELEASE: 'REPLACE', REPLACE_WITH_NEWER_PATCH: 'REPLACE', UPGRADE_PACKAGE: 'RETAIN', REVIEW: 'MANUAL_REVIEW' }
const GENERIC_PURPOSE = /^Changes \d+ file\(s\) in\b|AI summary required/i
const MODULE_DECISIONS = ['KEEP', 'UPGRADE_MINOR', 'UPGRADE_MAJOR', 'REPLACE', 'REMOVE', 'BLOCKED', 'REVIEW']
const SCAN_MODES = ['ignore-current-flag', 'baseline-target-diff']
const SECTIONS = ['phpCompatibility', 'commerceCompatibility', 'services', 'core', 'thirdParty',
  'customModules', 'patches', 'composer', 'delivery']
const FORBIDDEN_KEYS = /^(effort|effortPoints|points|hours|days|sprints?|velocity|cost|duration|weeks?)$/i
const SENSITIVE_PATH = /(payment|auth|login|vault|encrypt|crypt|password|token)/i

function escaped(value) {
  return JSON.stringify(value, null, 2)
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
}

export function readJson(path) {
  const stat = statSync(path)
  if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('input is not a regular file within the size limit')
  return JSON.parse(readFileSync(path, 'utf8'))
}

function findingKey(f) {
  if (!f || typeof f !== 'object' || Array.isArray(f) ||
      typeof f.code !== 'string' || !/^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/.test(f.code) ||
      typeof f.file !== 'string' || !/^(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+$/.test(f.file) ||
      f.file.split('/').some(part => part === '.' || part === '..') ||
      typeof f.symbol !== 'string' ||
      !/^[A-Za-z_][A-Za-z0-9_]*(?:\\[A-Za-z_][A-Za-z0-9_]*)+(?:::[A-Za-z_][A-Za-z0-9_]*)?$/.test(f.symbol)) {
    throw new Error('findings require normalized code, project-relative file and strict symbol')
  }
  return JSON.stringify([f.code, f.file, f.symbol])
}

export function diffUct(baseline, target) {
  if (!Array.isArray(baseline) || !Array.isArray(target)) throw new Error('both inputs must be arrays of findings')
  const seen = new Map()
  for (const f of baseline) seen.set(findingKey(f), (seen.get(findingKey(f)) || 0) + 1)
  const introduced = []
  for (const f of target) {
    const key = findingKey(f)
    const left = seen.get(key) || 0
    if (left > 0) seen.set(key, left - 1)
    else introduced.push(f)
  }
  const remaining = new Map()
  for (const f of target) remaining.set(findingKey(f), (remaining.get(findingKey(f)) || 0) + 1)
  const resolved = baseline.filter((f) => {
    const left = remaining.get(findingKey(f)) || 0
    if (left > 0) { remaining.set(findingKey(f), left - 1); return false }
    return true
  })
  return {
    baselineCount: baseline.length,
    targetCount: target.length,
    introducedCount: introduced.length,
    resolvedCount: resolved.length,
    introduced,
    resolved
  }
}

export function suggestComplexity({ businessLogic = false, schemaChange = false, integration = false,
  sensitive = false, blocked = false, evidence = true } = {}) {
  if (!evidence) return { level: 'UNKNOWN', reason: 'insufficient evidence; never defaulted to Low' }
  if (sensitive) return { level: 'High', reason: 'payment/auth/encryption code is never below High' }
  if (blocked) return { level: 'High', reason: 'blocked component with no known compatible release' }
  if (integration) return { level: 'High', reason: 'external or third-party integration impact' }
  if (businessLogic && schemaChange) return { level: 'High', reason: 'business logic and database schema change' }
  if (businessLogic) return { level: 'Medium', reason: 'touches business logic with minimal or no schema impact' }
  return { level: 'Low', reason: 'configuration change or mechanical replacement' }
}

// Deterministic patch triage. `fixedUpstream` and `applies` are true/false/'offset'/null (unknown).
export function classifyPatch({ type, fixedUpstream = null, applies = null, vendorReleaseHasFix = false,
  obsolete = false } = {}) {
  if (obsolete) return { action: 'DROP', reason: 'patch is obsolete for the target platform' }
  if (type === 'cloud') return { action: 'UPGRADE_PACKAGE', reason: 'delivered by the upgraded Cloud package' }
  if (vendorReleaseHasFix) return { action: 'REPLACE_WITH_VENDOR_RELEASE', reason: 'target extension release contains the fix' }
  if (fixedUpstream === true) return { action: 'DROP', reason: 'fix is included in the target release' }
  if (applies === true || applies === 'offset') {
    return { action: 'KEEP_AND_REBASE', reason: applies === 'offset' ? 'applies with offsets; re-test' : 'still needed; re-test' }
  }
  if (applies === false && fixedUpstream === false) return { action: 'REWORK', reason: 'still needed but no longer applies' }
  return { action: 'REVIEW', reason: 'upstream status or dry-run result missing (NOT ASSESSED); add to gaps' }
}

export function isSensitivePath(file) {
  return typeof file === 'string' && SENSITIVE_PATH.test(file)
}

// ---- PHP platform floor of an installed UCT ----
// UCT's own `require.php` can be lower than what its shipped composer.lock needs (3.0.28 declares >=7.4 but
// locks symfony/process 8, which needs PHP 8.4). The floor is read from the installed files, so no UCT version
// is assumed. A lower-bound check only: the live `uct --version` probe stays the proof that UCT can run.
const PHP_VERSION = /^\d+\.\d+(?:\.\d+)?$/
const phpParts = (v) => String(v).split('.').map((n) => Number(n) || 0).concat([0, 0, 0]).slice(0, 3)
const cmpParts = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return 0 }

// Lowest PHP version a Composer constraint can accept, or null when it has no usable lower bound.
export function phpConstraintFloor(constraint) {
  if (typeof constraint !== 'string' || !constraint.trim() || constraint.length > 300) return null
  let best = null
  for (const alt of constraint.split(/\s*\|\|?\s*/)) {
    let floor = [0, 0, 0]
    for (const raw of alt.trim().split(/\s*,\s*|\s+/).filter(Boolean)) {
      const m = /^(>=|>|\^|~|=)?v?(\d+(?:\.\d+){0,2})(?:\.\*|\.x)?$/.exec(raw)
      if (!m) continue
      const here = phpParts(m[2])
      if (cmpParts(here, floor) > 0) floor = here
    }
    if (best === null || cmpParts(floor, best) < 0) best = floor
  }
  return best
}

export function uctPlatform(root, { phpVersion = null } = {}) {
  if (phpVersion !== null && !PHP_VERSION.test(phpVersion)) throw new Error('bad --php version')
  const read = (name, max) => safeFile(join(root, name), max)
  const manifestText = read('composer.json', 1024 * 1024)
  if (manifestText === null) return { status: 'unreadable', reason: 'composer.json is missing, not a regular file or too large' }
  let manifest
  try { manifest = JSON.parse(manifestText) } catch { return { status: 'unreadable', reason: 'composer.json is not valid JSON' } }
  const declared = typeof manifest?.require?.php === 'string' ? manifest.require.php : null
  const declaredFloor = declared ? phpConstraintFloor(declared) : null
  let floor = declaredFloor ?? [0, 0, 0]
  let source = declaredFloor ? 'composer.json require.php' : null
  let lockedBy = null
  const lockText = read('composer.lock', 16 * 1024 * 1024)
  let lockState = 'absent'
  if (lockText !== null) {
    try {
      const lock = JSON.parse(lockText)
      for (const pkg of Array.isArray(lock.packages) ? lock.packages : []) {
        const need = phpConstraintFloor(pkg?.require?.php)
        if (need && cmpParts(need, floor) > 0 && typeof pkg.name === 'string' && /^[a-z0-9_.\/-]{1,100}$/i.test(pkg.name)) {
          floor = need; source = 'composer.lock'; lockedBy = `${pkg.name} ${String(pkg.version).slice(0, 40)}`
        }
      }
      lockState = 'read'
    } catch { lockState = 'invalid' }
  }
  const requiredPhp = source ? `${floor[0]}.${floor[1]}` : null
  const out = { status: requiredPhp ? 'resolved' : 'unknown', declaredPhp: declared ? String(declared).slice(0, 80) : null,
    requiredPhp, source, lockedBy, lock: lockState, scope: 'lower bound only; confirm with `uct --version` in the chosen runtime' }
  if (!requiredPhp) out.reason = 'no PHP constraint found'
  if (phpVersion !== null && requiredPhp) {
    out.containerPhp = phpVersion
    out.runtime = cmpParts(phpParts(phpVersion), floor) >= 0 ? 'container' : 'external-runner'
  }
  return out
}

export function uctPrerequisite({ inProjectExitCode = null, composerExitCode = null,
  standaloneExitCode = null, externalRunnerExitCode = null, probeFailure = 'missing',
  installationOutcome = 'not-attempted', continueIncomplete = false } = {}) {
  for (const code of [inProjectExitCode, composerExitCode, standaloneExitCode, externalRunnerExitCode]) {
    if (code !== null && (!Number.isInteger(code) || code < 0 || code > 255)) {
      throw new Error('UCT probe exit codes must be null or integers from 0 to 255')
    }
  }
  if (!['not-attempted', 'completed', 'declined', 'failed'].includes(installationOutcome) ||
      !['missing', 'execution-failed'].includes(probeFailure) ||
      typeof continueIncomplete !== 'boolean') {
    throw new Error('invalid UCT installation outcome or incomplete-report decision')
  }
  const mode = inProjectExitCode === 0 ? 'in-project'
    : composerExitCode === 0 ? 'composer'
    : standaloneExitCode === 0 ? 'standalone-fallback'
    : externalRunnerExitCode === 0 ? 'external-runner' : null
  if (mode) {
    return { status: 'available', mode, scanAllowed: true, incompleteReportAllowed: false,
      reason: 'UCT prerequisite verified; scan and normalization results are still required' }
  }
  const status = probeFailure === 'execution-failed' ? 'execution-failed'
    : installationOutcome === 'declined' ? 'declined'
    : ['failed', 'completed'].includes(installationOutcome) ? 'failed' : 'missing'
  const reasons = {
    missing: 'No working UCT verified; offer the approved project-local UCT installation',
    'execution-failed': 'UCT verification could not execute successfully; repair the PHP/environment/access failure before retrying, not an assumed missing installation',
    declined: 'Human-run UCT installation declined; UCT compatibility is Not assessed',
    failed: 'Human-run UCT installation or post-install verification failed; UCT compatibility is Not assessed'
  }
  return { status, mode: null, scanAllowed: false,
    incompleteReportAllowed: continueIncomplete, reason: reasons[status] }
}

export function rollup(data) {
  const counts = { low: 0, medium: 0, high: 0, unknown: 0 }
  const rows = [
    ...(data.sections?.thirdParty?.rows || []),
    ...(data.sections?.customModules?.rows || []),
    ...(data.sections?.patches?.rows || [])
  ]
  for (const row of rows) {
    const key = String(row.complexity || 'UNKNOWN').toLowerCase()
    counts[key in counts ? key : 'unknown']++
  }
  const patchRows = data.sections?.patches?.rows || []
  const patchActions = {}
  for (const row of patchRows) patchActions[row.action] = (patchActions[row.action] || 0) + 1
  return { counts, total: rows.length, patchActions, summary: complexitySummary(data) }
}

// ---- Complexity summary (five areas + overall), derived only from recorded rows ----
// Severity order for rollups: Unknown ranks above Low so missing evidence never yields an optimistic result.
const TIER_RANK = { Low: 0, UNKNOWN: 1, Medium: 2, High: 3 }
export const SUMMARY_AREAS = [
  ['codeCompatibility', 'Code Compatibility'],
  ['cloudServices', 'Cloud Services'],
  ['thirdParty', 'Third-Party Modules'],
  ['customModules', 'Custom Modules'],
  ['patches', 'Patches']
]
const SEARCH_SERVICE = /search|elasticsearch|opensearch/i
const clip = (v, max = 160) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max)
// First sentence, cut at a word boundary, for customer-facing bullets.
const brief = (v, max = 110) => {
  const first = String(v).split(/(?<=[.!?])\s/)[0].replace(/\.$/, '')
  if (first.length <= max) return first
  return `${first.slice(0, max).replace(/\s+\S*$/, '')}\u2026`
}
const asTier = (v) => (LEVELS.includes(v) ? v : 'UNKNOWN')

function rowLabel(row, i) {
  return clip(row.package || row.module || row.patch || row.service || row.id || row.rule || row.code || `row ${i + 1}`, 80)
}

// Effective tier of one row: the recorded rating, raised (never lowered) by deterministic rules.
function rowTier(kind, row) {
  let tier = asTier(row.complexity)
  const notes = []
  const raise = (to, why) => {
    if (TIER_RANK[to] > TIER_RANK[tier]) { tier = to; notes.push(why) }
  }
  if (!row.reason) raise('UNKNOWN', 'rating has no recorded reason')
  if (kind === 'patches') {
    const flagged = row.breakingChanges === true || row.customized === true || row.migrationRequired === true
    switch (row.action) {
      case 'DROP': break
      case 'UPGRADE_PACKAGE': if (flagged) raise('Medium', 'package replacement has breaking changes, customization or migration'); break
      case 'KEEP': if (row.businessLogic === true) raise('Medium', 'patched code is business logic'); break
      case 'KEEP_AND_REBASE': case 'REWORK': raise('Medium', 'patch must be rebased or reworked'); break
      case 'REVIEW': raise('UNKNOWN', 'patch action is REVIEW'); break
      default: raise('UNKNOWN', 'patch action not recognised')
    }
    if (row.validationOutcome === 'UNABLE_TO_VALIDATE' && !['DROP', 'UPGRADE_PACKAGE'].includes(row.action)) {
      raise('UNKNOWN', 'patch could not be dry-run validated')
    }
  } else if (kind === 'thirdParty') {
    if (row.decision === 'BLOCKED') raise('High', 'no compatible release (blocked)')
    if (row.modifiedInPlace === true) raise('High', 'extension modified in place')
    // Unknown is reserved for packages that were not resolved. A resolved release always gets a Low/Medium/High
    // rating; not having analysed its code lowers confidence (compatibility stays unconfirmed), not the rating.
    if (row.composerCompat !== 'Resolved') {
      if (row.decision === 'REVIEW') raise('UNKNOWN', 'decision is REVIEW')
      if (row.composerCompat === 'Not assessed' || row.commerceCompat === 'Not assessed') raise('UNKNOWN', 'target release not assessed')
    }
  } else if (kind === 'services') {
    if (row.changeType === 'migration' && SEARCH_SERVICE.test(String(row.service || ''))) raise('High', 'search engine change is a platform-level change')
  }
  // Only a confirmed flag escalates; a path that merely looks sensitive is a hint to confirm, never a rating.
  if (row.sensitive === true && tier !== 'UNKNOWN' && tier !== 'High') {
    tier = 'High'
    notes.push('payment/auth/encryption code is never below High')
  }
  const pathHint = row.sensitive === undefined && isSensitivePath(String(row.file || row.path || ''))
  return { tier, note: notes[0] || null, pathHint }
}

function collectRows(kind, sec, path, what, rowsKey = 'rows') {
  const out = { items: [], missing: [] }
  if (sec?.status === 'not-assessed') {
    out.missing.push(`${what} not assessed${sec.reason ? `: ${clip(sec.reason)}` : ''}`)
    return out
  }
  const rows = Array.isArray(sec?.[rowsKey]) ? sec[rowsKey] : []
  rows.forEach((row, i) => {
    const r = rowTier(kind, row && typeof row === 'object' ? row : {})
    out.items.push({ tier: r.tier, label: rowLabel(row || {}, i), why: clip(row?.reason || r.note || 'no reason recorded'),
      ref: `${path}.${rowsKey}[${i}]`, pathHint: r.pathHint })
  })
  if (!rows.length && sec?.status !== 'assessed') out.missing.push(`no ${what} rows or assessed status recorded`)
  return out
}

function summariseArea(label, parts) {
  const items = parts.flatMap((p) => p.items)
  const missing = parts.flatMap((p) => p.missing)
  const counts = { low: 0, medium: 0, high: 0, unknown: missing.length }
  let tier = missing.length ? 'UNKNOWN' : 'Low'
  for (const item of items) {
    counts[item.tier === 'UNKNOWN' ? 'unknown' : item.tier.toLowerCase()]++
    if (TIER_RANK[item.tier] > TIER_RANK[tier]) tier = item.tier
  }
  const drivers = items.filter((it) => it.tier !== 'Low')
    .sort((a, b) => TIER_RANK[b.tier] - TIER_RANK[a.tier])
  const shown = drivers.slice(0, 3).map((it) => `${it.label} (${it.tier === 'UNKNOWN' ? 'Unknown' : it.tier}: ${it.why})`)
  const tally = [['high', 'High'], ['medium', 'Medium'], ['unknown', 'Unknown'], ['low', 'Low']]
    .filter(([k]) => counts[k] > 0).map(([k, n]) => `${counts[k]} ${n}`).join(', ')
  const sentences = [tally ? `${tally}.` : 'No items recorded.']
  if (shown.length) sentences.push(`Drivers: ${shown.join('; ')}${drivers.length > shown.length ? `; +${drivers.length - shown.length} more` : ''}.`)
  if (missing.length) sentences.push(`Evidence needed: ${missing.join('; ')}.`)
  const hints = items.filter((it) => it.pathHint).map((it) => it.label)
  if (hints.length) sentences.push(`Sensitivity unconfirmed (path only, rating unchanged): ${hints.slice(0, 5).join(', ')}${hints.length > 5 ? `, +${hints.length - 5} more` : ''}.`)
  const refs = drivers.map((it) => it.ref)
  // Customer-facing bullets: a high-level tally, the top drivers by name, then gaps. evidenceRefs stay in the data
  // file for audit and are never printed in the report.
  const named = []
  for (const it of drivers) if (!/^row \d+$/.test(it.label) && !named.some((n) => n.label === it.label)) named.push(it)
  const topDrivers = named.slice(0, 3)
  const highlights = [items.length ? `${items.length} item${items.length === 1 ? '' : 's'} assessed: ${tally}.` : 'No items recorded.']
  for (const it of topDrivers) highlights.push(`${it.label}: ${it.tier === 'UNKNOWN' ? 'Unknown' : it.tier} \u2014 ${brief(it.why)}`)
  const rest = drivers.length - topDrivers.length
  if (rest > 0) highlights.push(`${rest} more item${rest === 1 ? '' : 's'} rated Medium or above; see the detailed section.`)
  if (missing.length) highlights.push(`Evidence needed: ${missing.join('; ')}.`)
  if (hints.length) highlights.push(`Possible payment/authentication code to confirm: ${hints.slice(0, 5).join(', ')}${hints.length > 5 ? `, +${hints.length - 5} more` : ''}.`)
  return { label, tier, reason: sentences.join(' '), highlights, counts,
    evidenceRefs: refs.length ? refs.slice(0, 20) : ['sections'] }
}

export function complexitySummary(data) {
  const s = data?.sections || {}
  const commerce = s.commerceCompatibility || {}
  const commerceParts = collectRows('commerce', commerce, 'sections.commerceCompatibility', 'Commerce (UCT) compatibility', 'differentialRows')
  if (commerce.status === 'assessed' && Number.isInteger(commerce.quarantineCount) && commerce.quarantineCount > 0) {
    commerceParts.missing.push(`${commerce.quarantineCount} quarantined UCT record(s) need human review`)
  }
  const sources = {
    codeCompatibility: [collectRows('php', s.phpCompatibility, 'sections.phpCompatibility', 'PHP compatibility'), commerceParts],
    cloudServices: [collectRows('services', s.services, 'sections.services', 'service')],
    thirdParty: [collectRows('thirdParty', s.thirdParty, 'sections.thirdParty', 'third-party package')],
    customModules: [collectRows('customModules', s.customModules, 'sections.customModules', 'custom module')],
    patches: [collectRows('patches', s.patches, 'sections.patches', 'patch')]
  }
  const areas = {}
  for (const [key, label] of SUMMARY_AREAS) areas[key] = summariseArea(label, sources[key])
  let tier = 'Low'
  for (const a of Object.values(areas)) if (TIER_RANK[a.tier] > TIER_RANK[tier]) tier = a.tier
  const by = (t) => SUMMARY_AREAS.filter(([k]) => areas[k].tier === t).map(([, l]) => l)
  const unknownAreas = by('UNKNOWN')
  const parts = [['High', 'High'], ['Medium', 'Medium'], ['UNKNOWN', 'Unknown'], ['Low', 'Low']]
    .map(([t, n]) => (by(t).length ? `${n}: ${by(t).join(', ')}` : null)).filter(Boolean)
  const reason = `Highest area tier sets the overall tier (High > Medium > Unknown > Low). ${parts.join('. ')}.` +
    (unknownAreas.length && tier !== 'UNKNOWN' ? ` Unknown areas still need evidence: ${unknownAreas.join(', ')}.` : '')
  const highlights = parts.map((p) => p.replace(/^(\w+): /, '$1 complexity: '))
  if (unknownAreas.length && tier !== 'UNKNOWN') highlights.push(`Still needs evidence: ${unknownAreas.join(', ')}.`)
  return { areas, overall: { label: 'Overall Upgrade Complexity', tier, reason, highlights, unknownAreas,
    evidenceRefs: SUMMARY_AREAS.map(([k]) => `complexitySummary.areas.${k}`) } }
}

// Finding counts per module from the recorded PHP rows and UCT differential rows. The counts are what the report's
// "UCT / PHP findings" cells show, so ratings, comments and coverage are checked against them, not against prose.
export function moduleFindings(data) {
  const sections = data?.sections || {}
  const php = sections.phpCompatibility
  const uct = sections.commerceCompatibility
  const assessed = { php: php?.status === 'assessed' && Array.isArray(php.rows), uct: uct?.status === 'assessed' && Array.isArray(uct.differentialRows) }
  const modules = {}
  const bump = (rows, key) => {
    for (const r of rows) {
      const name = typeof r?.module === 'string' ? r.module : null
      if (name) (modules[name] ||= { uct: 0, php: 0 })[key]++
    }
  }
  if (assessed.php) bump(php.rows, 'php')
  if (assessed.uct) bump(uct.differentialRows, 'uct')
  // Only a Low module with a completed scan and no findings may be collapsed; High/Medium modules and modules whose
  // UCT or PHP result is "Not assessed" always stay visible because they still need attention.
  const rows = Array.isArray(sections.customModules?.rows) ? sections.customModules.rows : []
  const collapse = assessed.php && assessed.uct
    ? rows.filter((r) => typeof r?.module === 'string' && r.complexity === 'Low' && !modules[r.module]).map((r) => r.module) : []
  return { assessed, modules, collapse }
}

// Coverage for the code-compatibility chapter: every custom module that was scanned is reviewed code; modules a
// custom module depends on but that live outside app/code (third-party extensions) are listed separately as
// unreviewed dependencies, because this scan did not review their code (Magento core modules are covered by UCT).
export function moduleCoverage(data) {
  const rows = (Array.isArray(data?.sections?.customModules?.rows) ? data.sections.customModules.rows : []).filter((r) => typeof r?.module === 'string')
  const own = new Set(rows.map((r) => r.module))
  const outside = new Map()
  for (const r of rows) {
    for (const dep of Array.isArray(r.dependsOn) ? r.dependsOn : []) {
      if (typeof dep !== 'string' || own.has(dep) || dep.startsWith('Magento_')) continue
      outside.set(dep, [...(outside.get(dep) || []), r.module])
    }
  }
  return { reviewedModules: [...own].sort(),
    unreviewedDependencies: [...outside].sort(([a], [b]) => (a < b ? -1 : 1)).map(([module, dependedOnBy]) => ({ module, dependedOnBy,
      reason: 'Outside app/code: not reviewed as custom code in this assessment; see the third-party chapter for its package.' })) }
}

const NO_FINDINGS_COMMENT = /\b(no|zero|without)\s+(issues?|findings?|problems?)\b|\bnothing to (fix|change)\b/i
const ZERO_COUNT_COMMENT = /(?<![\d.])0\s+(?:UCT|PHP)\b[^.;,]{0,40}?\bfindings?\b/i

function validateCustomModules(data, errors) {
  const section = data.sections?.customModules
  const rows = Array.isArray(section?.rows) ? section.rows : []
  const found = moduleFindings(data)
  const counted = found.assessed.php && found.assessed.uct
  rows.forEach((row, i) => {
    if (!row || typeof row !== 'object' || typeof row.module !== 'string') return
    const at = `sections.customModules.rows[${i}]`
    const mine = found.modules[row.module] || { uct: 0, php: 0 }
    for (const [field, key] of [['uctFindings', 'uct'], ['phpFindings', 'php']]) {
      if (row[field] === undefined) continue
      if (!Number.isInteger(row[field]) || row[field] < 0) errors.push(`${at}.${field} must be a non-negative integer`)
      else if (found.assessed[key] && row[field] !== mine[key]) errors.push(`${at}.${field} is ${row[field]} but the ${key === 'uct' ? 'UCT' : 'PHP'} rows for ${row.module} give ${mine[key]}`)
    }
    const known = Number.isInteger(row.uctFindings) && Number.isInteger(row.phpFindings)
    const total = known ? row.uctFindings + row.phpFindings : counted ? mine.uct + mine.php : null
    const basis = typeof row.ratingBasis === 'string' && row.ratingBasis.trim()
    if (total === 0 && ['High', 'Medium'].includes(row.complexity) && row.sensitive !== true && !basis) {
      errors.push(`${at} is rated ${row.complexity} but has no UCT or PHP findings; correct the rating, or record ratingBasis (for example business logic, schema or integration) that justifies it`)
    }
    if (total !== null && total > 0 && row.complexity === 'Low' && row.reviewState === 'dependency-not-reviewed') {
      errors.push(`${at} has findings, so it cannot be an unreviewed dependency`)
    }
    if (typeof row.comment === 'string' && total !== null && total > 0 && NO_FINDINGS_COMMENT.test(row.comment)) {
      errors.push(`${at}.comment says there are no findings but ${row.module} has ${total}`)
    }
    if (typeof row.comment === 'string' && ZERO_COUNT_COMMENT.test(row.comment)) {
      errors.push(`${at}.comment names a zero finding count; mention only counts above zero (or the rating basis when there are none)`)
    }
    if (row.reviewState !== undefined && !['reviewed', 'dependency-not-reviewed'].includes(row.reviewState)) {
      errors.push(`${at}.reviewState must be reviewed or dependency-not-reviewed`)
    }
    if ((row.uctFindings !== undefined || row.phpFindings !== undefined) && !(typeof row.comment === 'string' && row.comment.trim())) {
      errors.push(`${at}.comment is required: explain the rating in terms of the findings`)
    }
  })
  const coverage = data.sections?.phpCompatibility?.coverage
  if (coverage === undefined) return
  const at = 'sections.phpCompatibility.coverage'
  if (!coverage || typeof coverage !== 'object' || !Array.isArray(coverage.reviewedModules) || !Array.isArray(coverage.unreviewedDependencies)) {
    errors.push(`${at} must have reviewedModules and unreviewedDependencies arrays`)
    return
  }
  const reviewed = new Set(coverage.reviewedModules.filter((m) => typeof m === 'string'))
  const unreviewed = new Map()
  coverage.unreviewedDependencies.forEach((d, i) => {
    if (!d || typeof d.module !== 'string' || !(typeof d.reason === 'string' && d.reason.trim())) {
      errors.push(`${at}.unreviewedDependencies[${i}] needs a module and the reason it was not reviewed`)
    } else unreviewed.set(d.module, d)
  })
  for (const name of reviewed) if (unreviewed.has(name)) errors.push(`${at}: ${name} is listed as both reviewed and an unreviewed dependency`)
  for (const [name, n] of Object.entries(found.modules)) {
    if (n.uct + n.php > 0 && rows.some((r) => r?.module === name) && !reviewed.has(name)) {
      errors.push(`${at}.reviewedModules is missing ${name}, which has ${n.uct} UCT and ${n.php} PHP finding(s)`)
    }
  }
  for (const row of rows) {
    if (typeof row?.module === 'string' && !reviewed.has(row.module) && !unreviewed.has(row.module)) {
      errors.push(`${at}: custom module ${row.module} is neither reviewed nor listed as an unreviewed dependency`)
    }
  }
}

export function validate(data, { requireSummary = false } = {}) {
  const errors = []
  const walk = (node, path) => {
    if (Array.isArray(node)) node.forEach((item, i) => walk(item, `${path}[${i}]`))
    else if (node && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        if (FORBIDDEN_KEYS.test(key)) errors.push(`${path}.${key}: effort/duration figures are not allowed`)
        walk(value, `${path}.${key}`)
      }
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return ['root must be an object']
  if (data.schemaVersion !== 1) errors.push('schemaVersion must be 1')
  for (const name of ['project', 'versions', 'sections', 'complexity', 'gaps']) {
    if (data[name] === undefined) errors.push(`missing ${name}`)
  }
  for (const name of SECTIONS) {
    if (data.sections && data.sections[name] === undefined) errors.push(`missing sections.${name}`)
  }
  const commerce = data.sections?.commerceCompatibility
  if (commerce?.status !== undefined) {
    if (!['assessed', 'not-assessed'].includes(commerce.status)) {
      errors.push('commerceCompatibility.status must be assessed or not-assessed')
    } else if (commerce.status === 'not-assessed') {
      if (typeof commerce.reason !== 'string' || !commerce.reason.trim()) {
        errors.push('commerceCompatibility.reason is required when UCT is Not assessed')
      }
      if (commerce.baselineRun !== null || commerce.targetRun !== null ||
          (commerce.scanMode !== undefined && commerce.scanMode !== null) ||
          commerce.quarantineCount !== null || !Array.isArray(commerce.differentialRows) ||
          commerce.differentialRows.length !== 0 || !Array.isArray(commerce.debtCategories) ||
          commerce.debtCategories.length !== 0) {
        errors.push('Not assessed UCT must have null run/count evidence and no differential findings')
      }
      if (!Array.isArray(data.gaps) || data.gaps.length === 0) {
        errors.push('UCT is Not assessed but gaps is empty')
      }
    } else if (commerce.scanMode !== undefined && !SCAN_MODES.includes(commerce.scanMode)) {
      errors.push(`commerceCompatibility.scanMode must be one of ${SCAN_MODES.join(', ')}`)
    } else if (commerce.scanMode === 'ignore-current-flag' &&
               (commerce.baselineRun !== null || typeof commerce.targetRun !== 'string' || !commerce.targetRun.trim() ||
                !Number.isInteger(commerce.quarantineCount) || commerce.quarantineCount < 0 ||
                !Array.isArray(commerce.differentialRows))) {
      errors.push('Assessed UCT in ignore-current-flag mode requires a null baselineRun, a target run reference, differential rows and a verified quarantine count')
    } else if (commerce.scanMode !== 'ignore-current-flag' &&
               (typeof commerce.baselineRun !== 'string' || !commerce.baselineRun.trim() ||
               typeof commerce.targetRun !== 'string' || !commerce.targetRun.trim() ||
               !Number.isInteger(commerce.quarantineCount) || commerce.quarantineCount < 0 ||
               !Array.isArray(commerce.differentialRows))) {
      errors.push('Assessed UCT requires both run references, differential rows and a verified quarantine count')
    } else if (commerce.quarantineCount > 0 && (!Array.isArray(data.gaps) || data.gaps.length === 0)) {
      errors.push('UCT quarantine blockers require gaps')
    }
  }
  const rowChecks = [
    ['thirdParty', 'decision', MODULE_DECISIONS],
    ['customModules', null, null],
    ['patches', 'action', PATCH_ACTIONS]
  ]
  for (const [section, field, allowed] of rowChecks) {
    const rows = data.sections?.[section]?.rows
    if (rows === undefined) continue
    if (!Array.isArray(rows)) { errors.push(`sections.${section}.rows must be an array`); continue }
    rows.forEach((row, i) => {
      const at = `sections.${section}.rows[${i}]`
      if (!LEVELS.includes(row.complexity)) errors.push(`${at}.complexity must be one of ${LEVELS.join('/')}`)
      if (!row.reason) errors.push(`${at}.reason is required`)
      if (field && !allowed.includes(row[field])) errors.push(`${at}.${field} must be one of ${allowed.join('/')}`)
      if (section === 'patches') {
        if (typeof row.purpose === 'string' && GENERIC_PURPOSE.test(row.purpose.trim())) {
          errors.push(`${at}.purpose is a generic file-count placeholder; write the issue fixed, the functionality affected and the behaviour change`)
        }
        if (row.recommendation !== undefined && !PATCH_RECOMMENDATIONS.includes(row.recommendation)) {
          errors.push(`${at}.recommendation must be one of ${PATCH_RECOMMENDATIONS.join('/')}`)
        }
        if (row.validationOutcome !== undefined) {
          if (!VALIDATION_OUTCOMES.includes(row.validationOutcome)) errors.push(`${at}.validationOutcome must be one of ${VALIDATION_OUTCOMES.join('/')}`)
          if (typeof row.validationEnvironment !== 'string' || !row.validationEnvironment.trim()) errors.push(`${at}.validationEnvironment is required with validationOutcome`)
        }
        if (row.recommendation !== undefined && !(typeof row.recommendationBasis === 'string' && row.recommendationBasis.trim())) {
          errors.push(`${at}.recommendationBasis (the supporting evidence) is required with recommendation`)
        }
      }
      if (row.complexity === 'UNKNOWN' && Array.isArray(data.gaps) && data.gaps.length === 0) {
        errors.push(`${at} is UNKNOWN but gaps is empty`)
      }
    })
  }
  for (const [i, row] of (data.sections?.thirdParty?.rows || []).entries()) {
    const at = `sections.thirdParty.rows[${i}]`
    const enums = { composerCompat: ['Resolved', 'Unresolvable', 'Not assessed'],
      commerceCompat: ['Compatible', 'Issues', 'Not required', 'Not assessed'],
      phpTargetCompat: ['Compatible', 'Issues', 'Same PHP', 'Not required', 'Not assessed'],
      compatibility: ['Confirmed compatible', 'Resolved, not confirmed', 'Findings', 'Unresolved'] }
    for (const [field, allowed] of Object.entries(enums)) {
      if (row[field] !== undefined && !allowed.includes(row[field])) errors.push(`${at}.${field} must be one of ${allowed.join('/')}`)
    }
    if (row.composerCompat === 'Resolved' && row.complexity === 'UNKNOWN') {
      errors.push(`${at} is Resolved by Composer but rated Unknown; rate it Low, Medium or High (Unknown is only for unresolved packages or missing evidence, with the reason stated)`)
    }
    if (row.composerCompat !== undefined && row.composerCompat !== 'Resolved' && !(typeof row.followUp === 'string' && row.followUp.trim())) {
      errors.push(`${at} is not resolved for the target, so followUp (the next step before a compatibility decision) is required`)
    }
    for (const field of ['commerceCompat', 'phpTargetCompat']) {
      if (row[field] === 'Not assessed' && !(typeof row.notAssessedReason === 'string' && row.notAssessedReason.trim())) {
        errors.push(`${at}.${field} is Not assessed, so notAssessedReason is required`)
      }
    }
    if (requireSummary && row.analysisUnexplained === true) {
      errors.push(`${at} has a Composer-resolved release that was never downloaded and analysed, and no reason was recorded: run composer_probe.py fetch, then the UCT scan (uct_runner.py with the package directory) and the PHP analysis, or record why it could not run as { status: "NOT_RUN", reason } in the per-package uct/php evidence`)
    }
    if (row.compatibility === 'Confirmed compatible' && (row.composerCompat !== 'Resolved' ||
        [row.commerceCompat, row.phpTargetCompat].some((c) => c === 'Issues' || c === 'Not assessed'))) {
      errors.push(`${at} is shown as Confirmed compatible but resolution and the required UCT/PHP analysis do not support it`)
    }
    if (row.composerCompat === 'Unresolvable' && !['BLOCKED', 'REPLACE', 'REMOVE'].includes(row.decision)) {
      errors.push(`${at} is Unresolvable by Composer but decision is ${row.decision}`)
    }
    if (['KEEP', 'UPGRADE_MINOR', 'UPGRADE_MAJOR'].includes(row.decision) &&
        (row.composerCompat === 'Not assessed' || row.commerceCompat === 'Not assessed' || row.phpTargetCompat === 'Not assessed')) {
      errors.push(`${at} decision ${row.decision} needs Composer resolution and UCT analysis of the target release, not resolution alone`)
    }
  }
  validateCustomModules(data, errors)
  if (data.toolkitVersion !== undefined && !(typeof data.toolkitVersion === 'string' && TOOLKIT_VERSION.test(data.toolkitVersion))) {
    errors.push('toolkitVersion must be a version such as 1.0.16')
  }
  if (data.report !== undefined && !(data.report && Number.isInteger(data.report.version) && data.report.version >= 1 &&
      typeof data.report.file === 'string' && /^\.(claude|github)\/reports\/upgrade-assessment-\d{4}-\d{2}-\d{2}-v\d+\.html$/.test(data.report.file) &&
      (data.report.revision === undefined || (Number.isInteger(data.report.revision) && data.report.revision >= 1)))) {
    errors.push('report must be { version: <integer>, file: ".claude|.github/reports/upgrade-assessment-<date>-v<N>.html", revision?: <integer> }')
  }
  if (requireSummary && data.toolkitVersion === undefined) {
    errors.push('toolkitVersion is required for report generation: record the version printed by `toolkit-version`')
  }
  const roll = rollup(data)
  for (const key of Object.keys(roll.counts)) {
    if (data.complexity && typeof data.complexity[key] === 'number' && data.complexity[key] !== roll.counts[key]) {
      errors.push(`complexity.${key} is ${data.complexity[key]} but rows give ${roll.counts[key]}`)
    }
  }
  if (requireSummary && data.complexitySummary === undefined) {
    errors.push("complexitySummary is required for report generation: run `rollup` and copy its summary into the data file")
  }
  if (data.complexitySummary !== undefined) {
    const given = data.complexitySummary
    const expected = roll.summary
    for (const [key] of SUMMARY_AREAS) {
      const area = given?.areas?.[key]
      if (!area || typeof area !== 'object') { errors.push(`complexitySummary.areas.${key} is missing`); continue }
      if (!LEVELS.includes(area.tier)) errors.push(`complexitySummary.areas.${key}.tier must be one of ${LEVELS.join('/')}`)
      else if (area.tier !== expected.areas[key].tier) {
        errors.push(`complexitySummary.areas.${key}.tier is ${area.tier} but the assessment rows give ${expected.areas[key].tier}`)
      }
      if (typeof area.reason !== 'string' || !area.reason.trim()) errors.push(`complexitySummary.areas.${key}.reason is required`)
    }
    const overall = given?.overall
    if (!overall || typeof overall !== 'object') errors.push('complexitySummary.overall is missing')
    else {
      if (overall.tier !== expected.overall.tier) {
        errors.push(`complexitySummary.overall.tier is ${overall.tier} but the area tiers give ${expected.overall.tier}`)
      }
      if (typeof overall.reason !== 'string' || !overall.reason.trim()) errors.push('complexitySummary.overall.reason is required')
    }
  }
  walk(data, '$')
  return errors
}


// ---- Third-party package evidence (read-only; vendor/<pkg>/composer.json + composer.lock) ----
const PKG_NAME = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/

function vparts(v) {
  const m = /^v?(\d+)(?:\.(\d+|[x*]))?(?:\.(\d+|[x*]))?/i.exec(String(v).trim())
  if (!m) return null
  return [Number(m[1]), m[2] === undefined || /[x*]/i.test(m[2]) ? null : Number(m[2]),
    m[3] === undefined || /[x*]/i.test(m[3]) ? null : Number(m[3])]
}
function cmp(a, b) {
  for (let i = 0; i < 3; i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return d }
  return 0
}
function comparatorOk(token, ver) {
  const m = /^(\^|~|>=|<=|>|<|=|!=)?\s*v?(\d+(?:\.(?:\d+|[x*]))?(?:\.(?:\d+|[x*]))?)(?:-[\w.]+)?$/i.exec(token)
  if (!m) return null
  const op = m[1] || ''
  const p = vparts(m[2])
  if (!p) return null
  const full = p.map((x) => x ?? 0)
  const wild = p[1] === null || p[2] === null
  const segs = m[2].split('.').length
  if (op === '' || op === '=') {
    if (!wild && segs === 3) return cmp(ver, full) === 0
    const upper = p[1] === null ? [p[0] + 1, 0, 0] : [p[0], p[1] + 1, 0]
    return cmp(ver, full) >= 0 && cmp(ver, upper) < 0
  }
  if (op === '^') return cmp(ver, full) >= 0 && cmp(ver, [p[0] + 1, 0, 0]) < 0
  if (op === '~') {
    const upper = segs >= 3 ? [p[0], (p[1] ?? 0) + 1, 0] : [p[0] + 1, 0, 0]
    return cmp(ver, full) >= 0 && cmp(ver, upper) < 0
  }
  if (op === '>=') return cmp(ver, full) >= 0
  if (op === '>') return cmp(ver, full) > 0
  if (op === '<=') return cmp(ver, full) <= 0
  if (op === '<') return cmp(ver, full) < 0
  if (op === '!=') return cmp(ver, full) !== 0
  return null
}
// Returns true/false, or null when the constraint cannot be evaluated (never guessed).
export function satisfies(constraint, version) {
  const ver = vparts(version)
  if (!ver || typeof constraint !== 'string' || !constraint.trim()) return null
  let unknown = false
  for (const orPart of constraint.split(/\s*\|\|?\s*/)) {
    const part = orPart.replace(/\s+-\s+/g, ' - ').trim()
    if (part === '*') return true
    const range = /^(\S+) - (\S+)$/.exec(part)
    const tokens = range ? [`>=${range[1]}`, `<=${range[2]}`] : part.replace(/\s*(>=|<=|!=|>|<|=|\^|~)\s*/g, ' $1').split(/[\s,]+/).filter(Boolean)
    let ok = tokens.length > 0
    for (const t of tokens) {
      const r = comparatorOk(t.replace(/^(\S*?)\s+/, '$1'), ver)
      if (r === null) { unknown = true; ok = false; break }
      if (!r) { ok = false; break }
    }
    if (ok) return true
  }
  return unknown ? null : false
}

const DOMAIN_HINTS = [
  [/graph-?ql|pwa|upward|headless/, 'GraphQL / PWA'], [/checkout|one-step|onestep/, 'Checkout'],
  [/payment|stripe|paypal/, 'Payments'], [/mega-?menu|navigation/, 'Navigation'],
  [/blog|cms|page-?builder|content/, 'Content'], [/language-pack|translation|i18n/, 'Localization'],
  [/social-login|customer|login|attribute/, 'Customer'], [/gift|promo|coupon|discount|reward/, 'Promotions'],
  [/recommend|live-?search|search|catalog|merchandis/, 'Catalog / Search'],
  [/analytics|tracking|pixel|facebook|meta|dotdigital|yotpo|richpanel|klaviyo|datafeed|feed/, 'Marketing / Analytics'],
  [/shipping|matrixrate|rate|geoip|store-?locator|milestone/, 'Shipping / Store'], [/form/, 'Forms'],
  [/mcp|data-services|composer|base|core/, 'Platform / Framework']
]
function guessDomain(name, description) {
  const hay = `${name} ${description || ''}`.toLowerCase()
  for (const [re, label] of DOMAIN_HINTS) if (re.test(hay)) return label
  return 'Not classified'
}

function readVendorManifest(projectDir, name) {
  if (!PKG_NAME.test(name)) return null
  const vendorRoot = realpathSync(join(projectDir, 'vendor'))
  const file = join(vendorRoot, ...name.split('/'), 'composer.json')
  const st = lstatSync(file)
  if (!st.isFile() || st.isSymbolicLink() || st.size > 2 * 1024 * 1024) return null
  const real = realpathSync(file)
  if (!real.startsWith(vendorRoot + sep)) return null
  return JSON.parse(readFileSync(real, 'utf8'))
}

const COMPOSER_STATES = ['RESOLVED', 'UNRESOLVABLE', 'UNKNOWN']
const major = (version) => { const m = /^v?(\d+)\./.exec(String(version || '')); return m ? Number(m[1]) : null }

// Target-version evidence is supplied separately (composer_probe.py resolve/fetch plus UCT/PHPStan runs on the
// fetched sources); this reducer only combines it. Composer resolution, Commerce (UCT) code compatibility and
// target-PHP compatibility stay three independent dimensions: a resolvable package is not a compatible one.
// Why a package could not be resolved for the target, in words a reviewer can act on: `detail` is the footnote,
// `followUp` the human-run next step. Codes come from composer_probe.py `resolve`; an unknown code falls back
// to the generic text, never to a pass.
const UNRESOLVED_CONTEXT = {
  'repository-skipped': {
    detail: 'A Composer repository for this package was skipped because its URL embeds credentials, so the package could not be looked up for the target.',
    followUp: 'Move the credentials out of the composer.json repository URL into auth.json, then re-run the assessment.' },
  'repository-credentials-unavailable': {
    detail: "A repository for this package refused the resolver's credentials (or none were available), so the package could not be looked up for the target.",
    followUp: "Add the vendor keys to the project's auth.json or the global Composer auth (human-run), then re-run the assessment." },
  'not-found-in-reachable-repositories': {
    detail: 'The package was not found in the repositories the resolver could use. A repository was skipped, so this does not prove the package has no release for the target.',
    followUp: 'Supply the vendor repository and keys (in auth.json) and re-run, or ask the vendor for a release that supports the target.' },
  'network-unavailable': {
    detail: 'The package repository could not be reached, so the package could not be looked up for the target.',
    followUp: 'Check network access to the repository and re-run the assessment.' },
  'target-product-advisory-blocked': {
    detail: 'Security advisories blocked resolution of the target Commerce product; package compatibility with that target was not assessed.',
    followUp: 'Record the advisory IDs and continue. An ID-specific, scratch-only exception needs its own exact-action approval (composer_probe.py --audit-ignore); never use --no-security-blocking, COMPOSER_NO_SECURITY_BLOCKING or substitute an older target.' },
  'target-product-unresolved': {
    detail: 'The target Commerce product itself did not resolve, so no package could be checked against it.',
    followUp: 'Check repo.magento.com access and the target version, then re-run the assessment.' },
  'isolation-budget-exceeded': {
    detail: 'Too many packages to check one by one in a single run, so this package was not checked.',
    followUp: 'Resolve this package in a separate run.' },
  'absent-from-lock': {
    detail: 'Composer finished without locking this package for the target.',
    followUp: 'Resolve this package in a separate run.' }
}
const UNRESOLVED_FALLBACK = {
  detail: 'The package could not be resolved for the target (no reason reported).',
  followUp: 'Re-run the resolution and check the repository access for this package.' }

// What kind of analysis a package needs. UCT scans Magento code, so it is not required for a metapackage, a
// language pack or a plain PHP library that does not touch Magento; PHP-version analysis is required for every
// package that ships PHP code. The report states this explicitly instead of showing "Not assessed".
export function analysisScope(row) {
  const type = String(row.type || '').toLowerCase()
  const magentoAware = type.startsWith('magento2-') || (row.commerceConstraint && row.commerceConstraint !== 'not declared')
  if (type === 'metapackage') return { uct: false, php: false, note: 'Metapackage: it ships no code, so neither UCT nor PHP analysis applies; Composer resolution of its dependencies is the check.' }
  if (type === 'magento2-language') return { uct: false, php: false, note: 'Language pack: it ships translations only, so neither UCT nor PHP analysis applies.' }
  if (type !== 'library' || magentoAware) return { uct: true, php: true, note: null }
  return { uct: false, php: true, note: 'Library with no Magento dependency: UCT (Magento code analysis) does not apply; PHP analysis does.' }
}

const MANUAL_HIGH = (row) => row.modifiedInPlace === true || row.sensitive === true || /^(dev-|.*-dev$)/i.test(String(row.version || ''))

// Rating for a package that Composer resolved for the target. Resolution is not compatibility, so without
// UCT/PHP analysis the rating rests on the evidence that exists (version distance, PHP constraint, flags) and
// never reaches "confirmed compatible". Unknown is reserved for unresolved packages.
function ratingWithoutAnalysis(row) {
  const same = row.targetVersion === row.version
  const jump = major(row.targetVersion) !== null && major(row.version) !== null && major(row.targetVersion) > major(row.version)
  if (MANUAL_HIGH(row)) return { complexity: 'High', why: 'it is pinned to a development branch, modified in place or handles sensitive data' }
  if (jump) return { complexity: 'High', why: `the resolved release ${row.targetVersion} is a new major version over the installed ${row.version}` }
  if (row.phpCompatible === 'No') return { complexity: 'Medium', why: `the installed release excludes the target PHP (${row.phpConstraint}), so the resolved release must be confirmed` }
  if (same && row.phpCompatible === 'Yes' && !(row.flags || []).length) return { complexity: 'Low', why: 'the installed release is also the resolved target release and declares support for the target PHP' }
  return { complexity: 'Medium', why: 'the code was not analysed against the target, so the rating rests on the version change and declared constraints' }
}

const NOT_ASSESSED_REASON = {
  unresolved: 'the package was not resolved for the target, so there is no release to download and analyse',
  'not-run': 'the resolved release was not downloaded and scanned in this run (UCT/PHP analysis of third-party releases is run per package with composer_probe.py fetch)'
}

export function applyTargetEvidence(row, evidence) {
  const composer = evidence?.composer?.[row.package] || null
  const uct = evidence?.uct?.[row.package] || null
  const phpRun = evidence?.php?.[row.package] || null
  const state = COMPOSER_STATES.includes(composer?.status) ? composer.status : null
  const scope = analysisScope(row)
  const phpNotNeeded = phpRun?.status === 'NOT_NEEDED'
  const recorded = (run) => (typeof run?.reason === 'string' && run.reason.trim() ? run.reason.trim().slice(0, 300) : null)
  const notAssessed = (run) => (state === 'RESOLVED' ? recorded(run) || NOT_ASSESSED_REASON['not-run'] : NOT_ASSESSED_REASON.unresolved)
  const commerceCompat = Number.isInteger(uct?.critical) ? (uct.critical === 0 ? 'Compatible' : 'Issues')
    : state === 'RESOLVED' && !scope.uct ? 'Not required' : 'Not assessed'
  const phpTargetCompat = Number.isInteger(phpRun?.findings) ? (phpRun.findings === 0 ? 'Compatible' : 'Issues')
    : phpNotNeeded ? 'Same PHP' : state === 'RESOLVED' && !scope.php ? 'Not required' : 'Not assessed'
  Object.assign(row, {
    targetVersion: state === 'RESOLVED' ? String(composer.version || '').slice(0, 40) || null : null,
    composerCompat: state === 'RESOLVED' ? 'Resolved' : state === 'UNRESOLVABLE' ? 'Unresolvable' : 'Not assessed',
    composerDetail: state === 'UNRESOLVABLE' ? (composer.blockers || []).slice(0, 5).map((b) => String(b).slice(0, 300))
      : state === 'UNKNOWN' ? [(UNRESOLVED_CONTEXT[composer.reason] || UNRESOLVED_FALLBACK).detail] : [],
    commerceCompat,
    commerceFindings: Number.isInteger(uct?.critical) ? uct.critical : null,
    phpTargetCompat,
    phpTargetFindings: Number.isInteger(phpRun?.findings) ? phpRun.findings : null
  })
  const reasons = {}
  if (commerceCompat === 'Not assessed') reasons.commerce = `UCT: ${notAssessed(uct)}`
  if (phpTargetCompat === 'Not assessed') reasons.php = `PHP: ${notAssessed(phpRun)}`
  if (Object.keys(reasons).length) row.notAssessedReason = Object.values(reasons).join('; ')
  else delete row.notAssessedReason
  // A resolved release that was never downloaded and scanned must carry the specific reason it was skipped.
  const unexplained = state === 'RESOLVED' && ((commerceCompat === 'Not assessed' && !recorded(uct)) || (phpTargetCompat === 'Not assessed' && !recorded(phpRun)))
  if (unexplained) row.analysisUnexplained = true
  else delete row.analysisUnexplained
  if (state === 'RESOLVED' && scope.note) row.analysisNote = scope.note
  else delete row.analysisNote
  if (state === 'UNKNOWN') {
    const context = UNRESOLVED_CONTEXT[composer.reason] || UNRESOLVED_FALLBACK
    Object.assign(row, { followUp: context.followUp, reason: `${context.detail} ${row.reason}` })
  } else if (state === null) {
    Object.assign(row, { followUp: 'Resolve this package for the target (composer_probe.py resolve) and re-run the assessment; until then no compatibility decision can be made.' })
    if (row.complexity === 'UNKNOWN') row.reason = `${row.reason} No target resolution evidence was supplied.`
  }
  if (state === 'UNRESOLVABLE') {
    Object.assign(row, { decision: 'BLOCKED', complexity: 'High', compatibility: 'Unresolved',
      followUp: 'Ask the vendor for a release that supports the target, or plan a replacement or removal; no compatibility decision is possible until then.',
      reason: 'Composer cannot resolve any release of this package alongside the target Commerce version and PHP; vendor release or replacement required.' })
  } else if (state === 'RESOLVED') {
    const code = [row.commerceCompat, row.phpTargetCompat]
    const analysed = code.filter((c) => !['Not assessed', 'Not required'].includes(c))
    const complete = !code.includes('Not assessed')
    const scanned = complete && (analysed.length > 0 || (!scope.uct && !scope.php))
    if (code.includes('Issues')) {
      Object.assign(row, { decision: 'REVIEW', compatibility: 'Findings', complexity: row.commerceFindings > 0 ? 'High' : 'Medium',
        reason: `Composer resolves ${row.targetVersion}, but its source has target-version findings (${[row.commerceFindings > 0 ? `UCT critical: ${row.commerceFindings}` : null, row.phpTargetFindings > 0 ? `PHP: ${row.phpTargetFindings}` : null].filter(Boolean).join('; ')}); vendor fix or patch needed.` })
    } else if (!scanned) {
      const rating = ratingWithoutAnalysis(row)
      Object.assign(row, { decision: 'REVIEW', compatibility: 'Resolved, not confirmed', complexity: rating.complexity,
        followUp: 'Download the resolved release and run the UCT/PHP analysis (composer_probe.py fetch), or ask the vendor to confirm support for the target Commerce and PHP versions.',
        reason: `Composer resolves ${row.targetVersion}, but code compatibility (UCT/PHP) was not confirmed, so resolution alone is not a pass. Rated ${rating.complexity} because ${rating.why}.` })
    } else {
      const same = row.targetVersion === row.version
      const jump = major(row.targetVersion) !== null && major(row.version) !== null && major(row.targetVersion) > major(row.version)
      Object.assign(row, { compatibility: 'Confirmed compatible' },
        same ? { decision: 'KEEP', complexity: 'Low', reason: 'Installed release resolves and passes UCT/PHP analysis for the target.' }
          : jump ? { decision: 'UPGRADE_MAJOR', complexity: 'Medium', reason: `Resolved target ${row.targetVersion} is a new major release and passes UCT/PHP analysis; migration testing needed.` }
            : { decision: 'UPGRADE_MINOR', complexity: 'Low', reason: `Resolved target ${row.targetVersion} passes UCT/PHP analysis.` })
      if (!analysed.length) row.reason = `${row.reason.replace(/ passes UCT\/PHP analysis/, ' resolves')} (no code analysis applies to this package type).`
      delete row.followUp
    }
  } else if (state === 'UNKNOWN' || state === null) {
    row.compatibility = 'Unresolved'
  }
  if (composer?.resolvedUnderException === true && state === 'RESOLVED') {
    row.advisoryException = true
    if (row.complexity === 'Low') row.complexity = 'Medium'
    if (['KEEP', 'UPGRADE_MINOR', 'UPGRADE_MAJOR'].includes(row.decision)) row.decision = 'REVIEW'
    row.reason = `${row.reason} Resolved only under an approved scratch-only advisory exception; this is not a security pass.`
  }
  row.confirmedCompatible = row.compatibility === 'Confirmed compatible' && !row.advisoryException
  return row
}

// Accepts `composer_probe.py --op resolve` output (data.packages) and/or a hand-assembled
// { composer, uct, php } map keyed by package name; UCT/PHP maps come from the per-package scans.
export function normalizeTargetEvidence(input) {
  const out = { composer: {}, uct: {}, php: {}, resolution: {} }
  const data = input?.data
  if (data && typeof data === 'object') {
    out.resolution = {
      excludedRepositories: (Array.isArray(data.excludedRepositories) ? data.excludedRepositories : []).filter((h) => /^[A-Za-z0-9.-]{1,100}$/.test(h)).slice(0, 20),
      combined: data.combined === true,
      resolvableSubsetCombined: typeof data.resolvableSubsetCombined === 'boolean' ? data.resolvableSubsetCombined : null
    }
  }
  for (const key of ['uct', 'php']) {
    for (const [name, value] of Object.entries(input?.[key] || {})) if (PKG_NAME.test(name) && value && typeof value === 'object') out[key][name] = value
  }
  const rows = Array.isArray(input?.data?.packages) ? input.data.packages : []
  for (const row of rows) {
    if (!PKG_NAME.test(row?.name || '')) continue
    out.composer[row.name] = { status: row.status, version: row.version, blockers: row.blockers, kind: row.kind, reason: row.reason,
      resolvedUnderException: row.resolvedUnderException === true }
  }
  for (const [name, value] of Object.entries(input?.composer || {})) if (PKG_NAME.test(name) && value && typeof value === 'object') out.composer[name] = value
  return out
}

export function thirdPartyEvidence(projectDir, { php = '8.5.0', packages = null, targetEvidence = null } = {}) {
  const lock = readJson(join(projectDir, 'composer.lock'))
  const locked = new Map([...(lock.packages || []), ...(lock['packages-dev'] || [])].map((p) => [p.name, p]))
  let names = packages
  if (!names) {
    const root = readJson(join(projectDir, 'composer.json'))
    names = Object.keys(root.require || {}).filter((n) => PKG_NAME.test(n) &&
      !/^magento\/(product-|magento-cloud|magento2-base|framework|ece-tools)/.test(n))
  }
  const rows = names.map((name) => {
    const lp = locked.get(name)
    let manifest = null
    try { manifest = readVendorManifest(projectDir, name) } catch { manifest = null }
    // vendor/ often lives in a Docker volume the host cannot see; composer.lock carries the same
    // require/conflict/description/abandoned metadata for every installed package.
    const fromLock = !manifest && lp && typeof lp === 'object'
    if (fromLock) manifest = { require: lp.require, conflict: lp.conflict, description: lp.description, abandoned: lp.abandoned, type: lp.type }
    const req = manifest?.require || {}
    const phpConstraint = req.php || null
    const phpOk = phpConstraint ? satisfies(phpConstraint, php) : null
    const platform = Object.entries(req).filter(([k]) => /^magento\/(framework|magento2-base|product-)/.test(k))
      .map(([k, v]) => `${k} ${v}`)
    const abandoned = lp?.abandoned || manifest?.abandoned || false
    const flags = abandoned ? ['ABANDONED'] : []
    const description = (manifest?.description || lp?.description || '').toString().slice(0, 140)
    const row = {
      package: name,
      version: lp?.version || 'UNKNOWN',
      type: clip(lp?.type || manifest?.type || 'unknown', 40),
      domain: guessDomain(name, description),
      purpose: description || 'Not declared in composer.json',
      phpConstraint: phpConstraint || 'not declared',
      phpCompatible: phpOk === null ? (phpConstraint ? 'Not evaluable' : 'Not declared') : (phpOk ? 'Yes' : 'No'),
      commerceConstraint: platform.length ? platform.join('; ') : 'not declared',
      conflicts: Object.keys(manifest?.conflict || {}).filter((k) => /^magento\//.test(k)),
      flags,
      evidence: fromLock ? `composer.lock (installed ${lp?.version || 'unknown'}; vendor manifest not readable on this host)`
        : manifest ? `vendor/${name}/composer.json (installed ${lp?.version || 'unknown'})` : 'vendor manifest not readable'
    }
    if (!manifest) {
      Object.assign(row, { decision: 'REVIEW', complexity: 'UNKNOWN', reason: 'Vendor manifest not readable; evidence missing.' })
    } else if (abandoned) {
      Object.assign(row, { decision: 'REPLACE', complexity: 'Medium', reason: 'Package is marked abandoned in Composer metadata.' })
    } else if (phpOk === false) {
      Object.assign(row, { decision: 'REVIEW', complexity: 'Medium',
        reason: `Installed release requires PHP ${phpConstraint}, which excludes ${php}; a newer release is needed (availability not verified).` })
    } else if (phpOk === true) {
      Object.assign(row, { decision: 'REVIEW', complexity: 'UNKNOWN',
        reason: `Installed release declares PHP ${phpConstraint} (includes ${php}); Commerce target support not verified.` })
    } else {
      Object.assign(row, { decision: 'REVIEW', complexity: 'UNKNOWN',
        reason: 'No evaluable PHP constraint in the installed release; vendor confirmation required.' })
    }
    return applyTargetEvidence(row, targetEvidence)
  })
  const count = (f) => rows.filter(f).length
  return {
    targetPhp: php,
    resolution: targetEvidence?.resolution || null,
    summary: {
      total: rows.length,
      composerResolved: count((r) => r.composerCompat === 'Resolved'),
      composerUnresolvable: count((r) => r.composerCompat === 'Unresolvable'),
      targetAnalysed: count((r) => r.commerceCompat !== 'Not assessed'),
      phpIncluded: count((r) => r.phpCompatible === 'Yes'),
      phpExcluded: count((r) => r.phpCompatible === 'No'),
      phpUnknown: count((r) => r.phpCompatible !== 'Yes' && r.phpCompatible !== 'No'),
      abandoned: count((r) => r.flags.includes('ABANDONED'))
    },
    rows
  }
}

// ---- Custom module evidence (read-only; app/code structure, module.xml, composer.json) ----
const FOOTPRINT = [
  ['Controller', 'storefront controllers'], ['Block', 'blocks'], ['Model', 'models'],
  ['Plugin', 'plugins'], ['Observer', 'observers'], ['Cron', 'cron jobs'], ['Console', 'CLI commands'],
  ['Ui', 'UI components'], ['Setup/Patch', 'data/schema patches'], ['Setup', 'install/upgrade scripts'],
  ['etc/graphql', 'GraphQL schema'], ['etc/schema.graphqls', 'GraphQL schema'], ['etc/webapi.xml', 'REST API routes'],
  ['etc/db_schema.xml', 'database schema'], ['etc/adminhtml', 'admin configuration'],
  ['etc/events.xml', 'event observers'], ['view/frontend', 'storefront templates'], ['view/adminhtml', 'admin templates']
]
const humanize = (s) => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/Graph Ql/g, 'GraphQL')

function safeDir(base, ...parts) {
  const full = join(base, ...parts)
  try {
    const st = lstatSync(full)
    return st.isSymbolicLink() ? null : full
  } catch { return null }
}

export function customModuleEvidence(projectDir) {
  const root = join(projectDir, 'app', 'code')
  const modules = []
  const safeList = (d) => readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.isSymbolicLink() && !e.name.startsWith('.'))
  for (const vendor of safeList(root)) {
    for (const mod of safeList(join(root, vendor.name))) {
      const dir = join(root, vendor.name, mod.name)
      let setupVersion = null
      let sequence = []
      try {
        const xml = readFileSync(join(dir, 'etc', 'module.xml'), 'utf8').slice(0, 64 * 1024)
        setupVersion = /setup_version="([\d.]+)"/.exec(xml)?.[1] || null
        sequence = [...xml.matchAll(/<sequence>([\s\S]*?)<\/sequence>/g)]
          .flatMap((m) => [...m[1].matchAll(/<module\s+name="([A-Za-z0-9_]+)"/g)].map((x) => x[1]))
      } catch { /* module.xml unreadable; recorded below */ }
      let description = null
      try {
        const c = JSON.parse(readFileSync(join(dir, 'composer.json'), 'utf8'))
        description = typeof c.description === 'string' ? c.description.slice(0, 140) : null
      } catch { /* no composer.json */ }
      const features = []
      for (const [rel, label] of FOOTPRINT) {
        if (existsSync(join(dir, ...rel.split('/'))) && safeDir(dir, ...rel.split('/')) && !features.includes(label)) features.push(label)
      }
      modules.push({ module: `${vendor.name}_${mod.name}`, path: `app/code/${vendor.name}/${mod.name}`,
        setupVersion, dependsOn: sequence, description, features })
    }
  }
  const dependents = new Map()
  for (const m of modules) for (const dep of m.dependsOn) {
    dependents.set(dep, [...(dependents.get(dep) || []), m.module])
  }
  return modules.map((m) => {
    const by = dependents.get(m.module) || []
    const kind = humanize(m.module.split('_').slice(1).join(' '))
    const purpose = m.description ||
      (m.features.length ? `${kind}: ${m.features.slice(0, 4).join(', ')}` : `${kind}: no recognised module components`)
    return {
      ...m,
      purpose,
      purposeSource: m.description ? 'composer.json description' : 'derived from module structure',
      requiredBy: by,
      required: by.length ? `Yes - required by ${by.slice(0, 3).join(', ')}${by.length > 3 ? ` (+${by.length - 3})` : ''}`
        : 'Client to confirm (no other module depends on it)'
    }
  })
}

// ---- Patch inventory evidence (read-only; env yaml, hotfix dirs, composer extra, installed patch catalogs) ----
const HOTFIX_DIRS = ['m2-hotfixes', 'patches', 'hotfixes']
const UPSTREAM_ID = /\b((?:ACSD|MDVA|MC|AC|B2B|MAGECLOUD|VULN|CVE|APSB)-\d+(?:-\d+)*)/i

function readSmall(file, max = 1024 * 1024) {
  const st = lstatSync(file)
  if (!st.isFile() || st.isSymbolicLink() || st.size > max) return null
  return readFileSync(file, 'utf8')
}

function catalogEntry(projectDir, id) {
  for (const f of ['support-patches.json', 'community-patches.json']) {
    try {
      const data = JSON.parse(readSmall(join(projectDir, 'vendor', 'magento', 'quality-patches', f), 16 * 1024 * 1024))
      if (data[id]) return data[id]
    } catch { /* catalog not installed */ }
  }
  return null
}

function catalogApplicability(entry, target) {
  const ranges = []
  for (const [pkg, byRange] of Object.entries(entry.packages || {})) {
    if (!/^magento\/magento2(-ee|-b2b)?-base$/.test(pkg)) continue
    for (const range of Object.keys(byRange)) ranges.push(range)
  }
  if (!ranges.length) {
    const others = Object.entries(entry.packages || {}).map(([pkg, byRange]) => `${pkg} ${Object.keys(byRange).join(' | ')}`)
    return { known: false, ranges, others }
  }
  const results = ranges.map((r) => satisfies(r, target))
  if (results.some((r) => r === null)) return { known: false, ranges }
  return { known: true, applies: results.some(Boolean), ranges }
}


// ---- QPT (Quality Patches Tool) metadata: patches-info.json is the data source of the official patches page ----
function relKey(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-p(\d+))?$/.exec(String(v).trim())
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] || 0)] : null
}
function relCmp(a, b) {
  for (let i = 0; i < 4; i++) { const d = a[i] - b[i]; if (d) return d }
  return 0
}

export function loadQptInfo(projectDir, explicitPath = null) {
  let data = null
  try {
    data = explicitPath ? readJson(explicitPath)
      : JSON.parse(readSmall(join(projectDir, 'vendor', 'magento', 'quality-patches', 'patches-info.json'), 16 * 1024 * 1024))
  } catch { /* not installed or unreadable: reported as an evidence gap */ }
  if (!data || !Array.isArray(data.patches)) return { version: null, byId: new Map() }
  const byId = new Map()
  for (const p of data.patches) if (p && typeof p.id === 'string') byId.set(p.id.toUpperCase(), p)
  return { version: typeof data.version === 'string' ? data.version : null, byId }
}

// Lifecycle facts from QPT metadata for one patch ID. Absence is "unknown", never a pass.
export function qptLookup(qpt, id, target) {
  const entry = id ? qpt.byId.get(String(id).toUpperCase()) : null
  if (!entry) return { found: false, catalogVersion: qpt.version }
  const releases = Array.isArray(entry.releases) ? entry.releases.filter((r) => typeof r === 'string') : []
  const keys = releases.map(relKey).filter(Boolean)
  const tk = relKey(target) || relKey(`${target}.0`)
  const latest = keys.length ? keys.reduce((a, b) => (relCmp(a, b) >= 0 ? a : b)) : null
  const latestListed = latest ? `${latest[0]}.${latest[1]}.${latest[2]}${latest[3] ? `-p${latest[3]}` : ''}` : null
  const listedForTarget = releases.includes(target) ? true : (tk && latest ? false : null)
  return {
    found: true, catalogVersion: qpt.version, description: typeof entry.description === 'string' ? entry.description : null,
    categories: entry.categories || [], components: entry.components || [], origin: entry.origin || null,
    deprecated: entry.deprecated === true, replacedWith: typeof entry.replacedWith === 'string' ? entry.replacedWith : null,
    requires: entry.require ? Object.keys(entry.require) : [], requirements: typeof entry.requirements === 'string' ? entry.requirements : null,
    latestListedRelease: latestListed, listedForTarget
  }
}

function safePatchFile(projectDir, rel) {
  try {
    const full = realpathSync(join(projectDir, rel))
    const root = realpathSync(projectDir)
    return full.startsWith(root + sep) && lstatSync(full).isFile() ? full : null
  } catch { return null }
}

// ---- Dry-run against an operator-supplied tree (read-only: git apply --check never writes) ----
export const TREE_KINDS = {
  'upgraded-project': 'isolated upgraded copy of the project',
  vanilla: 'vanilla target installation (a clean apply does not guarantee applicability to a customized project)'
}

function gitCheck(tree, file, strip, reverse) {
  const args = ['apply', '--check', `-p${strip}`, ...(reverse ? ['--reverse'] : []), '--', resolve(file)]
  try {
    execFileSync('git', args, { cwd: tree, stdio: ['ignore', 'ignore', 'pipe'], timeout: 60000,
      env: { PATH: process.env.PATH || '/usr/bin:/bin', LC_ALL: 'C', GIT_CEILING_DIRECTORIES: resolve(tree, '..'),
        GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } })
    return { ok: true }
  } catch (e) {
    if (e.code === 'ENOENT') return { ok: false, unavailable: true }
    const msg = String(e.stderr || e.message || '').replace(/[^\x20-\x7e\n]/g, '?').split('\n')
      .filter((l) => /^(error|fatal)/.test(l)).slice(0, 3).join(' | ').slice(0, 300)
    return { ok: false, detail: msg || 'git apply --check failed' }
  }
}

export function dryRunPatch(tree, patchFile) {
  let text = ''
  try { text = readFileSync(patchFile, 'utf8') } catch { return { outcome: 'UNABLE_TO_VALIDATE', detail: 'patch file unreadable' } }
  const strip = /^--- a\//m.test(text) || /^diff --git a\//m.test(text) ? 1 : (/^Index: /m.test(text) ? 0 : 1)
  const fwd = gitCheck(tree, patchFile, strip, false)
  if (fwd.unavailable) return { outcome: 'UNABLE_TO_VALIDATE', detail: 'git is not available to run the dry-run' }
  if (fwd.ok) return { outcome: 'APPLICABLE', detail: 'git apply --check succeeded' }
  const rev = gitCheck(tree, patchFile, strip, true)
  if (rev.ok) return { outcome: 'ALREADY_APPLIED_IN_TREE', detail: 'patch is already present in the tree (reverse apply succeeds); upstream inclusion not established' }
  if (fwd.detail && /No such file or directory/.test(fwd.detail) && !/patch failed/.test(fwd.detail)) {
    return { outcome: 'UNABLE_TO_VALIDATE', detail: 'target file not present in the validation tree (third-party package or file outside the vanilla install); use an upgraded-project tree' }
  }
  return { outcome: 'CONFLICT', detail: fwd.detail }
}

function safeTree(dir) {
  const st = lstatSync(dir)
  if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('tree must be a real directory')
  return realpathSync(dir)
}

// Deterministic evidence bundle for the AI-written purpose summary (no free text is executed).
function purposeEvidence(text, files) {
  const header = text.match(/^#\s*(.+)$/m)?.[1] || null
  const symbols = new Set()
  for (const m of text.matchAll(/^@@[^@]*@@\s*(.+)$/gm)) {
    const sig = m[1].trim().replace(/\s+/g, ' ')
    const name = /(?:function|class|interface|trait)\s+(\w+)/.exec(sig)?.[1]
    if (name) symbols.add(name)
  }
  const added = (text.match(/^\+(?!\+\+)/gm) || []).length
  const removed = (text.match(/^-(?!--)/gm) || []).length
  return { headerComment: header && header.slice(0, 200), files: files.slice(0, 8), touchedSymbols: [...symbols].slice(0, 8), addedLines: added, removedLines: removed }
}

function fallbackPurpose(ev, pkgLabel) {
  const base = (f) => f.split('/').pop().replace(/\.[a-z]+$/i, '')
  const what = ev.touchedSymbols.length ? ev.touchedSymbols.join(', ') : [...new Set(ev.files.map(base))].slice(0, 4).join(', ')
  return `Modifies ${what || 'unidentified code'} in ${pkgLabel} (+${ev.addedLines}/-${ev.removedLines} lines); no issue description supplied - AI summary required`.slice(0, 220)
}

// Evidence-based retain/remove/replace/adapt/manual-review. Missing evidence yields MANUAL_REVIEW.
export function recommendPatch(row) {
  const o = row.validation?.outcome
  const q = row.qpt?.found ? row.qpt : null
  const env = row.validation?.environment || 'no validation tree'
  if (row.verdict === 'UPGRADE_PACKAGE') return { action: 'UPGRADE_PACKAGE', basis: 'Delivered by the upgraded Cloud patches package' }
  if (o === 'ALREADY_APPLIED_IN_TREE' || (o === 'POSSIBLY_OBSOLETE' && row.validation.detail?.startsWith('patch is already present'))) {
    return { action: 'REVIEW', basis: `Applied in ${env}; upstream inclusion not established` }
  }
  if (row.type === 'local-hotfix' && !row.upstreamId && row.verdict === 'DROP') {
    return { action: 'REVIEW', basis: 'Project-owned hotfix without an upstream ID; upstream inclusion not established' }
  }
  if (row.verdict === 'DROP') return { action: 'DROP', basis: row.evidence }
  if (q?.replacedWith) return { action: 'REPLACE_WITH_NEWER_PATCH', basis: `QPT metadata: replaced by ${q.replacedWith}` }
  if (q?.deprecated) return { action: 'DROP', basis: 'QPT metadata marks this patch deprecated' }
  if (o === 'CONFLICT') {
    if (q?.listedForTarget === false) return { action: 'DROP', basis: `Dry-run conflicts on ${env}; QPT lists it only up to ${q.latestListedRelease}, so the fix is likely upstream` }
    return { action: 'REWORK', basis: `Dry-run conflicts on ${env}${row.validation.detail ? `: ${row.validation.detail}` : ''}` }
  }
  if (o === 'APPLICABLE') return { action: 'KEEP', basis: `Dry-run applies cleanly on ${env}${q ? '; QPT metadata found' : ''}` }
  if (row.verdict === 'KEEP') return { action: 'KEEP', basis: row.evidence }
  if (q?.listedForTarget === false) return { action: 'REVIEW', basis: `QPT lists this patch only up to ${q.latestListedRelease}; potentially obsolete or superseded - confirm in the target release notes` }
  return { action: 'REVIEW', basis: row.validation?.detail || 'No dry-run or lifecycle evidence available' }
}

export function patchEvidence(projectDir, { target, tree = null, treeKind = null, qptInfoPath = null, targetEvidence = null } = {}) {
  const rows = []
  if (tree && !TREE_KINDS[treeKind]) throw new Error('--tree-kind must be upgraded-project or vanilla')
  const treeDir = tree ? safeTree(tree) : null
  const qptCatalog = loadQptInfo(projectDir, qptInfoPath)
  let lock = { packages: [] }
  try { lock = readJson(join(projectDir, 'composer.lock')) } catch { /* no lock */ }
  const locked = new Map((lock.packages || []).map((p) => [p.name, p.version]))
  const cloudVersion = locked.get('magento/magento-cloud-patches') || null

  // 1. Adobe quality patches configured in .magento.env.yaml
  let envText = null
  try { envText = readSmall(join(projectDir, '.magento.env.yaml'), 256 * 1024) } catch { /* not a Cloud project */ }
  const ids = new Set()
  if (envText) {
    const lines = envText.split('\n')
    lines.forEach((line, i) => {
      const m = /^(\s*)QUALITY_PATCHES:\s*(.*)$/.exec(line)
      if (!m) return
      for (const x of m[2].matchAll(/[A-Z][A-Z0-9]+-\d+/g)) ids.add(x[0])
      for (let j = i + 1; j < lines.length; j++) {
        const item = /^\s*-\s*['"]?([A-Z][A-Z0-9]+-\d+)/.exec(lines[j])
        if (!item) break
        ids.add(item[1])
      }
    })
  }
  for (const id of ids) {
    const entry = catalogEntry(projectDir, id)
    const row = { patch: id, type: 'adobe-quality', source: '.magento.env.yaml QUALITY_PATCHES', upstreamId: id,
      targetPackage: 'magento/magento2-base', purpose: entry?.title || 'Title not in installed patch catalog' }
    if (!entry) {
      Object.assign(row, { fixedInTarget: 'Unknown - ID not in installed quality-patches catalog; check target release notes',
        appliesToTarget: 'Check with Adobe Support or target patch catalog', evidence: 'vendor/magento/quality-patches (ID absent)', verdict: 'REVIEW' })
    } else {
      const a = catalogApplicability(entry, target)
      const rng = a.ranges.join(' | ')
      if (a.known && !a.applies) {
        Object.assign(row, { fixedInTarget: `Yes - Adobe patch metadata limits it to ${rng}; confirm in ${target} release notes`,
          appliesToTarget: 'No - not needed', evidence: `quality-patches catalog: ${rng}`, verdict: 'DROP' })
      } else if (a.known) {
        Object.assign(row, { fixedInTarget: `No - still listed for ${target} (${rng})`, appliesToTarget: 'Yes - delivered by quality-patches',
          evidence: `quality-patches catalog: ${rng}`, verdict: 'KEEP' })
      } else if (a.others?.length) {
        Object.assign(row, { fixedInTarget: `Unknown - patch targets ${a.others.join('; ')}; compare with the package version bundled in ${target}`,
          appliesToTarget: 'Check the bundled package version', evidence: `quality-patches catalog: ${a.others.join('; ')}`, verdict: 'REVIEW' })
      } else {
        Object.assign(row, { fixedInTarget: 'Unknown - catalog range not evaluable', appliesToTarget: 'Check target patch catalog',
          evidence: 'quality-patches catalog (range not evaluable)', verdict: 'REVIEW' })
      }
    }
    rows.push(row)
  }

  // 2. Cloud patches package delivered with the metapackage
  if (cloudVersion) {
    rows.push({ patch: `magento/magento-cloud-patches ${cloudVersion}`, type: 'cloud-patch', source: 'composer.lock',
      targetPackage: 'magento/magento-cloud-patches', purpose: 'Adobe Commerce Cloud patches package', purposeSource: 'package', fixedInTarget: 'n/a - package',
      appliesToTarget: 'Updated with the target metapackage', evidence: `composer.lock ${cloudVersion}`, verdict: 'UPGRADE_PACKAGE' })
  }

  // 3. Local hotfix files; documented reasons come from a README table in the same directory
  for (const dirName of HOTFIX_DIRS) {
    const dir = safeDir(projectDir, dirName)
    if (!dir) continue
    let readme = ''
    try { readme = readSmall(join(dir, 'README.md'), 256 * 1024) || '' } catch { /* none */ }
    const reasons = new Map()
    for (const m of readme.matchAll(/^\|\s*`([^`|]+)`\s*\|\s*([^|]*)\|\s*([^|]+)\|?\s*$/gm)) reasons.set(m[1].trim(), { module: m[2].trim(), reason: m[3].trim() })
    let entries = []
    try { entries = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && !e.isSymbolicLink() && /\.(patch|diff)$/i.test(e.name)) } catch { /* unreadable */ }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      let text = ''
      try { text = readSmall(join(dir, e.name)) || '' } catch { /* skip */ }
      const files = [...new Set([...text.matchAll(/^(?:diff --git a\/|--- a\/)(\S+)/gm)].map((m) => m[1]))]
      const pkgOf = (f) => {
        const v = /^vendor\/([^/]+)\/([^/]+)\//.exec(f)
        if (v) return `${v[1]}/${v[2]}`
        const a = /^app\/code\/([^/]+)\/([^/]+)\//.exec(f)
        if (/^(setup|lib\/internal|app\/etc|pub|dev)\//.test(f)) return 'magento/magento2-base'
        return a ? `app/code/${a[1]}_${a[2]}` : 'project files'
      }
      const pkgs = [...new Set(files.map(pkgOf))]
      const targetPackage = pkgs.length ? pkgs.slice(0, 2).join(', ') + (pkgs.length > 2 ? ` (+${pkgs.length - 2})` : '') : 'not detected'
      const documented = reasons.get(e.name)
      const pe = purposeEvidence(text, files)
      const idMatch = UPSTREAM_ID.exec(e.name)
      const hint = /(\d\.\d\.\d+(?:-p\d+)?)/.exec(e.name)?.[1] || /(\d\.\d\.\d)x/.exec(e.name)?.[1] || null
      const isCustom = /^(CUSTOM|FIX|META|MP|RICHPANEL|MAGEPLAZA|MAGEFAN|DDG)/i.test(e.name) || !!documented
      const core = pkgs.some((p) => /^magento\//.test(p))
      const instVer = pkgs.length ? locked.get(pkgs[0]) : null
      const adobeId = idMatch && /^(ACSD|MDVA|MC|AC|B2B)-/i.test(idMatch[1]) ? idMatch[1].toUpperCase() : null
      const entry = adobeId ? catalogEntry(projectDir, adobeId) : null
      const cat = entry ? catalogApplicability(entry, target) : null
      const hintOld = hint && vparts(hint) && vparts(target) && cmp(vparts(hint), vparts(target)) < 0
      rows.push({
        patch: e.name, type: 'local-hotfix', source: `${dirName}/`, upstreamId: idMatch ? idMatch[1] : null,
        targetPackage: instVer ? `${pkgs[0]} ${instVer}` : targetPackage,
        purpose: documented ? `${documented.reason}`.slice(0, 220) : (pe.headerComment || fallbackPurpose(pe, targetPackage)).slice(0, 220),
        purposeSource: documented ? 'readme' : (pe.headerComment ? 'patch-header' : 'diff-analysis'),
        purposeEvidence: { ...pe, readmeReason: documented ? documented.reason.slice(0, 220) : null },
        _file: join(dir, e.name),
        fixedInTarget: idMatch && !isCustom ? `Unknown - verify ${idMatch[1]} in ${target} release notes`
          : (core ? 'Unknown - verify against target release notes / Adobe Support' : 'Unknown - check vendor release notes for the target package version'),
        appliesToTarget: `Dry-run required on ${target} tree (git apply --check)${hintOld ? `; written for ${hint}` : ''}`,
        evidence: `${dirName}/${e.name}: ${files.length} file(s)`, verdict: 'REVIEW', versionHint: hint, documented: !!documented
      })
      const row = rows[rows.length - 1]
      if (entry) row.purpose = entry.title || row.purpose
      if (cat?.known && !cat.applies) {
        Object.assign(row, { fixedInTarget: `Yes - Adobe patch metadata limits ${adobeId} to ${cat.ranges.join(' | ')}; confirm in ${target} release notes`,
          appliesToTarget: 'No - not needed', evidence: `${row.evidence}; quality-patches catalog: ${cat.ranges.join(' | ')}`, verdict: 'DROP' })
      } else if (cat?.known) {
        Object.assign(row, { fixedInTarget: `No - still listed for ${target} (${cat.ranges.join(' | ')})`,
          appliesToTarget: `Dry-run required on ${target} tree`, verdict: 'REVIEW' })
      }
    }
  }

  // 3b. composer extra.patches (cweagans/composer-patches style)
  try {
    const root = readJson(join(projectDir, 'composer.json'))
    for (const [pkg, map] of Object.entries(root.extra?.patches || {})) {
      for (const [desc, file] of Object.entries(map)) {
        rows.push({ patch: String(file).split('/').pop(), type: PKG_NAME.test(pkg) && /^magento\//.test(pkg) ? 'composer-core' : 'composer-extension',
          source: 'composer.json extra.patches', targetPackage: `${pkg} ${locked.get(pkg) || ''}`.trim(), purpose: String(desc).slice(0, 220),
          fixedInTarget: `Unknown - check ${pkg} release notes for ${target}`, appliesToTarget: `Dry-run required on ${target} tree`,
          evidence: 'composer.json extra.patches', verdict: 'REVIEW', purposeSource: 'composer-description',
          _file: (typeof file === 'string' && !/^[a-z]+:\/\//i.test(file) && !isAbsolute(file) ? safePatchFile(projectDir, file) : null) })
      }
    }
  } catch { /* no composer.json */ }

  // 4. QPT metadata, dry-run validation and evidence-based recommendation for every row
  const envLabel = treeDir ? TREE_KINDS[treeKind] : 'none - no target tree supplied, dry-run not performed'
  for (const row of rows) {
    const file = row._file
    delete row._file
    const id = row.upstreamId && /^(ACSD|MDVA|MC|AC|B2B)-/i.test(row.upstreamId) ? row.upstreamId.toUpperCase() : null
    const q = row.type === 'cloud-patch' ? null : qptLookup(qptCatalog, id, target)
    if (q) {
      row.qpt = q
      if (q.found && q.description) { row.purpose = q.description.slice(0, 300); row.purposeSource = 'qpt' }
    }
    if (row.type === 'cloud-patch') {
      row.validation = { outcome: 'UNABLE_TO_VALIDATE', environment: 'n/a', detail: 'package is replaced by the upgrade; nothing to dry-run' }
    } else if (file && treeDir) {
      row.validation = { ...dryRunPatch(treeDir, file), environment: envLabel, treeKind }
    } else {
      row.validation = { outcome: 'UNABLE_TO_VALIDATE', environment: envLabel,
        detail: file ? 'no target tree supplied for the dry-run' : 'no patch file available locally (delivered by quality-patches); validate with vendor/bin/magento-patches on the target' }
    }
    if (row.validation.outcome === 'UNABLE_TO_VALIDATE' && q?.found && (q.listedForTarget === false || q.deprecated || q.replacedWith)) {
      row.validation.outcome = 'POSSIBLY_OBSOLETE'
      row.validation.detail = q.replacedWith ? `QPT: replaced by ${q.replacedWith}` : q.deprecated ? 'QPT: deprecated'
        : `QPT lists this patch only up to ${q.latestListedRelease}`
    }
    const o = row.validation.outcome
    if (file && treeDir) {
      if (o === 'APPLICABLE') row.appliesToTarget = `Yes - dry-run clean on ${envLabel}`
      else if (o === 'CONFLICT') row.appliesToTarget = `No - dry-run conflict on ${envLabel}`
      else if (o === 'ALREADY_APPLIED_IN_TREE') row.appliesToTarget = 'Already applied in the validation tree; upstream inclusion not established'
    }
    const rec = recommendPatch(row)
    row.verdict = rec.action
    row.recommendation = ACTION_TO_RECOMMENDATION[rec.action]
    row.recommendationBasis = rec.basis
    row.validationOutcome = o
    row.validationEnvironment = row.validation.environment
  }

  const tally = {}
  const byOutcome = {}
  const byRecommendation = {}
  for (const r of rows) {
    tally[r.verdict] = (tally[r.verdict] || 0) + 1
    byOutcome[r.validationOutcome] = (byOutcome[r.validationOutcome] || 0) + 1
    byRecommendation[r.recommendation] = (byRecommendation[r.recommendation] || 0) + 1
  }
  const limitations = []
  if (!treeDir) limitations.push('No target tree supplied: local patches were NOT dry-run. Supply --tree <upgraded copy> --tree-kind upgraded-project (preferred) or --tree <vanilla install> --tree-kind vanilla.')
  else if (treeKind === 'vanilla') limitations.push('Validated against a vanilla target install only: a clean apply does not guarantee applicability to the customized project.')
  if (!qptCatalog.byId.size) limitations.push('QPT patches-info.json not found: lifecycle (deprecated/replaced/release listing) is UNKNOWN. vendor/ is often a Docker volume the host cannot see: copy the catalog out of the container (for example docker cp <php-container>:<project path in container>/vendor/magento/quality-patches/patches-info.json var/commerce-upgrade/assess/patches-info.json) and pass --qpt-info <that file>.')
  else limitations.push(`QPT metadata is from quality-patches ${qptCatalog.version || 'unknown version'}; IDs newer than that catalog are UNKNOWN, never a pass.`)
  // Package-delivered patches (Cloud Patches, Quality Patches) are applied by those packages, so the report shows the
  // package versions and does not list each core patch; the rows stay in the data for tasks and audit.
  for (const row of rows) row.delivery = ['adobe-quality', 'cloud-patch'].includes(row.type) ? 'package' : 'custom'
  const targetOf = (name) => {
    const c = targetEvidence?.composer?.[name]
    return String(c?.status || '').toUpperCase() === 'RESOLVED' && typeof c.version === 'string' && c.version ? c.version : null
  }
  const packages = [
    { package: 'magento/magento-cloud-patches', label: 'Cloud Patches', current: cloudVersion, target: targetOf('magento/magento-cloud-patches'), cloud: !!envText || !!cloudVersion },
    { package: 'magento/quality-patches', label: 'Quality Patches', current: locked.get('magento/quality-patches') || qptCatalog.version || null, target: targetOf('magento/quality-patches'), cloud: true }
  ].map(({ cloud, ...pkg }) => ({ ...pkg,
    note: pkg.target ? null : 'Target version not resolved: it is fixed by the target Commerce release; run the Composer resolution (composer_probe.py resolve) or read the target release notes.' }))
    .filter((pkg) => pkg.current || pkg.target)
  const customHotfixes = rows.filter((r) => r.delivery === 'custom').map((r) => ({ patch: r.patch, type: r.type, targetPackage: r.targetPackage,
    purpose: r.purpose, action: r.verdict, recommendation: r.recommendation, basis: r.recommendationBasis, validation: r.validationOutcome }))
  const obsolete = rows.filter((r) => r.delivery === 'custom' && (r.verdict === 'DROP' ||
    ['REPLACE_WITH_VENDOR_RELEASE', 'REPLACE_WITH_NEWER_PATCH'].includes(r.verdict)))
    .map((r) => ({ patch: r.patch, flag: r.recommendation === 'REPLACE' ? 'REPLACE' : 'REMOVE', basis: r.recommendationBasis }))
  const verification = [
    { step: 'Confirm the installed patch state', command: 'vendor/bin/magento-patches status', note: 'Run in the project container; lists applied, not applied and obsolete Cloud/Quality patches.' },
    { step: 'Confirm local custom patches apply to the target', command: treeDir ? 'git apply --check <patch> inside the target tree already supplied' : 'node .claude/scripts/assess_tools.mjs tree-plan <projectDir> --target ' + target,
      note: treeDir ? 'Dry-run outcomes are in each hotfix row.' : 'No target tree was supplied, so local patches were not dry-run; build a tree and rerun the patches helper with --tree.' },
    { step: 'Re-verify after the upgrade', command: 'vendor/bin/magento-patches status', note: 'Check that no local patch fails to apply and that every flagged obsolete patch was removed or replaced.' }
  ]
  return { target, cloudPatchesVersion: cloudVersion, qptCatalogVersion: qptCatalog.version, packages, customHotfixes, obsolete, verification,
    validationEnvironment: { kind: treeDir ? treeKind : 'none', label: envLabel }, limitations,
    summary: { total: rows.length, byVerdict: tally, byValidationOutcome: byOutcome, byRecommendation }, rows }
}

const FLAVOURS = { 'claude-code': '.claude', 'github-copilot': '.github' }

function safeFile(path, max = 1024 * 1024) {
  try {
    const st = lstatSync(path)
    return st.isFile() && !st.isSymbolicLink() && st.size <= max ? readFileSync(path, 'utf8') : null
  } catch { return null }
}

function stateField(text, name) {
  const match = text && new RegExp(`^${name}:[ \\t]*(.*)$`, 'm').exec(text)
  const value = match ? match[1].trim() : ''
  return value === '' || value === '~' ? null : value
}

// ---- Toolkit version and versioned report paths ----
// Reports are produced only by the consumer-style package install (setup-project / update-project into a Commerce
// project). The version comes from the marker those scripts write. The toolkit's own repository (installed into
// itself for development) has no consumer marker semantics and never produces a report.
const TOOLKIT_PACKAGE = '@adobe/commerce-upgrade-toolkit'
const TOOLKIT_VERSION = /^\d+\.\d+\.\d+$/
const REPORT_DATE = /^\d{4}-\d{2}-\d{2}$/

export function toolkitVersion(projectDir, { agent } = {}) {
  const root = resolve(projectDir)
  let pkg = null
  try { pkg = JSON.parse(safeFile(join(root, 'package.json')) ?? 'null') } catch { /* not a node project */ }
  if (pkg && pkg.name === TOOLKIT_PACKAGE) {
    return { status: 'self-install', version: null, agent: null,
      reason: 'This is the toolkit repository itself. Reports are produced only from a consumer-style installation in a Commerce project (npm run setup:project -- --project <path>).' }
  }
  const detected = agent || Object.keys(FLAVOURS).find((name) =>
    safeFile(join(root, FLAVOURS[name], 'context', '.commerce-upgrade-version'), 100) !== null)
  if (!FLAVOURS[detected]) {
    return { status: 'not-installed', version: null, agent: null, reason: 'No installed toolkit found (missing version marker). Run the setup command first.' }
  }
  const version = (safeFile(join(root, FLAVOURS[detected], 'context', '.commerce-upgrade-version'), 100) ?? '').trim()
  if (!TOOLKIT_VERSION.test(version)) {
    return { status: 'invalid-marker', version: null, agent: detected, reason: 'The toolkit version marker is missing or malformed. Run the update command to repair it.' }
  }
  return { status: 'supported', version, agent: detected, base: FLAVOURS[detected] }
}

const REPORT_STEM = ({ date }) => `upgrade-assessment-${date}`

// Next assessment report file name. Every run gets a new -v<N> file for its date; earlier reports are never
// overwritten. A pre-versioning file (no -v suffix) counts as version 1, so the first versioned report after it is v2.
export function reportPath(projectDir, { date, agent, target = null } = {}) {
  const tk = toolkitVersion(projectDir, { agent })
  if (tk.status !== 'supported') return { status: 'blocked', toolkitVersion: null, reason: tk.reason, toolkitStatus: tk.status }
  if (!REPORT_DATE.test(date || '')) throw new Error('bad date')
  if (target !== null && !COMMERCE_VERSION.test(target)) throw new Error('bad target')
  const stem = REPORT_STEM({ date })
  const dirRel = `${tk.base}/reports`
  const dirAbs = join(resolve(projectDir), dirRel)
  let names = []
  try { names = readdirSync(dirAbs, { withFileTypes: true }).filter((e) => e.isFile() && !e.isSymbolicLink()).map((e) => e.name) } catch { /* no reports yet */ }
  const any = /^upgrade-assessment-(\d{4}-\d{2}-\d{2})(?:-v(\d+))?\.html$/
  const data = jsonFile(join(resolve(projectDir), tk.base, 'context', 'upgrade-assessment.json'))
  const all = names.map((name) => {
    const m = any.exec(name)
    if (!m) return null
    const head = safeFile(join(dirAbs, name), 8 * 1024 * 1024)?.slice(0, 65536) ?? ''
    const file = `${dirRel}/${name}`
    return { file, date: m[1], reportVersion: m[2] ? Number(m[2]) : 1, legacy: !m[2],
      toolkitVersion: /Toolkit v(\d+\.\d+\.\d+)/.exec(head)?.[1] ?? null,
      // The report records its target; an older report without the marker is matched through the saved data file.
      target: /<meta name="assessment-target" content="([0-9][0-9.p-]{0,30})"/.exec(head)?.[1]
        ?? (data?.report?.file === file && typeof data?.versions?.to === 'string' ? data.versions.to : null),
      revision: Number(/<meta name="assessment-revision" content="(\d{1,4})"/.exec(head)?.[1] ?? 1) }
  }).filter(Boolean).sort((a, b) => (a.date === b.date ? a.reportVersion - b.reportVersion : a.date < b.date ? -1 : 1))
  const history = all.filter((e) => e.date === date)
  // A report for this target (a versioned file; a pre-versioning one is never rewritten) is updated in place.
  const same = target ? all.filter((e) => e.target === target && !e.legacy).at(-1) ?? null : null
  if (same) {
    return { status: 'ok', mode: 'update', toolkitVersion: tk.version, agent: tk.agent, reportVersion: same.reportVersion,
      revision: same.revision + 1, path: same.file, previous: all.filter((e) => e.file !== same.file).at(-1) ?? null, history }
  }
  const reportVersion = (history.length ? history[history.length - 1].reportVersion : 0) + 1
  return { status: 'ok', mode: 'new', toolkitVersion: tk.version, agent: tk.agent, reportVersion, revision: 1,
    path: `${dirRel}/${stem}-v${reportVersion}.html`,
    previous: history.length ? history[history.length - 1] : (target ? all.at(-1) ?? null : null), history }
}

// Is the normalized UCT report on disk usable evidence for the current target? Existence alone is not
// enough: a malformed, wrong-version or out-of-date report must never count as a finished scan.
// status: none | valid | quarantined | invalid | stale
const NORMALIZED_KEYS = ['accepted', 'blocked', 'counts', 'normalizerVersion', 'quarantine', 'rawSha256', 'targetVersion']

export function scanEvidence(contextDir, stateText, { projectRoot = null } = {}) {
  const file = join(contextDir, 'upgrade-findings.normalized.json')
  const text = safeFile(file, 64 * 1024 * 1024)
  if (text === null) return { status: 'none', reasons: [], quarantined: 0 }
  let report
  try { report = JSON.parse(text) } catch { return { status: 'invalid', reasons: ['the normalized report is not valid JSON'], quarantined: 0 } }
  const bad = (why) => ({ status: 'invalid', reasons: [why], quarantined: 0 })
  if (!report || typeof report !== 'object' || Array.isArray(report)
    || JSON.stringify(Object.keys(report).sort()) !== JSON.stringify(NORMALIZED_KEYS)) return bad('the normalized report does not have the expected fields')
  if (report.normalizerVersion !== 1) return bad('unsupported normalizer version')
  if (!Array.isArray(report.accepted) || !Array.isArray(report.quarantine) || typeof report.blocked !== 'boolean') return bad('the normalized report has malformed finding lists')
  const c = report.counts
  if (!c || c.accepted !== report.accepted.length || c.quarantined !== report.quarantine.length
    || c.total !== report.accepted.length + report.quarantine.length) return bad('the finding counts do not match the finding lists')
  if (report.blocked !== (report.quarantine.length > 0)) return bad('the blocked flag does not match the quarantine list')
  const quarantined = report.quarantine.length
  const target = stateField(stateText, 'toVersion')
  if (target && report.targetVersion !== target) {
    return { status: 'stale', quarantined, reasons: [`the report is for ${report.targetVersion}, but the target is ${target}`] }
  }
  const drift = recordedInputsDrift(stateText, projectRoot)
  if (drift.length) return { status: 'stale', quarantined, reasons: [`the project changed since the evidence was recorded (${drift.join(', ')})`] }
  const raw = safeFile(join(contextDir, 'upgrade-findings.json'), 64 * 1024 * 1024)
  if (raw !== null && createHash('sha256').update(raw).digest('hex') !== report.rawSha256) {
    return { status: 'stale', quarantined, reasons: ['the raw UCT capture changed after this report was normalized'] }
  }
  return { status: quarantined ? 'quarantined' : 'valid', reasons: [], quarantined }
}

// Installed Adobe Commerce / Magento Open Source version, taken from the product package locked in
// composer.lock. The Cloud metapackage pins a supported range (for example 2.4.7 while the product is
// 2.4.7-p3), so it is reported separately and is never used as the installed version.
const COMMERCE_VERSION = /^\d+\.\d+\.\d+(-p\d+)?$/
const PRODUCT_PACKAGES = { enterprise: 'magento/product-enterprise-edition', community: 'magento/product-community-edition' }

export function installedCommerceVersion(projectDir, { cliVersion = null } = {}) {
  const reasons = []
  let lock = null
  try { lock = readJson(join(projectDir, 'composer.lock')) } catch { /* handled below */ }
  const unknown = (why) => ({ status: 'unknown', version: null, source: null, edition: 'unknown',
    metapackageVersion: null, versionDivergence: null, reasons: [why, ...reasons] })
  if (!lock || !Array.isArray(lock.packages)) return unknown('composer.lock is missing or unreadable')
  const clean = (v) => (typeof v === 'string' ? v.replace(/^v/, '') : null)
  const locked = (name) => clean(lock.packages.find((p) => p && p.name === name)?.version)
  const ent = locked(PRODUCT_PACKAGES.enterprise)
  const com = locked(PRODUCT_PACKAGES.community)
  const base = locked('magento/magento2-base')
  const meta = locked('magento/magento-cloud-metapackage')
  const edition = meta ? 'cloud' : ent ? 'enterprise' : com ? 'community' : 'unknown'
  let name = null
  let version = null
  if (ent && com && ent !== com) reasons.push(`both product packages are locked with different versions (enterprise ${ent}, community ${com})`)
  if (ent) { name = PRODUCT_PACKAGES.enterprise; version = ent } else if (com) { name = PRODUCT_PACKAGES.community; version = com }
  else if (base) { name = 'magento/magento2-base'; version = base; reasons.push('no product package locked: using magento2-base, which does not establish the edition') }
  if (!version) return { ...unknown('no Magento product package is locked'), metapackageVersion: meta }
  let status = 'resolved'
  if (!COMMERCE_VERSION.test(version)) { reasons.push(`locked version "${version}" is not a release version`); status = 'unknown' }
  if (ent && com && ent !== com) status = 'review'
  if (name === 'magento/magento2-base' && status === 'resolved') status = 'review'
  if (status !== 'unknown' && cliVersion) {
    const cli = clean(cliVersion)
    if (cli !== version) { reasons.push(`live bin/magento --version reports ${cli} but composer.lock has ${version}`); status = 'review' }
  }
  const divergence = meta && version && meta !== version ? `metapackage ${meta} vs installed ${version}` : null
  return { status, version: status === 'unknown' ? null : version, source: `composer.lock:${name}`, edition,
    metapackageVersion: meta, versionDivergence: divergence, reasons }
}

// Which Composer method can carry the core upgrade? `require-commerce` is not Composer itself: it is
// added by magento/composer-root-update-plugin, so what matters is whether the project has it. Chooses
// deterministically from probed facts and returns exact argv for an approved run; it executes nothing.
const RELEASE = /^(\d+)\.(\d+)\.(\d+)(?:-p(\d+))?$/
function releaseKey(v) {
  const m = RELEASE.exec(v || '')
  if (!m) throw new Error(`bad release version: ${v}`)
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 0 : Number(m[4])]
}
function releaseCmp(a, b) {
  const x = releaseKey(a), y = releaseKey(b)
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1
  return 0
}

// Cloud metapackage versions do not mirror Commerce versions: 2.4.9 may be unpublished while 2.4.9-p1..p3 exist.
// Resolve by the base version (no -pN) to the highest published release of that base. Reads versions only.
export function cloudMetapackage({ commerceVersion, published }) {
  const requested = relKey(commerceVersion)
  if (!requested) throw new Error('bad commerce version')
  const base = String(commerceVersion).replace(/-p\d+$/, '')
  const available = [...new Set((Array.isArray(published) ? published : []).filter((v) => typeof v === 'string')
    .map((v) => v.replace(/^v/, '')).filter((v) => relKey(v) && v.replace(/-p\d+$/, '') === base))]
    .sort((a, b) => relCmp(relKey(a), relKey(b)))
  const resolved = available.at(-1) ?? null
  const reasons = []
  let status = 'resolved'
  if (!resolved) { status = 'unresolved'; reasons.push(`no published Cloud metapackage release for ${base}`) }
  else if (relCmp(relKey(resolved), requested) < 0) { status = 'review'; reasons.push(`latest published ${resolved} is older than the requested ${commerceVersion}`) }
  else if (resolved !== commerceVersion) reasons.push('the Cloud metapackage resolves to the latest published patch release of the base version, not the requested patch level')
  return { commerceVersion, baseVersion: base, metapackageVersion: resolved, status, availablePatchReleases: available.slice(-20),
    constraint: `>=${base} <${requested[0]}.${requested[1]}.${requested[2] + 1}`, reasons }
}

// ---- Storefront implementation type and theme override inventory (read-only; nothing is executed) ----
// `magento/theme-frontend-luma` ships with every installation, so it is never a signal on its own: the type comes
// from Hyva and PWA Studio packages and from custom themes under app/design (parent chain from theme.xml).
const THEME_NAME = /^[A-Za-z0-9_-]{1,64}$/
const THEME_PARENT = /<parent>\s*([A-Za-z0-9_-]{1,64}\/[A-Za-z0-9_-]{1,64})\s*<\/parent>/
const OVERRIDE_KINDS = [
  ['requirejs', /(?:^|\/)requirejs-config\.js$/], ['layout', /(?:^|\/)layout\/[^/]+\.xml$/],
  ['uiComponent', /(?:^|\/)ui_component\/[^/]+\.xml$/], ['template', /\.phtml$/i], ['htmlTemplate', /\.html$/i],
  ['styles', /\.(?:less|css|scss)$/i], ['js', /\.js$/i]]
const MAX_THEME_FILES = 20000

function countThemeFiles(dir, counts, state, depth = 0) {
  if (depth > 12 || state.truncated) return
  let entries = []
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const e of entries) {
    if (state.truncated) return
    if (e.isSymbolicLink() || e.name === 'node_modules' || e.name.startsWith('.')) continue
    const full = join(dir, e.name)
    if (e.isDirectory()) { countThemeFiles(full, counts, state, depth + 1); continue }
    if (!e.isFile()) continue
    if (++state.seen > MAX_THEME_FILES) { state.truncated = true; return }
    const rel = relative(state.root, full).split(sep).join('/')
    const kind = OVERRIDE_KINDS.find(([, re]) => re.test(rel))
    if (kind) counts[kind[0]] = (counts[kind[0]] || 0) + 1
  }
}

const themeDirs = (dir) => {
  try { return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.isSymbolicLink() && THEME_NAME.test(e.name)) } catch { return [] }
}

export function frontendInventory(projectDir) {
  const root = resolve(projectDir)
  const themes = []
  for (const area of ['frontend', 'adminhtml']) {
    const areaDir = safeDir(root, 'app', 'design', area)
    if (!areaDir) continue
    for (const vendor of themeDirs(areaDir)) {
      for (const theme of themeDirs(join(areaDir, vendor.name))) {
        const dir = join(areaDir, vendor.name, theme.name)
        const xml = safeFile(join(dir, 'theme.xml'), 64 * 1024)
        const files = {}
        const state = { seen: 0, truncated: false, root: dir }
        countThemeFiles(dir, files, state)
        themes.push({ area, name: `${vendor.name}/${theme.name}`, parent: xml ? (THEME_PARENT.exec(xml)?.[1] ?? null) : null,
          files, total: Object.values(files).reduce((a, b) => a + b, 0), truncated: state.truncated })
      }
    }
  }
  const byName = new Map(themes.filter((t) => t.area === 'frontend').map((t) => [t.name, t]))
  for (const t of themes) {
    t.inheritance = []
    for (let cur = t.parent, i = 0; cur && i < 6; i++) { t.inheritance.push(cur); cur = byName.get(cur)?.parent ?? null }
  }
  const names = new Set()
  for (const file of ['composer.lock', 'composer.json']) {
    try {
      const json = readJson(join(root, file))
      for (const p of [...(json.packages || []), ...(json['packages-dev'] || [])]) if (typeof p?.name === 'string') names.add(p.name)
      for (const n of Object.keys(json.require || {})) names.add(n)
    } catch { /* missing or unreadable */ }
  }
  const npm = new Set()
  try {
    const pkg = JSON.parse(safeFile(join(root, 'package.json')) || 'null')
    for (const n of Object.keys({ ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) })) npm.add(n)
  } catch { /* missing or unreadable */ }
  const front = themes.filter((t) => t.area === 'frontend')
  const lineage = (t) => [t.name, ...t.inheritance].map((n) => n.toLowerCase())
  const hyvaTheme = (t) => lineage(t).some((n) => n.startsWith('hyva/'))
  const lumaTheme = (t) => !hyvaTheme(t) && lineage(t).some((n) => n === 'magento/luma' || n === 'magento/blank')
  const hyva = [...names].some((n) => /^hyva-themes\//.test(n)) || front.some(hyvaTheme)
  const luma = front.some(lumaTheme)
  const pwa = [...names].some((n) => /^magento\/pwa/.test(n)) || [...npm].some((n) => n === '@magento/pwa-studio' || n.startsWith('@magento/pwa-'))
  const evidence = []
  if (hyva) evidence.push('Hyva package or a custom theme inheriting Hyva')
  if (luma) evidence.push(`custom theme inheriting Magento/luma or Magento/blank: ${front.filter(lumaTheme).map((t) => t.name).join(', ')}`)
  if (pwa) evidence.push('PWA Studio packages')
  let implementationType = null
  let status = 'unknown'
  if (hyva && luma) status = 'ambiguous'
  else if (pwa && (hyva || luma)) { implementationType = 'both'; status = 'detected' }
  else if (pwa) { implementationType = 'headless'; status = 'detected' }
  else if (hyva || luma) { implementationType = hyva ? 'hyva' : 'luma'; status = 'detected' }
  const totals = {}
  for (const t of front) for (const [kind, n] of Object.entries(t.files)) totals[kind] = (totals[kind] || 0) + n
  const overrides = Object.values(totals).reduce((a, b) => a + b, 0)
  return { implementationType, status, evidence, themes, totals,
    overridesToReview: implementationType === 'headless' ? 0 : overrides,
    note: status === 'detected' ? null : 'Type not established: keep implementationType as ~ and include both storefront and API tracks; never skip frontend work.',
    coverage: { inventory: 'assessed',
      overrideDiff: 'NOT ASSESSED in Assess: override differences against the target release are reviewed by frontend-upgrade-analysis in Execute chunk 5; nothing is auto-fixed.' } }
}

export function upgradeMethod({ from, target, edition, composer, requireCommerce, pluginUnavailable = false, metapackageCurrent = null, metapackageUpper = null }) {
  if (!['cloud', 'enterprise', 'community'].includes(edition)) throw new Error('bad edition')
  const composerMajor = Number(/^(\d+)\./.exec(composer || '')?.[1])
  if (!Number.isInteger(composerMajor)) throw new Error('bad composer version')
  if (releaseCmp(from, target) >= 0) throw new Error('target must be newer than the installed version')
  const pkg = edition === 'cloud' ? 'magento/magento-cloud-metapackage'
    : edition === 'enterprise' ? 'magento/product-enterprise-edition' : 'magento/product-community-edition'
  const reasons = []
  const base = { edition, package: pkg, from, target, composer, requireCommerce: !!requireCommerce }
  const done = (method, risk, extra = {}) => ({ ...base, method, risk, reasons, requiresExactActionApproval: method !== 'blocked', ...extra })

  // Adobe's upgrade guide: below 2.4.1 the project must first reach a Composer 2-compatible release (2.4.2).
  if (releaseCmp(from, '2.4.1') < 0 && releaseCmp(target, '2.4.2') > 0) {
    reasons.push('Installed version is older than 2.4.1. Adobe requires upgrading to 2.4.2 with Composer 1 before moving to Composer 2 for later releases.')
    return done('intermediate-first', 'high', { suggestedIntermediate: '2.4.2', requiresExactActionApproval: false })
  }
  if (composerMajor < 2 && releaseCmp(target, '2.4.2') > 0) {
    reasons.push('Composer 2 is required for targets after 2.4.2 (Adobe upgrade guide). Upgrade Composer first; a human-run step.')
    return done('blocked', 'high', { requiresExactActionApproval: false })
  }
  const constraint = edition === 'cloud'
    ? (metapackageCurrent && metapackageUpper ? `>=${metapackageCurrent} <${metapackageUpper}` : null)
    : target
  if (edition === 'cloud' && !constraint) reasons.push('Resolve the real published metapackage versions first (composer_probe.py --op versions); a plain release such as 2.4.9 may not exist as a metapackage version.')
  const pin = constraint ?? '<resolve first>'
  // Adobe's forms: on-premises `require-commerce <package> <version>`; Cloud `require-commerce "<package>":"<constraint>"`.
  const requireArgs = edition === 'cloud' ? [`${pkg}:${pin}`] : [pkg, pin]
  const preview = ['composer', 'update', '--with-all-dependencies', '--dry-run']
  const apply = ['composer', 'update', '--with-all-dependencies', '--no-interaction']
  if (requireCommerce) {
    reasons.push('The project already provides composer require-commerce.')
    return done('require-commerce', 'standard', { constraint, commands: [
      ['composer', 'require-commerce', ...requireArgs, '--no-update'], preview, apply] })
  }
  if (composerMajor < 2 && !pluginUnavailable) {
    pluginUnavailable = true
    reasons.push('Composer 1 is in use and the plugin has not been verified to work with it, so it is not installed automatically.')
  }
  if (!pluginUnavailable) {
    reasons.push('composer require-commerce is added by magento/composer-root-update-plugin, which this project does not provide yet. Install it (exact-action approval; it changes composer.json), then probe again.')
    return done('install-plugin-first', 'standard', { constraint, commands: [
      ['composer', 'require', 'magento/composer-root-update-plugin', '^2.0.3', '--no-update'],
      ['composer', 'update', 'magento/composer-root-update-plugin', '--no-interaction']] })
  }
  reasons.push('The Composer update plugin cannot be used here, so the legacy path applies: it does not sync the root composer.json for you. Human-run, higher risk.')
  return done('legacy-human', 'higher', { constraint, humanRun: true, commands: [
    ['composer', 'require', `${pkg}:${pin}`, '--no-update'], preview, apply],
    followUp: 'Sync the root composer.json with the project template for the target tag by hand (see the template-sync step).' })
}

// Classify the Docker flavour from one `docker ps` listing (name<TAB>image per line). Image names are
// the primary evidence, because Warden-managed projects are recognisable by their `wardenenv/*` images
// even when the project has no `.warden/warden-env.yml`. Prefixes are display metadata only.
const GLOBAL_SERVICE = /(^|[-_/])(traefik|dnsmasq|mailhog|mailpit|phpmyadmin|portainer|tunnel)([-_:/]|$)/i
const IMAGE_HOST_PREFIX = /^(?:docker\.io|ghcr\.io|index\.docker\.io)\//

export function classifyDocker(listing, { wardenEnvFile = false, markshustCompose = false } = {}) {
  const rows = String(listing || '').split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const [name, image = ''] = line.split('\t')
    return { name, image: image.replace(IMAGE_HOST_PREFIX, '').toLowerCase() }
  })
  if (!rows.length) return { dockerType: 'unknown', evidence: ['no containers listed; empty Docker does not prove a plain host'], containers: [] }
  const isPhp = (r) => /php-?fpm|(^|[-_])php([-_]|$)/.test(r.name) || /php-?fpm|\/php(:|$)/.test(r.image)
  const projectRows = rows.filter((r) => !GLOBAL_SERVICE.test(r.name) && !GLOBAL_SERVICE.test(r.image))
  const wardenImages = rows.filter((r) => r.image.startsWith('wardenenv/'))
  const projectWarden = projectRows.filter((r) => r.image.startsWith('wardenenv/'))
  const evidence = []
  const out = (dockerType, extra = {}) => ({ dockerType, evidence, containers: projectRows.map((r) => r.name), ...extra })
  if (projectWarden.some(isPhp) || (wardenEnvFile && projectRows.some(isPhp))) {
    evidence.push(projectWarden.length ? `wardenenv/* images: ${projectWarden.map((r) => r.image).join(', ')}` : '.warden/warden-env.yml present')
    return out('warden', { prefixHint: 'warden shell --', note: 'run from the project directory; Warden resolves the environment from the working directory' })
  }
  if (markshustCompose && projectRows.some(isPhp)) {
    evidence.push('docker-compose.yml identifies markshust with a php-fpm container')
    return out('markshust', { prefixHint: 'docker compose exec phpfpm' })
  }
  if (!projectRows.length) {
    evidence.push(wardenImages.length ? 'only Warden global services (traefik, dnsmasq, ...) are running' : 'only shared services are running')
    return out('unknown', { note: 'no project containers: start the project environment or confirm host execution with the human' })
  }
  evidence.push('project containers found, but no Warden or markshust signal')
  return out('custom', { candidates: projectRows.filter(isPhp).map((r) => r.name), note: 'inspect the candidate containers (environment-detection Step 1a)' })
}

// Pre-execution gates in the order they must pass. Each is recorded in upgrade-state.md as a flat
// key (~ | passed | blocked); the overall status is always derived here, never trusted from the file.
export const GATES = [
  { id: 'scope', key: 'gateScope', title: 'Scope and identity' },
  { id: 'frontend', key: 'gateFrontend', title: 'Frontend type' },
  { id: 'config-backup', key: 'gateConfigBackup', title: 'Gate 1: configuration/key backup' },
  { id: 'db-media', key: 'gateDbMedia', title: 'Gate 2: database and media backup' },
  { id: 'git', key: 'gateGit', title: 'Gate 3: git working tree' },
  { id: 'encryption', key: 'gateEncryption', legacyKey: 'encryptionGate', title: 'Gate 4: encryption' },
  { id: 'quiesce', key: 'gateQuiesce', title: 'Writers quiesced' }
]

export function evaluateGates(stateText, { projectRoot = null } = {}) {
  const gates = GATES.map((g) => {
    const raw = stateField(stateText, g.key) ?? (g.legacyKey ? stateField(stateText, g.legacyKey) : null)
    return { id: g.id, title: g.title, status: raw === 'passed' || raw === 'blocked' ? raw : 'open' }
  })
  // A later gate may not be recorded as passed while an earlier one has not passed.
  const violations = []
  let firstUnpassed = null
  for (const g of gates) {
    if (g.status !== 'passed') { firstUnpassed ??= g; continue }
    if (firstUnpassed) violations.push(`${g.title} is recorded as passed while ${firstUnpassed.title} is ${firstUnpassed.status}`)
  }
  if (projectRoot) {
    for (const e of validateState(stateText, projectRoot).errors) if (/ is passed but /.test(e)) violations.push(e)
  }
  const recorded = stateField(stateText, 'preExecutionGates')
  const allPassed = gates.every((g) => g.status === 'passed')
  if (recorded === 'passed' && !allPassed) violations.push('preExecutionGates is recorded as passed but not every gate passed')
  const overall = violations.length || gates.some((g) => g.status === 'blocked') ? 'blocked'
    : allPassed ? 'passed' : 'open'
  return { overall, gates, violations }
}

// Backup references are labels for a human-held backup, never its contents. Reject anything inside this
// repository (a path the agent could read or commit) and anything carrying credentials.
const REF_SCHEME = /^(?:https?|s3|gs|az|sftp|ssh):\/\/[^\s]+$|^(?:vault|ticket|ref):[^\s]+$/i

export function validateBackupRef(ref, projectRoot) {
  const value = typeof ref === 'string' ? ref.trim() : ''
  if (!value) return { valid: false, reason: 'no reference recorded' }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(value)) return { valid: false, reason: 'the reference contains control characters' }
  if (REF_SCHEME.test(value)) {
    if (/\/\/[^/@\s]+:[^/@\s]*@/.test(value) || /[?&](?:token|key|secret|password|sig|signature)=/i.test(value)) {
      return { valid: false, reason: 'the reference embeds credentials; record a plain location or a vault/ticket id instead' }
    }
    return { valid: true }
  }
  if (!isAbsolute(value)) {
    return { valid: false, reason: 'use an absolute path outside this project, or a URI/vault/ticket reference: a relative or home path may point inside the repository' }
  }
  const root = resolve(projectRoot)
  const rel = relative(root, resolve(value))
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    return { valid: false, reason: 'the path is inside the project; keep backups outside the repository so they cannot be read, changed or committed by the workflow' }
  }
  return { valid: true }
}

const HOP_ENUMS = {
  currentHopPhase: ['new', 'analysed', 'executing', 'complete'],
  chunk1Status: ['not-started', 'in-progress', 'complete', 'failed-partial', 'no-change'],
  platformUpgradeStatus: ['pending', 'in-progress', 'complete', 'failed'],
  platformUpgradeMethod: ['require-commerce', 'install-plugin-first', 'legacy-human', 'intermediate-first'],
  recoveryStatus: ['none', 'in-progress', 'failed', 'suspended-pending-rerun']
}

export function validateState(stateText, projectRoot) {
  const errors = []
  for (const key of ['preExecutionGates', ...GATES.map((g) => g.key)]) {
    const v = stateField(stateText, key)
    if (v !== null && !['passed', 'blocked'].includes(v)) errors.push(`${key}: "${v}" is not passed or blocked`)
  }
  for (const [key, allowed] of Object.entries(HOP_ENUMS)) {
    const v = stateField(stateText, key)
    if (v !== null && !allowed.includes(v)) errors.push(`${key}: "${v}" is not one of ${allowed.join(', ')}`)
  }
  const target = stateField(stateText, 'currentHopTarget')
  if (target !== null && !COMMERCE_VERSION.test(target)) errors.push(`currentHopTarget: "${target}" is not a release version`)
  const chunks = stateField(stateText, 'completedChunks')
  if (chunks !== null && !/^[1-6](?:,[1-6])*$/.test(chunks)) errors.push('completedChunks: use comma-separated chunk numbers 1-6')
  for (const key of ['configKeyRef', 'dbBackupRef', 'infraBackupRef', 'mediaBackupRef', 'quiesceRef', 'quiesceRestoreRef']) {
    const v = stateField(stateText, key)
    if (v === null || (key === 'mediaBackupRef' && ['n/a', 'advisory-gap-acknowledged'].includes(v))) continue
    const r = validateBackupRef(v, projectRoot)
    if (!r.valid) errors.push(`${key}: ${r.reason}`)
  }
  const needs = { gateConfigBackup: ['configKeyRef'], gateDbMedia: ['dbBackupRef', 'mediaBackupRef'], gateQuiesce: ['quiesceRef'] }
  for (const [gate, refs] of Object.entries(needs)) {
    if (stateField(stateText, gate) !== 'passed') continue
    for (const ref of refs) {
      const v = stateField(stateText, ref)
      const ok = v !== null && ((ref === 'mediaBackupRef' && ['n/a', 'advisory-gap-acknowledged'].includes(v)) || validateBackupRef(v, projectRoot).valid)
      if (!ok) errors.push(`${gate} is passed but ${ref} is not a valid recorded reference`)
    }
  }
  if (stateField(stateText, 'currentHopPhase') === 'complete' && stateField(stateText, 'gateQuiesce') === 'passed' &&
      !validateBackupRef(stateField(stateText, 'quiesceRestoreRef'), projectRoot).valid) {
    errors.push('currentHopPhase is complete but quiesceRestoreRef is not a valid recorded reference')
  }
  const log = /^## Mutation log\s*$([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(stateText || '')
  for (const line of (log ? log[1] : '').split('\n')) {
    if (!line.startsWith('|') || /^\|\s*(?:Time|-)/.test(line)) continue
    const cells = line.split('|').slice(1, -1).map((c) => c.trim())
    if (cells.length !== 3 || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?Z$/.test(cells[0]) || !/^[a-z0-9:_-]+$/.test(cells[1]) || !cells[2]) {
      errors.push(`mutation log row is malformed: expected "| UTC time | event-token | reference |"`)
      break
    }
  }
  return { valid: errors.length === 0, errors }
}

// ---- Target recommendation (direct-path policy) ----
// The agent supplies VERIFIED facts (published releases from the probe, the supported-services matrix and
// documented path restrictions from official pages); this decides deterministically which version to
// recommend. It fetches nothing, never selects a target for the user, and never pre-selects an option
// that rests on unverified evidence. A smaller jump wins every tie.
const SERVICE_COMPONENTS = ['php', 'composer', 'mariadb', 'mysql', 'opensearch', 'elasticsearch', 'rabbitmq', 'redis', 'valkey']
const DOTTED = /^\d+(?:\.\d+){0,2}$/

function cmpDotted(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number)
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0) ? -1 : 1
  return 0
}
// A release line is the base release (2.4.7 for 2.4.7, 2.4.7-p3 and 2.4.7-p4): -pN are patches on it.
const line = (v) => v.replace(/-p\d+$/, '')


// Per-constraint evidence for one release: satisfied | unmet | unverified
function constraintState(matrix, c, version) {
  if (c.component === 'other') return { c, state: 'unverified', why: `${text(c.description || 'other constraint')} cannot be checked automatically` }
  if (c.component === 'security-patch') return { c, state: releaseCmp(version, c.minimum) >= 0 ? 'satisfied' : 'unmet' }
  const have = matrix[version]?.services?.[c.component]
  if (have === undefined) return { c, state: 'unverified', why: `no verified ${c.component} version for ${version}` }
  return { c, state: cmpDotted(have, c.minimum) >= 0 ? 'satisfied' : 'unmet', have }
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
// Weekdays after `from` up to and including `to` (UTC); negative when `to` is before `from`.
function businessDaysBetween(from, to) {
  const a = Date.parse(`${from}T00:00:00Z`), b = Date.parse(`${to}T00:00:00Z`)
  const step = b >= a ? 1 : -1
  let n = 0
  for (let t = a + step * 864e5; step > 0 ? t <= b : t >= b; t += step * 864e5) {
    const d = new Date(t).getUTCDay()
    if (d !== 0 && d !== 6) n += step
  }
  return n
}
// Cloud Production and Pro Staging service changes go through a Support ticket and need this much notice.
const CLOUD_SERVICE_LEAD_BUSINESS_DAYS = 2

// The "Compliance rationale" report section: per constraint, the installed and resolved state plus deadline
// warnings. Facts only; it recommends nothing and never changes the option list.
function complianceReport(facts, out) {
  const { installed, matrix = {}, constraints, today = null, cloud = false } = facts
  for (const c of constraints) {
    if (c.deadline === undefined) continue
    if (!DAY.test(c.deadline) || Number.isNaN(Date.parse(`${c.deadline}T00:00:00Z`))) throw new Error(`facts: constraint ${c.component} deadline must be YYYY-MM-DD`)
  }
  if (constraints.some((c) => c.deadline !== undefined) && !(DAY.test(today || '') && !Number.isNaN(Date.parse(`${today}T00:00:00Z`)))) {
    throw new Error('facts: today (YYYY-MM-DD) is required when a constraint has a deadline')
  }
  const resolved = out.options.find((o) => o.recommended)?.version ?? null
  const warnings = []
  const rows = constraints.map((c) => {
    const row = { component: c.component, minimum: c.minimum ?? null, source: c.source ? text(c.source) : null, deadline: c.deadline ?? null,
      installedState: constraintState(matrix, c, installed).state, resolvedVersion: resolved,
      resolvedState: resolved ? constraintState(matrix, c, resolved).state : null }
    if (c.deadline !== undefined) {
      const days = businessDaysBetween(today, c.deadline)
      row.businessDaysLeft = days
      if (row.installedState === 'satisfied') return row
      if (c.deadline < today) warnings.push(`${c.component}: the ${c.deadline} deadline has passed (overdue)`)
      else if (cloud && SERVICE_COMPONENTS.includes(c.component) && days < CLOUD_SERVICE_LEAD_BUSINESS_DAYS) {
        warnings.push(`${c.component}: ${days} business day(s) to ${c.deadline}; a Cloud Production service change needs at least ${CLOUD_SERVICE_LEAD_BUSINESS_DAYS} business days' notice and validation in Staging first`)
      }
      if (out.status !== 'services-only' && out.options.length && SERVICE_COMPONENTS.includes(c.component) && row.installedState === 'unmet') {
        warnings.push(`${c.component}: meeting the ${c.deadline} deadline may need a services-only change on the installed release before the Commerce upgrade; confirm with the release matrix`)
      }
    }
    return row
  })
  return { rows, warnings }
}

export function recommendTarget(facts) {
  const out = recommendCore(facts)
  if (facts.constraints?.length) out.compliance = complianceReport(facts, out)
  return out
}

function recommendCore(facts) {
  const need = (cond, msg) => { if (!cond) throw new Error(`facts: ${msg}`) }
  need(facts && typeof facts === 'object', 'must be an object')
  const { installed, requested = null, published, matrix = {}, constraints = [], blockers = [], edition = 'enterprise' } = facts
  need(RELEASE.test(installed || ''), 'installed must be a release version')
  need(requested === null || RELEASE.test(requested), 'requested must be a release version')
  need(Array.isArray(published) && published.every((v) => RELEASE.test(v)), 'published must be a list of release versions')
  for (const [version, entry] of Object.entries(matrix)) {
    need(RELEASE.test(version), `matrix key ${version} is not a release version`)
    for (const [component, value] of Object.entries(entry?.services || {})) {
      need(SERVICE_COMPONENTS.includes(component) && DOTTED.test(String(value)), `matrix ${version}.${component} is invalid`)
    }
  }
  for (const c of constraints) {
    need(c && (SERVICE_COMPONENTS.includes(c.component) || c.component === 'security-patch' || c.component === 'other'), 'unknown constraint component')
    need(c.component === 'other' || (c.component === 'security-patch' ? RELEASE.test(c.minimum || '') : DOTTED.test(String(c.minimum))), `constraint ${c.component} needs a valid minimum`)
  }
  for (const b of blockers) need(b && typeof b.reason === 'string' && b.reason && typeof b.source === 'string' && b.source && (b.fromBefore || b.toAfter), 'a path restriction needs a reason, a source and a boundary')

  const sorted = [...new Set(published)].sort(releaseCmp)
  const candidates = sorted.filter((v) => releaseCmp(v, installed) > 0)
  const blocking = (target) => blockers.find((b) => (!b.fromBefore || releaseCmp(installed, b.fromBefore) < 0) && (!b.toAfter || releaseCmp(target, b.toAfter) > 0))
  const supported = (v) => matrix[v]?.supported !== false
  const svc = (v, c) => matrix[v]?.services?.[c]

  // Per-constraint evidence for one release: satisfied | unmet | unverified
  const checkConstraints = (version) => constraints.map((c) => constraintState(matrix, c, version))
  const states = (version) => {
    const r = checkConstraints(version)
    return { all: r, satisfied: r.every((x) => x.state === 'satisfied'), unmet: r.some((x) => x.state === 'unmet'), unverified: r.filter((x) => x.state === 'unverified').map((x) => x.why) }
  }
  const prerequisites = (version) => {
    const out = []
    for (const c of SERVICE_COMPONENTS) {
      const from = svc(installed, c), to = svc(version, c)
      if (from !== undefined && to !== undefined && cmpDotted(from, to) !== 0) out.push(`${c}: ${from} to ${to}`)
    }
    return out
  }
  const unverifiedFor = (version) => {
    const out = [...states(version).unverified]
    if (!matrix[version]) out.push(`no supported-services data for ${version}`)
    return out
  }
  const option = (kind, version, reasons, extra = {}) => ({ kind, version, reasons, prerequisites: prerequisites(version),
    unverified: unverifiedFor(version), source: matrix[version]?.source ?? null, recommended: false, ...extra })

  const out = { installed, requested, options: [], services_only: null, notes: [], status: 'ok' }
  if (!candidates.length && !requested) { out.status = 'no-candidate'; out.notes.push('no published release is newer than the installed version'); return out }

  // Requested target: validate first; it is respected unless unpublished or blocked.
  if (requested) {
    if (releaseCmp(requested, installed) <= 0) { out.status = 'invalid-target'; out.notes.push('the target must be newer than the installed version'); return out }
    const exact = sorted.includes(requested)
    let target = requested
    if (!exact) {
      const next = candidates.find((v) => releaseCmp(v, requested) >= 0) ?? [...candidates].reverse().find((v) => releaseCmp(v, requested) < 0)
      out.notes.push(`${requested} is not a published release`)
      if (!next) { out.status = 'no-candidate'; return out }
      out.options.push(option('nearest-published', next, [`${requested} is not published; ${next} is the nearest published release`]))
      target = next
    }
    const block = blocking(target)
    if (block) {
      const reachable = candidates.filter((v) => (!block.toAfter || releaseCmp(v, block.toAfter) <= 0) && supported(v))
      const byLine = []
      for (const v of [...reachable].reverse()) if (!byLine.some((x) => line(x) === line(v))) byLine.push(v)
      out.status = 'direct-blocked'
      out.blocker = { reason: block.reason, source: block.source, target }
      out.options = byLine.slice(0, 3).map((v, i) => option(i === 0 ? 'intermediate' : 'alternative', v,
        i === 0 ? [`highest supported release reachable directly from ${installed} (${block.reason})`] : ['alternative stopping point']))
      const first = out.options.find((o) => o.unverified.length === 0)
      if (first) first.recommended = true
      else if (out.options.length) out.notes.push('no intermediate has verified supporting evidence, so none is pre-selected')
      if (!out.options.length) out.status = 'no-candidate'
      return out
    }
    if (exact) out.options.push(option('requested', requested, ['the version you asked for; no documented restriction blocks a direct upgrade']))
    const only = out.options[out.options.length - 1]
    if (only && only.unverified.length === 0) only.recommended = true
    return out
  }

  // No target given: build up to three comparable options.
  const latest = candidates[candidates.length - 1]
  const patchOnLine = [...candidates].reverse().find((v) => line(v) === line(installed))
  const compliant = constraints.length ? candidates.find((v) => states(v).satisfied && supported(v) && !blocking(v)) : null
  const installedStates = constraints.length ? states(installed) : null

  if (constraints.length && installedStates.satisfied && matrix[installed]) {
    out.services_only = { reason: 'the installed release already supports versions that satisfy every constraint', source: matrix[installed].source ?? null }
    out.status = 'services-only'
    out.notes.push('only a services upgrade is needed; no Commerce upgrade')
    return out
  }
  if (compliant) out.options.push(option('nearest-compliant', compliant, [`lowest published release whose verified services satisfy every constraint`]))
  else if (constraints.length) out.notes.push('no published release satisfies every verified constraint')
  const lowestSupported = !supported(installed) && matrix[installed] ? candidates.find((v) => supported(v) && !blocking(v)) : null
  if (lowestSupported) out.options.push(option('lowest-supported', lowestSupported, ['the installed release is out of support; this is the smallest jump to a supported release']))
  if (patchOnLine && !out.options.some((o) => o.version === patchOnLine)) out.options.push(option('latest-patch-on-line', patchOnLine, ['newest patch on your current minor line: no framework or runtime floor change expected']))
  if (!out.options.some((o) => o.version === latest)) out.options.push(option('latest-stable', latest, ['newest published release']))
  out.options.splice(3)

  // Ordered rule for the one recommended option; unverified options are never pre-selected.
  const eligible = (o) => o.unverified.length === 0 && supported(o.version)
  const pick = (kind) => out.options.find((o) => o.kind === kind && eligible(o))
  let chosen = null
  if (constraints.length) chosen = pick('nearest-compliant')
  else if (lowestSupported) chosen = pick('lowest-supported')
  else if (patchOnLine) chosen = pick('latest-patch-on-line')
  if (!chosen && !constraints.length) {
    const lat = pick('latest-stable')
    const pat = pick('latest-patch-on-line')
    chosen = lat && pat && lat.prerequisites.length > pat.prerequisites.length ? pat : (lat ?? pat)
  }
  if (chosen) {
    chosen.recommended = true
    if (constraints.length && !chosen.reasons.includes('smaller jump')) chosen.reasons.push('smaller jump wins')
  } else out.notes.push('no option is fully verified, so none is pre-selected; gather the missing evidence first')
  if (!chosen) out.status = 'needs-evidence'
  return out
}

// ---- Upgrade task list derived from the assessment (Plan phase) ----
// Deterministic: the same assessment always yields the same ordered tasks with the same ids. Tasks come
// only from assessment rows and gaps, carry the assessment's own complexity, and never hold effort or
// duration figures. Third-party, patch and service tasks are human-run or decisions in this release;
// only platform and custom-code tasks are proposed by the agent, each behind its approval gates.
export const TASK_TYPES = ['service', 'core', 'composer', 'third-party', 'patch', 'custom-code', 'decommission', 'checklist', 'decision']
export const TASK_ACTORS = ['agent-proposed', 'human-run', 'decision']
export const TASK_STATUSES = ['pending', 'in-progress', 'done', 'blocked', 'skipped']
export const TASK_GATES = ['backup', 'service-health-evidence', 'exact-action-approval', 'exact-diff-approval',
  'security-review', 'security-gate', 'dirty-baseline']
const TASK_STAGE = { gap: 0, service: 1, core: 2, composer: 3, 'third-party': 4, patch: 5, 'custom-code': 6, decommission: 6, checklist: 7 }

const slug = (v) => String(v).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'item'
const text = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max)

export function planTasks(assessment, { fingerprint = null } = {}) {
  const errors = validate(assessment)
  if (errors.length) throw new Error('assessment is not valid: ' + errors[0])
  const sections = assessment.sections
  const rows = (name) => (Array.isArray(sections[name]?.rows) ? sections[name].rows : [])
  const tasks = []
  const used = new Set()
  const level = (row) => (LEVELS.includes(row?.complexity) ? row.complexity : null)
  const add = (type, key, task) => {
    let id = `${type === 'decision' ? 'gap' : type}:${slug(key)}`
    for (let n = 2; used.has(id); n++) id = `${type === 'decision' ? 'gap' : type}:${slug(key)}-${n}`
    used.add(id)
    tasks.push({ id, type, workstream: type, status: 'pending', complexity: null, dependsOn: [], gates: [], ...task,
      source: { section: task.source.section, key: text(task.source.key) } })
    return id
  }
  const gaps = (Array.isArray(assessment.gaps) ? assessment.gaps : []).map((gap, i) => {
    const label = typeof gap === 'string' ? gap : text(gap?.item ?? gap?.title ?? gap?.reason ?? JSON.stringify(gap))
    const blocking = /\bBLOCKED\b/i.test(typeof gap === 'string' ? gap : JSON.stringify(gap))
    return add('decision', `${i + 1}`, { title: `Resolve open item: ${text(label, 160)}`, actor: 'decision', blocking,
      source: { section: 'gaps', key: String(i + 1) } })
  })
  const blockingGaps = tasks.filter((t) => t.blocking).map((t) => t.id)

  const services = rows('services').filter((r) => String(r.changeType ?? r.change ?? r.type ?? '').toLowerCase() !== 'none')
    .map((r, i) => add('service', r.service ?? `service-${i + 1}`, {
      title: `Service ${text(r.service ?? 'service')}: ${text(r.current ?? r.currentVersion ?? '?')} to ${text(r.target ?? r.targetVersion ?? '?')}`,
      actor: 'human-run', complexity: level(r), gates: ['backup', 'service-health-evidence'],
      source: { section: 'services', key: r.service ?? `service-${i + 1}` } }))
  const core = add('core', 'platform', { title: `Upgrade the Commerce platform to ${text(assessment.versions?.to ?? 'the target')}`,
    actor: 'agent-proposed', gates: ['backup', 'exact-action-approval', 'dirty-baseline'], dependsOn: [...services, ...blockingGaps],
    source: { section: 'core', key: 'platform' } })
  const composer = Array.isArray(sections.composer?.changes) && sections.composer.changes.length
    ? add('composer', 'changes', { title: 'Apply the proposed composer.json and dev-dependency changes', actor: 'agent-proposed',
      gates: ['exact-diff-approval'], dependsOn: [core], source: { section: 'composer', key: 'changes' } }) : null
  const afterCore = [core, ...(composer ? [composer] : [])]

  const thirdParty = rows('thirdParty').filter((r) => r.decision !== 'KEEP').map((r) => {
    const name = r.package ?? r.name ?? 'package'
    const open = ['REVIEW', 'BLOCKED'].includes(r.decision)
    return add('third-party', name, { title: `${open ? 'Decide on' : 'Apply'} ${r.decision} for ${text(name)}`,
      actor: open ? 'decision' : 'human-run', complexity: level(r), dependsOn: afterCore,
      gates: SENSITIVE_PATH.test(name) ? ['security-review'] : [], source: { section: 'thirdParty', key: name } })
  })
  rows('patches').filter((r) => r.action !== 'KEEP').map((r) => add('patch', r.patch ?? 'patch', {
    title: `Patch ${text(r.patch ?? 'patch')}: ${text(r.action)}`, actor: r.action === 'REVIEW' ? 'decision' : 'human-run',
    complexity: level(r), dependsOn: afterCore, source: { section: 'patches', key: r.patch ?? 'patch' } }))

  const custom = rows('customModules').map((r) => {
    const name = r.module ?? r.name ?? 'module'
    const sensitive = SENSITIVE_PATH.test(`${name} ${r.path ?? ''}`)
    return add('custom-code', name, { title: `Make custom module ${text(name)} compatible`, actor: 'agent-proposed', complexity: level(r),
      expandsInAnalyze: true, dependsOn: [...afterCore, ...thirdParty],
      gates: ['exact-diff-approval', 'security-gate', ...(sensitive ? ['security-review'] : [])], source: { section: 'customModules', key: name } })
  })
  const removal = (Array.isArray(sections.customModules?.removalCandidates) ? sections.customModules.removalCandidates : []).map((r, i) => {
    const name = typeof r === 'string' ? r : (r.module ?? r.name ?? `candidate-${i + 1}`)
    return add('decommission', name, { title: `Decide whether to remove ${text(name)}`, actor: 'decision', dependsOn: afterCore,
      source: { section: 'customModules', key: `removal:${name}` } })
  })
  const frontend = add('checklist', 'frontend', { title: 'Review theme and frontend overrides (frontend-upgrade-analysis checklist)',
    actor: 'human-run', dependsOn: [...custom, ...removal, ...(custom.length || removal.length ? [] : afterCore)], source: { section: 'delivery', key: 'frontend' } })
  const testing = add('checklist', 'testing', { title: 'Run functional, integration, performance and regression testing',
    actor: 'human-run', dependsOn: [frontend], source: { section: 'delivery', key: 'testing' } })
  add('checklist', 'go-live', { title: 'Prepare go-live and post-go-live monitoring', actor: 'human-run', dependsOn: [testing],
    source: { section: 'delivery', key: 'go-live' } })

  const stage = (t) => TASK_STAGE[t.id.startsWith('gap:') ? 'gap' : t.type]
  tasks.forEach((t, i) => { t.order = i })
  tasks.sort((a, b) => stage(a) - stage(b) || a.order - b.order)
  tasks.forEach((t, i) => { t.order = i + 1; if (!t.blocking) delete t.blocking })
  return { schemaVersion: 1, fromVersion: assessment.versions?.from ?? null, toVersion: assessment.versions?.to ?? null,
    hop: 1, assessmentFingerprint: fingerprint, assessmentReport: reportToken(assessment.report), tasks }
}

// The report file plus its revision: a re-assessment of the same target rewrites the same file, so the revision
// is what tells the task list its assessment changed. Revision 1 (or none) keeps the plain file name.
function reportToken(report) {
  return report?.file ? (report.revision > 1 ? `${report.file}#r${report.revision}` : report.file) : null
}

// The task list is derived from one specific assessment run (its report file). After the assessment is run
// again (a new report version) the list is stale and Plan must rebuild it; a list written before reports were
// versioned carries no marker and counts as stale as soon as the assessment records a report.
export function tasksCurrent(contextDir) {
  const raw = safeFile(join(contextDir, 'upgrade-tasks.json'), 16 * 1024 * 1024)
  if (raw === null) return { exists: false, current: false }
  let tasks = null
  let assessment = null
  try { tasks = JSON.parse(raw) } catch { return { exists: true, current: false } }
  try { assessment = JSON.parse(safeFile(join(contextDir, 'upgrade-assessment.json'), 64 * 1024 * 1024) ?? 'null') } catch { /* unreadable */ }
  const report = reportToken(assessment?.report)
  if (report === null) return { exists: true, current: true }
  return { exists: true, current: tasks?.assessmentReport === report }
}

export function validateTasks(doc, assessment = null) {
  const errors = []
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['root must be an object']
  if (doc.schemaVersion !== 1) errors.push('schemaVersion must be 1')
  if (!Array.isArray(doc.tasks) || !doc.tasks.length) return [...errors, 'tasks must be a non-empty array']
  const walk = (node, path) => {
    if (Array.isArray(node)) node.forEach((item, i) => walk(item, `${path}[${i}]`))
    else if (node && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        if (FORBIDDEN_KEYS.test(key)) errors.push(`${path}.${key}: effort/duration figures are not allowed`)
        walk(value, `${path}.${key}`)
      }
    }
  }
  walk(doc, 'tasks')
  const ids = new Set()
  doc.tasks.forEach((t, i) => {
    const at = `tasks[${i}]`
    if (!t || typeof t !== 'object') { errors.push(`${at} must be an object`); return }
    if (typeof t.id !== 'string' || !/^[a-z-]+:[a-z0-9-]+$/.test(t.id)) errors.push(`${at}.id must look like type:name`)
    else if (ids.has(t.id)) errors.push(`${at}.id ${t.id} is duplicated`)
    else ids.add(t.id)
    if (!TASK_TYPES.includes(t.type)) errors.push(`${at}.type must be one of ${TASK_TYPES.join('/')}`)
    if (!TASK_ACTORS.includes(t.actor)) errors.push(`${at}.actor must be one of ${TASK_ACTORS.join('/')}`)
    if (!TASK_STATUSES.includes(t.status)) errors.push(`${at}.status must be one of ${TASK_STATUSES.join('/')}`)
    if (t.complexity !== null && t.complexity !== undefined && !LEVELS.includes(t.complexity)) errors.push(`${at}.complexity must be ${LEVELS.join('/')} or null`)
    if (typeof t.title !== 'string' || !t.title.trim()) errors.push(`${at}.title is required`)
    if (!t.source || typeof t.source.section !== 'string' || typeof t.source.key !== 'string' || !t.source.key) errors.push(`${at}.source must name the assessment section and key`)
    if (!Array.isArray(t.dependsOn)) errors.push(`${at}.dependsOn must be an array`)
    if (!Array.isArray(t.gates) || t.gates.some((g) => !TASK_GATES.includes(g))) errors.push(`${at}.gates must only contain ${TASK_GATES.join('/')}`)
    if (t.actor === 'agent-proposed' && t.type === 'custom-code' && !(t.gates || []).includes('exact-diff-approval')) errors.push(`${at}: agent-proposed code changes need the exact-diff-approval gate`)
  })
  const byId = new Map(doc.tasks.filter((t) => t && typeof t.id === 'string').map((t) => [t.id, t]))
  for (const t of byId.values()) {
    for (const d of Array.isArray(t.dependsOn) ? t.dependsOn : []) {
      if (d === t.id) errors.push(`${t.id} depends on itself`)
      else if (!byId.has(d)) errors.push(`${t.id} depends on missing task ${d}`)
    }
  }
  const state = new Map()
  const visit = (id, trail) => {
    if (state.get(id) === 2) return
    if (state.get(id) === 1) { errors.push(`dependency cycle: ${[...trail, id].join(' -> ')}`); return }
    state.set(id, 1)
    for (const d of byId.get(id)?.dependsOn || []) if (byId.has(d) && d !== id) visit(d, [...trail, id])
    state.set(id, 2)
  }
  for (const id of byId.keys()) visit(id, [])
  if (assessment) {
    const keys = new Set(doc.tasks.map((t) => `${t.source?.section}\u0000${t.source?.key}`))
    const has = (section, key) => keys.has(`${section}\u0000${key}`)
    ;(Array.isArray(assessment.gaps) ? assessment.gaps : []).forEach((_, i) => { if (!has('gaps', String(i + 1))) errors.push(`assessment gap ${i + 1} has no task`) })
    for (const [section, field] of [['thirdParty', 'decision'], ['patches', 'action']]) {
      for (const r of assessment.sections?.[section]?.rows || []) {
        if (r[field] === 'KEEP') continue
        const key = section === 'patches' ? (r.patch ?? 'patch') : (r.package ?? r.name ?? 'package')
        if (!has(section, key)) errors.push(`${section} row ${text(key)} (${r[field]}) has no task`)
      }
    }
    for (const r of assessment.sections?.customModules?.rows || []) {
      if (!has('customModules', r.module ?? r.name ?? 'module')) errors.push(`custom module ${text(r.module ?? r.name)} has no task`)
    }
  }
  return errors
}

// Which task should run next? Reads the task list only. A task is runnable when it is pending or in-progress and
// every dependency is done or skipped. In-progress tasks come first so interrupted work resumes before new work
// starts. Nothing here changes a status: the workflow records progress, under its metadata scope, after the
// task's own gates have passed.
const TASK_CHUNK = { service: 1, core: 1, composer: 1, 'third-party': 6, patch: 6, 'custom-code': '2-5', decommission: 6, checklist: null, decision: null }

export function nextTask(doc, { only = null } = {}) {
  const errors = validateTasks(doc)
  if (errors.length) throw new Error('task list is not valid: ' + errors[0])
  const byId = new Map(doc.tasks.map((t) => [t.id, t]))
  const finished = (t) => t.status === 'done' || t.status === 'skipped'
  const counts = Object.fromEntries(TASK_STATUSES.map((st) => [st, doc.tasks.filter((t) => t.status === st).length]))
  const waitingOn = (t) => t.dependsOn.filter((d) => !finished(byId.get(d)))
  const view = (t) => ({ id: t.id, type: t.type, title: t.title, actor: t.actor, status: t.status, complexity: t.complexity ?? null,
    gates: t.gates, source: t.source, workstream: t.type, chunk: TASK_CHUNK[t.type] ?? null, expandsInAnalyze: t.expandsInAnalyze === true })
  const base = { total: doc.tasks.length, counts, blocked: [] }
  if (only !== null) {
    const t = byId.get(only)
    if (!t) throw new Error(`no such task: ${only}`)
    if (finished(t)) return { ...base, status: 'already-done', task: view(t) }
    const waiting = waitingOn(t)
    if (waiting.length) return { ...base, status: 'blocked', task: view(t), waitingOn: waiting, reason: 'earlier tasks must finish first; a requested task never skips its dependencies' }
    return { ...base, status: 'ready', task: view(t) }
  }
  const open = doc.tasks.filter((t) => !finished(t))
  if (!open.length) return { ...base, status: 'all-done', task: null }
  const runnable = open.filter((t) => t.status !== 'blocked' && waitingOn(t).length === 0)
  const ordered = [...runnable.filter((t) => t.status === 'in-progress'), ...runnable.filter((t) => t.status !== 'in-progress')]
  base.blocked = open.filter((t) => t.status === 'blocked' || waitingOn(t).length).map((t) => ({
    id: t.id, reason: t.status === 'blocked' ? 'marked blocked' : `waiting on ${waitingOn(t).join(', ')}` }))
  if (!ordered.length) return { ...base, status: 'stuck', task: null }
  return { ...base, status: 'ready', task: view(ordered[0]) }
}

// Assess-phase progress: the assessment is long and approval-gated, so evidence is checkpointed in
// context/upgrade-assessment.partial.json after each step. A rerun resumes at the first unresolved step instead of
// restarting, and the phase is complete only when every step, through the verified report, is resolved. Reads only.
export const ASSESS_STEPS = ['platformServices', 'phpCompatibility', 'commerceCompatibility', 'thirdParty', 'customModules',
  'patches', 'composer', 'coreDelivery', 'projectContext', 'dataFile', 'rollup', 'validate', 'report', 'readBack']
const ASSESS_STEP_STATUSES = ['done', 'gap', 'awaiting-approval', 'blocked']

export function assessProgress(doc, { target = null } = {}) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('progress file must be a JSON object')
  const steps = doc.steps ?? {}
  if (typeof steps !== 'object' || Array.isArray(steps)) throw new Error('steps must be an object')
  for (const [id, entry] of Object.entries(steps)) {
    if (!ASSESS_STEPS.includes(id)) throw new Error(`unknown step: ${id}`)
    if (!entry || !ASSESS_STEP_STATUSES.includes(entry.status)) throw new Error(`steps.${id}.status must be one of ${ASSESS_STEP_STATUSES.join(', ')}`)
    if (entry.status !== 'done' && !(typeof entry.reason === 'string' && entry.reason.trim())) throw new Error(`steps.${id} needs a non-empty reason`)
  }
  const stale = target !== null && doc.target !== undefined && doc.target !== target
  const status = (id) => (stale ? 'pending' : steps[id]?.status ?? 'pending')
  const rows = ASSESS_STEPS.map((id) => ({ id, status: status(id), reason: stale ? null : steps[id]?.reason ?? null }))
  const resolved = (r) => r.status === 'done' || r.status === 'gap'
  // Finalization (data file through verified report) needs all evidence resolved first and cannot be recorded as a gap.
  const finalSteps = new Set(['dataFile', 'rollup', 'validate', 'report', 'readBack'])
  const open = rows.filter((r) => !resolved(r) || (finalSteps.has(r.id) && r.status === 'gap'))
  const evidenceDone = rows.filter((r) => !finalSteps.has(r.id)).every(resolved)
  const next = open.find((r) => (r.status === 'pending' || (finalSteps.has(r.id) && r.status === 'gap')) && (evidenceDone || !finalSteps.has(r.id))) ?? null
  const waiting = open.filter((r) => r.status === 'awaiting-approval' || r.status === 'blocked')
  const complete = open.length === 0
  return {
    target: stale ? target : doc.target ?? target,
    stale,
    total: rows.length,
    resolved: rows.filter(resolved).length,
    steps: rows,
    // Continue with `next` in this same run. Stop only when `next` is null and a listed approval/blocker remains.
    next: next?.id ?? null,
    waitingOn: waiting.map((r) => ({ id: r.id, status: r.status, reason: r.reason })),
    gaps: rows.filter((r) => r.status === 'gap').map((r) => ({ id: r.id, reason: r.reason })),
    complete
  }
}

// Evidence fingerprint: identifies exactly what a scan or assessment was run against, so evidence is
// reused only when nothing it depends on has changed and is otherwise re-run, never silently reused.
// Read-only: it hashes fixed files and asks git for HEAD and whether tracked files are modified.
const FP_SCHEMA = 1
const sha256 = (data) => createHash('sha256').update(data).digest('hex')
const UCT_VERSION = /^\d+\.\d+\.\d+(?:[-.][0-9A-Za-z.]+)?$/
const PHP_TOKEN = /^\d{1,2}\.\d{1,2}(?:\.\d{1,2})?$/
const UCT_FLAG = /^--?[a-z][a-z0-9-]*(?:=[A-Za-z0-9._:-]+)?$/

function plainFileSha(path) {
  try {
    const st = lstatSync(path)
    if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_BYTES) return null
    return sha256(readFileSync(path))
  } catch { return null }
}

function gitFacts(root) {
  const run = (args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 15000,
    stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: process.env.PATH || '/usr/bin:/bin', LC_ALL: 'C',
      GIT_OPTIONAL_LOCKS: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } })
  try {
    const head = run(['rev-parse', 'HEAD']).trim()
    if (!/^[0-9a-f]{40,64}$/.test(head)) return { head: null, dirty: null }
    return { head, dirty: run(['status', '--porcelain', '--untracked-files=no']).trim().length > 0 }
  } catch { return { head: null, dirty: null } }
}

export function normalizeUctFlags(flags) {
  const tokens = String(flags || '').split(/\s+/).filter(Boolean)
  for (const t of tokens) if (!UCT_FLAG.test(t)) throw new Error(`bad UCT flag: ${t}`)
  return [...new Set(tokens)].sort().join(' ')
}

export function evidenceFingerprint(projectDir, { target, uctVersion, uctFlags = '', targetPhp, git = gitFacts } = {}) {
  if (!COMMERCE_VERSION.test(target || '')) throw new Error('bad target version')
  if (!UCT_VERSION.test(uctVersion || '')) throw new Error('bad UCT version')
  if (!PHP_TOKEN.test(targetPhp || '')) throw new Error('bad target PHP version')
  const root = resolve(projectDir)
  const installed = installedCommerceVersion(root)
  const g = git(root)
  const inputs = { schema: FP_SCHEMA, fromVersion: installed.version, edition: installed.edition, targetVersion: target,
    composerLockSha256: plainFileSha(join(root, 'composer.lock')), composerJsonSha256: plainFileSha(join(root, 'composer.json')),
    gitHead: g.head, uctVersion, uctFlags: normalizeUctFlags(uctFlags), targetPhp }
  const blockers = []
  if (installed.status !== 'resolved') blockers.push(`installed version is ${installed.status}`)
  if (!inputs.composerLockSha256) blockers.push('composer.lock is missing or unreadable')
  if (!g.head) blockers.push('git HEAD is unknown')
  if (g.dirty) blockers.push('tracked files have uncommitted changes, so this state cannot be identified by HEAD')
  const canonical = JSON.stringify(Object.fromEntries(Object.entries(inputs).sort(([a], [b]) => (a < b ? -1 : 1))))
  return { fingerprint: sha256(canonical), inputs, reusable: blockers.length === 0, blockers }
}

// Compare the current fingerprint with the one recorded in upgrade-state.md (assessmentFingerprint plus
// its inputs on one line as JSON). Anything but an exact, reusable match means the evidence must be re-run.
export function checkFingerprint(stateText, current) {
  const stored = stateField(stateText, 'assessmentFingerprint')
  if (!stored) return { status: 'none', changed: [], reason: 'no fingerprint is recorded; run the scan' }
  if (!current.reusable) return { status: 'not-reusable', changed: [], reason: current.blockers.join('; ') }
  if (stored === current.fingerprint) return { status: 'match', changed: [], reason: 'nothing the evidence depends on has changed' }
  let before = null
  try { before = JSON.parse(stateField(stateText, 'assessmentInputs') || 'null') } catch { /* fall through */ }
  const changed = before && typeof before === 'object'
    ? Object.keys(current.inputs).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(current.inputs[k]))
    : []
  return { status: 'changed', changed, reason: changed.length ? `changed: ${changed.join(', ')}` : 'the recorded inputs are unavailable, so the change cannot be itemised' }
}

// Which recorded evidence inputs differ from the project now? Files only, no commands (the full check, which
// includes git, is `fingerprint --check`). Empty when nothing was recorded or nothing differs.
export function recordedInputsDrift(stateText, projectRoot) {
  const recorded = stateField(stateText, 'assessmentInputs')
  if (!projectRoot || !recorded) return []
  let before = null
  try { before = JSON.parse(recorded) } catch { return [] }
  if (!before || typeof before !== 'object') return []
  const now = { composerLockSha256: plainFileSha(join(projectRoot, 'composer.lock')),
    composerJsonSha256: plainFileSha(join(projectRoot, 'composer.json')),
    fromVersion: installedCommerceVersion(projectRoot).version }
  return Object.keys(now).filter((k) => k in before && before[k] !== now[k])
}

// Is context/upgrade-assessment.json present, valid, for the current target and unchanged project files?
// status: none | invalid | stale | current
export function assessmentStatus(contextDir, stateText, projectRoot = null, { toolkit = null } = {}) {
  const text = safeFile(join(contextDir, 'upgrade-assessment.json'), MAX_BYTES)
  if (text === null) return { status: 'none', reasons: [] }
  let data
  try { data = JSON.parse(text) } catch { return { status: 'invalid', reasons: ['the assessment file is not valid JSON'] } }
  const errors = validate(data)
  if (errors.length) return { status: 'invalid', reasons: [errors[0]] }
  const target = stateField(stateText, 'resolvedTarget') ?? stateField(stateText, 'toVersion')
  if (target && data.versions?.to && data.versions.to !== target) {
    return { status: 'stale', reasons: [`the assessment is for ${data.versions.to}, but the target is ${target}`] }
  }
  // An assessment records the toolkit that produced it; after a toolkit update the evidence, skills and report
  // layout may differ, so it is re-run (as a new report version) instead of being reused silently.
  if (toolkit && data.toolkitVersion && data.toolkitVersion !== toolkit) {
    return { status: 'stale', reasons: [`the assessment was produced by toolkit v${data.toolkitVersion}, but v${toolkit} is installed; run /upgrade-hop to assess again (a new report version is created and the earlier report is kept)`] }
  }
  const drift = recordedInputsDrift(stateText, projectRoot)
  if (drift.length) return { status: 'stale', reasons: [`the project changed since the assessment (${drift.join(', ')})`] }
  return { status: 'current', reasons: [] }
}

// The one place that decides which workflow phase runs next. assess/plan/analyze belong to /upgrade-hop and
// execute/deploy to /upgrade-hop-execute. A finished hop toward an intermediate version starts a new round.
export function workflowPhase({ assessment, hasTasks, hopPhase, finalTarget, resolvedTarget }) {
  const moreWork = finalTarget && finalTarget !== resolvedTarget
  let phase
  if (hopPhase === 'complete') phase = moreWork ? 'assess' : 'deploy'
  else if (assessment !== 'current') phase = 'assess'
  else if (!hasTasks) phase = 'plan'
  else if (hopPhase === 'analysed' || hopPhase === 'executing') phase = 'execute'
  else phase = 'analyze'
  return { phase, command: ['execute', 'deploy'].includes(phase) ? '/upgrade-hop-execute' : '/upgrade-hop' }
}

/**
 * Read-only guided status: inspects fixed, non-secret project paths and returns ordered next
 * actions. It never runs commands, probes containers or reads credentials; "todo" items are
 * proposals for the user or the approved workflow, not permission to execute anything.
 */
export function nextSteps(projectDir, { agent } = {}) {
  const root = resolve(projectDir)
  const detected = agent || Object.keys(FLAVOURS).find((name) =>
    safeFile(join(root, FLAVOURS[name], 'context', '.commerce-upgrade-version')) !== null)
  if (!FLAVOURS[detected]) throw new Error('no installed toolkit flavour; pass --agent')
  const base = FLAVOURS[detected]
  const contextDir = join(root, base, 'context')
  const stateText = safeFile(join(contextDir, 'upgrade-state.md'))
  const steps = []
  // mode: agent = the workflow performs it within the approved routine scope; decision = the
  // user answers a question; human = the user runs the listed commands themselves.
  const add = (id, status, title, action, extra = {}) => steps.push({ id, status, title, action, ...extra })
  const listDir = (dir) => { try { return readdirSync(dir, { withFileTypes: true }) } catch { return [] } }

  const strayState = safeFile(join(root, 'context', 'upgrade-state.md')) !== null
  // A raw report whose file names start with /app was produced by the old external-runner mount
  // and would be quarantined wholesale; it must be re-captured, not normalized again.
  const rawReport = safeFile(join(contextDir, 'upgrade-findings.json'), 64 * 1024 * 1024)
  const staleRaw = rawReport !== null && /"fileName"\s*:\s*"\/app\//.test(rawReport)
  const leftovers = listDir(contextDir)
    .filter((e) => e.isDirectory() && !e.isSymbolicLink() && /^\.uct-capture-[0-9a-f]{32}$/.test(e.name))
    .map((e) => `${base}/context/${e.name}`)
  if (strayState || leftovers.length || staleRaw) {
    const items = [...(strayState ? ['context/upgrade-state.md (a second, stale state file; only ' + base + '/context/upgrade-state.md is used)'] : []),
      ...leftovers.map((p) => `${p}/ (unfinished or failed scan capture)`),
      ...(staleRaw ? [`${base}/context/upgrade-findings*.json and .toon (raw report with /app paths from the old runner mount; re-scan)`] : [])]
    const commands = [...(strayState ? ['mv context/upgrade-state.md /tmp/commerce-upgrade-old-upgrade-state.md', 'rmdir context'] : []),
      ...leftovers.map((p) => `rm -rf ${p}`),
      ...(staleRaw ? [`rm -f ${base}/context/upgrade-findings.json ${base}/context/upgrade-findings.normalized.json ${base}/context/upgrade-findings.quarantine.json ${base}/context/upgrade-findings.toon`] : [])]
    add('cleanup', 'todo', 'Remove stale files from an earlier run',
      'Review, then move or delete these yourself so they are not mistaken for current evidence: ' + items.join('; '),
      { mode: 'human', invoke: 'show-cleanup-commands', label: 'Show me the cleanup commands (I run them)', humanCommands: commands })
  } else add('cleanup', 'done', 'No stale state or unfinished captures found', null)

  const taskList = tasksCurrent(contextDir)
  const hasTasks = taskList.current
  const planned = taskList.exists ? taskList.current : stateField(stateText, 'phase') && stateField(stateText, 'phase') !== 'new'
  const toolkit = toolkitVersion(root, { agent: detected })
  const assessed = assessmentStatus(contextDir, stateText, root, { toolkit: toolkit.status === 'supported' ? toolkit.version : null })
  const assessTarget = /^\d+\.\d+\.\d+(-p\d+)?$/.test(stateField(stateText, 'resolvedTarget') || stateField(stateText, 'toVersion') || '')
    ? (stateField(stateText, 'resolvedTarget') || stateField(stateText, 'toVersion')) : null
  if (!stateText) add('state', 'blocked', 'Project state file is missing',
    `Run the update command so ${base}/context/upgrade-state.md is created from the template.`,
    { mode: 'human', invoke: 'show-update-command', label: 'Show me how to restore the state file' })
  else {
    if (assessed.status === 'current') add('assess', 'done', 'Assessment is current', null)
    else add('assess', 'todo', assessed.status === 'none' ? 'Assess the upgrade' : `The assessment cannot be used (${assessed.status})`,
      assessed.status === 'none'
        ? 'Run /upgrade-hop. It asks for the edition and the target (or recommends one), then assesses compatibility, services, third-party modules and patches. Read-only.'
        : assessed.reasons.join('; ') + '. Run /upgrade-hop to assess again; the old assessment is not evidence.',
      { mode: 'agent', invoke: 'assessment-phase', label: 'Assess the upgrade now', target: assessTarget })
    if (planned) add('plan', 'done', 'Upgrade path planned', null)
    else if (taskList.exists) add('plan', assessed.status === 'current' ? 'todo' : 'info', 'The task list is out of date (built from an earlier assessment)',
      'Run /upgrade-hop. It rebuilds the ordered task list from the latest assessment; no new research.',
      { mode: 'agent', invoke: 'planning-mode', label: 'Rebuild the task list now' })
    else add('plan', assessed.status === 'current' ? 'todo' : 'info', 'Plan the upgrade path and its tasks',
      'Run /upgrade-hop. It derives the ordered task list from the assessment; no new research.',
      { mode: 'agent', invoke: 'planning-mode', label: 'Plan the upgrade path now' })
  }

  const prereq = safeFile(join(root, '.commerce-upgrade', 'review', 'uct-prerequisite.json'), 4096)
  let uct = null
  try { uct = prereq ? uctPrerequisite(JSON.parse(prereq)) : null } catch { /* invalid record */ }
  let hostUct = false
  try { hostUct = lstatSync(join(root, 'var', 'commerce-upgrade', 'uct-standalone', 'bin', 'uct')).isFile() } catch { /* not installed */ }
  const evidence = scanEvidence(contextDir, stateText, { projectRoot: root })
  const normalized = evidence.status === 'valid' || evidence.status === 'quarantined'
  if (uct?.scanAllowed) add('uct', 'done', `UCT verified (${uct.mode})`, null)
  // A normalized report can only exist if UCT ran and its output was captured, which is stronger
  // evidence than a recorded probe; it must not be followed by a stale "verify the runner" suggestion.
  else if (normalized) add('uct', 'done', 'UCT verified (a scan has produced a normalized report)', null)
  else if (hostUct) add('uct', 'todo', 'UCT found for the external PHP runner; verify it',
    'The workflow runs: python3 ' + base + '/scripts/uct_runner.py -- --version (needs the runner Docker image, with the PHP version `assess_tools.mjs uct-platform` reports for this UCT).',
    { mode: 'agent', invoke: 'uct-prerequisite-probe', label: 'Verify UCT now (version probe)' })
  else add('uct', 'todo', 'No UCT verified yet',
    'If the project container runs PHP below the floor `assess_tools.mjs uct-platform` reports for the installed UCT, do the one-time UCT runner setup (uct-install skill, Step 3b); otherwise the workflow probes the in-container UCT.',
    { mode: 'agent', invoke: 'uct-prerequisite-probe', label: 'Probe for UCT now (in-container, then external runner)' })

  const scanTarget = /^\d+\.\d+\.\d+(-p\d+)?$/.test(stateField(stateText, 'toVersion') || '') ? stateField(stateText, 'toVersion') : null
  if (normalized) add('scan', 'done', `A normalized UCT report exists for ${evidence.status === 'quarantined' ? 'the target, with quarantined records' : 'the target'}`, null)
  else if (evidence.status === 'invalid' || evidence.status === 'stale') add('scan', 'todo', `The UCT report cannot be used (${evidence.status})`,
    evidence.reasons.join('; ') + '. Run /upgrade-hop <version> to assess and scan again; the old report is not evidence.',
    { mode: 'agent', invoke: 'analysis-mode', label: 'Re-run the UCT scan now (can take 15+ minutes)', target: scanTarget })
  else add('scan', planned && assessed.status === 'current' ? 'todo' : 'info', 'Analyze the hop (UCT findings)',
    'Run /upgrade-hop. A scan from the assessment is reused when the evidence fingerprint matches; otherwise one scan runs (it can take 15+ minutes on a large project).',
    { mode: 'agent', invoke: 'analysis-mode', label: 'Run the UCT scan now (can take 15+ minutes)', target: scanTarget })

  // Open review items the helper can verify from fixed, non-secret files. A scan that finished
  // is not a clean result while quarantined records or an unapproved/blocked gate remain.
  const quarantined = normalized ? evidence.quarantined : 0
  if (quarantined) add('quarantine', 'blocked', `${quarantined} quarantined UCT record(s) need human review`,
    'Each is a counted blocker, not a pass. Review them with the quarantine reasons, then re-scan or record the human decision; never delete the capture.',
    { mode: 'human' })

  const latestByFinding = new Map()
  for (const entry of listDir(join(root, '.commerce-upgrade', 'review'))) {
    if (!entry.isFile() || !/^security-gate-hop\d+-chunk\d+-[0-9a-f]{12}\.json$/.test(entry.name)) continue
    try {
      const record = JSON.parse(safeFile(join(root, '.commerce-upgrade', 'review', entry.name), 4 * 1024 * 1024))
      const key = typeof record.finding === 'string' ? record.finding : entry.name
      const seen = latestByFinding.get(key)
      if (!seen || String(record.recordedAt) > String(seen.recordedAt)) latestByFinding.set(key, record)
    } catch { /* ignore unreadable record */ }
  }
  const gateOpen = [...latestByFinding.values()].filter((r) => r.status === 'blocked' || r.status === 'pending-approval')
  const pendingApproval = gateOpen.filter((r) => r.status === 'pending-approval').length
  const blockedGate = gateOpen.length - pendingApproval
  if (pendingApproval) add('approvals', 'todo', `${pendingApproval} change plan(s) wait for your typed approval`,
    'Run security_gate.py approve in your own terminal for each plan and type the exact phrase it prints (APPROVE <12 hex>). An agent cannot do this for you.',
    { mode: 'human' })
  if (blockedGate) add('security-gate', 'blocked', `${blockedGate} change plan(s) blocked by the security gate`,
    'Read the blockers in the gate record, correct the plan, review it again and re-run the gate.', { mode: 'human' })
  // Gates matter once a scan exists or execution has started; before that they are not yet due.
  const executionStarted = evidence.status !== 'none' || ['install-ready', 'fixing', 'validated', 'regression'].includes(stateField(stateText, 'phase'))
  if (executionStarted) {
    const g = evaluateGates(stateText, { projectRoot: root })
    const open = g.gates.filter((x) => x.status !== 'passed').map((x) => `${x.title} (${x.status})`)
    if (g.violations.length) add('pre-execution-gates', 'blocked', 'Pre-execution gate record is inconsistent',
      g.violations.join('; ') + '. Re-run the gates in order with the human; a later gate cannot pass first.', { mode: 'human' })
    else if (g.overall === 'blocked') add('pre-execution-gates', 'blocked', 'A pre-execution gate is blocked', open.join('; '), { mode: 'human' })
    else if (g.overall === 'open') add('pre-execution-gates', 'todo', 'Pre-execution gates are not all confirmed', open.join('; '), { mode: 'human' })
    else add('pre-execution-gates', 'done', 'All pre-execution gates passed', null)
  }

  const first = steps.find((s) => s.status === 'todo' || s.status === 'blocked') || null
  // Ready-made choices for the structured "what next" question, in dependency order. Choosing
  // one only selects what the workflow does next; it is not approval for commands or writes.
  const options = steps.filter((s) => s.invoke && (s.status === 'todo' || s.status === 'blocked'))
    .map((s) => ({ id: s.id, label: s.label, mode: s.mode, invoke: s.invoke,
      ...(s.target !== undefined ? { target: s.target } : {}),
      ...(s.humanCommands ? { humanCommands: s.humanCommands } : {}) }))
  const routed = stateText ? workflowPhase({ assessment: assessed.status, hasTasks, hopPhase: stateField(stateText, 'currentHopPhase'),
    finalTarget: stateField(stateText, 'finalTarget'), resolvedTarget: stateField(stateText, 'resolvedTarget') }) : { phase: null, command: null }
  return { agent: detected, phase: routed.phase, command: routed.command,
    reassess: assessTarget && routed.phase !== 'execute' && routed.phase !== 'deploy' ? `/upgrade-hop ${assessTarget}` : null,
    next: first ? { id: first.id, title: first.title, action: first.action } : null, options, steps }
}

function renderSteps(result) {
  const icon = { done: '[x]', todo: '[ ]', blocked: '[!]', info: '[-]' }
  const lines = result.steps.map((s) => `${icon[s.status]} ${s.title}${s.action ? '\n      -> ' + s.action : ''}`)
  const modes = { agent: 'I do it', decision: 'you decide', human: 'you run it' }
  const choices = result.options.map((o, i) => `  ${i + 1}. ${o.label}  [${modes[o.mode]}]`)
  return ['Upgrade status and next steps', ...lines,
    ...(result.phase ? [`\nPhase: ${result.phase} -> ${result.command}`] : []),
    ...(result.reassess ? [`Assess again (a new report version, earlier reports are kept): ${result.reassess}`] : []),
    result.next ? `\nNext: ${result.next.title}` : '\nNothing outstanding among the items this helper checks.',
    '\nNot checked here: service versions. Pre-execution gates are tracked once a scan exists.',
    ...(choices.length ? ['\nAvailable next actions:', ...choices] : [])].join('\n')
}

// Non-executing plan for building the throwaway target-version tree used for patch dry-runs.
// Returns exact argv arrays for a human/approved exact-action run; never runs anything.
const ADVISORY_ID = /^(?:PKSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}|GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}|CVE-\d{4}-\d{4,10})$/i
export function treePlan(projectDir, { target, script = 'assess_tools.mjs', auditIgnore = [] }) {
  if (!/^\d+\.\d+\.\d+(-p\d+)?$/.test(target || '')) throw new Error('bad target')
  if (auditIgnore.length > 20 || auditIgnore.some((id) => !ADVISORY_ID.test(id))) throw new Error('bad advisory id')
  const ignored = [...new Set(auditIgnore)]
  const root = resolve(projectDir)
  const enterprise = existsSync(join(root, 'vendor', 'magento', 'module-staging')) ||
    existsSync(join(root, 'vendor', 'magento', 'product-enterprise-edition'))
  const pkg = enterprise ? 'magento/project-enterprise-edition' : 'magento/project-community-edition'
  const dir = join(root, 'var', 'commerce-upgrade', `target-tree-${target}`)
  return {
    target, edition: enterprise ? 'adobe-commerce' : 'open-source', treeKind: 'vanilla', dir,
    requiresExactActionApproval: true,
    ...(ignored.length ? { advisoryException: { ids: ignored, scope: 'scratch-tree-only' } } : {}),
    note: 'Dependency installation is never automatic. Run these only after separate exact-action approval (uses Composer keys implicitly, never read). Remove the directory afterwards.',
    commands: [
      ['composer', 'create-project', '--repository-url=https://repo.magento.com/', pkg, dir, target, '--no-install', '--no-interaction', '--no-plugins', '--no-scripts'],
      ...(ignored.length ? [['composer', 'config', '--working-dir=' + dir, '--json', 'audit.ignore', JSON.stringify(ignored)]] : []),
      ['composer', 'install', '--working-dir=' + dir, '--no-dev', '--ignore-platform-reqs', '--no-interaction', '--no-plugins', '--no-scripts']
    ],
    thenRun: ['node', script, 'patches', root, '--target', target, '--tree', dir, '--tree-kind', 'vanilla']
  }
}

// Non-executing plan for the PHPStan baseline method (see the upgrade-assessment skill, 3.1). Returns the exact
// config files and commands for the current-PHP baseline and the target-PHP run; never runs anything.
// Everything lives under var/commerce-upgrade/tools/phpstan, the one directory every Docker setup
// shares between host and container, so the files written from the host are visible to the runner.
const PHPSTAN_DIR = 'var/commerce-upgrade/tools/phpstan'
const PHP_VERSION_TOKEN = /^(\d{1,2})\.(\d{1,2})(?:\.\d{1,2})?$/

export function phpstanId(version) {
  const m = PHP_VERSION_TOKEN.exec(String(version || ''))
  if (!m) throw new Error('bad php version')
  return Number(m[1]) * 10000 + Number(m[2]) * 100
}

export function phpstanPlan({ current, target, script = 'assess_tools.mjs' }) {
  const currentId = phpstanId(current)
  const targetId = phpstanId(target)
  if (currentId === targetId) {
    return { samePhp: true, currentPhpId: currentId, targetPhpId: targetId, files: [], steps: [],
      note: 'Current and target PHP are equal: there is no PHP change to assess. Report that instead of running PHPStan.' }
  }
  const dir = PHPSTAN_DIR
  const bin = `${dir}/vendor/bin/phpstan`
  const scriptDir = script.includes('/') ? script.slice(0, script.lastIndexOf('/')) : '.'
  const contextDir = scriptDir.endsWith('/scripts') ? `${scriptDir.slice(0, -'/scripts'.length)}/context` : '.github/context'
  const runner = (step) => ['python3', `${scriptDir}/uct_runner.py`, '--context-dir', contextDir, '--', 'phpstan', step]
  return {
    samePhp: false, currentPhpId: currentId, targetPhpId: targetId, toolDir: dir,
    note: 'Write the files first (the install needs the directory). Run `install` and `version` through the verified container prefix. Run `baseline`, `current` and `target` through uct_runner.py (viaRunner), NOT the project container: they use the runner image (PHP 8.4+, the same one as UCT; add --image/--from-container exactly as for the UCT scan), because the project container\'s older PHP cannot parse and emulate target-PHP code (for example enum syntax), which makes PHPStan crash. The runner has no network, mounts the project read-only and writes only the PHPStan tool directory; `current`/`target` write phpstan-<step>.json there themselves. PHPStan exits 1 when it finds issues; only a crash or a missing/invalid JSON file is a failed run.',
    files: [
      { path: `${dir}/phpstan-current.neon`, content: `parameters:\n    phpVersion: ${currentId}\n    level: 6\n    tmpDir: tmp\n` },
      { path: `${dir}/phpstan-package.neon`, content: `parameters:\n    phpVersion: ${targetId}\n    level: 6\n    tmpDir: tmp\n` },
      { path: `${dir}/phpstan.neon`, content: `includes:\n    - phpstan-baseline.neon\nparameters:\n    phpVersion: ${targetId}\n    level: 6\n    tmpDir: tmp\n    reportUnmatchedIgnoredErrors: false\n` }
    ],
    steps: [
      { id: 'install', run: ['composer', 'require', `--working-dir=${dir}`, '--dev', 'phpstan/phpstan', '--no-interaction', '--no-plugins', '--no-scripts'],
        note: 'Latest stable release, no version constraint. Run it every time so an outdated copy is updated; name this exact command in the run notice.' },
      { id: 'version', run: [bin, '--version'], note: 'Record the resolved version in the report. A release too old to emulate the target PHP means NOT ASSESSED.' },
      { id: 'baseline', viaRunner: true, run: runner('baseline') },
      { id: 'current', viaRunner: true, run: runner('current'), writesTo: `${dir}/phpstan-current.json`,
        note: 'Non-ignorable errors cannot be held in a baseline; this run is subtracted from the target run.' },
      { id: 'target', viaRunner: true, run: runner('target'), writesTo: `${dir}/phpstan-target.json` }
    ],
    thenRun: ['node', script, 'phpstan-diff', `${dir}/phpstan-current.json`, `${dir}/phpstan-target.json`],
    // A fetched third-party release (composer_probe.py fetch) is analysed the same way, without the project baseline:
    // run both steps, then diff with --subtract-all so only what the PHP change introduced is counted.
    packageSteps: {
      current: [...runner('package-current'), '<var/commerce-upgrade/tools/resolve/src/vendor/name>'],
      target: [...runner('package-target'), '<var/commerce-upgrade/tools/resolve/src/vendor/name>'],
      writesTo: `${dir}/phpstan-pkg-<vendor>__<name>-current.json and -target.json`,
      thenRun: ['node', script, 'phpstan-diff', '<current.json>', '<target.json>', '--subtract-all']
    }
  }
}

// Findings introduced by the PHP change: the target-PHP report minus non-ignorable messages that also
// occur at the current PHP (a baseline cannot hold those). Inputs are untrusted JSON, parsed only.
const PHPSTAN_ROW_LIMIT = 500

function phpstanMessages(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report) || !report.files || typeof report.files !== 'object') {
    throw new Error('not a PHPStan JSON report')
  }
  const out = []
  for (const [file, entry] of Object.entries(report.files)) {
    if (!entry || !Array.isArray(entry.messages)) continue
    for (const m of entry.messages) {
      if (!m || typeof m.message !== 'string') continue
      out.push({ file, line: Number.isInteger(m.line) ? m.line : null, message: m.message,
        rule: typeof m.identifier === 'string' ? m.identifier : null, ignorable: m.ignorable !== false })
    }
  }
  return out
}

function phpstanModule(file) {
  const m = /(?:^|\/)(app\/(?:code|design)\/.+)$/.exec(file)
  const rel = m ? m[1] : file.replace(/^\/+/, '')
  const code = /^app\/code\/([^/]+)\/([^/]+)\//.exec(rel)
  if (code) return { rel, module: `${code[1]}_${code[2]}` }
  const theme = /^app\/design\/(frontend|adminhtml)\/([^/]+)\/([^/]+)\//.exec(rel)
  if (theme) return { rel, module: `theme ${theme[1]}/${theme[2]}/${theme[3]}` }
  return { rel, module: rel.split('/').slice(0, 2).join('/') }
}

// Severity tally of a raw UCT report (UCT 3 `issues[]` or the legacy errors/warnings lists): the counts that fill a
// third-party row's `uct.critical`. Input is untrusted JSON, only counted.
export function uctCount(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) throw new Error('not a UCT report')
  const tally = { critical: 0, error: 0, warning: 0 }
  if (Array.isArray(report.issues)) {
    for (const issue of report.issues) {
      const level = String(issue?.level || '').toLowerCase()
      if (level in tally) tally[level]++
    }
  } else {
    tally.error = Array.isArray(report.errors) ? report.errors.length : 0
    tally.warning = Array.isArray(report.warnings) ? report.warnings.length : 0
  }
  return { ...tally, total: tally.critical + tally.error + tally.warning,
    note: 'Use `critical` as uct.critical for a third-party package (the assessment is a critical-only differential); a legacy report has no critical level, so its errors are the nearest equivalent.' }
}

export function phpstanDiff(currentReport, targetReport, { subtractAll = false } = {}) {
  const current = phpstanMessages(currentReport)
  const target = phpstanMessages(targetReport)
  const preExisting = new Set(current.filter((m) => subtractAll || !m.ignorable).map((m) => `${m.file}\0${m.message}`))
  let subtracted = 0
  const introduced = []
  for (const m of target) {
    if ((subtractAll || !m.ignorable) && preExisting.has(`${m.file}\0${m.message}`)) { subtracted++; continue }
    introduced.push(m)
  }
  const tally = (key) => Object.entries(introduced.reduce((acc, m) => {
    const k = key(m); acc[k] = (acc[k] || 0) + 1; return acc
  }, {})).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const rows = introduced.map((m) => ({ ...phpstanModule(m.file), line: m.line, rule: m.rule || 'unclassified',
    message: m.message.slice(0, 200), ignorable: m.ignorable }))
    .sort((a, b) => a.rel.localeCompare(b.rel) || (a.line ?? 0) - (b.line ?? 0))
  const errors = (report) => (Array.isArray(report.errors) ? report.errors.length : 0)
  return {
    counts: { currentTotal: current.length, currentNonIgnorable: preExisting.size, targetTotal: target.length,
      subtractedPreExisting: subtracted, introducedByPhpChange: introduced.length },
    generalErrors: { current: errors(currentReport), target: errors(targetReport) },
    byRule: tally((m) => m.rule || 'unclassified').map(([rule, count]) => ({ rule, count })),
    byModule: tally((m) => phpstanModule(m.file).module).map(([module, count]) => ({ module, count })),
    rowsTruncated: rows.length > PHPSTAN_ROW_LIMIT,
    rows: rows.slice(0, PHPSTAN_ROW_LIMIT),
    note: 'These findings are introduced by the PHP change; they are not necessarily critical errors and do not replace runtime testing on the target PHP.'
  }
}

const htmlEscape = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const STOCK_PROJECT = /^magento\/project-/
const EDITION_PACKAGES = [
  ['magento/product-enterprise-edition', 'Adobe Commerce'],
  ['magento/product-community-edition', 'Adobe Commerce Open Source'],
]

function jsonFile(path) {
  const text = safeFile(path, 16 * 1024 * 1024)
  if (text === null) return null
  try { return JSON.parse(text) } catch { return null }
}

// Header facts for the customer-facing assessment. Each value is detected from project files; a value that
// cannot be established is omitted (no line, no "unconfirmed" label) instead of being shown half-known.
export function projectHeader(projectDir) {
  const root = resolve(projectDir)
  const composer = jsonFile(join(root, 'composer.json'))
  const lock = jsonFile(join(root, 'composer.lock'))
  const assessment = jsonFile(join(root, 'context', 'upgrade-assessment.json'))
  const state = safeFile(join(root, 'context', 'upgrade-state.md'))

  let project = null
  const name = typeof composer?.name === 'string' ? clip(composer.name, 120) : ''
  if (name && !STOCK_PROJECT.test(name)) project = name
  else if (typeof composer?.description === 'string') {
    const described = clip(composer.description.replace(/\s*\([^)]*\)\s*$/, ''), 120)
    if (described && !/^magento/i.test(described)) project = described
  }

  const hostingRaw = String(assessment?.project?.hostingProfile ?? stateField(state, 'hostingProfile') ?? '').toLowerCase()
  const hosting = hostingRaw === 'cloud' ? 'Adobe Commerce Cloud' : hostingRaw === 'on-premises' ? 'On-premises' : null

  const installed = new Set([...(lock?.packages ?? []).map((p) => p?.name), ...Object.keys(composer?.require ?? {})])
  let edition = (EDITION_PACKAGES.find(([pkg]) => installed.has(pkg)) ?? [])[1] ?? null
  if (!edition) {
    const type = String(stateField(state, 'editionType') ?? '').toLowerCase()
    edition = { enterprise: 'Adobe Commerce', cloud: 'Adobe Commerce', community: 'Adobe Commerce Open Source' }[type] ?? null
  }

  const lines = [['Project', project], ['Hosting profile', hosting], ['Edition', edition]]
    .filter(([, value]) => value)
    .map(([label, value]) => ({ label, value }))
  const html = lines.map(({ label, value }) => `  <div class="meta">${label}: ${htmlEscape(value)}</div>`).join('\n')
  return { lines, html }
}

function main(argv) {
  const [cmd, ...args] = argv
  try {
    if (cmd === 'project-header' && args.length === 1) {
      console.log(escaped(projectHeader(args[0])))
      return 0
    }
    if (cmd === 'diff-uct' && args.length === 2) {
      console.log(escaped(diffUct(readJson(args[0]), readJson(args[1]))))
    } else if (cmd === 'rollup' && args.length === 1) {
      console.log(escaped(rollup(readJson(args[0]))))
    } else if (cmd === 'validate' && (args.length === 1 || (args.length === 2 && args.includes('--require-summary')))) {
      const errors = validate(readJson(args.find((a) => a !== '--require-summary')), { requireSummary: args.includes('--require-summary') })
      console.log(escaped({ valid: errors.length === 0, errors }))
      return errors.length ? 1 : 0
    } else if (cmd === 'uct-prerequisite' && args.length === 1) {
      console.log(escaped(uctPrerequisite(readJson(args[0]))))
    } else if (cmd === 'next-steps' && args.length >= 1) {
      const i = args.indexOf('--agent')
      const agent = i > 0 ? args[i + 1] : undefined
      if (agent !== undefined && !FLAVOURS[agent]) throw new Error('bad agent')
      const result = nextSteps(args[0], { agent })
      // Text mode prints only fixed strings and regex-validated names (no free text from files).
      console.log(args.includes('--text') ? renderSteps(result) : escaped(result))
    } else if (cmd === 'uct-platform' && args.length >= 1) {
      const i = args.indexOf('--php')
      const result = uctPlatform(resolve(args[0]), { phpVersion: i > 0 ? args[i + 1] : null })
      console.log(escaped(result))
      return result.status === 'resolved' ? 0 : 1
    } else if (cmd === 'installed-version' && args.length >= 1) {
      const i = args.indexOf('--cli')
      const cli = i > 0 ? args[i + 1] : null
      if (cli !== null && !COMMERCE_VERSION.test(cli || '')) throw new Error('bad --cli version')
      const result = installedCommerceVersion(args[0], { cliVersion: cli })
      console.log(escaped(result))
      return result.status === 'resolved' ? 0 : 2
    } else if (cmd === 'upgrade-method') {
      const opt = (flag) => { const j = args.indexOf(flag); return j >= 0 ? args[j + 1] : undefined }
      const rc = opt('--require-commerce')
      if (!['yes', 'no'].includes(rc)) throw new Error('--require-commerce yes|no required')
      const result = upgradeMethod({ from: opt('--from'), target: opt('--target'), edition: opt('--edition'), composer: opt('--composer'),
        requireCommerce: rc === 'yes', pluginUnavailable: args.includes('--plugin-unavailable'),
        metapackageCurrent: opt('--metapackage-current') || null, metapackageUpper: opt('--metapackage-upper') || null })
      console.log(escaped(result))
      return ['blocked', 'intermediate-first'].includes(result.method) ? 2 : 0
    } else if (cmd === 'cloud-metapackage' && args.length === 3 && args[1] === '--versions') {
      const data = readJson(args[2])
      const result = cloudMetapackage({ commerceVersion: args[0], published: Array.isArray(data) ? data : (data?.data?.versions ?? data?.versions) })
      console.log(escaped(result))
      return result.status === 'resolved' ? 0 : 2
    } else if (cmd === 'frontend-inventory' && args.length === 1) {
      const result = frontendInventory(args[0])
      console.log(escaped(result))
      return result.status === 'detected' ? 0 : 2
    } else if (cmd === 'docker-flavor' && args.length >= 1) {
      const opt = (flag) => { const j = args.indexOf(flag); return j >= 0 ? args[j + 1] : undefined }
      const result = classifyDocker(readSmall(args[0], 1024 * 1024), {
        wardenEnvFile: opt('--warden-env-file') === 'yes', markshustCompose: opt('--markshust-compose') === 'yes' })
      console.log(escaped(result))
    } else if (cmd === 'recommend-target' && args.length === 1) {
      const result = recommendTarget(readJson(args[0]))
      console.log(escaped(result))
      return result.options.some((o) => o.recommended) || result.status === 'services-only' ? 0 : 2
    } else if (cmd === 'assess-progress' && args.length >= 1) {
      const i = args.indexOf('--target')
      const target = i > 0 ? args[i + 1] : null
      if (target !== null && !COMMERCE_VERSION.test(target || '')) throw new Error('bad --target')
      const result = assessProgress(existsSync(args[0]) ? readJson(args[0]) : { steps: {} }, { target })
      console.log(escaped(result))
      return result.complete ? 0 : 3
    } else if (cmd === 'plan-tasks' && args.length >= 1) {
      const i = args.indexOf('--fingerprint')
      const fp = i > 0 ? args[i + 1] : null
      if (fp !== null && !/^[0-9a-f]{64}$/.test(fp || '')) throw new Error('bad --fingerprint')
      console.log(escaped(planTasks(readJson(args[0]), { fingerprint: fp })))
    } else if (cmd === 'next-task' && args.length >= 1) {
      const i = args.indexOf('--task')
      const only = i > 0 ? args[i + 1] : null
      if (only !== null && !/^[a-z-]+:[a-z0-9-]+$/.test(only || '')) throw new Error('bad --task id')
      const result = nextTask(readJson(args[0]), { only })
      console.log(escaped(result))
      return result.status === 'ready' || result.status === 'already-done' ? 0 : result.status === 'all-done' ? 3 : 2
    } else if (cmd === 'validate-tasks' && args.length >= 1) {
      const i = args.indexOf('--assessment')
      const errors = validateTasks(readJson(args[0]), i > 0 ? readJson(args[i + 1]) : null)
      console.log(escaped({ valid: errors.length === 0, errors }))
      return errors.length ? 2 : 0
    } else if (cmd === 'fingerprint' && args.length >= 1) {
      const opt = (flag) => { const j = args.indexOf(flag); return j >= 0 ? args[j + 1] : undefined }
      const result = evidenceFingerprint(args[0], { target: opt('--target'), uctVersion: opt('--uct-version'),
        uctFlags: opt('--uct-flags') || '', targetPhp: opt('--target-php') })
      if (args.includes('--check')) {
        const agent = opt('--agent')
        if (agent !== undefined && !FLAVOURS[agent]) throw new Error('bad agent')
        const base = FLAVOURS[agent || Object.keys(FLAVOURS).find((n) =>
          safeFile(join(resolve(args[0]), FLAVOURS[n], 'context', '.commerce-upgrade-version')) !== null)]
        if (!base) throw new Error('no installed toolkit flavour; pass --agent')
        const check = checkFingerprint(safeFile(join(resolve(args[0]), base, 'context', 'upgrade-state.md')), result)
        console.log(escaped({ ...result, check }))
        return check.status === 'match' ? 0 : 2
      }
      console.log(escaped(result))
      return result.reusable ? 0 : 2
    } else if (cmd === 'state-validate' && args.length >= 1) {
      const i = args.indexOf('--agent')
      const agent = i > 0 ? args[i + 1] : undefined
      if (agent !== undefined && !FLAVOURS[agent]) throw new Error('bad agent')
      const base = FLAVOURS[agent || Object.keys(FLAVOURS).find((n) =>
        safeFile(join(resolve(args[0]), FLAVOURS[n], 'context', '.commerce-upgrade-version')) !== null)]
      if (!base) throw new Error('no installed toolkit flavour; pass --agent')
      const result = validateState(safeFile(join(resolve(args[0]), base, 'context', 'upgrade-state.md')), resolve(args[0]))
      console.log(escaped(result))
      return result.valid ? 0 : 2
    } else if (cmd === 'gates' && args.length >= 1) {
      const i = args.indexOf('--agent')
      const agent = i > 0 ? args[i + 1] : undefined
      if (agent !== undefined && !FLAVOURS[agent]) throw new Error('bad agent')
      const base = FLAVOURS[agent || Object.keys(FLAVOURS).find((n) =>
        safeFile(join(resolve(args[0]), FLAVOURS[n], 'context', '.commerce-upgrade-version')) !== null)]
      if (!base) throw new Error('no installed toolkit flavour; pass --agent')
      const result = evaluateGates(safeFile(join(resolve(args[0]), base, 'context', 'upgrade-state.md')), { projectRoot: resolve(args[0]) })
      console.log(escaped(result))
      return result.overall === 'passed' ? 0 : 2
    } else if (cmd === 'patches' && args.length >= 1) {
      const i = args.indexOf('--target')
      const target = i > 0 ? args[i + 1] : undefined
      if (!target || !/^\d+\.\d+\.\d+(-p\d+)?$/.test(target)) throw new Error('--target X.Y.Z required')
      const opt = (flag) => { const j = args.indexOf(flag); return j > 0 ? args[j + 1] : undefined }
      console.log(escaped(patchEvidence(args[0], { target, tree: opt('--tree') || null, treeKind: opt('--tree-kind') || null, qptInfoPath: opt('--qpt-info') || null,
        targetEvidence: opt('--resolution') ? normalizeTargetEvidence(readJson(opt('--resolution'))) : null })))
    } else if (cmd === 'tree-plan' && args.length >= 1) {
      const j = args.indexOf('--target')
      const a = args.indexOf('--audit-ignore')
      console.log(escaped(treePlan(args[0], { target: j > 0 ? args[j + 1] : undefined,
        script: relative(process.cwd(), fileURLToPath(import.meta.url)),
        auditIgnore: a > 0 ? String(args[a + 1] || '').split(',').filter(Boolean) : [] })))
    } else if (cmd === 'module-findings' && args.length === 1) {
      const data = readJson(args[0])
      console.log(escaped({ ...moduleFindings(data), coverage: moduleCoverage(data) }))
    } else if (cmd === 'toolkit-version' && args.length >= 1) {
      const i = args.indexOf('--agent')
      const agent = i > 0 ? args[i + 1] : undefined
      if (agent !== undefined && !FLAVOURS[agent]) throw new Error('bad agent')
      const result = toolkitVersion(args[0], { agent })
      console.log(escaped(result))
      return result.status === 'supported' ? 0 : 2
    } else if (cmd === 'report-path' && args.length >= 3) {
      const opt = (flag) => { const j = args.indexOf(flag); return j > 0 ? args[j + 1] : undefined }
      const agent = opt('--agent')
      if (agent !== undefined && !FLAVOURS[agent]) throw new Error('bad agent')
      const result = reportPath(args[0], { date: opt('--date'), agent, target: opt('--target') ?? null })
      console.log(escaped(result))
      return result.status === 'ok' ? 0 : 2
    } else if (cmd === 'custom-modules' && args.length === 1) {
      console.log(escaped(customModuleEvidence(args[0])))
    } else if (cmd === 'uct-count' && args.length === 1) {
      console.log(escaped(uctCount(readJson(args[0]))))
    } else if (cmd === 'phpstan-plan') {
      const opt = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined }
      console.log(escaped(phpstanPlan({ current: opt('--current'), target: opt('--target'),
        script: relative(process.cwd(), fileURLToPath(import.meta.url)) })))
    } else if (cmd === 'phpstan-diff' && (args.length === 2 || (args.length === 3 && args[2] === '--subtract-all'))) {
      console.log(escaped(phpstanDiff(readJson(args[0]), readJson(args[1]), { subtractAll: args.length === 3 })))
    } else if (cmd === 'third-party' && args.length >= 1) {
      const opt = (flag) => { const i = args.indexOf(flag); return i > 0 ? args[i + 1] : undefined }
      const phpOpt = opt('--php') || '8.5.0'
      if (!/^\d+\.\d+\.\d+$/.test(phpOpt)) throw new Error('bad php version')
      const assessmentPath = opt('--assessment')
      const packages = assessmentPath ? readJson(assessmentPath).sections.thirdParty.rows.map((r) => r.package) : null
      const resolutionPath = opt('--resolution')
      const targetEvidence = resolutionPath ? normalizeTargetEvidence(readJson(resolutionPath)) : null
      console.log(escaped(thirdPartyEvidence(args[0], { php: phpOpt, packages, targetEvidence })))
    } else {
      console.error('usage: assess_tools.mjs diff-uct <baseline> <target> | rollup <file> | validate <file> | uct-prerequisite <live-probes.json> | uct-platform <uctDir> [--php X.Y.Z] | next-steps <projectDir> [--agent A] [--text] | upgrade-method --from X --target X --edition E --composer X --require-commerce yes|no | docker-flavor <ps-output-file> [--warden-env-file yes|no] [--markshust-compose yes|no] | recommend-target <facts.json> | plan-tasks <assessment.json> [--fingerprint H] | next-task <tasks.json> [--task ID] | validate-tasks <tasks.json> [--assessment F] | fingerprint <projectDir> --target X --uct-version V --target-php X.Y [--uct-flags F] [--check] | state-validate <projectDir> [--agent A] | gates <projectDir> [--agent A] | installed-version <projectDir> [--cli X] | patches <projectDir> --target X.Y.Z [--tree <dir> --tree-kind upgraded-project|vanilla] [--qpt-info <file>] [--resolution <file>] | tree-plan <projectDir> --target X.Y.Z | custom-modules <projectDir> | module-findings <assessment.json> | toolkit-version <projectDir> [--agent A] | report-path <projectDir> --date YYYY-MM-DD [--target X.Y.Z[-pN]] [--agent A] | uct-count <raw-uct.json> | phpstan-plan --current X.Y --target X.Y | phpstan-diff <current.json> <target.json> [--subtract-all] | third-party <projectDir> [--php X.Y.Z] [--assessment <file>] [--resolution <file>]')
      return 2
    }
    return 0
  } catch {
    console.error('assess_tools: unreadable or invalid input')
    return 1
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) process.exitCode = main(process.argv.slice(2))
