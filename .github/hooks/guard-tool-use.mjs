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

import fs from 'fs';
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
];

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

export function evaluate(payload, env = process.env) {
  if (env.COMMERCE_UPGRADE_GUARD === 'off') return { allow: true };
  const name = payload.tool_name ?? payload.toolName ?? '';
  let input = payload.tool_input ?? payload.toolArgs ?? {};
  if (typeof input === 'string') {
    try { input = JSON.parse(input); } catch { input = { command: input }; }
  }
  const cwd = payload.cwd || process.cwd();
  let reason = null;
  if (/^(bash|shell|powershell|terminal)$/i.test(name)) {
    const command = String(input.command ?? '');
    reason = checkGit(command) ?? checkShellWrites(command, cwd) ?? checkSecretReads(command, cwd);
  } else if (/^(write|edit|multiedit|notebookedit|create|str_replace_editor|apply_patch)$/i.test(name)) {
    const target = input.file_path ?? input.path ?? input.notebook_path ?? '';
    if (isProtectedPath(String(target), cwd)) reason = `writes to protected path ${target} are blocked`;
  }
  else if (/^(read|view|grep|glob|read_file|notebookread)$/i.test(name)) {
    const target = input.file_path ?? input.path ?? input.notebook_path ?? input.pattern ?? '';
    if (isSecretReadPath(String(target), cwd)) reason = `reading secret or PII source ${target} is blocked`;
  }
  return reason ? { allow: false, reason: `Blocked by Commerce Upgrade Toolkit guard: ${reason}.` } : { allow: true };
}

function gitOutput(cwd, ...args) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

// Lock file records session activity; a fresh baseline is taken when the previous lock is stale.
export function touchSessionLock(cwd, now = Date.now(), idleMs = 30 * 60 * 1000) {
  try {
    const file = path.join(cwd, LOCK_RELATIVE);
    let previous = null;
    try { previous = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first run */ }
    const stale = !previous || now - Date.parse(previous.touchedAt) > idleMs;
    const baseline = stale
      ? { head: gitOutput(cwd, 'rev-parse', 'HEAD'), remoteRefs: gitOutput(cwd, 'for-each-ref', 'refs/remotes') }
      : previous.baseline;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
      startedAt: stale ? new Date(now).toISOString() : previous.startedAt,
      touchedAt: new Date(now).toISOString(),
      baseline,
    }) + '\n');
  } catch { /* never block a session on bookkeeping */ }
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let payload = {};
  try { payload = JSON.parse(raw || '{}'); } catch { process.exit(0); }
  const cwd = payload.cwd || process.cwd();
  const verdict = evaluate(payload);
  if (process.env.COMMERCE_UPGRADE_GUARD !== 'off') touchSessionLock(cwd);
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
