// Copyright 2026 Adobe. All rights reserved.
// Licensed under the Apache License, Version 2.0.
// https://www.apache.org/licenses/LICENSE-2.0
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, symlinkSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const fake = `const fs = require('node:fs');
const path = require('node:path');
const argv = process.argv.slice(2);
const mode = fs.readFileSync(path.join(__dirname, 'mode.txt'), 'utf8');
if (argv[0] === 'cat') { fs.writeSync(1, fs.readFileSync(path.join(process.cwd(), argv[1]))); process.exit(0); }
if (argv.includes('--version')) {
  if (mode === 'composer1-no-v2' && argv[0] === 'composer2') process.exit(127);
  const v1 = mode.startsWith('composer1') && argv[0] === 'composer';
  process.stdout.write(v1 ? 'Composer version 1.10.28 2026-05-13' : 'Composer version 2.11.2 2026-11-10');
  process.exit(0);
}
fs.writeFileSync(path.join(__dirname, 'seen.json'), JSON.stringify({ argv, env: Object.keys(process.env) }));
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

test('composer probe switches to composer2 when the default Composer is 1.x, and stops when none is 2.x', () => {
  const { result, seen } = run('composer1-only', ['--op', 'versions', '--package', 'vendor/ext']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(seen.argv[0], 'composer2', 'Composer 1 rejects --no-scripts, so the lookup must use composer2');
  const none = run('composer1-no-v2', ['--op', 'outdated']);
  assert.equal(none.result.status, 1);
  const output = JSON.parse(none.result.stdout);
  assert.equal(output.kind, 'composer-too-old');
  assert.match(output.detail, /Composer 1\.10/);
  assert.equal(none.seen, null, 'no lookup is launched with a Composer that cannot run it');
  const pinned = run('composer1-only', ['--op', 'outdated', '--composer-bin', 'composer']);
  assert.equal(JSON.parse(pinned.result.stdout).kind, 'composer-too-old', 'an explicit Composer 1 is reported, not retried');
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
  for (const prefix of [['docker', 'exec', '--user', 'root', 'php'], ['docker', 'exec', '-u', '0', 'php'],
    ['docker', 'exec', '-u', 'www-data:root', 'php'], ['docker', 'exec', '-u'], ['docker', 'exec', '--user', 'a;b', 'php']]) {
    const { result, seen } = run('ok', ['--op', 'outdated'], { prefix });
    assert.equal(result.status, 1, prefix.join(' '));
    assert.equal(seen, null);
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
const mode = fs.readFileSync(path.join(__dirname, 'mode.txt'), 'utf8');
if (argv[0] === 'cat') { if (mode.startsWith('unshared')) process.exit(1); fs.writeSync(1, fs.readFileSync(path.join(process.cwd(), argv[1]))); process.exit(0); }
if (argv.includes('--version')) { process.stdout.write(mode === 'composer-2.2' ? 'Composer version 2.2.26 2025-12-30' : 'Composer version 2.11.2 2026-11-10'); process.exit(0); }
const log = path.join(__dirname, 'calls.jsonl');
const dir = (argv.find(a => a.startsWith('--working-dir=')) || '').slice(14);
const scratch = path.join(process.cwd(), dir);
const manifest = fs.existsSync(path.join(scratch, 'composer.json')) ? JSON.parse(fs.readFileSync(path.join(scratch, 'composer.json'), 'utf8')) : null;
let link = null;
try { link = fs.readlinkSync(path.join(scratch, 'auth.json')); } catch { /* no link */ }
fs.appendFileSync(log, JSON.stringify({ argv, env: Object.keys(process.env), manifest, link, cwd: process.cwd() }) + '\\n');
if (argv[1] === 'update') {
  if (mode === 'advisory' && !(manifest.config.audit?.ignore || []).includes('PKSA-abcd-efgh-ijkl')) {
    process.stderr.write('  Problem 1\\n    - Root composer.json requires magento/product-community-edition 2.4.9 -> satisfiable by magento/product-community-edition[2.4.9].\\n    - magento/product-community-edition 2.4.9 requires predis/predis ^2.0 -> found predis/predis[2.0.0] but these were not loaded, because they are affected by security advisories ("PKSA-abcd-efgh-ijkl", "CVE-2026-12345").\\n');
    process.exit(2);
  }
  if (mode === 'composer-2.2' && argv.includes('--no-audit')) { process.stderr.write('The "--no-audit" option does not exist.\\n'); process.exit(1); }
  const wanted = Object.keys(manifest.require).filter(n => !n.startsWith('magento/'));
  if (mode === 'pinned' && wanted.includes('vendor/ext') && manifest.require['vendor/ext'] === '^4.2') {
    process.stderr.write('  Problem 1\\n    - Root composer.json requires vendor/ext ^4.2, but only vendor/ext[5.0.0] supports the target.\\n');
    process.exit(2);
  }
  const hosts = (manifest.repositories || []).map(r => new URL(r.url).host);
  if (hosts.includes('packages.private.example')) {
    process.stderr.write("The 'https://packages.private.example/packages.json' URL required authentication (HT\\nTP 401).\\n");
    process.exit(2);
  }
  const missing = wanted.find(n => (n.startsWith('private/') || n.startsWith('other/')) && !hosts.includes('packages.private.example'));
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
  if (mode === 'unshared-archive') process.exit(0);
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
    // Run directly as `composer`, the binary name is not part of argv; the fake models it as argv[0].
    writeFileSync(join(dir, 'composer'), '#!/usr/bin/env node\n' + resolveFake.replace('process.argv.slice(2)', "['composer', ...process.argv.slice(2)]"), { mode: 0o755 });
    writeFileSync(join(dir, 'mode.txt'), mode);
    writeFileSync(join(dir, 'auth.json'), '{"http-basic":{"repo.example.com":{"username":"SENTINEL-USER","password":"SENTINEL-PASS"}}}');
    writeFileSync(join(dir, 'composer.json'), JSON.stringify(project || {
      require: { 'magento/product-community-edition': '2.4.4', 'vendor/ext': '^1.0', 'vendor/other': '^2.0', 'magento/framework': '*', php: '>=8.1' },
      repositories: [{ type: 'composer', url: 'https://repo.magento.com/' }, { type: 'vcs', url: 'git@github.com:x/y.git' },
        { type: 'composer', url: 'https://user:pw@private.example.com/' }], 'minimum-stability': 'stable' }));
    const result = spawnSync('python3', ['-B', join(root, '.claude/scripts/composer_probe.py'),
      '--project-root', dir, ...args, ...(args.includes('--on-host') ? [] : ['--', process.execPath, join(dir, 'fake.cjs')])],
    { encoding: 'utf8', timeout: 30000, env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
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
  assert.equal(manifest.require['vendor/ext'], '^1.0');
  assert.equal(manifest.require['vendor/other'], '^2.0');
  assert.equal(output.data.packages[0].projectConstraint, '^1.0');
  assert.deepEqual(manifest.repositories, [{ type: 'composer', url: 'https://repo.magento.com/' }]);
  assert.equal(manifest.require['magento/framework'], undefined);
  assert.ok(!calls[0].env.includes('COMPOSER_AUTH'));
});

test('resolve does not silently widen a project constraint to a compatible newer major', () => {
  const { result, calls } = resolveRun('pinned', RESOLVE, { require: { 'vendor/ext': '^4.2' } });
  assert.equal(result.status, 0, result.stderr);
  const { data } = JSON.parse(result.stdout);
  assert.equal(data.combined, false);
  assert.equal(data.packages[0].status, 'UNRESOLVABLE');
  assert.equal(data.packages[0].projectConstraint, '^4.2');
  assert.ok(calls.every(c => !c.manifest.require['vendor/ext'] || c.manifest.require['vendor/ext'] === '^4.2'));
});

test('resolve reports an advisory-blocked product without bypassing advisories or changing the target', () => {
  const { result, calls } = resolveRun('advisory', RESOLVE);
  assert.equal(result.status, 0, result.stderr);
  const { data } = JSON.parse(result.stdout);
  assert.equal(data.product.kind, 'advisory');
  assert.equal(data.product.status, 'UNRESOLVABLE');
  assert.deepEqual(data.product.advisoryIds, ['CVE-2026-12345', 'PKSA-abcd-efgh-ijkl']);
  assert.ok(data.product.blockers.some(line => line.includes('predis/predis ^2.0')));
  assert.ok(data.packages.every(p => p.status === 'UNKNOWN' && p.reason === 'target-product-advisory-blocked'));
  assert.ok(calls.every(c => c.manifest.require['magento/product-community-edition'] === '2.4.9'));
  assert.ok(calls.every(c => !c.manifest.config.audit && !c.argv.includes('--no-security-blocking')));
});

test('an approved ID-specific advisory exception stays in the scratch manifest and is marked as an exception', () => {
  const { result, calls } = resolveRun('advisory', [...RESOLVE, '--audit-ignore', 'PKSA-abcd-efgh-ijkl,CVE-2026-12345']);
  assert.equal(result.status, 0, result.stderr);
  const { data } = JSON.parse(result.stdout);
  assert.deepEqual(data.advisoryException, { ids: ['CVE-2026-12345', 'PKSA-abcd-efgh-ijkl'], scope: 'scratch-only' });
  assert.equal(data.product.resolvedUnderException, true);
  assert.ok(data.packages.every(p => p.status === 'RESOLVED' && p.resolvedUnderException === true));
  assert.ok(calls.every(c => c.argv.includes('--working-dir=var/commerce-upgrade/tools/resolve') && !c.argv.includes('--no-security-blocking')));
  assert.deepEqual(calls[0].manifest.config.audit.ignore, ['CVE-2026-12345', 'PKSA-abcd-efgh-ijkl']);
});

test('--audit-ignore rejects malformed ids and every operation except resolve', () => {
  for (const bad of ['x;rm', 'PKSA-zz', '*', 'CVE-26-1']) {
    const { result, calls } = resolveRun('ok', [...RESOLVE, '--audit-ignore', bad]);
    assert.equal(result.status, 1, bad);
    assert.equal(calls.length, 0);
  }
  const other = run('ok', ['--op', 'outdated', '--audit-ignore', 'CVE-2026-12345']);
  assert.equal(other.result.status, 1);
  assert.equal(other.seen, null);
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

test('resolve queues the Cloud and Quality Patches packages first on a project with more requirements than the cap', () => {
  const require = { 'magento/magento-cloud-patches': '1.0.21', 'magento/quality-patches': '^1.1' };
  for (let i = 0; i < 200; i++) require[`aaa/pkg-${String(i).padStart(3, '0')}`] = '^1.0';
  const { result, calls } = resolveRun('conflict', RESOLVE, { require });
  assert.equal(result.status, 0, result.stderr);
  const names = JSON.parse(result.stdout).data.packages.map((p) => p.name);
  assert.deepEqual(names.slice(0, 2), ['magento/magento-cloud-patches', 'magento/quality-patches']);
  assert.equal(names.length, 150);
  const first = Object.keys(calls.find((c) => c.argv[1] === 'update').manifest.require);
  assert.ok(first.includes('magento/magento-cloud-patches') && first.includes('magento/quality-patches'));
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
  assert.equal(byName['private/mod'].reason, 'repository-credentials-unavailable');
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

test('resolve omits --no-audit on Composer < 2.4 and links the project auth.json only while it runs', () => {
  const modern = resolveRun('ok', RESOLVE);
  const data = JSON.parse(modern.result.stdout).data;
  assert.deepEqual(data.composer, { binary: 'composer', version: '2.11', onHost: false });
  assert.ok(modern.calls[0].argv.includes('--no-audit'));
  assert.equal(modern.calls[0].link, '../../../../auth.json', 'a relative link to the project auth.json exists during the run');
  assert.doesNotMatch(modern.result.stdout + modern.result.stderr, /SENTINEL/, 'the helper never reads or prints auth.json');
  const old = resolveRun('composer-2.2', RESOLVE);
  assert.equal(old.result.status, 0, old.result.stderr);
  assert.equal(JSON.parse(old.result.stdout).data.combined, true);
  assert.ok(!old.calls[0].argv.includes('--no-audit'), 'Composer 2.2 has no --no-audit');
});

test('the auth.json link is removed afterwards and never replaces a real file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'composer-authlink-'));
  try {
    writeFileSync(join(dir, 'fake.cjs'), resolveFake);
    writeFileSync(join(dir, 'mode.txt'), 'ok');
    writeFileSync(join(dir, 'composer.json'), JSON.stringify({ require: { 'vendor/ext': '^1.0' } }));
    const base = ['-B', join(root, '.claude/scripts/composer_probe.py'), '--project-root', dir];
    const tail = ['--', process.execPath, join(dir, 'fake.cjs')];
    assert.equal(spawnSync('python3', [...base, ...RESOLVE, ...tail], { encoding: 'utf8' }).status, 0);
    assert.ok(!readdirSync(join(dir, 'var/commerce-upgrade/tools/resolve')).includes('auth.json'), 'link removed after the run');
    writeFileSync(join(dir, 'var/commerce-upgrade/tools/resolve/auth.json'), '{}');
    assert.equal(spawnSync('python3', [...base, ...RESOLVE, ...tail], { encoding: 'utf8' }).status, 0);
    assert.equal(readFileSync(join(dir, 'var/commerce-upgrade/tools/resolve/auth.json'), 'utf8'), '{}', 'a real file is left alone');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('resolve marks a package UNKNOWN (not UNRESOLVABLE) when a repository was skipped for embedding credentials', () => {
  const { result } = resolveRun('ok', RESOLVE, {
    require: { 'vendor/ext': '^1.0', 'private/mod': '^1.0', 'other/mod': '^1.0' },
    repositories: [{ type: 'composer', url: 'https://repo.magento.com/' }, { type: 'composer', url: 'https://user:pw@private.example.com/' }] });
  assert.equal(result.status, 0, result.stderr);
  const { data } = JSON.parse(result.stdout);
  const mod = data.packages.find(p => p.name === 'private/mod');
  assert.equal(mod.status, 'UNKNOWN');
  assert.equal(mod.reason, 'repository-skipped', 'the vendor matches the skipped repository host');
  const other = data.packages.find(p => p.name === 'other/mod');
  assert.equal(other.status, 'UNKNOWN', 'a skipped repository may hold any missing package');
  assert.equal(other.reason, 'not-found-in-reachable-repositories', 'no attribution is claimed without a vendor match');
  assert.doesNotMatch(result.stdout, /user:pw|private\.example/);
});

test('resolve runs Composer on the host with --on-host and refuses it together with a container prefix', () => {
  const { result, calls } = resolveRun('ok', [...RESOLVE, '--on-host']);
  assert.equal(result.status, 0, result.stderr);
  const { data } = JSON.parse(result.stdout);
  assert.equal(data.composer.onHost, true);
  assert.equal(data.combined, true);
  assert.deepEqual(calls[0].argv.slice(0, 2), ['composer', 'update']);
  const dir = mkdtempSync(join(tmpdir(), 'composer-onhost-'));
  try {
    writeFileSync(join(dir, 'composer.json'), JSON.stringify({ require: { 'vendor/ext': '^1.0' } }));
    const both = spawnSync('python3', ['-B', join(root, '.claude/scripts/composer_probe.py'), '--project-root', dir,
      ...RESOLVE, '--on-host', '--', 'docker', 'exec', 'php'], { encoding: 'utf8' });
    assert.equal(both.status, 1);
    assert.match(both.stderr, /--on-host takes no container prefix/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('resolve and fetch report var-not-shared instead of a misleading not-found when the container cannot see var/', () => {
  const dir = mkdtempSync(join(tmpdir(), 'composer-unshared-'));
  try {
    writeFileSync(join(dir, 'fake.cjs'), resolveFake);
    writeFileSync(join(dir, 'mode.txt'), 'unshared');
    writeFileSync(join(dir, 'composer.json'), JSON.stringify({ require: { 'vendor/ext': '^1.0' } }));
    const base = ['-B', join(root, '.claude/scripts/composer_probe.py'), '--project-root', dir];
    const tail = ['--', process.execPath, join(dir, 'fake.cjs')];
    const resolved = spawnSync('python3', [...base, ...RESOLVE, '--sync-attempts', '1', ...tail], { encoding: 'utf8', timeout: 30000 });
    assert.equal(resolved.status, 1);
    assert.equal(JSON.parse(resolved.stdout).kind, 'var-not-shared');
    assert.match(JSON.parse(resolved.stdout).detail, /--on-host/);
    assert.equal(existsSync(join(dir, 'calls.jsonl')), false, 'Composer is never run against a manifest it cannot see');
    writeFileSync(join(dir, 'mode.txt'), 'ok');
    assert.equal(spawnSync('python3', [...base, ...RESOLVE, ...tail], { encoding: 'utf8' }).status, 0);
    writeFileSync(join(dir, 'mode.txt'), 'unshared-archive');
    const fetched = spawnSync('python3', [...base, '--op', 'fetch', '--package', 'vendor/ext', '--version', '2.0.0', ...tail], { encoding: 'utf8' });
    assert.equal(fetched.status, 1);
    assert.equal(JSON.parse(fetched.stdout).kind, 'var-not-shared');
  } finally { rmSync(dir, { recursive: true, force: true }); }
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

test('composer probe accepts a plain non-root user for the container prefix', () => {
  const check = (prefix) => spawnSync('python3', ['-B', '-c', `
import sys, json
sys.path.insert(0, ${JSON.stringify(join(root, '.claude/scripts'))})
import composer_probe as m
try: print(json.dumps(m.prefix_argv(json.loads(sys.argv[1]))))
except ValueError: print("rejected")
`, JSON.stringify(prefix)], { encoding: 'utf8' }).stdout.trim();
  assert.equal(check(['docker', 'exec', '-u', 'www-data', 'php']), '["docker", "exec", "-u", "www-data", "php"]');
  assert.equal(check(['docker', 'exec', '--user', 'app', 'php']), '["docker", "exec", "--user", "app", "php"]');
  for (const bad of [['docker', 'exec', '-u', 'root', 'php'], ['docker', 'exec', '-u', '0', 'php'],
    ['docker', 'exec', '--user', 'www-data:root', 'php'], ['docker', 'exec', '-u']]) assert.equal(check(bad), 'rejected', bad.join(' '));
});
