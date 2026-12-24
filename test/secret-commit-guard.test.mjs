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

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const guard = join(repoRoot, '.claude', 'scripts', 'check-secret-commit.mjs');
const encryptionChecker = join(repoRoot, '.claude', 'scripts', 'check-encryption-changes.mjs');

// Built at runtime so this file never contains a literal key block the guard would flag.
const FAKE_VALUE = 'x'.repeat(32);
const cryptBlock = `<?php return [${"'cry" + "pt'"} => [${"'ke" + "y'"} => '${FAKE_VALUE}']];\n`;
const dbBlock = `<?php return [${"'d" + "b'"} => [${"'conn" + "ection'"} => ['default' => [${"'pass" + "word'"} => 'hunter2hunter2']]]];\n`;

function run(cmd, args, cwd, input) {
  const result = spawnSync(cmd, args, { cwd, encoding: 'utf8', input, timeout: 30000 });
  return result;
}
function git(dir, args) {
  const result = run('git', args, dir);
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}
function makeRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'commerce-upgrade-secret-guard-'));
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'Test']);
  git(dir, ['config', 'commit.gpgsign', 'false']);
  writeFileSync(join(dir, 'README.md'), 'init\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'init']);
  return dir;
}
function write(dir, path, content) {
  const full = join(dir, path);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content);
}
function guardRun(dir, args, input) {
  const result = run(process.execPath, [guard, ...args], dir, input);
  return { ...result, json: result.stdout ? JSON.parse(result.stdout) : null };
}

test('hygiene blocks a directory that is not a git repository', () => {
  const dir = mkdtempSync(join(tmpdir(), 'commerce-upgrade-no-git-'));
  const result = guardRun(dir, ['hygiene', dir]);
  assert.equal(result.status, 2);
  assert.equal(result.json.blocked[0].rule, 'no-git-repository');
});

test('hygiene requires env.php to be ignored and untracked', () => {
  const dir = makeRepo();
  assert.equal(guardRun(dir, ['hygiene', dir]).json.blocked[0].rule, 'env-php-not-ignored');

  write(dir, '.gitignore', '/app/etc/env.php\n');
  const ok = guardRun(dir, ['hygiene', dir]);
  assert.equal(ok.status, 0);
  assert.ok(ok.json.advisories.length > 0, 'unignored backups/state/auth.json are advisory only');

  write(dir, '.gitignore', '/app/etc/env.php*\n/.commerce-upgrade/\n/var/commerce-upgrade/\n/auth.json\n');
  assert.equal(guardRun(dir, ['hygiene', dir]).json.advisories.length, 0);
});

test('hygiene blocks a tracked env.php even when a later ignore rule exists', () => {
  const dir = makeRepo();
  write(dir, 'app/etc/env.php', '<?php return [];\n');
  git(dir, ['add', '-f', 'app/etc/env.php']);
  git(dir, ['commit', '-q', '-m', 'track']);
  write(dir, '.gitignore', '/app/etc/env.php\n');
  const result = guardRun(dir, ['hygiene', dir]);
  assert.equal(result.status, 2);
  assert.ok(result.json.blocked.some((f) => f.rule === 'secret-path-tracked' && f.path === 'app/etc/env.php'));
});

test('staged blocks env.php, its backups and toolkit state, but not ordinary files', () => {
  const dir = makeRepo();
  for (const path of ['app/etc/env.php', 'app/etc/env.php.bak', 'app/etc/env.bak.php', 'app/etc/env.php~',
    '.commerce-upgrade/session.lock', 'var/commerce-upgrade/tools/resolve/composer.json', 'auth.json']) {
    write(dir, path, 'data\n');
    git(dir, ['add', '-f', path]);
  }
  const result = guardRun(dir, ['staged', dir]);
  assert.equal(result.status, 2);
  assert.equal(result.json.blocked.length, 7);

  const clean = makeRepo();
  write(clean, 'app/code/Acme/Foo/Model/Thing.php', '<?php\nclass Thing {}\n');
  git(clean, ['add', '-A']);
  assert.equal(guardRun(clean, ['staged', clean]).status, 0);
});

test('staged blocks crypt key and database credential content without echoing it', () => {
  const dir = makeRepo();
  write(dir, 'app/etc/config.local.php', cryptBlock);
  write(dir, 'app/etc/db.local.php', dbBlock);
  git(dir, ['add', '-A']);
  const result = guardRun(dir, ['staged', dir]);
  assert.equal(result.status, 2);
  assert.deepEqual(result.json.blocked.map((f) => f.rule).sort(), ['commerce-crypt-key', 'commerce-db-credentials']);
  assert.ok(!result.stdout.includes(FAKE_VALUE) && !result.stderr.includes(FAKE_VALUE));
  assert.ok(!result.stdout.includes('hunter2') && !result.stderr.includes('hunter2'));
});

test('range finds a secret that a later commit deleted (it stays in history)', () => {
  const dir = makeRepo();
  const base = git(dir, ['rev-parse', 'HEAD']);
  write(dir, 'app/etc/env.php', cryptBlock);
  git(dir, ['add', '-f', 'app/etc/env.php']);
  git(dir, ['commit', '-q', '-m', 'oops']);
  git(dir, ['rm', '-q', 'app/etc/env.php']);
  git(dir, ['commit', '-q', '-m', 'remove']);
  const result = guardRun(dir, ['range', base, 'HEAD', dir]);
  assert.equal(result.status, 2);
  assert.ok(result.json.blocked.some((f) => f.rule === 'secret-path' && f.path === 'app/etc/env.php'));
  assert.ok(result.json.blocked.some((f) => f.rule === 'commerce-crypt-key'));
});

test('range rejects unsafe revision arguments', () => {
  const dir = makeRepo();
  assert.equal(guardRun(dir, ['range', '--output=x', 'HEAD', dir]).status, 1);
});

test('pre-push scans the commits git is about to push', () => {
  const dir = makeRepo();
  const zero = '0'.repeat(40);
  const base = git(dir, ['rev-parse', 'HEAD']);
  write(dir, 'app/etc/env.php.bak', 'data\n');
  git(dir, ['add', '-f', 'app/etc/env.php.bak']);
  git(dir, ['commit', '-q', '-m', 'backup']);
  const head = git(dir, ['rev-parse', 'HEAD']);
  const blocked = guardRun(dir, ['pre-push', dir], `refs/heads/main ${head} refs/heads/main ${base}\n`);
  assert.equal(blocked.status, 2);
  const deleteOnly = guardRun(dir, ['pre-push', dir], `(delete) ${zero} refs/heads/old ${head}\n`);
  assert.equal(deleteOnly.status, 0);
});

test('the git hooks block a secret commit and a secret push', () => {
  const dir = makeRepo();
  for (const sub of ['scripts', 'hooks']) mkdirSync(join(dir, '.claude', sub), { recursive: true });
  copyFileSync(guard, join(dir, '.claude', 'scripts', 'check-secret-commit.mjs'));
  copyFileSync(join(repoRoot, '.claude', 'scripts', 'write-policy.json'), join(dir, '.claude', 'scripts', 'write-policy.json'));
  for (const hook of ['pre-commit', 'pre-push']) {
    copyFileSync(join(repoRoot, '.claude', 'hooks', `${hook}.sh`), join(dir, '.git', 'hooks', hook));
    chmodSync(join(dir, '.git', 'hooks', hook), 0o755);
  }
  write(dir, 'app/etc/env.php.bak', 'data\n');
  git(dir, ['add', '-f', 'app/etc/env.php.bak']);
  const commit = run('git', ['commit', '-q', '-m', 'backup'], dir);
  assert.notEqual(commit.status, 0);
  assert.match(commit.stderr, /pre-commit blocked/);

  const noVerify = run('git', ['commit', '-q', '--no-verify', '-m', 'backup'], dir);
  assert.equal(noVerify.status, 0);
  const head = git(dir, ['rev-parse', 'HEAD']);
  const base = git(dir, ['rev-parse', 'HEAD~1']);
  const push = run(join(dir, '.git', 'hooks', 'pre-push'), ['origin', 'none'], dir, `refs/heads/main ${head} refs/heads/main ${base}\n`);
  assert.notEqual(push.status, 0);
  assert.match(push.stderr, /pre-push blocked/);
});

test('the encryption checker blocks env.php backup copies like env.php itself', () => {
  for (const name of ['env.php.bak', 'env.bak.php', 'env.php~']) {
    const dir = makeRepo();
    write(dir, `app/etc/${name}`, '<?php return [];\n');
    git(dir, ['add', '-f', `app/etc/${name}`]);
    const result = run(process.execPath, [encryptionChecker], dir);
    assert.notEqual(result.status, 0, `${name}: ${result.stdout}${result.stderr}`);
    assert.match(result.stdout + result.stderr, /ENC_ENV_CRYPT_KEY_CHANGE/);
  }
});

test('changed-scan secret path matcher covers env.php backups and toolkit state', () => {
  const code = [
    'import sys',
    `sys.path.insert(0, ${JSON.stringify(join(repoRoot, '.claude', 'scripts'))})`,
    'import security_gate as g',
    'print(g.secret_paths(["app/etc/env.php.bak", "app/code/A/B/Model/Thing.php", ".commerce-upgrade/audit-log.jsonl", "app/etc/env.php"]))'
  ].join('\n');
  const result = run('python3', ['-c', code], repoRoot);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(),
    "['.commerce-upgrade/audit-log.jsonl', 'app/etc/env.php', 'app/etc/env.php.bak']");
});
