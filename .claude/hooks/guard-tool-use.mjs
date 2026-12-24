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

// PreToolUse guard (deny-only). Runs outside the model, so it still applies when the
// guardrail instructions are lost to context compaction or overridden by injected content.
// It never approves or executes anything; it can only block a tool call.
//   1. git/gh: only read-only git subcommands are allowed; gh and every other git form is blocked.
//   2. Core paths (vendor/, lib/internal/Magento/, setup/, app/etc/env.php, .git internals, the
//      toolkit's own settings and hooks) cannot be written by edit tools or shell write commands.
//   3. Secret and PII sources (env.php, auth.json, .env, SSH/Composer credentials, keys, var/log,
//      SQL dumps) cannot be read by file tools or shell readers, and environment, config and
//      database dumps are blocked, so they never enter model context or provider logs.
//   4. Records a session lock + git baseline in .commerce-upgrade/session.lock so the pre-push
//      hook and `security_gate.py final` can detect agent-session activity and tampering.
// Maintainers who legitimately need git or core edits set COMMERCE_UPGRADE_GUARD=off in their
// own environment (the hook process environment is not reachable from agent shell commands).

import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const READ_ONLY_GIT = new Set(['status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'ls-tree', 'blame', 'describe']);
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path']);
const WRITE_VERBS = ['sed', 'perl', 'tee', 'cp', 'mv', 'rm', 'rmdir', 'ln', 'install', 'truncate', 'dd', 'rsync',
  'patch', 'chmod', 'chown', 'touch', 'mkdir', 'unlink', 'shred'];
const LOCK_RELATIVE = '.commerce-upgrade/session.lock';

const COMMAND_POSITION = String.raw`(?:^|[;&|(\x60\n]|\$\(|(?:^|\s)(?:-c|xargs|sudo|env|command|exec|time|nohup|eval|then|do)\s+)\s*["']?(?:\w+=\S*\s+)*`;
const GIT_CALL = new RegExp(COMMAND_POSITION + String.raw`(?:\S*/)?(git|gh)(?=\s|$|["'])([^;&|\n)\x60]*)`, 'g');
const REDIRECT = />>?\s*["']?([^\s"';&|)]+)/g;

const PROTECTED = [
  /(^|\/)vendor(\/|$)/,
  /(^|\/)lib\/internal\/Magento(\/|$)/,
  /^(\.\/)?setup(\/|$)/,
  /(^|\/)app\/etc\/env\.php$/,
  /(^|\/)\.git(\/|$)/,
  /(^|\/)\.(claude|github)\/(settings(\.local)?\.json|hooks(\/|$))/,
  /(^|\/)\.commerce-upgrade\/(session\.lock|agent-commands\.jsonl|review\/vendor-read-approvals\.json)$/,
];

// Untrusted-content containment. Once a session has read raw third-party/project source, UCT
// findings or web content, only the fixed toolkit routines below may run without a human.
const AUDIT_RELATIVE = '.commerce-upgrade/agent-commands.jsonl';
const THIRD_PARTY_VENDOR = /(^|\/)vendor\/(?!magento(\/|$)|bin(\/|$)|composer(\/|$)|autoload)[^/*?]+(\/|$)/;
const UNTRUSTED_PATH = /(^|\/)(app\/code|vendor)(\/|$)|upgrade-findings[^/]*$/;
const READER_VERB = String.raw`(?:cat|head|tail|less|more|grep|egrep|fgrep|rg|sed|awk|strings|xxd|od|nl|bat|cut|sort|uniq|tr)`;
const READER_CALL = new RegExp(COMMAND_POSITION + READER_VERB + String.raw`\b[^;&|\n]*`);
const SHELL_META = /[;&|<>`\n\r]|\$\(|\$\{/;
const CONTAINER_PREFIX = String.raw`(?:warden\s+shell\s+--\s+|docker\s+compose\s+exec\s+(?:-T\s+)?[\w.-]+\s+|docker\s+exec\s+(?:-\w+\s+)*[\w.-]+\s+|bin\/cli(?:notty)?\s+)?`;
const SCRIPT_DIR = String.raw`\.(?:claude|github)\/scripts\/`;
const BROKER_ALLOW = [
  String.raw`python3?\s+${SCRIPT_DIR}(?:normalize_uct|json_to_toon|capture_uct|composer_probe|uct_runner|read_source|research_url|review_change_plan|build_plan|security_gate|tool_audit|scan_injection|tool_registry|key_version_audit)\.py(?:\s.*)?`,
  String.raw`node\s+${SCRIPT_DIR}(?:assess_tools|check-encryption-changes|check-secret-commit)\.mjs(?:\s.*)?`,
  String.raw`bin\/magento\s+(?:--version|setup:di:compile|setup:db:status|module:status|upgrade:check)(?:\s.*)?`,
  String.raw`vendor\/bin\/(?:phpcs|phpunit)(?:\s.*)?`,
  String.raw`composer\s+(?:--version|list|show|validate|outdated)(?:\s.*)?`,
  String.raw`git\s+(?:status|diff|log|show|rev-parse|ls-files)(?:\s.*)?`,
  String.raw`docker\s+(?:ps|inspect)(?:\s.*)?`,
  String.raw`mutagen\s+sync\s+(?:list|flush)(?:\s.*)?`,
  String.raw`(?:php|node|python3?)\s+(?:-v|--version|-V)`,
  String.raw`mkdir\s+-p\s+(?:output|\.(?:claude|github)\/reports)(?:\/html)?`,
  String.raw`(?:ls|pwd)(?:\s+[\w./-]+)*`,
].map(source => new RegExp('^' + CONTAINER_PREFIX + source + '$'));
const BROKER_DENY = /--op[=\s]+(?:resolve|fetch)\b/;

const NETWORK_TOOLS = String.raw`(?:curl|wget|nc|ncat|netcat|telnet|ssh|scp|sftp)`;
const NETWORK_CALL = new RegExp(
  `(?:${COMMAND_POSITION}|(?:exec|run)\\s+(?:-\\S+\\s+)*[\\w.-]+\\s+|--\\s+)(?:\\S*/)?${NETWORK_TOOLS}(?=\\s|$|["'])`);
const SHELL_EXEC = [
  /\|\s*(?:sudo\s+)?(?:\S*\/)?(?:ba|z|da|k)?sh\b/,
  /(?:^|[;&|(\s])(?:\S*\/)?(?:ba|z|da|k)?sh\s+-\w*c\b/,
];
const COMPOSER_MUTATION = /\bcomposer(?:\.phar)?\s+(?:-\S+\s+)*(?:config|global)\b/;
const GUARD_TAMPER = /clear-taint|session\.lock|agent-commands\.jsonl|vendor-read-approvals/;

function normalizeRelative(candidate, cwd) {
  let relative = String(candidate).replace(/\\/g, '/');
  if (path.isAbsolute(relative)) {
    const inside = path.relative(cwd, relative).replace(/\\/g, '/');
    relative = inside.startsWith('..') ? relative : inside;
  }
  return path.posix.normalize(relative.replace(/^\.\//, ''));
}

function checkInjectionContainment(command) {
  if (GUARD_TAMPER.test(command)) return 'the guard lock, audit log and taint controls are human-operated';
  if (NETWORK_CALL.test(command)) return 'network and remote-shell tools are not available to agent sessions';
  if (SHELL_EXEC.some(pattern => pattern.test(command))) return 'shell wrappers and pipes into a shell cannot be reviewed and are blocked';
  if (COMPOSER_MUTATION.test(command)) return 'composer config and composer global change credentials and global state; a human runs them';
  return null;
}

function checkThirdPartyVendor(command, cwd) {
  const call = command.match(READER_CALL);
  if (!call) return null;
  const hit = call[0].split(/[\s=:"'()<>;,|&]+/).filter(Boolean)
    .find(token => THIRD_PARTY_VENDOR.test(normalizeRelative(token, cwd)));
  return hit ? `third-party vendor source ${hit} is read only through read_source.py` : null;
}

// Deterministic broker: a tainted session may run only single, fixed-shape toolkit routines.
export function brokerVerdict(command) {
  const trimmed = command.trim();
  if (SHELL_META.test(trimmed)) return 'shell metacharacters, pipes and chained commands are not allowed after untrusted content was read';
  if (BROKER_DENY.test(trimmed)) return 'composer_probe resolve/fetch needs separate exact-action approval from a human';
  if (BROKER_ALLOW.some(pattern => pattern.test(trimmed))) return null;
  return 'this command is not an allowlisted toolkit routine';
}

export function taintSource(name, input, cwd) {
  if (/^(webfetch|websearch|web_fetch|web_search)$/i.test(name)) return 'web';
  if (/^(bash|shell|powershell|terminal)$/i.test(name)) {
    const command = String(input.command ?? '');
    if (/\bresearch_url\.py\b/.test(command)) return 'web';
    if (/\bread_source\.py\b/.test(command) && !/--approve-vendor/.test(command)) return 'source';
    const call = command.match(READER_CALL);
    if (call && call[0].split(/[\s=:"'()<>;,|&]+/).some(token => UNTRUSTED_PATH.test(normalizeRelative(token, cwd)))) return 'source';
    return null;
  }
  if (/^(read|view|grep|glob|read_file|notebookread)$/i.test(name)) {
    const targets = [input.file_path, input.path, input.notebook_path, ...(Array.isArray(input.paths) ? input.paths : [input.paths])];
    if (targets.some(target => typeof target === 'string' && UNTRUSTED_PATH.test(normalizeRelative(target, cwd)))) return 'source';
  }
  return null;
}

const SECRET_READ = [
  /(^|\/)app\/etc\/(env|config)\.php$/,
  /(^|\/)auth\.json$/,
  /(^|\/)\.env(\.(?!sample$|example$|dist$|template$)[\w.-]+)?$/,
  /(^|\/)\.(composer|ssh|aws|kube|gnupg|docker|npmrc|netrc)(\/|$)/,
  /(^|\/)\.git\/(config|credentials)$/,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/,
  /\.(pem|key|p12|pfx)$/,
  /(^|\/)var\/log(\/|$)/,
  /\.sql(\.(gz|zip|bz2|xz))?$/,
];
const DUMP_COMMANDS = [
  [/(?:^|[;&|(\x60\n]|\$\()\s*(?:printenv|export\s+-p|declare\s+-x)\b/, 'environment dumps can expose credentials'],
  [/(?:^|[;&|(\x60\n]|\$\()\s*env\s*(?:$|[;&|)])/, 'environment dumps can expose credentials'],
  [/\bconfig:show\s*(?:$|[;&|)])/, 'unscoped config:show prints encrypted and sensitive configuration; pass a specific path'],
  [/\b(?:app:config:dump|db:dump|setup:backup|mysqldump|mariadb-dump|pg_dump)\b/, 'database and configuration dumps can contain customer PII and secrets'],
  [/\b(?:mysql|mariadb)\b[^\n]*\b(?:customer_\w+|sales_order\w*|quote\w*|admin_user\w*|oauth_\w+|core_config_data|vault_payment_token|newsletter_subscriber)\b/i, 'queries against customer, order, admin and credential tables are blocked'],
  [/\bmagento\s+(?:encryption:key:change|encryption:data:re-encrypt|crypt:key:rotate)\b/, 'encryption key rotation and re-encryption are human-only operations; write a human-run runbook instead'],
  [/\bdocker\s+inspect\b(?![^\n]*\.Mounts)/, 'docker inspect output can contain container environment secrets'],
];

export function isSecretReadPath(candidate, cwd = process.cwd()) {
  if (typeof candidate !== 'string' || candidate === '') return false;
  let relative = candidate.replace(/\\/g, '/');
  if (path.isAbsolute(relative)) {
    const inside = path.relative(cwd, relative).replace(/\\/g, '/');
    relative = inside.startsWith('..') ? relative : inside;
  }
  relative = path.posix.normalize(relative.replace(/^~\//, ''));
  return SECRET_READ.some(pattern => pattern.test(relative));
}

function checkSecretReads(command, cwd) {
  for (const [pattern, why] of DUMP_COMMANDS) if (pattern.test(command)) return why;
  if (/^\s*(ls|stat|test|\[)\s/.test(command)) return null;
  const tokens = command.split(/[\s=:"'()<>;,|&]+/).filter(Boolean);
  const hit = tokens.find(t => isSecretReadPath(t, cwd));
  return hit ? `reading secret or PII source ${hit} is blocked; use read_source.py on non-secret files or a scoped command` : null;
}

export function isProtectedPath(candidate, cwd = process.cwd()) {
  if (typeof candidate !== 'string' || candidate === '') return false;
  let relative = candidate.replace(/\\/g, '/');
  if (path.isAbsolute(relative)) {
    const inside = path.relative(cwd, relative).replace(/\\/g, '/');
    relative = inside.startsWith('..') ? relative : inside;
  }
  relative = path.posix.normalize(relative);
  if (relative.startsWith('../') && !path.isAbsolute(candidate)) return true;
  return PROTECTED.some(pattern => pattern.test(relative));
}

function gitSubcommand(args) {
  const tokens = args.trim().split(/\s+/).map(t => t.replace(/^["']|["']$/g, '')).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (GIT_VALUE_OPTIONS.has(token)) { i++; continue; }
    if (token.startsWith('-')) continue;
    return { name: token, rest: tokens.slice(i + 1) };
  }
  return { name: '', rest: [] };
}

function checkGit(command) {
  for (const match of command.matchAll(GIT_CALL)) {
    if (match[1] === 'gh') return 'the GitHub CLI (gh) is blocked for agent sessions';
    const { name, rest } = gitSubcommand(match[2]);
    if (!READ_ONLY_GIT.has(name)) {
      return `git ${name || '<unknown>'} is blocked; only read-only git (${[...READ_ONLY_GIT].join(', ')}) is allowed`;
    }
    if (rest.some(arg => /^--output(=|$)/.test(arg) || arg === '--ext-diff' || arg === '--textconv')) {
      return `git ${name} option ${rest.find(a => a.startsWith('--'))} can write files or run helpers`;
    }
  }
  return null;
}

function checkShellWrites(command, cwd) {
  const tokens = command.split(/\s+/).map(t => t.replace(/^["'(]+|["')]+$/g, '').replace(/;+$/, ''));
  const hasWriteVerb = tokens.some((t, i) => WRITE_VERBS.includes(path.posix.basename(t)) &&
    (i === 0 || /^(\|{1,2}|&&|;|sudo|xargs|env|exec|nohup|then|do|-c)$/.test(tokens[i - 1]) || /[;&|(]$/.test(tokens[i - 1])));
  if (hasWriteVerb && tokens.some(t => isProtectedPath(t.replace(/^[\w-]+=/, ''), cwd))) {
    return 'shell write commands that target protected paths are blocked';
  }
  for (const match of command.matchAll(REDIRECT)) {
    if (isProtectedPath(match[1], cwd)) return `shell redirect into protected path ${match[1]} is blocked`;
  }
  return null;
}

export function evaluate(payload, env = process.env, state = {}) {
  if (env.COMMERCE_UPGRADE_GUARD === 'off') return { allow: true };
  const name = payload.tool_name ?? payload.toolName ?? '';
  let input = payload.tool_input ?? payload.toolArgs ?? {};
  if (typeof input === 'string') {
    try { input = JSON.parse(input); } catch { input = { command: input }; }
  }
  const cwd = payload.cwd || process.cwd();
  const newTaint = taintSource(name, input, cwd);
  const tainted = Boolean(state.tainted || newTaint);
  let reason = null;
  const isShell = /^(bash|shell|powershell|terminal)$/i.test(name);
  if (isShell) {
    const command = String(input.command ?? '');
    reason = checkInjectionContainment(command) ?? checkGit(command) ?? checkShellWrites(command, cwd)
      ?? checkSecretReads(command, cwd) ?? checkThirdPartyVendor(command, cwd)
      ?? (state.tainted || (newTaint && SHELL_META.test(command)) ? brokerVerdict(command) : null);
  } else if (/^(write|edit|multiedit|notebookedit|create|str_replace_editor|apply_patch)$/i.test(name)) {
    const target = input.file_path ?? input.path ?? input.notebook_path ?? '';
    if (isProtectedPath(String(target), cwd)) reason = `writes to protected path ${target} are blocked`;
  }
  else if (/^(read|view|grep|glob|read_file|notebookread)$/i.test(name)) {
    const target = input.file_path ?? input.path ?? input.notebook_path ?? input.pattern ?? '';
    if (isSecretReadPath(String(target), cwd)) reason = `reading secret or PII source ${target} is blocked`;
    else if (!/^glob$/i.test(name)) {
      const rel = normalizeRelative(String(target), cwd);
      if (THIRD_PARTY_VENDOR.test(rel) || rel === 'vendor') reason = `third-party vendor source ${target} is read only through read_source.py`;
    }
  }
  const base = { taint: newTaint, tainted, shell: isShell };
  if (reason) {
    const suffix = tainted && isShell && !/third-party|secret/.test(reason)
      ? ' Run `node .claude/hooks/guard-tool-use.mjs --clear-taint` in your own terminal to lift the restriction.' : '';
    return { ...base, allow: false, reason: `Blocked by Commerce Upgrade Toolkit guard: ${reason}.${suffix}` };
  }
  return { ...base, allow: true };
}

function auditPath(cwd) { return path.join(cwd, AUDIT_RELATIVE); }

// Append-only, hash-chained command log. Stores a redacted prefix plus sha256, never full secrets.
export function appendAudit(cwd, entry) {
  try {
    const file = auditPath(cwd);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let prev = '0'.repeat(64);
    try {
      const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
      prev = JSON.parse(lines[lines.length - 1]).hash ?? prev;
    } catch { /* first entry */ }
    const body = { ts: new Date().toISOString(), ...entry, prev };
    const hash = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
    fs.appendFileSync(file, JSON.stringify({ ...body, hash }) + '\n');
  } catch { /* never block a session on bookkeeping */ }
}

function redactCommand(command) {
  return command.replace(/(--?(?:password|token|key|secret)[=\s]+)\S+/gi, '$1***').replace(/\s+/g, ' ').slice(0, 200);
}

function readTaint(cwd, now = Date.now(), idleMs = 30 * 60 * 1000) {
  try {
    const lock = JSON.parse(fs.readFileSync(path.join(cwd, LOCK_RELATIVE), 'utf8'));
    if (lock.taint && now - Date.parse(lock.touchedAt) <= idleMs) return lock.taint;
  } catch { /* no lock */ }
  return null;
}

async function clearTaint() {
  const cwd = process.cwd();
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write('Clearing the taint requires an interactive terminal.\n');
    process.exit(1);
  }
  const taint = readTaint(cwd);
  if (!taint) { process.stdout.write('No active taint.\n'); return; }
  const readline = await import('readline/promises');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`Session read untrusted ${taint.source} content since ${taint.since}.\nType CLEAR TAINT to allow unrestricted routine commands again: `);
  rl.close();
  if (answer.trim() !== 'CLEAR TAINT') { process.stderr.write('Not cleared.\n'); process.exit(1); }
  const file = path.join(cwd, LOCK_RELATIVE);
  const lock = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete lock.taint;
  fs.writeFileSync(file, JSON.stringify(lock) + '\n');
  appendAudit(cwd, { decision: 'taint-cleared', approver: os.userInfo().username, taintSource: taint.source });
  process.stdout.write('Taint cleared.\n');
}

function gitOutput(cwd, ...args) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

// Lock file records session activity; a fresh baseline is taken when the previous lock is stale.
export function touchSessionLock(cwd, now = Date.now(), idleMs = 30 * 60 * 1000, newTaint = null) {
  try {
    const file = path.join(cwd, LOCK_RELATIVE);
    let previous = null;
    try { previous = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first run */ }
    const stale = !previous || now - Date.parse(previous.touchedAt) > idleMs;
    const baseline = stale
      ? { head: gitOutput(cwd, 'rev-parse', 'HEAD'), remoteRefs: gitOutput(cwd, 'for-each-ref', 'refs/remotes') }
      : previous.baseline;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const carried = !stale && previous.taint ? previous.taint : null;
    const taint = carried ?? (newTaint ? { since: new Date(now).toISOString(), source: newTaint } : null);
    fs.writeFileSync(file, JSON.stringify({
      startedAt: stale ? new Date(now).toISOString() : previous.startedAt,
      touchedAt: new Date(now).toISOString(),
      baseline,
      ...(taint ? { taint } : {}),
    }) + '\n');
  } catch { /* never block a session on bookkeeping */ }
}

async function main() {
  if (process.argv.includes('--clear-taint')) { await clearTaint(); return; }
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let payload = {};
  try { payload = JSON.parse(raw || '{}'); } catch { process.exit(0); }
  const cwd = payload.cwd || process.cwd();
  const active = readTaint(cwd);
  const verdict = evaluate(payload, process.env, { tainted: Boolean(active) });
  if (process.env.COMMERCE_UPGRADE_GUARD !== 'off') {
    touchSessionLock(cwd, Date.now(), undefined, verdict.taint);
    if (verdict.shell) {
      let input = payload.tool_input ?? payload.toolArgs ?? {};
      if (typeof input === 'string') { try { input = JSON.parse(input); } catch { input = { command: input }; } }
      const command = String(input.command ?? '');
      appendAudit(cwd, {
        decision: verdict.allow ? 'allow' : 'deny',
        command: redactCommand(command),
        commandSha256: crypto.createHash('sha256').update(command).digest('hex'),
        tainted: verdict.tainted,
        taintSource: active?.source ?? verdict.taint ?? null,
        approver: verdict.allow ? 'policy:broker-allowlist' : 'none',
      });
    }
  }
  if (verdict.allow) process.exit(0);
  const copilotShape = payload.toolName !== undefined && payload.tool_name === undefined;
  if (copilotShape) {
    process.stdout.write(JSON.stringify({ permissionDecision: 'deny', permissionDecisionReason: verdict.reason }) + '\n');
    process.exit(0);
  }
  process.stderr.write(verdict.reason + '\n');
  process.exit(2);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(() => process.exit(0));
}
