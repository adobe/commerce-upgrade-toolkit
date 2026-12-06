// Copyright 2026 Adobe. All rights reserved.
// Licensed under the Apache License, Version 2.0.
// https://www.apache.org/licenses/LICENSE-2.0
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, symlinkSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const fake = `const fs = require('node:fs');
const path = require('node:path');
const argv = process.argv.slice(2);
if (argv[0] === 'cat') { fs.writeSync(1, fs.readFileSync(path.join(process.cwd(), argv[1]))); process.exit(0); }
fs.writeFileSync(path.join(__dirname, 'seen.json'), JSON.stringify({ argv, env: Object.keys(process.env) }));
const mode = fs.readFileSync(path.join(__dirname, 'mode.txt'), 'utf8');
if (mode === 'auth-failure') {
  process.stderr.write('HTTP 401 for https://user:hunter2@repo.example.com/packages.json');
  process.exit(1);
}
const outdated = { installed: [
  { name: 'vendor/ext', version: '1.0.0', latest: '2.0.0', 'latest-status': 'update-possible',
    description: 'Great extension', 'secret-field': 'leaked' },
  { name: 'vendor/odd', version: '1.0.0', latest: '1.1.0', 'latest-status': 'semver-safe-update',
    description: 'password: swordfish' }] };
const release = { name: 'vendor/ext', versions: ['2.0.0'], type: 'magento2-module',
  requires: { php: '>=8.2', 'magento/framework': mode === 'secret-require' ? 'token=ghp_' + 'a'.repeat(30) : '^103.0' },
  source: { reference: 'abc', url: 'https://user:pw@example.com' } };
process.stdout.write(JSON.stringify(argv.includes('outdated') ? outdated : release));`;

function run(mode, args, { prefix, env = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'composer-probe-'));
  try {
    writeFileSync(join(dir, 'fake.cjs'), fake);
    writeFileSync(join(dir, 'mode.txt'), mode);
    const result = spawnSync('python3', ['-B', join(root, '.claude/scripts/composer_probe.py'),
      '--project-root', dir, ...args, '--', ...(prefix || [process.execPath, join(dir, 'fake.cjs')])],
    { encoding: 'utf8', timeout: 20000, env: { ...process.env, ...env } });
    let seen = null;
    try { seen = JSON.parse(readFileSync(join(dir, 'seen.json'), 'utf8')); } catch { /* never launched */ }
    return { result, seen };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('composer probe returns whitelisted metadata and runs a fixed, credential-free argv', () => {
  const { result, seen } = run('ok', ['--op', 'outdated'], {
    env: { COMPOSER_AUTH: '{"http-basic":{"repo.magento.com":{"username":"u","password":"p"}}}',
      GITHUB_TOKEN: 'ghp_' + 'b'.repeat(30), SSH_AUTH_SOCK: '/tmp/agent.sock' } });
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.status, 'ok');
  assert.deepEqual(output.data.map(row => row.name), ['vendor/ext', 'vendor/odd']);
  assert.equal(output.data[0].latest, '2.0.0');
  assert.equal(output.data[1].description, null, 'credential-shaped description is dropped, not returned');
  assert.doesNotMatch(result.stdout, /leaked|secret-field|swordfish/);
  assert.deepEqual(seen.argv.slice(0, 2), ['composer', 'outdated']);
  for (const flag of ['--no-plugins', '--no-scripts', '--no-interaction', '--format=json']) assert.ok(seen.argv.includes(flag), flag);
  for (const name of ['COMPOSER_AUTH', 'GITHUB_TOKEN', 'SSH_AUTH_SOCK']) assert.ok(!seen.env.includes(name), `${name} must not be forwarded`);
});

test('composer probe release lookup returns requirements only', () => {
  const { result, seen } = run('ok', ['--op', 'release', '--package', 'vendor/ext', '--version', '2.0.0']);
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.deepEqual(output.data.requires, { php: '>=8.2', 'magento/framework': '^103.0' });
  assert.doesNotMatch(result.stdout, /user:pw|reference/);
  assert.deepEqual(seen.argv.slice(0, 5), ['composer', 'show', '--all', '--format=json', 'vendor/ext']);
  assert.equal(seen.argv[5], '2.0.0');
});

test('composer probe rejects credential-bearing prefixes and unvalidated tokens before launching', () => {
  for (const prefix of [['docker', 'exec', '-e', 'COMPOSER_AUTH=x', 'php'], ['docker', 'exec', 'php', 'sh'],
    ['docker', 'run', '-v', '/Users/me/.composer:/root/.composer', 'img'], ['docker', 'exec', 'php', 'composer'],
    ['cat', '/home/www-data/.composer/auth.json'], ['x;rm', 'y'], ['docker', 'exec', '--user=root', 'php'],
    ['docker', 'exec', '/run/host-services/ssh-auth.sock']]) {
    const { result, seen } = run('ok', ['--op', 'outdated'], { prefix });
    assert.equal(result.status, 1, prefix.join(' '));
    assert.equal(seen, null);
    assert.match(result.stderr, /rejected/);
  }
  for (const args of [['--op', 'versions'], ['--op', 'versions', '--package', 'Vendor/Ext'],
    ['--op', 'versions', '--package', '../x/y'], ['--op', 'release', '--package', 'vendor/ext'],
    ['--op', 'release', '--package', 'vendor/ext', '--version', '2.0; rm'], ['--op', 'outdated', '--package', 'vendor/ext']]) {
    const { result, seen } = run('ok', args);
    assert.equal(result.status, 1, args.join(' '));
    assert.equal(seen, null);
  }
});

test('composer probe classifies failures without echoing raw output', () => {
  const { result } = run('auth-failure', ['--op', 'outdated']);
  assert.equal(result.status, 1);
  assert.deepEqual(JSON.parse(result.stdout), { op: 'outdated', status: 'failed', kind: 'authentication', exit: 1 });
  assert.doesNotMatch(result.stdout + result.stderr, /hunter2|user:/);
});

test('composer probe withholds output containing credential-shaped values', () => {
  const { result } = run('secret-require', ['--op', 'release', '--package', 'vendor/ext', '--version', '2.0.0']);
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).kind, 'output-withheld');
  assert.doesNotMatch(result.stdout, /ghp_/);
});

test('composer probe is mirrored exactly for both agent flavours', () => {
  assert.equal(readFileSync(join(root, '.claude/scripts/composer_probe.py'), 'utf8'),
    readFileSync(join(root, '.github/scripts/composer_probe.py'), 'utf8'));
});

const resolveFake = `const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const argv = process.argv.slice(2);
if (argv[0] === 'cat') { fs.writeSync(1, fs.readFileSync(path.join(process.cwd(), argv[1]))); process.exit(0); }
const log = path.join(__dirname, 'calls.jsonl');
const dir = (argv.find(a => a.startsWith('--working-dir=')) || '').slice(14);
const mode = fs.readFileSync(path.join(__dirname, 'mode.txt'), 'utf8');
const scratch = path.join(process.cwd(), dir);
const manifest = fs.existsSync(path.join(scratch, 'composer.json')) ? JSON.parse(fs.readFileSync(path.join(scratch, 'composer.json'), 'utf8')) : null;
fs.appendFileSync(log, JSON.stringify({ argv, env: Object.keys(process.env), manifest }) + '\\n');
if (argv[1] === 'update') {
  const wanted = Object.keys(manifest.require).filter(n => !n.startsWith('magento/'));
  const hosts = (manifest.repositories || []).map(r => new URL(r.url).host);
  if (hosts.includes('packages.private.example')) {
    process.stderr.write("The 'https://packages.private.example/packages.json' URL required authentication (HT\\nTP 401).\\n");
    process.exit(2);
  }
  const missing = wanted.find(n => n.startsWith('private/') && !hosts.includes('packages.private.example'));
  if (missing) {
    process.stderr.write('Your requirements could not be resolved to an installable set of packages.\\n  Problem 1\\n    - Root composer.json requires ' + missing + ', it could not be found in any version\\n');
    process.exit(2);
  }
  if (mode === 'conflict' && wanted.length > 1 || wanted.includes('vendor/bad')) {
    process.stderr.write('Your requirements could not be resolved to an installable set of packages.\\n  Problem 1\\n    - vendor/bad[1.0.0] requires magento/framework ^100 -> found magento/framework[103.0.0] but it conflicts with your root composer.json require (^104)\\nsecret=ghp_' + 'a'.repeat(30) + '\\n');
    process.exit(2);
  }
  fs.writeFileSync(path.join(scratch, 'composer.lock'), JSON.stringify({ packages: [
    { name: 'magento/product-community-edition', version: '2.4.9' },
    ...wanted.map(n => ({ name: n, version: '2.0.0', type: 'magento2-module', require: { php: '>=8.2' }, time: '2026-01-01' }))] }));
} else if (argv[1] === 'archive') {
  const file = argv.find(a => a.startsWith('--file=')).slice(7);
  const out = path.join(scratch, 'targets');
  const tmp = fs.mkdtempSync(path.join(__dirname, 'pkg-'));
  fs.mkdirSync(path.join(tmp, 'Model'));
  fs.writeFileSync(path.join(tmp, 'Model', 'A.php'), '<?php');
  if (mode === 'evil') fs.symlinkSync('/etc/passwd', path.join(tmp, 'link'));
  spawnSync('tar', ['-cf', path.join(out, file + '.tar'), '-C', tmp, '.']);
}`;

function resolveRun(mode, args, project) {
  const dir = mkdtempSync(join(tmpdir(), 'composer-resolve-'));
  try {
    writeFileSync(join(dir, 'fake.cjs'), resolveFake);
    writeFileSync(join(dir, 'mode.txt'), mode);
    writeFileSync(join(dir, 'composer.json'), JSON.stringify(project || {
      require: { 'magento/product-community-edition': '2.4.4', 'vendor/ext': '^1.0', 'vendor/other': '^2.0', 'magento/framework': '*', php: '>=8.1' },
      repositories: [{ type: 'composer', url: 'https://repo.magento.com/' }, { type: 'vcs', url: 'git@github.com:x/y.git' },
        { type: 'composer', url: 'https://user:pw@private.example.com/' }], 'minimum-stability': 'stable' }));
    const result = spawnSync('python3', ['-B', join(root, '.claude/scripts/composer_probe.py'),
      '--project-root', dir, ...args, '--', process.execPath, join(dir, 'fake.cjs')], { encoding: 'utf8', timeout: 30000 });
    let calls = [];
    try { calls = readFileSync(join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)); } catch { /* none */ }
    return { result, calls, dir, read: (rel) => readFileSync(join(dir, rel), 'utf8'), project: () => readFileSync(join(dir, 'composer.json'), 'utf8') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const RESOLVE = ['--op', 'resolve', '--edition', 'community', '--target-version', '2.4.9', '--target-php', '8.5.0'];

test('resolve writes only a scratch manifest with the target product and platform PHP override', () => {
  const { result, calls } = resolveRun('ok', RESOLVE);
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.data.combined, true);
  assert.deepEqual(output.data.packages.map(p => [p.name, p.status, p.version]),
    [['vendor/ext', 'RESOLVED', '2.0.0'], ['vendor/other', 'RESOLVED', '2.0.0']]);
  assert.equal(output.data.skippedRepositories, 2, 'vcs and credential-bearing repositories are not copied');
  const { argv, manifest } = calls[0];
  assert.deepEqual(argv.slice(0, 3), ['composer', 'update', '--working-dir=var/commerce-upgrade/tools/resolve']);
  for (const flag of ['--no-install', '--no-plugins', '--no-scripts', '--no-interaction']) assert.ok(argv.includes(flag), flag);
  assert.equal(manifest.config.platform.php, '8.5.0');
  assert.equal(manifest.require['magento/product-community-edition'], '2.4.9');
  assert.deepEqual(manifest.repositories, [{ type: 'composer', url: 'https://repo.magento.com/' }]);
  assert.equal(manifest.require['magento/framework'], undefined);
  assert.ok(!calls[0].env.includes('COMPOSER_AUTH'));
});

test('resolve isolates packages when the combined set conflicts and returns filtered blockers only', () => {
  const { result } = resolveRun('conflict', RESOLVE, {
    require: { 'vendor/ext': '^1.0', 'vendor/bad': '^1.0' } });
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.data.combined, false);
  const bad = output.data.packages.find(p => p.name === 'vendor/bad');
  assert.equal(bad.status, 'UNRESOLVABLE');
  assert.ok(bad.blockers.some(line => /vendor\/bad\[1\.0\.0\] requires magento\/framework/.test(line)));
  assert.doesNotMatch(result.stdout, /ghp_|secret=/);
  assert.equal(output.data.packages.find(p => p.name === 'vendor/ext').status, 'RESOLVED');
});

test('resolve drops a repository that answers 401 and still resolves packages from the others', () => {
  const { result, calls } = resolveRun('ok', RESOLVE, {
    require: { 'vendor/ext': '^1.0', 'private/mod': '^1.0' },
    repositories: [{ type: 'composer', url: 'https://repo.magento.com/' }, { type: 'composer', url: 'https://packages.private.example/' }] });
  assert.equal(result.status, 0, result.stderr);
  const { data } = JSON.parse(result.stdout);
  assert.deepEqual(data.excludedRepositories, ['packages.private.example']);
  assert.equal(data.combined, false);
  assert.equal(data.resolvableSubsetCombined, true);
  const byName = Object.fromEntries(data.packages.map(p => [p.name, p]));
  assert.equal(byName['vendor/ext'].status, 'RESOLVED');
  assert.equal(byName['vendor/ext'].version, '2.0.0');
  assert.equal(byName['private/mod'].status, 'UNKNOWN');
  assert.equal(byName['private/mod'].reason, 'repository-unavailable');
  assert.ok(calls.slice(1).every(c => c.manifest.repositories.every(r => !r.url.includes('private.example'))));
});

test('resolve rejects unvalidated targets before launching', () => {
  for (const args of [['--op', 'resolve', '--edition', 'community', '--target-version', '2.4.9;x', '--target-php', '8.5.0'],
    ['--op', 'resolve', '--edition', 'evil', '--target-version', '2.4.9', '--target-php', '8.5.0'],
    ['--op', 'resolve', '--edition', 'community', '--target-version', '2.4.9', '--target-php', '8.5; rm']]) {
    const { result, calls } = resolveRun('ok', args);
    assert.equal(result.status, 1, args.join(' '));
    assert.equal(calls.length, 0);
  }
});

test('resolve scratch lives under var/ and refuses a symlinked var directory', () => {
  const dir = mkdtempSync(join(tmpdir(), 'composer-scratch-'));
  const outside = mkdtempSync(join(tmpdir(), 'composer-outside-'));
  try {
    writeFileSync(join(dir, 'fake.cjs'), resolveFake);
    writeFileSync(join(dir, 'mode.txt'), 'ok');
    writeFileSync(join(dir, 'composer.json'), JSON.stringify({ require: { 'vendor/ext': '^1.0' } }));
    symlinkSync(outside, join(dir, 'var'));
    const result = spawnSync('python3', ['-B', join(root, '.claude/scripts/composer_probe.py'), '--project-root', dir,
      ...RESOLVE, '--', process.execPath, join(dir, 'fake.cjs')], { encoding: 'utf8', timeout: 30000 });
    assert.notEqual(result.status, 0, 'a symlinked var/ must fail closed');
    assert.deepEqual(readdirSync(outside), [], 'nothing is written through the symlink');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test('fetch archives one package and extracts plain files into the scratch source tree', () => {
  const dir = mkdtempSync(join(tmpdir(), 'composer-fetch-'));
  try {
    writeFileSync(join(dir, 'fake.cjs'), resolveFake);
    writeFileSync(join(dir, 'mode.txt'), 'ok');
    writeFileSync(join(dir, 'composer.json'), JSON.stringify({ require: { 'vendor/ext': '^1.0' } }));
    const base = ['-B', join(root, '.claude/scripts/composer_probe.py'), '--project-root', dir];
    const tail = ['--', process.execPath, join(dir, 'fake.cjs')];
    assert.equal(spawnSync('python3', [...base, ...RESOLVE, ...tail], { encoding: 'utf8' }).status, 0);
    const fetched = spawnSync('python3', [...base, '--op', 'fetch', '--package', 'vendor/ext', '--version', '2.0.0', ...tail], { encoding: 'utf8' });
    assert.equal(fetched.status, 0, fetched.stdout + fetched.stderr);
    assert.equal(JSON.parse(fetched.stdout).data.path, 'var/commerce-upgrade/tools/resolve/src/vendor/ext');
    assert.equal(readFileSync(join(dir, 'var/commerce-upgrade/tools/resolve/src/vendor/ext/Model/A.php'), 'utf8'), '<?php');
    writeFileSync(join(dir, 'mode.txt'), 'evil');
    const evil = spawnSync('python3', [...base, '--op', 'fetch', '--package', 'vendor/ext', '--version', '2.0.1', ...tail], { encoding: 'utf8' });
    assert.equal(evil.status, 1);
    assert.equal(JSON.parse(evil.stdout).kind, 'unsafe-archive');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
