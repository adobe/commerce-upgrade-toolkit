// Copyright 2026 Adobe. All rights reserved.
// Licensed under the Apache License, Version 2.0.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, realpathSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const gateScript = join(root, '.claude/scripts/security_gate.py');
const sha = (value) => createHash('sha256').update(value).digest('hex');
const OK = 0, INVALID = 1, BLOCKED = 2, APPROVAL = 3;

// Controlled stand-in for Semgrep: emits canned Semgrep-shaped JSON, no network or real payloads.
const FAKE = `
import json, os, sys, time
mode = sys.argv[1]
log = sys.argv[2] if len(sys.argv) > 2 else None
seen = sorted(os.path.relpath(os.path.join(d, f), ".") for d, _, fs in os.walk(".") for f in fs if f != ".semgrepignore")
if log:
    open(log, "a").write("\\n".join(seen) + "\\n")
def out(results, skipped=()):
    print(json.dumps({"results": results, "errors": [],
                      "paths": {"scanned": seen, "skipped": [{"path": seen[0], "reason": r} for r in skipped]}}))
def finding(sev, name):
    return {"check_id": "x.commerce-upgrade." + name, "path": seen[0], "start": {"line": 7},
            "extra": {"severity": "ERROR", "message": "simulated", "metadata": {"commerce_upgrade_severity": sev,
            "remediation": "simulated remediation"}}}
if mode == "clean":
    out([])
elif mode == "skipped":
    out([], ["too_big"])
elif mode == "emptyscan":
    print(json.dumps({"results": [], "errors": [], "paths": {"scanned": [], "skipped": []}}))
elif mode == "nopaths":
    print(json.dumps({"results": [], "errors": []}))
elif mode in ("high", "critical", "medium"):
    out([finding(mode.upper(), "sim-" + mode)])
elif mode == "crash":
    sys.exit(3)
elif mode == "hang":
    time.sleep(30)
elif mode == "garbage":
    print("not json")
elif mode == "shape":
    print(json.dumps({"results": "nope"}))
elif mode == "errors":
    print(json.dumps({"results": [], "errors": [{"message": "parse failure"}]}))
`;

function scanner(dir, mode, log) {
  const script = join(dir, 'fake_scanner.py');
  writeFileSync(script, FAKE);
  return JSON.stringify(['python3', script, mode, ...(log ? [log] : [])]);
}

function put(dir, path, content) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}

function fixture(run) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'commerce-upgrade-gate-test-'));
  try { run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

// changes: [{ path, after (string|null), before (string|null), sensitive? }]
const writePolicySha = sha(readFileSync(join(root, '.claude/scripts/write-policy.json')));

// Mirrors the receipt review_change_plan.py writes after a completed review of this exact plan.
function writeReceipt(dir, planSha, overrides = {}) {
  put(dir, `.commerce-upgrade/review/review-receipt-${planSha.slice(0, 12)}.json`, JSON.stringify({
    schemaVersion: 1, event: 'reviewed', planSha256: planSha, reviewPolicySha256: writePolicySha,
    blockers: [], ...overrides }));
}

function makePlan(dir, { hop = 1, chunk = 3, name, changes, issue, reviewed = true }) {
  const entries = changes.map((c, i) => {
    const entry = { path: c.path, before: null, after: null, beforeSha256: null, afterSha256: null,
      diffSha256: sha(`diff-${c.path}`), sensitive: Boolean(c.sensitive), ...(issue ? { issue } : {}) };
    if (c.before !== null && c.before !== undefined) {
      entry.before = `.commerce-upgrade/review/h${hop}c${chunk}-${i}.before`;
      put(dir, entry.before, c.before);
      entry.beforeSha256 = sha(c.before);
    }
    if (c.after !== null && c.after !== undefined) {
      entry.after = `.commerce-upgrade/review/h${hop}c${chunk}-${i}.after`;
      put(dir, entry.after, c.after);
      entry.afterSha256 = sha(c.after);
    }
    return entry;
  });
  const plan = { agent: 'commerce-developer', kind: 'patch', hop, chunk, changes: entries };
  const rel = `.commerce-upgrade/review/${name ?? `plan-h${hop}c${chunk}`}.json`;
  const text = JSON.stringify(plan);
  put(dir, rel, text);
  if (reviewed) writeReceipt(dir, sha(text));
  return { rel, sha: sha(text) };
}

function gate(dir, action, args, mode, extra = []) {
  const scan = ['gate', 'approve', 'final', 'changed-scan'].includes(action)
    ? ['--scanner-cmd', scanner(dir, mode ?? 'clean')] : [];
  return spawnSync('python3', ['-B', gateScript, action, ...args, '--project-root', dir, ...scan, ...extra],
    { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
}

function approveWithTty(dir, plan, answer, { user, extra = [], env = {} } = {}) {
  const driver = `
import os, pty, sys
pid, fd = pty.fork()
if pid == 0:
    os.execv(sys.executable, [sys.executable, "-B"] + sys.argv[1:])
os.write(fd, sys.stdin.read().encode())
out = b""
while True:
    try:
        chunk = os.read(fd, 4096)
    except OSError:
        break
    if not chunk:
        break
    out += chunk
_, status = os.waitpid(pid, 0)
sys.stdout.write(out.decode("utf-8", "replace"))
sys.exit(os.waitstatus_to_exitcode(status))
`;
  return spawnSync('python3', ['-c', driver, gateScript, 'approve', plan.rel, '--expected-plan-sha256', plan.sha,
    '--project-root', dir, '--scanner-cmd', scanner(dir, 'clean'), ...extra],
  { input: answer === null ? '' : answer + '\n', encoding: 'utf8',
    env: { ...process.env, ...(user ? { USER: user, LOGNAME: user } : {}), ...env } });
}

const PLAIN = 'app/code/Acme/Widget/Model/Helper.php';
const SENSITIVE = 'app/code/Acme/Widget/etc/events.xml';
const HIGHEST = 'app/code/Acme/Widget/etc/acl.xml';
const php = '<?php\nclass Helper {}\n';

test('clean generated code passes the gate and verifies', () => fixture((dir) => {
  const plan = makePlan(dir, { changes: [{ path: PLAIN, before: null, after: php }] });
  const result = gate(dir, 'gate', [plan.rel], 'clean');
  assert.equal(result.status, OK, result.stdout + result.stderr);
  assert.match(result.stdout, /ACCEPTED/);
  assert.equal(gate(dir, 'verify', [plan.rel]).status, OK);
  assert.equal(existsSync(join(dir, PLAIN)), false, 'gate must not write into the project tree');
}));

for (const severity of ['high', 'critical']) {
  test(`simulated ${severity} finding blocks acceptance with a useful report`, () => fixture((dir) => {
    const plan = makePlan(dir, { changes: [{ path: PLAIN, before: null, after: php }] });
    const result = gate(dir, 'gate', [plan.rel], severity);
    assert.equal(result.status, BLOCKED);
    assert.match(result.stdout, new RegExp(severity.toUpperCase()));
    assert.match(result.stdout, new RegExp(`${PLAIN}:7`));
    assert.match(result.stdout, new RegExp(`sim-${severity}`));
    assert.match(result.stdout, /simulated remediation/);
    assert.notEqual(gate(dir, 'verify', [plan.rel]).status, OK);
  }));
}

test('medium findings are reported but do not block at the default threshold', () => fixture((dir) => {
  const plan = makePlan(dir, { changes: [{ path: PLAIN, before: null, after: php }] });
  const result = gate(dir, 'gate', [plan.rel], 'medium');
  assert.equal(result.status, OK);
  assert.match(result.stdout, /MEDIUM/);
}));

for (const mode of ['crash', 'garbage', 'shape', 'errors']) {
  test(`scanner failure mode "${mode}" fails closed`, () => fixture((dir) => {
    const plan = makePlan(dir, { changes: [{ path: PLAIN, before: null, after: php }] });
    const result = gate(dir, 'gate', [plan.rel], mode);
    assert.equal(result.status, BLOCKED);
    assert.match(result.stdout, /BLOCKER: scanner-/);
    assert.notEqual(gate(dir, 'verify', [plan.rel]).status, OK);
  }));
}

test('missing scanner binary and scanner timeout block', () => fixture((dir) => {
  const plan = makePlan(dir, { changes: [{ path: PLAIN, before: null, after: php }] });
  const missing = spawnSync('python3', ['-B', gateScript, 'gate', plan.rel, '--project-root', dir,
    '--scanner-cmd', JSON.stringify(['/nonexistent/scanner'])], { encoding: 'utf8' });
  assert.equal(missing.status, BLOCKED);
  assert.match(missing.stdout, /scanner-unavailable/);
  const slow = gate(dir, 'gate', [plan.rel], 'hang', ['--timeout-seconds', '1']);
  assert.equal(slow.status, BLOCKED);
  assert.match(slow.stdout, /scanner-timeout/);
}));

test('a failed chunk stops the next chunk and rejected changes are never promoted', () => fixture((dir) => {
  const first = makePlan(dir, { chunk: 2, changes: [{ path: PLAIN, before: null, after: php }] });
  assert.equal(gate(dir, 'gate', [first.rel], 'high').status, BLOCKED);
  const second = makePlan(dir, { chunk: 3, changes: [{ path: 'app/code/Acme/Widget/Model/Other.php', before: null, after: php }] });
  const result = gate(dir, 'gate', [second.rel], 'clean');
  assert.equal(result.status, BLOCKED);
  assert.match(result.stdout, /previous-chunk-2-not-accepted/);
  assert.notEqual(gate(dir, 'verify', [second.rel, '--applied']).status, OK);
}));

test('an unrelated accepted plan in the same chunk does not hide a blocked finding', () => fixture((dir) => {
  const bad = makePlan(dir, { chunk: 2, changes: [{ path: PLAIN, before: null, after: php }] });
  const other = makePlan(dir, { chunk: 2, name: 'plan-other', changes: [{ path: 'app/code/Acme/Widget/Model/Other.php', before: null, after: php }] });
  assert.equal(gate(dir, 'gate', [bad.rel], 'high').status, BLOCKED);
  assert.equal(gate(dir, 'gate', [other.rel], 'clean').status, OK);
  const next = makePlan(dir, { chunk: 3, changes: [{ path: 'app/code/Acme/Widget/Model/Third.php', before: null, after: php }] });
  const result = gate(dir, 'gate', [next.rel], 'clean');
  assert.equal(result.status, BLOCKED);
  assert.match(result.stdout, /previous-chunk-2-not-accepted/);
}));

test('a corrected retry of the same finding supersedes its rejected record', () => fixture((dir) => {
  const bad = makePlan(dir, { chunk: 2, changes: [{ path: PLAIN, before: null, after: php }] });
  assert.equal(gate(dir, 'gate', [bad.rel], 'high').status, BLOCKED);
  const fixed = makePlan(dir, { chunk: 2, name: 'plan-fixed', changes: [{ path: PLAIN, before: null, after: php + '// fixed\n' }] });
  assert.equal(gate(dir, 'gate', [fixed.rel], 'clean').status, OK);
  const next = makePlan(dir, { chunk: 3, changes: [{ path: 'app/code/Acme/Widget/Model/Third.php', before: null, after: php }] });
  assert.equal(gate(dir, 'gate', [next.rel], 'clean').status, OK);
}));

test('a corrected plan for the same reviewed issue clears the blocker even with different files', () => fixture((dir) => {
  const issue = { kind: 'uct', id: 7 };
  const bad = makePlan(dir, { chunk: 2, issue, changes: [{ path: PLAIN, before: null, after: php }] });
  assert.equal(gate(dir, 'gate', [bad.rel], 'high').status, BLOCKED);
  const fixed = makePlan(dir, { chunk: 2, issue, name: 'plan-fixed-files', changes: [{ path: 'app/code/Acme/Widget/Model/Fixed.php', before: null, after: php }] });
  assert.equal(gate(dir, 'gate', [fixed.rel], 'clean').status, OK);
  const next = makePlan(dir, { chunk: 3, changes: [{ path: 'app/code/Acme/Widget/Model/Third.php', before: null, after: php }] });
  assert.equal(gate(dir, 'gate', [next.rel], 'clean').status, OK);
}));

test('normal non-sensitive chunks flow through in order once each gate passes', () => fixture((dir) => {
  const first = makePlan(dir, { chunk: 2, changes: [{ path: PLAIN, before: null, after: php }] });
  const second = makePlan(dir, { chunk: 3, changes: [{ path: 'app/code/Acme/Widget/Model/Other.php', before: null, after: php }] });
  assert.equal(gate(dir, 'gate', [first.rel], 'clean').status, OK);
  assert.equal(gate(dir, 'gate', [second.rel], 'clean').status, OK);
}));

test('rejection leaves unrelated developer changes and applied files untouched and reports recovery', () => fixture((dir) => {
  put(dir, 'app/code/Acme/Widget/Model/DevWork.php', '<?php // uncommitted developer work\n');
  put(dir, PLAIN, php);
  const developer = readFileSync(join(dir, 'app/code/Acme/Widget/Model/DevWork.php'), 'utf8');
  const plan = makePlan(dir, { changes: [{ path: PLAIN, before: '<?php\n// old\n', after: php }] });
  const result = gate(dir, 'gate', [plan.rel], 'critical');
  assert.equal(result.status, BLOCKED);
  assert.match(result.stdout, /RECOVERY: app\/code\/Acme\/Widget\/Model\/Helper\.php -> applied-rejected/);
  assert.equal(readFileSync(join(dir, 'app/code/Acme/Widget/Model/DevWork.php'), 'utf8'), developer);
  assert.equal(readFileSync(join(dir, PLAIN), 'utf8'), php);
}));

test('deleted files are listed rather than scanned and renames scan the new path', () => fixture((dir) => {
  const log = join(dir, 'scanned.log');
  const plan = makePlan(dir, { changes: [
    { path: 'app/code/Acme/Widget/Model/Old.php', before: php, after: null },
    { path: 'app/code/Acme/Widget/Model/New.php', before: null, after: php }] });
  const result = spawnSync('python3', ['-B', gateScript, 'gate', plan.rel, '--project-root', dir,
    '--scanner-cmd', scanner(dir, 'clean', log)], { encoding: 'utf8' });
  assert.equal(result.status, OK, result.stdout + result.stderr);
  const scanned = readFileSync(log, 'utf8');
  assert.match(scanned, /New\.php/);
  assert.doesNotMatch(scanned, /Old\.php/);
  const record = JSON.parse(readFileSync(join(dir, '.commerce-upgrade/review', readRecord(dir)), 'utf8'));
  assert.deepEqual(record.deleted, ['app/code/Acme/Widget/Model/Old.php']);
}));

function readRecord(dir) {
  const out = spawnSync('python3', ['-c', 'import os,sys;print([f for f in os.listdir(sys.argv[1]) if f.startswith("security-gate-")][0])',
    join(dir, '.commerce-upgrade/review')], { encoding: 'utf8' });
  return out.stdout.trim();
}

test('sensitive changes require approval even when the scan is clean', () => fixture((dir) => {
  const plan = makePlan(dir, { changes: [{ path: SENSITIVE, before: null, after: '<config/>\n' }] });
  const result = gate(dir, 'gate', [plan.rel], 'clean');
  assert.equal(result.status, APPROVAL);
  assert.match(result.stdout, /SENSITIVE: app\/code\/Acme\/Widget\/etc\/events\.xml/);
  assert.match(result.stdout, /PENDING-APPROVAL/);
  assert.notEqual(gate(dir, 'verify', [plan.rel]).status, OK);
}));

test('plan-marked sensitive changes require approval regardless of path', () => fixture((dir) => {
  const plan = makePlan(dir, { changes: [{ path: PLAIN, before: null, after: php, sensitive: true }] });
  assert.equal(gate(dir, 'gate', [plan.rel], 'clean').status, APPROVAL);
}));

test('missing, non-interactive, cancelled, wrong or forged approval never accepts', () => fixture((dir) => {
  const plan = makePlan(dir, { changes: [{ path: SENSITIVE, before: null, after: '<config/>\n' }] });
  const base = ['approve', plan.rel, '--expected-plan-sha256', plan.sha];
  // Piped (agent-style) input is rejected: no terminal.
  const piped = spawnSync('python3', ['-B', gateScript, ...base, '--project-root', dir,
    '--scanner-cmd', scanner(dir, 'clean')], { input: `APPROVE ${plan.sha.slice(0, 12)}\n`, encoding: 'utf8' });
  assert.equal(piped.status, APPROVAL);
  // Cancelled / wrong phrase on a real terminal.
  assert.equal(approveWithTty(dir, plan, '').status, APPROVAL);
  assert.equal(approveWithTty(dir, plan, 'yes').status, APPROVAL);
  // A forged record is not accepted.
  put(dir, `.commerce-upgrade/review/security-approval-hop1-chunk3-${plan.sha.slice(0, 12)}.json`, JSON.stringify({
    schemaVersion: 1, decision: 'approved', interactive: false, operator: 'agent',
    planSha256: plan.sha, policySha256: 'x', files: {} }));
  assert.equal(gate(dir, 'gate', [plan.rel], 'clean').status, APPROVAL);
  // Approval is refused outright while the scan is blocked.
  const blocked = spawnSync('python3', ['-B', gateScript, ...base, '--project-root', dir,
    '--scanner-cmd', scanner(dir, 'high')], { encoding: 'utf8' });
  assert.equal(blocked.status, BLOCKED);
}));

test('live human approval is bound to the plan and then allows acceptance', () => fixture((dir) => {
  const plan = makePlan(dir, { changes: [{ path: SENSITIVE, before: null, after: '<config/>\n' }] });
  const approved = approveWithTty(dir, plan, `APPROVE ${plan.sha.slice(0, 12)}`);
  assert.equal(approved.status, OK, approved.stdout + approved.stderr);
  assert.equal(gate(dir, 'gate', [plan.rel], 'clean').status, OK);
  assert.equal(gate(dir, 'verify', [plan.rel]).status, OK);
  // A High finding on a later re-run still blocks despite the existing approval.
  assert.equal(gate(dir, 'gate', [plan.rel], 'high').status, BLOCKED);
  // Changing the plan invalidates the approval (new plan hash).
  const changed = makePlan(dir, { name: 'plan-changed', changes: [{ path: SENSITIVE, before: null, after: '<config>x</config>\n' }] });
  assert.equal(gate(dir, 'gate', [changed.rel], 'clean').status, APPROVAL);
}));

test('post-upgrade scan covers files from every hop and blocks on findings or missing gates', () => fixture((dir) => {
  const log = join(dir, 'final.log');
  const hop1 = makePlan(dir, { hop: 1, chunk: 3, changes: [{ path: 'app/code/Acme/A/Model/One.php', before: null, after: php }] });
  const hop2 = makePlan(dir, { hop: 2, chunk: 3, changes: [{ path: 'app/code/Acme/B/Model/Two.php', before: null, after: php },
    { path: 'app/code/Acme/B/Model/Gone.php', before: php, after: null }] });
  assert.equal(gate(dir, 'gate', [hop1.rel], 'clean').status, OK);
  assert.equal(gate(dir, 'gate', [hop2.rel], 'clean').status, OK);
  put(dir, 'app/code/Acme/A/Model/One.php', php);
  put(dir, 'app/code/Acme/B/Model/Two.php', php);
  const run = (mode, plans) => spawnSync('python3', ['-B', gateScript, 'final', '--plans', ...plans,
    '--project-root', dir, '--scanner-cmd', scanner(dir, mode, log)], { encoding: 'utf8' });
  const ok = run('clean', [hop1.rel, hop2.rel]);
  assert.equal(ok.status, OK, ok.stdout + ok.stderr);
  const seen = readFileSync(log, 'utf8');
  assert.match(seen, /One\.php/);
  assert.match(seen, /Two\.php/);
  assert.doesNotMatch(seen, /Gone\.php/);
  assert.equal(JSON.parse(readFileSync(join(dir, '.commerce-upgrade/review/security-final-report.json'), 'utf8')).status, 'accepted');
  assert.equal(run('critical', [hop1.rel, hop2.rel]).status, BLOCKED);
  const hop3 = makePlan(dir, { hop: 3, chunk: 3, changes: [{ path: 'app/code/Acme/C/Model/Three.php', before: null, after: php }] });
  gate(dir, 'gate', [hop3.rel], 'high');
  const missing = run('clean', [hop1.rel, hop2.rel, hop3.rel]);
  assert.equal(missing.status, BLOCKED);
  assert.match(missing.stdout, /chunk-gate-not-accepted:hop3-chunk3/);
}));

test('CI changed-scan fails on blocking findings and scanner errors, passes when clean', () => fixture((dir) => {
  const git = (...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@example.invalid'); git('config', 'user.name', 't');
  put(dir, 'README.md', 'x\n');
  git('add', '-A'); git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD').stdout.trim();
  put(dir, PLAIN, php); put(dir, 'docs/notes.txt', 'ignored\n');
  git('add', '-A'); git('commit', '-q', '-m', 'change');
  const run = (mode) => spawnSync('python3', ['-B', gateScript, 'changed-scan', '--base', base, '--head', 'HEAD',
    '--output', join(dir, 'report.json'), '--project-root', dir, '--scanner-cmd', scanner(dir, mode, join(dir, 'ci.log'))],
  { encoding: 'utf8' });
  assert.equal(run('clean').status, OK);
  assert.match(readFileSync(join(dir, 'ci.log'), 'utf8'), /Helper\.php/);
  assert.doesNotMatch(readFileSync(join(dir, 'ci.log'), 'utf8'), /notes\.txt/);
  assert.equal(run('high').status, BLOCKED);
  assert.equal(JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')).status, 'blocked');
  assert.equal(run('crash').status, BLOCKED);
  const bad = spawnSync('python3', ['-B', gateScript, 'changed-scan', '--base', 'no-such-rev', '--output',
    join(dir, 'r2.json'), '--project-root', dir, '--scanner-cmd', scanner(dir, 'clean')], { encoding: 'utf8' });
  assert.equal(bad.status, BLOCKED);
}));

test('workflows run CI only for PR updates and publish only merged release PRs', () => {
  const ci = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
  const publish = readFileSync(join(root, '.github/workflows/on-push-publish-to-npm.yml'), 'utf8');
  const ciEvents = ci.slice(ci.indexOf('\non:'), ci.indexOf('\npermissions:'));
  assert.match(ciEvents, /pull_request:\n    types: \[opened, synchronize, reopened, ready_for_review\]/);
  assert.doesNotMatch(ciEvents, /push:|schedule:|create:|closed|workflow_dispatch:|pull_request_target:/);
  const publishEvents = publish.slice(publish.indexOf('\non:'), publish.indexOf('\npermissions:'));
  assert.match(publishEvents, /pull_request:\n    types: \[closed\]\n    branches:\n      - "release\/\*"/);
  assert.doesNotMatch(publishEvents, /push:|create:|schedule:|workflow_dispatch:|pull_request_target:/);
  const jobs = publish.slice(publish.indexOf('\njobs:'));
  const build = jobs.slice(jobs.indexOf('\n  build-test:'), jobs.indexOf('\n  publish:'));
  const release = jobs.slice(jobs.indexOf('\n  publish:'));
  assert.match(build, /if: github\.event\.pull_request\.merged == true/);
  assert.match(build, /ref: \$\{\{ github\.event\.pull_request\.merge_commit_sha \}\}/);
  assert.match(build, /run: npm ci --ignore-scripts/);
  assert.match(build, /run: npm test/);
  assert.match(build, /timeout-minutes: \d+/);
  assert.doesNotMatch(build, /secrets\.|id-token|environment:/, 'the job that runs repo code must hold no credentials');
  assert.match(release, /needs: build-test/);
  assert.match(release, /environment: npm-release/);
  assert.match(release, /id-token: write/);
  assert.match(release, /timeout-minutes: \d+/);
  assert.match(release, /npm publish "dist\/\$TARBALL" --provenance/);
  assert.doesNotMatch(release, /actions\/checkout|npm (ci|install)|npm test|JS-DevTools/, 'publish job must not run repo code');
  assert.match(publish, /concurrency:/);
  assert.doesNotMatch(publish, /NPM_TOKEN|run: npm install/);
  for (const line of publish.split('\n').filter(entry => /^\s+- uses:/.test(entry))) {
    assert.match(line, /@[0-9a-f]{40} # v/, `action must be pinned to a commit SHA: ${line.trim()}`);
  }
});

test('CI workflow defines a least-privilege test and security job that cannot soft-fail', () => {
  const ci = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
  const job = ci.slice(ci.indexOf('\n  test:'), ci.indexOf('\n  dependency-review:'));
  assert.match(job, /name: Test and security \(Node 22\)/);
  assert.match(job, /permissions:\n      contents: read/);
  assert.match(job, /security_gate\.py changed-scan/);
  assert.match(job, /COMMERCE_UPGRADE_REQUIRE_SEMGREP: '1'/);
  assert.match(job, /run: npm test/);
  assert.doesNotMatch(job, /continue-on-error/);
  assert.doesNotMatch(job, /pull_request_target/);
  assert.doesNotMatch(ci, /pull_request_target/);
  assert.doesNotMatch(job, /\|\| true/);
  assert.doesNotMatch(job, /\$\{\{\s*github\.(?:head_ref|event\.pull_request\.title)/);
  for (const use of job.match(/uses: \S+/g)) assert.match(use, /@[0-9a-f]{40}$/, `${use} must be pinned to a SHA`);
  assert.match(job, /semgrep==\d+\.\d+\.\d+/);
});

test('agent instructions and the workflow carry the mandatory security rules', () => {
  const guardrail = readFileSync(join(root, '.claude/guardrails/secure-code-generation.md'), 'utf8');
  for (const phrase of [/parameterized/i, /Escape output/i, /unserialize/i, /ObjectManager/, /ACL/,
    /encryption/i, /payment/i, /secrets, tokens/i, /Disabling, skipping, weakening/i,
    /Report every security-sensitive change/i, /ambiguous/i, /never approval/i]) {
    assert.match(guardrail, phrase);
  }
  const agents = ['architect', 'developer', 'devops-engineer', 'documentation-engineer', 'frontend-developer',
    'qa-engineer', 'security-reviewer', 'upgrade-analyst'];
  for (const name of agents) {
    assert.match(readFileSync(join(root, `.claude/agents/commerce-${name}.md`), 'utf8'),
      /guardrails\/secure-code-generation\.md/, name);
    assert.match(readFileSync(join(root, `.github/agents/commerce-${name}.agent.md`), 'utf8'),
      /instructions\/secure-code-generation\.instructions\.md/, name);
  }
  assert.equal(readFileSync(join(root, '.github/instructions/secure-code-generation.instructions.md'), 'utf8')
    .includes('security_gate.py'), true);
  for (const file of ['.claude/commands/upgrade-hop-execute.md', '.github/skills/upgrade-hop-execute/SKILL.md']) {
    const text = readFileSync(join(root, file), 'utf8');
    assert.match(text, /security_gate\.py gate/);
    assert.match(text, /security_gate\.py verify <plan> --applied/);
    assert.match(text, /security_gate\.py final --plans/);
    assert.match(text, /approve <plan> --expected-plan-sha256/);
  }
  for (const script of ['security_gate.py', 'security-gate-policy.json', 'semgrep-magento-security.yml']) {
    assert.equal(readFileSync(join(root, '.github/scripts', script), 'utf8'),
      readFileSync(join(root, '.claude/scripts', script), 'utf8'), `${script} mirror drifted`);
  }
});

// Real rule tests: only when Semgrep is installed (CI installs it).
const semgrep = process.env.SEMGREP_BIN || 'semgrep';
const haveSemgrep = spawnSync(semgrep, ['--version'], { encoding: 'utf8' }).status === 0;
if (process.env.COMMERCE_UPGRADE_REQUIRE_SEMGREP === '1' && !haveSemgrep) throw new Error('COMMERCE_UPGRADE_REQUIRE_SEMGREP=1 but semgrep is not installed');
const RULE_CASES = [
  ['sql-injection-concat', 'app/code/A/B/Model/ResourceModel/R.php', '<?php\n$c->query("SELECT * FROM t WHERE id=" . $id);\n', 'HIGH'],
  ['unsafe-unserialize', 'app/code/A/B/Model/U.php', '<?php\n$x = unserialize($data);\n', 'HIGH'],
  ['code-execution', 'app/code/A/B/Model/E.php', '<?php\nshell_exec($cmd);\n', 'CRITICAL'],
  ['objectmanager-dynamic-class', 'app/code/A/B/Model/O.php', '<?php\n$this->objectManager->create($class);\n', 'HIGH'],
  ['xss-request-data-unescaped', 'app/code/A/B/view/frontend/templates/t.phtml', '<?php echo $block->getRequest()->getParam("q"); ?>\n', 'HIGH'],
  ['admin-controller-allows-all', 'app/code/A/B/Controller/Adminhtml/X/Save.php', '<?php\nclass Save { protected function _isAllowed() { return true; } }\n', 'HIGH'],
  ['hardcoded-credential', 'app/code/A/B/Model/C.php', '<?php\n$apiKey = "abcdef123456";\n', 'HIGH'],
  ['webapi-anonymous-write', 'app/code/A/B/etc/webapi.xml', '<routes><route url="/V1/x" method="POST"><service class="A" method="b"/><resources><resource ref="anonymous"/></resources></route></routes>\n', 'HIGH'],
  ['csp-wildcard-source', 'app/code/A/B/etc/csp_whitelist.xml', '<csp_whitelist><policies><policy id="script-src"><values><value id="x" type="host">*</value></values></policy></policies></csp_whitelist>\n', 'HIGH'],
  ['di-security-preference', 'app/code/A/B/etc/di.xml', '<config><preference for="Magento\\Framework\\Encryption\\Encryptor" type="A\\B\\Enc"/></config>\n', 'MEDIUM'],
];
RULE_CASES.push(['di-security-plugin', 'app/code/A/B/etc/di.xml', '<config>\n  <type name="Magento\\Framework\\Encryption\\Encryptor">\n    <plugin name="x" type="A\\B\\P"/>\n  </type>\n</config>\n', 'MEDIUM']);
RULE_CASES.push(
  ['outbound-http-call', 'app/code/A/B/Model/H.php', '<?php\n$ch = curl_init($url);\n', 'HIGH'],
  ['crypt-key-read', 'app/code/A/B/Model/K.php', '<?php\n$k = $this->deploymentConfig->get("crypt/key");\n$j = $c->getDeploymentConfig("crypt/key");\n', 'CRITICAL'],
  ['eval-base64-chain', 'app/code/A/B/Model/B.php', '<?php\neval(base64_decode($p));\n', 'CRITICAL'],
  ['new-admin-route', 'app/code/A/B/etc/adminhtml/routes.xml', '<config><router id="admin"><route id="x" frontName="x"/></router></config>\n', 'HIGH'],
);
const CLEAN_CASES = [
  ['app/code/A/B/Model/R.php', '<?php\n$this->productRepository->get($sku);\n$this->itemFactory->create($data);\n'],
  ['app/code/A/B/Model/ResourceModel/R.php', '<?php\n$c->query("SELECT * FROM t WHERE id = ?", [$id]);\n$select->where("id = ?", $id);\n'],
  ['app/code/A/B/Model/U.php', '<?php\n$x = unserialize($data, ["allowed_classes" => false]);\n'],
  ['app/code/A/B/view/frontend/templates/t.phtml', '<?= $escaper->escapeHtml($block->getRequest()->getParam("q")) ?>\n<?= $block->getChildHtml("x") ?>\n'],
  ['app/code/A/B/etc/webapi.xml', '<routes><route url="/V1/x" method="POST"><service class="A" method="b"/><resources><resource ref="A_B::manage"/></resources></route></routes>\n'],
];

test('Semgrep rules detect each implemented class and spare safe patterns', { skip: !haveSemgrep && 'semgrep not installed' }, () => fixture((dir) => {
  const rules = join(root, '.claude/scripts/semgrep-magento-security.yml');
  const scan = (path, content) => {
    const target = mkdtempSync(join(dir, 'case-'));
    put(target, path, content);
    const out = spawnSync(semgrep, ['scan', '--config', rules, '--json', '--quiet', '--metrics=off',
      '--disable-version-check', '.'], { cwd: target, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    const parsed = JSON.parse(out.stdout);
    assert.deepEqual(parsed.errors, []);
    return parsed.results;
  };
  for (const [rule, path, content, severity] of RULE_CASES) {
    const hit = scan(path, content).find((r) => r.check_id.endsWith(`commerce-upgrade.${rule}`));
    assert.ok(hit, `rule ${rule} did not fire`);
    assert.equal(hit.extra.metadata.commerce_upgrade_severity, severity);
  }
  for (const [path, content] of CLEAN_CASES) {
    assert.deepEqual(scan(path, content).map((r) => r.check_id), [], path);
  }
}));

test('skipped, oversized or unreported scan inputs fail closed', () => fixture((dir) => {
  const plan = makePlan(dir, { changes: [{ path: PLAIN, before: null, after: php }] });
  for (const mode of ['skipped', 'nopaths', 'emptyscan']) {
    const result = gate(dir, 'gate', [plan.rel], mode);
    assert.equal(result.status, BLOCKED, mode);
    assert.match(result.stdout, /scanner-(skipped-input|coverage-unknown|coverage-empty|coverage-partial)/);
  }
}));

test('editing the rule pack invalidates an accepted gate record', () => fixture((dir) => {
  // Mutate an isolated copy of the gate so the shared repository assets are never touched.
  const copy = join(dir, 'gate-copy');
  mkdirSync(copy);
  for (const file of ['security_gate.py', 'normalize_uct.py', 'security-gate-policy.json',
    'semgrep-magento-security.yml', 'write-policy.json', 'tool_audit.py', 'tool-audit-policy.json']) {
    writeFileSync(join(copy, file), readFileSync(join(root, '.claude/scripts', file)));
  }
  const run = (action, rel) => spawnSync('python3', ['-B', join(copy, 'security_gate.py'), action, rel,
    '--project-root', dir, ...(action === 'gate' ? ['--scanner-cmd', scanner(dir, 'clean')] : [])],
  { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  const plan = makePlan(dir, { changes: [{ path: PLAIN, before: null, after: php }] });
  assert.equal(run('gate', plan.rel).status, OK);
  assert.equal(run('verify', plan.rel).status, OK);
  const rules = join(copy, 'semgrep-magento-security.yml');
  writeFileSync(rules, Buffer.concat([readFileSync(rules), Buffer.from('\n# weakened\n')]));
  assert.equal(run('verify', plan.rel).status, INVALID);
}));

test('final blocks a file that became security-sensitive after its clean chunk gate', () => fixture((dir) => {
  const plan = makePlan(dir, { changes: [{ path: PLAIN, before: null, after: php }] });
  assert.equal(gate(dir, 'gate', [plan.rel], 'clean').status, OK);
  put(dir, PLAIN, '<?php\nuse Magento\\Framework\\Encryption\\Encryptor;\nclass Helper {}\n');
  const result = gate(dir, 'final', ['--plans', plan.rel], 'clean');
  assert.equal(result.status, BLOCKED);
  assert.match(result.stdout, /sensitive-file-changed-after-approval/);
}));

test('removing security-sensitive code from an ordinary path still needs approval', () => fixture((dir) => {
  const before = '<?php\nuse Magento\\Framework\\Encryption\\Encryptor;\nclass Helper {}\n';
  const plan = makePlan(dir, { changes: [{ path: PLAIN, before, after: php }] });
  assert.equal(gate(dir, 'gate', [plan.rel], 'clean').status, APPROVAL);
}));

test('sensitive class families in neutral PHP paths require approval', () => fixture((dir) => {
  const uses = ['Magento\\Customer\\Model\\Authentication', 'Magento\\Authorization\\Model\\Acl',
    'Magento\\Payment\\Model\\Method\\Adapter', 'Magento\\Backend\\Model\\Auth\\Session',
    'Magento\\Integration\\Model\\Oauth\\Token', 'Magento\\User\\Model\\User'];
  uses.forEach((name, i) => {
    const plan = makePlan(dir, { hop: i + 1, chunk: 1, changes: [{ path: PLAIN, before: null,
      after: `<?php\nuse ${name};\nclass Helper {}\n` }] });
    assert.equal(gate(dir, 'gate', [plan.rel], 'clean').status, APPROVAL, name);
  });
}));

test('post-upgrade scan blocks when an added file is missing and passes planned deletions', () => fixture((dir) => {
  const added = makePlan(dir, { hop: 1, chunk: 1, changes: [{ path: PLAIN, before: null, after: php }] });
  const removed = makePlan(dir, { hop: 2, chunk: 1, changes: [{ path: PLAIN, before: php, after: null }] });
  assert.equal(gate(dir, 'gate', [added.rel], 'clean').status, OK);
  let result = gate(dir, 'final', ['--plans', added.rel], 'clean');
  assert.equal(result.status, BLOCKED);
  assert.match(result.stdout, /expected-file-missing/);
  assert.equal(gate(dir, 'gate', [removed.rel], 'clean').status, OK);
  result = gate(dir, 'final', ['--plans', added.rel, removed.rel], 'clean');
  assert.equal(result.status, OK, result.stdout);
}));

test('post-upgrade scan blocks drift of an approved sensitive file', () => fixture((dir) => {
  const plan = makePlan(dir, { changes: [{ path: SENSITIVE, before: null, after: '<config/>\n' }] });
  assert.equal(approveWithTty(dir, plan, 'APPROVE ' + plan.sha.slice(0, 12)).status, OK);
  assert.equal(gate(dir, 'gate', [plan.rel], 'clean').status, OK);
  put(dir, SENSITIVE, '<config><changed/></config>\n');
  const result = gate(dir, 'final', ['--plans', plan.rel], 'clean');
  assert.equal(result.status, BLOCKED);
  assert.match(result.stdout, /sensitive-file-changed-after-approval/);
}));

test('scanner command disables inline suppressions and ignore-file shortcuts', () => {
  const policy = JSON.parse(readFileSync(join(root, '.claude/scripts/security-gate-policy.json'), 'utf8'));
  for (const flag of ['--disable-nosem', '--no-git-ignore']) assert.ok(policy.scanner.command.includes(flag), flag);
});

test('configuration-only and documentation-only proposals pass when no rule targets them', () => fixture((dir) => {
  const plan = makePlan(dir, { changes: [
    { path: 'composer.json', before: null, after: '{"name":"a/b"}\n' },
    { path: '.magento/services.yaml', before: null, after: 'db:\n  type: mysql\n' }] });
  const result = gate(dir, 'gate', [plan.rel], 'emptyscan');
  assert.equal(result.status, OK, result.stdout + result.stderr);
}));

test('a rule-targeted PHP file missing from the scanned inventory still fails closed', () => fixture((dir) => {
  const plan = makePlan(dir, { changes: [
    { path: 'composer.json', before: null, after: '{"name":"a/b"}\n' },
    { path: PLAIN, before: null, after: php }] });
  const result = gate(dir, 'gate', [plan.rel], 'emptyscan');
  assert.equal(result.status, BLOCKED);
  assert.match(result.stdout, /scanner-coverage-empty/);
}));

test('the gate never accepts a plan whose review did not complete', () => fixture((dir) => {
  const none = makePlan(dir, { name: 'a', changes: [{ path: PLAIN, after: php }], reviewed: false });
  const missing = gate(dir, 'gate', [none.rel]);
  assert.equal(missing.status, BLOCKED, missing.stdout);
  assert.match(missing.stdout, /BLOCKER: review-missing/);
  assert.doesNotMatch(missing.stdout, /ACCEPTED/i);

  const other = makePlan(dir, { name: 'b', chunk: 2, changes: [{ path: PLAIN, after: php }], reviewed: false });
  writeReceipt(dir, none.sha);
  writeFileSync(join(dir, `.commerce-upgrade/review/review-receipt-${other.sha.slice(0, 12)}.json`),
    readFileSync(join(dir, `.commerce-upgrade/review/review-receipt-${none.sha.slice(0, 12)}.json`)));
  assert.match(gate(dir, 'gate', [other.rel]).stdout, /BLOCKER: review-missing/, 'receipt for another plan');

  writeReceipt(dir, other.sha, { reviewPolicySha256: sha('older policy') });
  assert.match(gate(dir, 'gate', [other.rel]).stdout, /BLOCKER: review-missing/, 'stale write policy');

  writeReceipt(dir, other.sha, { event: 'rejected' });
  assert.match(gate(dir, 'gate', [other.rel]).stdout, /BLOCKER: review-missing/, 'failed review');

  writeReceipt(dir, other.sha);
  assert.equal(gate(dir, 'gate', [other.rel]).status, OK);
}));

test('a missing scanner explains the searched PATH and reports an install found elsewhere', () => fixture((dir) => {
  const plan = makePlan(dir, { changes: [{ path: PLAIN, before: null, after: php }] });
  const home = join(dir, 'home');
  put(home, '.local/bin/ghost-semgrep', '#!/bin/sh\n');
  chmodSync(join(home, '.local/bin/ghost-semgrep'), 0o755);
  const run = (command, env) => spawnSync('python3', ['-B', gateScript, 'gate', plan.rel, '--project-root', dir,
    '--scanner-cmd', JSON.stringify(command)], { encoding: 'utf8', env: { ...process.env, ...env } });

  const found = run(['ghost-semgrep'], { HOME: home, PATH: '/usr/bin:/bin' });
  assert.equal(found.status, BLOCKED);
  assert.match(found.stdout, /BLOCKER: scanner-unavailable/);
  assert.match(found.stdout, /HINT: ghost-semgrep not found on PATH \(searched: \/usr\/bin:\/bin\)/);
  assert.match(found.stdout, new RegExp(`HINT: found ${join(home, '.local/bin/ghost-semgrep')}, but .* is not on PATH`));

  const absent = run(['ghost-semgrep'], { HOME: join(dir, 'empty-home'), PATH: '/usr/bin:/bin' });
  assert.match(absent.stdout, /HINT: ghost-semgrep not found on PATH/);
  assert.doesNotMatch(absent.stdout, /HINT: found/);

  const onPath = run(['ghost-semgrep'], { HOME: home, PATH: `${join(home, '.local/bin')}:/usr/bin` });
  assert.doesNotMatch(onPath.stdout, /HINT: found/, 'an install already on PATH is not reported as elsewhere');
}));

// Content-sensitive stand-in: flags every line containing DANGEROUS (HIGH) or VERYBAD (CRITICAL).
const LINE_SCANNER = `
import json, os, sys
seen = sorted(os.path.relpath(os.path.join(d, f), ".") for d, _, fs in os.walk(".") for f in fs if f != ".semgrepignore")
results = []
for name in seen:
    for number, line in enumerate(open(name, encoding="utf-8").read().splitlines(), 1):
        for word, sev in (("DANGEROUS", "HIGH"), ("VERYBAD", "CRITICAL")):
            if word in line:
                results.append({"check_id": "x.commerce-upgrade.sim-" + word.lower(), "path": name,
                                "start": {"line": number}, "end": {"line": number},
                                "extra": {"severity": "ERROR", "message": "simulated",
                                          "metadata": {"commerce_upgrade_severity": sev, "remediation": "fix it"}}})
print(json.dumps({"results": results, "errors": [], "paths": {"scanned": seen, "skipped": []}}))
`;

function lineScanner(dir) {
  const script = join(dir, 'line_scanner.py');
  writeFileSync(script, LINE_SCANNER);
  return JSON.stringify(['python3', script]);
}

test('findings that already existed unchanged in the before-state do not block an unrelated edit', () => fixture((dir) => {
  const before = '<?php\n$a = DANGEROUS(1);\n$b = 1;\n$c = DANGEROUS(2);\n';
  const run = (changes, action = 'gate', extra = {}) => {
    const plan = makePlan(dir, { chunk: 3, ...extra, changes });
    return { plan, result: spawnSync('python3', ['-B', gateScript, action, plan.rel, '--project-root', dir,
      '--scanner-cmd', lineScanner(dir)], { encoding: 'utf8' }) };
  };

  const unrelated = run([{ path: PLAIN, before, after: before.replace('$b = 1;', '$b = 2;') }], 'gate', { name: 'u', hop: 2 });
  assert.equal(unrelated.result.status, OK, unrelated.result.stdout);
  assert.match(unrelated.result.stdout, /\[baseline: pre-existing, not blocking\]/);
  const record = JSON.parse(readFileSync(join(dir, `.commerce-upgrade/review/security-gate-hop2-chunk3-${unrelated.plan.sha.slice(0, 12)}.json`), 'utf8'));
  assert.equal(record.baselined, 2);
  assert.equal(record.counts.HIGH, 2, 'baseline findings stay visible in the counts');

  const added = run([{ path: PLAIN, before, after: before + '$d = DANGEROUS(3);\n' }], 'gate', { name: 'n', hop: 3 });
  assert.equal(added.result.status, BLOCKED, 'a new finding blocks');
  assert.match(added.result.stdout, /BLOCKER: blocking-findings/);

  const edited = run([{ path: PLAIN, before, after: before.replace('DANGEROUS(1)', 'DANGEROUS(1, 9)') }], 'gate', { name: 'e', hop: 4 });
  assert.equal(edited.result.status, BLOCKED, 'an edited vulnerable line is new code');

  const moved = run([{ path: PLAIN, before, after: '<?php\n$x = 0;\n' + before.slice(6) }], 'gate', { name: 'm', hop: 5 });
  assert.equal(moved.result.status, OK, 'unchanged lines that only moved are still pre-existing');

  const duplicated = run([{ path: PLAIN, before: '<?php\n$a = DANGEROUS(1);\n', after: '<?php\n$a = DANGEROUS(1);\n$a = DANGEROUS(1);\n' }], 'gate', { name: 'd', hop: 6 });
  assert.equal(duplicated.result.status, BLOCKED, 'each old finding excuses only one current finding');

  const created = run([{ path: PLAIN, before: null, after: before }], 'gate', { name: 'c', hop: 7 });
  assert.equal(created.result.status, BLOCKED, 'a new file has no baseline');

  const critical = '<?php\n$a = VERYBAD(1);\n$b = 1;\n';
  const crit = run([{ path: PLAIN, before: critical, after: critical.replace('$b = 1;', '$b = 2;') }], 'gate', { name: 'k', hop: 8 });
  assert.equal(crit.result.status, BLOCKED, 'CRITICAL findings are never baselined');
}));

test('the post-upgrade scan honours the original before-state across chunks', () => fixture((dir) => {
  const original = '<?php\n$a = DANGEROUS(1);\n$b = 1;\n';
  const next = original.replace('$b = 1;', '$b = 2;');
  const plan = makePlan(dir, { chunk: 3, changes: [{ path: PLAIN, before: original, after: next }] });
  const scan = lineScanner(dir);
  const accepted = spawnSync('python3', ['-B', gateScript, 'gate', plan.rel, '--project-root', dir, '--scanner-cmd', scan], { encoding: 'utf8' });
  assert.equal(accepted.status, OK, accepted.stdout);
  put(dir, PLAIN, next);
  const final = spawnSync('python3', ['-B', gateScript, 'final', '--plans', plan.rel, '--project-root', dir, '--scanner-cmd', scan], { encoding: 'utf8' });
  assert.equal(final.status, OK, final.stdout);
  assert.match(final.stdout, /baseline/);
}));

function decisions(dir) {
  const file = join(dir, '.commerce-upgrade/review/approval-decisions.jsonl');
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
}

test('a denial needs a reason, blocks acceptance and is logged with the reviewer', () => fixture((dir) => {
  const plan = makePlan(dir, { changes: [{ path: SENSITIVE, before: null, after: '<config/>\n' }] });
  const denied = approveWithTty(dir, plan, 'DENY\nnot part of this finding', { user: 'alice' });
  assert.equal(denied.status, APPROVAL);
  assert.match(denied.stdout, /Reason for denial \(required\)/);
  assert.equal(gate(dir, 'gate', [plan.rel], 'clean').status, APPROVAL);
  const [requested, decision] = decisions(dir);
  assert.equal(requested.event, 'requested');
  assert.equal(decision.event, 'denied');
  assert.equal(decision.reviewer, 'alice');
  assert.equal(decision.denialReason, 'not part of this finding');
  assert.equal(decision.planSha256, plan.sha);
  assert.ok(Date.parse(decision.at) > 0);
}));

test('an unanswered approval request times out and is denied by default', () => fixture((dir) => {
  const plan = makePlan(dir, { changes: [{ path: SENSITIVE, before: null, after: '<config/>\n' }] });
  const result = approveWithTty(dir, plan, null, { user: 'alice', extra: ['--approval-timeout-seconds', '1'] });
  assert.equal(result.status, APPROVAL);
  assert.match(result.stdout + result.stderr, /timed out; denied by default/);
  assert.equal(gate(dir, 'gate', [plan.rel], 'clean').status, APPROVAL);
  assert.equal(decisions(dir).at(-1).event, 'timeout');
}));

test('reviewer identity comes from the IMS id and is checked against the proposer', () => fixture((dir) => {
  const plan = makePlan(dir, { changes: [{ path: HIGHEST, before: null, after: '<config/>\n' }] });
  const phrase = `APPROVE ${plan.sha.slice(0, 12)}`;
  const ims = approveWithTty(dir, plan, phrase, { user: 'alice', env: { COMMERCE_UPGRADE_USER_ID: 'ims-reviewer-1' } });
  assert.equal(ims.status, APPROVAL);
  assert.equal(decisions(dir).filter(e => e.event === 'requested').at(-1).reviewer, 'ims-reviewer-1');
  const spoof = approveWithTty(dir, plan, phrase, { user: 'commerce-developer', env: { COMMERCE_UPGRADE_USER_ID: 'ims-other' } });
  assert.equal(spoof.status, APPROVAL);
  assert.equal(decisions(dir).at(-1).reason, 'self-approval');
}));

test('highest-risk changes need two distinct reviewers and the proposer cannot approve', () => fixture((dir) => {
  const plan = makePlan(dir, { changes: [{ path: HIGHEST, before: null, after: '<config/>\n' }] });
  const phrase = `APPROVE ${plan.sha.slice(0, 12)}`;
  assert.equal(approveWithTty(dir, plan, phrase, { user: 'commerce-developer' }).status, APPROVAL);
  assert.equal(decisions(dir).at(-1).denialReason ?? decisions(dir).at(-1).reason, 'self-approval');
  const first = approveWithTty(dir, plan, phrase, { user: 'alice' });
  assert.equal(first.status, APPROVAL);
  assert.match(first.stdout, /Approval 1 of 2 recorded/);
  assert.equal(gate(dir, 'gate', [plan.rel], 'clean').status, APPROVAL);
  assert.equal(approveWithTty(dir, plan, phrase, { user: 'alice' }).status, APPROVAL);
  assert.equal(gate(dir, 'gate', [plan.rel], 'clean').status, APPROVAL);
  assert.equal(approveWithTty(dir, plan, phrase, { user: 'bob' }).status, OK);
  assert.equal(gate(dir, 'gate', [plan.rel], 'clean').status, OK);
}));

test('approval requests are rate limited and identical pending requests are deduplicated', () => fixture((dir) => {
  const plan = makePlan(dir, { changes: [{ path: SENSITIVE, before: null, after: '<config/>\n' }] });
  const other = 'f'.repeat(64);
  const event = (sha, name = 'requested') => JSON.stringify({ ts: Date.now() / 1000, at: new Date().toISOString(),
    event: name, planSha256: sha });
  const log = '.commerce-upgrade/review/approval-decisions.jsonl';
  put(dir, log, Array.from({ length: 10 }, () => event(other)).join('\n') + '\n');
  const limited = approveWithTty(dir, plan, `APPROVE ${plan.sha.slice(0, 12)}`, { user: 'alice' });
  assert.equal(limited.status, APPROVAL);
  assert.match(limited.stderr + limited.stdout, /ALERT/);
  assert.equal(gate(dir, 'gate', [plan.rel], 'clean').status, APPROVAL);
  assert.equal(decisions(dir).at(-1).event, 'rate-limited');
  put(dir, log, event(plan.sha) + '\n');
  const duplicate = approveWithTty(dir, plan, `APPROVE ${plan.sha.slice(0, 12)}`, { user: 'alice' });
  assert.equal(duplicate.status, APPROVAL);
  assert.equal(decisions(dir).at(-1).event, 'duplicate-suppressed');
}));
