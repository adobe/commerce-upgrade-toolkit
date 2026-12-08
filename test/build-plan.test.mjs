// Copyright 2026 Adobe. All rights reserved.
// Licensed under the Apache License, Version 2.0.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const builder = join(root, '.claude/scripts/build_plan.py');
const reviewer = join(root, '.claude/scripts/review_change_plan.py');
const gate = join(root, '.claude/scripts/security_gate.py');
const sha = (v) => createHash('sha256').update(v).digest('hex');
const TARGET = 'app/code/Acme/Widget/etc/di.xml';
const REF = 'vendor/magento/module-x/etc/di.xml';

function put(dir, path, content) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}

function fixture(run) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'build-plan-')));
  try {
    put(dir, TARGET, '<config/>\n');
    put(dir, REF, '<reference/>\n');
    put(dir, '.commerce-upgrade/review/di.proposed.txt', '<config><changed/></config>\n');
    run(dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const build = (dir, extra = [], base = {}) => spawnSync('python3', ['-B', builder, '--project-root', dir,
  '--name', 'fix-1', '--agent', base.agent ?? 'commerce-developer', '--environment', 'local',
  '--from-version', '2.4.7', '--to-version', '2.4.8', '--hop', '1', '--chunk', '3',
  '--issue', 'source', 'BC-reviewed', '--source', 'BC-reviewed', REF, '-',
  '--change', base.path ?? TARGET, base.after ?? '.commerce-upgrade/review/di.proposed.txt', ...extra], { encoding: 'utf8' });

test('a built plan passes the real review and gate checks and is bound to the file bytes', () => fixture((dir) => {
  const result = build(dir);
  assert.equal(result.status, 0, result.stderr);
  const out = JSON.parse(result.stdout);
  assert.equal(out.consent, 'not-recorded');
  assert.equal(out.plan, '.commerce-upgrade/review/fix-1.json');
  const planBytes = readFileSync(join(dir, out.plan));
  assert.equal(out.planSha256, sha(planBytes));
  const plan = JSON.parse(planBytes);
  assert.equal(plan.evidenceSha256, sha(readFileSync(join(dir, out.evidence))));
  assert.equal(plan.changes[0].beforeSha256, sha('<config/>\n'));
  assert.equal(plan.changes[0].afterSha256, sha('<config><changed/></config>\n'));

  const reviewed = spawnSync('python3', ['-B', reviewer, 'review', out.plan, '--project-root', dir], { encoding: 'utf8' });
  assert.equal(reviewed.status, 0, reviewed.stderr);
  assert.equal(JSON.parse(reviewed.stdout).planSha256, out.planSha256);
  assert.ok(existsSync(join(dir, `.commerce-upgrade/review/review-receipt-${out.planSha256.slice(0, 12)}.json`)));
  assert.match(JSON.parse(reviewed.stdout).changes[0].exactDiff, /\+<config><changed\/><\/config>/);
}));

test('rebuilding after the proposed content changes yields a new consistent plan', () => fixture((dir) => {
  const first = JSON.parse(build(dir).stdout);
  put(dir, '.commerce-upgrade/review/di.proposed.txt', '<config><other/></config>\n');
  const second = build(dir);
  assert.equal(second.status, 0, second.stderr);
  const out = JSON.parse(second.stdout);
  assert.notEqual(out.planSha256, first.planSha256);
  const reviewed = spawnSync('python3', ['-B', reviewer, 'review', out.plan, '--project-root', dir], { encoding: 'utf8' });
  assert.equal(reviewed.status, 0, reviewed.stderr);
}));

test('creating and deleting files are supported', () => fixture((dir) => {
  const created = build(dir, [], { path: 'app/code/Acme/Widget/etc/new.xml' });
  assert.equal(created.status, 0, created.stderr);
  const plan = JSON.parse(readFileSync(join(dir, '.commerce-upgrade/review/fix-1.json'), 'utf8'));
  assert.deepEqual([plan.changes[0].before, plan.changes[0].beforeSha256], [null, null]);
  const removed = build(dir, [], { after: '-' });
  assert.equal(removed.status, 0, removed.stderr);
  const gone = JSON.parse(readFileSync(join(dir, '.commerce-upgrade/review/fix-1.json'), 'utf8'));
  assert.deepEqual([gone.changes[0].after, gone.changes[0].afterSha256], [null, null]);
  const reviewed = spawnSync('python3', ['-B', reviewer, 'review', '.commerce-upgrade/review/fix-1.json', '--project-root', dir], { encoding: 'utf8' });
  assert.equal(reviewed.status, 0, reviewed.stderr);
}));

test('secret, vendor and out-of-role paths are refused before anything is read or written', () => fixture((dir) => {
  put(dir, 'app/etc/env.php', '<?php return ["key" => "TOP-SECRET-VALUE"];\n');
  for (const [path, agent, reason] of [['app/etc/env.php', 'commerce-developer', /never-write-path/],
    ['vendor/magento/module-x/etc/di.xml', 'commerce-developer', /never-write-path/],
    ['app/code/Acme/Widget/Test/Unit/ATest.php', 'commerce-developer', /outside-role-scope/],
    [TARGET, 'commerce-qa-engineer', /outside-role-scope/],
    [TARGET, 'commerce-upgrade-researcher', /outside-role-scope/],
    [TARGET, 'no-such-agent', /unknown-agent/]]) {
    const result = build(dir, [], { path, agent });
    assert.equal(result.status, 1, `${agent}:${path}`);
    assert.match(result.stderr, reason);
    assert.doesNotMatch(result.stdout + result.stderr, /TOP-SECRET-VALUE/);
  }
  assert.equal(existsSync(join(dir, '.commerce-upgrade/review/fix-1.json')), false, 'no plan is left behind');
  assert.deepEqual(readdirSync(join(dir, '.commerce-upgrade/review')).filter((n) => n.endsWith('.before') || n.endsWith('.after')), []);
}));

test('malformed input is rejected with a reason and nothing is written', () => fixture((dir) => {
  const attempts = [
    [[], { after: 'app/code/Acme/Widget/etc/di.xml' }, /AFTER must be a file directly inside/],
    [[], { after: '.commerce-upgrade/review/../../x' }, /AFTER must be a file directly inside/],
    [[], { after: '.commerce-upgrade/review/missing.txt' }, /invalid input/],
    [['--change', TARGET, '.commerce-upgrade/review/di.proposed.txt'], {}, /duplicate --change path/],
    [['--sensitive', 'app/code/Other/x.xml'], {}, /not one of the --change paths/],
  ];
  for (const [extra, base, reason] of attempts) {
    const result = build(dir, extra, base);
    assert.equal(result.status, 1, JSON.stringify([extra, base]));
    assert.match(result.stderr, reason);
  }
  put(dir, '.commerce-upgrade/review/same.txt', '<config/>\n');
  const same = build(dir, [], { after: '.commerce-upgrade/review/same.txt' });
  assert.match(same.stderr, /no change for/);
  put(dir, '.commerce-upgrade/review/bin.txt', Buffer.from([0xff, 0xfe, 0x00]));
  assert.match(build(dir, [], { after: '.commerce-upgrade/review/bin.txt' }).stderr, /not UTF-8/);
  const wrongIssue = spawnSync('python3', ['-B', builder, '--project-root', dir, '--name', 'x', '--agent', 'commerce-developer',
    '--environment', 'local', '--from-version', '2.4.7', '--to-version', '2.4.8', '--hop', '1', '--chunk', '3',
    '--issue', 'source', 'BC-unknown', '--change', TARGET, '.commerce-upgrade/review/di.proposed.txt'], { encoding: 'utf8' });
  assert.match(wrongIssue.stderr, /must be one of the --source ids/);
  const badSource = spawnSync('python3', ['-B', builder, '--project-root', dir, '--name', 'x', '--agent', 'commerce-developer',
    '--environment', 'local', '--from-version', '2.4.7', '--to-version', '2.4.8', '--hop', '1', '--chunk', '3',
    '--issue', 'source', 'BC-a', '--source', 'BC-a', 'https://example.com/doc', '-', '--change', TARGET,
    '.commerce-upgrade/review/di.proposed.txt'], { encoding: 'utf8' });
  assert.match(badSource.stderr, /needs its sha256/);
  assert.equal(existsSync(join(dir, '.commerce-upgrade/review/fix-1.json')), false);
}));

test('a sensitive path built here still needs the human approval at the gate', () => fixture((dir) => {
  const result = build(dir, ['--sensitive', TARGET]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(readFileSync(join(dir, '.commerce-upgrade/review/fix-1.json'), 'utf8')).changes[0].sensitive, true);
}));

test('the builder is mirrored for both agent flavours', () => {
  assert.equal(readFileSync(join(root, '.github/scripts/build_plan.py'), 'utf8'),
    readFileSync(join(root, '.claude/scripts/build_plan.py'), 'utf8'));
});
