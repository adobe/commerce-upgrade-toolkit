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

// Keeps the Commerce encryption key, database credentials and their backups out of git history.
// Read-only: it never stages, unstages, commits, pushes or edits anything, and it never prints
// file content or matched values, only the path and a rule id.
//
// Usage:
//   node check-secret-commit.mjs hygiene  [projectDir]              repository is safe to commit in (Gate 1/3)
//   node check-secret-commit.mjs staged   [projectDir]              the staged index (pre-commit)
//   node check-secret-commit.mjs range    <base> <head> [projectDir] every commit in base..head (CI)
//   node check-secret-commit.mjs pre-push [projectDir]              commits git is about to push (stdin from git)
//
// Exit codes: 0 clean, 2 blocked (secret path/content or unsafe repository), 1 usage or git error.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const MAX_BUFFER = 256 * 1024 * 1024;
const MAX_COMMITS = 2000;
const ZERO_SHA = /^0+$/;
const REVISION = /^[0-9A-Za-z._/~^-]{1,100}$/;

// env.php and the backup copies people make of it (env.php.bak, env.php~, env.bak.php, env.php.20260101).
const ENV_PHP_AND_BACKUPS = String.raw`(?:.*/)?env(?:[._-](?:bak|backup|old|orig|save|copy)[\w.~-]*)?\.php(?:[._~-][\w.~-]*)?`;
// State directories written by the toolkit: locks, audit log, review plans, scratch Composer resolution.
const TOOLKIT_STATE = String.raw`(?:\.commerce-upgrade|var/commerce-upgrade)(?:/.*)?`;

// The shared secret-path denylist (also used by build_plan.py and review_change_plan.py), minus
// vendor/ (write-denied, not secret), plus the env.php backup and toolkit state patterns.
export function secretPathPatterns(policyPath = join(HERE, 'write-policy.json')) {
  const policy = JSON.parse(readFileSync(policyPath, 'utf8'));
  const denied = Array.isArray(policy.denied) ? policy.denied : [];
  return [...denied.filter((p) => p !== String.raw`vendor(?:/.*)?`), ENV_PHP_AND_BACKUPS, TOOLKIT_STATE]
    .map((p) => new RegExp(`^(?:${p})$`, 'i'));
}

export function secretPathRule(path, patterns = secretPathPatterns()) {
  return patterns.some((p) => p.test(path)) ? 'secret-path' : null;
}

// Content rules run on the text a change adds, joined per file, so a multi-line env.php array matches.
const CONTENT_RULES = [
  { rule: 'commerce-crypt-key', pattern: /['"]crypt['"]\s*=>\s*\[\s*['"]key['"]\s*=>\s*['"][^'"\s]{16,}['"]/ },
  { rule: 'commerce-db-credentials', pattern: /['"](?:connection|db)['"]\s*=>[\s\S]{0,800}?['"]password['"]\s*=>\s*['"][^'"\s]+['"]/ }
];

export function secretContentRules(addedText) {
  return CONTENT_RULES.filter(({ pattern }) => pattern.test(addedText)).map(({ rule }) => rule);
}

function git(root, args, { allowFail = false, input } = {}) {
  try {
    return execFileSync('git', ['-c', 'core.quotepath=off', ...args], {
      cwd: root, encoding: 'utf8', maxBuffer: MAX_BUFFER, input,
      stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }
    });
  } catch (error) {
    if (allowFail) return null;
    const status = typeof error.status === 'number' ? error.status : 'unknown';
    throw new Error(`git ${args[0]} failed (exit ${status})`);
  }
}

const PATCH_ARGS = ['--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--diff-filter=ACMR'];

// Added lines per file from a unified -U0 patch.
function addedByFile(patch) {
  const files = new Map();
  let current = null;
  for (const line of patch.split('\n')) {
    if (line.startsWith('+++ ')) {
      const name = line.slice(4).replace(/\t.*$/, '');
      current = name.startsWith('b/') ? name.slice(2) : null;
      if (current && !files.has(current)) files.set(current, []);
    } else if (current && line.startsWith('+')) {
      files.get(current).push(line.slice(1));
    }
  }
  return files;
}

function scan(paths, patch, patterns, where) {
  const findings = [];
  for (const path of paths) {
    const rule = secretPathRule(path, patterns);
    if (rule) findings.push({ rule, path, where });
  }
  for (const [path, lines] of addedByFile(patch)) {
    for (const rule of secretContentRules(lines.join('\n'))) findings.push({ rule, path, where });
  }
  return findings;
}

function scanStaged(root, patterns) {
  const names = git(root, ['diff', '--cached', '--name-only', '-z', ...PATCH_ARGS]).split('\0').filter(Boolean);
  const patch = git(root, ['diff', '--cached', '-U0', ...PATCH_ARGS]);
  return scan(names, patch, patterns, 'staged');
}

function scanCommits(root, shas, patterns) {
  const findings = [];
  for (const sha of shas) {
    const names = git(root, ['diff-tree', '--root', '-r', '--no-commit-id', '--name-only', '-z', ...PATCH_ARGS, sha])
      .split('\0').filter(Boolean);
    const patch = git(root, ['show', '--format=', '-U0', ...PATCH_ARGS, sha]);
    findings.push(...scan(names, patch, patterns, sha.slice(0, 12)));
  }
  return findings;
}

function commitsInRange(root, base, head) {
  if (!REVISION.test(base) || !REVISION.test(head)) throw new Error('invalid revision');
  const range = ZERO_SHA.test(base) ? [head] : [`${base}..${head}`];
  return git(root, ['rev-list', '--reverse', `--max-count=${MAX_COMMITS}`, ...range]).split('\n').filter(Boolean);
}

function commitsFromPrePush(root, stdin) {
  const shas = new Set();
  for (const line of stdin.split('\n').filter(Boolean)) {
    const [, localSha, , remoteSha] = line.trim().split(/\s+/);
    if (!localSha || ZERO_SHA.test(localSha)) continue;
    const revs = ZERO_SHA.test(remoteSha || '0')
      ? [localSha, '--not', '--remotes']
      : [`${remoteSha}..${localSha}`];
    for (const sha of git(root, ['rev-list', '--reverse', `--max-count=${MAX_COMMITS}`, ...revs]).split('\n').filter(Boolean)) shas.add(sha);
  }
  return [...shas];
}

// Gate 1/3 repository check. Blocks on the key (env.php) and on any tracked secret path;
// everything else that should be ignored is advisory so a project's own .gitignore is respected.
export function hygiene(root, patterns = secretPathPatterns()) {
  const blocked = [];
  const advisories = [];
  const humanCommands = [];
  const inside = git(root, ['rev-parse', '--is-inside-work-tree'], { allowFail: true });
  if (inside === null || inside.trim() !== 'true') {
    return {
      status: 'blocked',
      blocked: [{ rule: 'no-git-repository', path: '.' }],
      advisories,
      humanCommands: ['Create the ignore rules first (add /app/etc/env.php, /app/etc/env.php*, /.commerce-upgrade/, /var/commerce-upgrade/ and /auth.json to .gitignore), then run git init, so the first commit cannot contain them.']
    };
  }
  const ignored = (path) => git(root, ['check-ignore', '-q', '--no-index', '--', path], { allowFail: true }) !== null;
  if (!ignored('app/etc/env.php')) {
    blocked.push({ rule: 'env-php-not-ignored', path: 'app/etc/env.php' });
    humanCommands.push('Add /app/etc/env.php to .gitignore (or .git/info/exclude), then run: git check-ignore -v app/etc/env.php');
  }
  const tracked = git(root, ['ls-files', '-z']).split('\0').filter(Boolean);
  for (const path of tracked) {
    if (secretPathRule(path, patterns)) {
      blocked.push({ rule: 'secret-path-tracked', path });
      humanCommands.push(`Stop tracking it: git rm --cached -- '${path.replace(/'/g, "'\\''")}' (history needs the key exposure runbook: docs/key-exposure-runbook.md)`);
    }
  }
  for (const probe of ['app/etc/env.php.bak', '.commerce-upgrade/session.lock', 'var/commerce-upgrade/tools/resolve/composer.json', 'auth.json']) {
    if (!ignored(probe)) advisories.push({ rule: 'not-ignored', path: probe });
  }
  if (advisories.length) {
    humanCommands.push('Add the missing paths to .gitignore (or .git/info/exclude): /app/etc/env.php*, /.commerce-upgrade/, /var/commerce-upgrade/, /auth.json');
  }
  return { status: blocked.length ? 'blocked' : 'passed', blocked, advisories, humanCommands };
}

function report(findings, extra = {}) {
  const unique = [...new Map(findings.map((f) => [`${f.rule}\0${f.path}\0${f.where ?? ''}`, f])).values()];
  return { status: unique.length ? 'blocked' : 'passed', blocked: unique, ...extra };
}

function print(result) {
  process.stdout.write(`${JSON.stringify(result, null, 2).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')}\n`);
}

function readStdin() {
  try { return readFileSync(0, 'utf8'); } catch { return ''; }
}

function main(argv) {
  const [mode, ...rest] = argv;
  let result;
  switch (mode) {
    case 'hygiene': {
      result = hygiene(resolve(rest[0] ?? '.'));
      break;
    }
    case 'staged': {
      const root = resolve(rest[0] ?? '.');
      result = report(scanStaged(root, secretPathPatterns()));
      break;
    }
    case 'range': {
      if (rest.length < 2) throw new Error('usage: range <base> <head> [projectDir]');
      const root = resolve(rest[2] ?? '.');
      result = report(scanCommits(root, commitsInRange(root, rest[0], rest[1]), secretPathPatterns()));
      break;
    }
    case 'pre-push': {
      const root = resolve(rest[0] ?? '.');
      result = report(scanCommits(root, commitsFromPrePush(root, readStdin()), secretPathPatterns()));
      break;
    }
    default:
      throw new Error('usage: check-secret-commit.mjs hygiene|staged|range|pre-push ...');
  }
  print(result);
  if (result.status === 'blocked') {
    process.stderr.write('Blocked: a secret path or Commerce key/credential pattern would enter git history. Nothing was changed. See docs/key-exposure-runbook.md.\n');
    return 2;
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`check-secret-commit: ${error.message}\n`);
    process.exitCode = 1;
  }
}
