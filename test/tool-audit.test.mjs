import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const scripts = join(root, '.claude/scripts')

const run = (script, args, env = {}, cwd) => spawnSync('python3', ['-B', join(scripts, script), ...args], {
  encoding: 'utf8', env: { ...process.env, ...env }, cwd
})
const validate = (dir, env = {}, extra = []) => run('research_url.py',
  ['validate', 'https://developer.adobe.com/commerce/', ...extra], env, dir)
const audit = (dir, action) => run('tool_audit.py', [action, '--project-root', dir])
const logLines = dir => readFileSync(join(dir, '.commerce-upgrade/tool-audit.jsonl'), 'utf8')
  .split('\n').filter(Boolean).map(line => JSON.parse(line))
const sandbox = () => mkdtempSync(join(tmpdir(), 'tool-audit-'))

test('log entry carries every required field and verifies', () => {
  const dir = sandbox()
  try {
    run('json_to_toon.py', [join(dir, 'missing.json'), join(dir, 'out.toon')],
      { COMMERCE_UPGRADE_USER_ID: 'ims-user-1' }, dir)
    const [entry] = logLines(dir)
    for (const field of ['timestamp', 'traceId', 'user', 'agent', 'tool', 'parameters', 'status',
      'validation', 'approval', 'prevHash', 'hash', 'responseSummary']) {
      assert.ok(field in entry, field)
    }
    assert.equal(entry.user.id, 'ims-user-1')
    assert.equal(entry.tool, 'json_to_toon')
    assert.match(entry.timestamp, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/)
    assert.equal(JSON.parse(audit(dir, 'verify').stdout).ok, true)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('calls in one session share a trace id; an explicit id is honoured', () => {
  const dir = sandbox()
  try {
    for (let i = 0; i < 3; i++) validate(dir)
    const ids = new Set(logLines(dir).map(entry => entry.traceId))
    assert.equal(ids.size, 1)
    validate(dir, { COMMERCE_UPGRADE_TRACE_ID: 'trace-explicit' })
    assert.equal(logLines(dir).pop().traceId, 'trace-explicit')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('sensitive parameter values are redacted but names and types stay', () => {
  const dir = sandbox()
  try {
    run('research_url.py', ['validate', 'https://user:hunter2@example.com/x',
      '--api-token', 'abc123', '--contact', 'jane.doe@example.com'], {}, dir)
    const raw = logLines(dir).pop()
    const text = JSON.stringify(raw)
    for (const leaked of ['hunter2', 'abc123', 'jane.doe@example.com']) assert.ok(!text.includes(leaked), leaked)
    assert.equal(raw.parameters['api-token'], '<redacted:str>')
    assert.equal(raw.parameters.contact, '<redacted:str>')
    assert.equal(raw.parameters.arg1, '<redacted:str>')
    assert.equal(raw.status, 'failure')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('tampering with the log is detected', () => {
  const dir = sandbox()
  try {
    for (let i = 0; i < 3; i++) validate(dir)
    const file = join(dir, '.commerce-upgrade/tool-audit.jsonl')
    const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
    lines[1] = lines[1].replace('"success"', '"failure"')
    writeFileSync(file, lines.join('\n') + '\n')
    const result = audit(dir, 'verify')
    assert.equal(result.status, 2)
    assert.equal(JSON.parse(result.stdout).brokenAt, 2)
    assert.match(audit(dir, 'alerts').stdout, /log-integrity/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('alerts fire for failures, validation failures and unexpected tools', () => {
  const dir = sandbox()
  try {
    for (let i = 0; i < 6; i++) run('security_gate.py', ['verify', '--project-root', dir])
    const alerts = JSON.parse(audit(dir, 'alerts').stdout).alerts.map(a => a.rule)
    assert.ok(alerts.includes('consecutive-failures'), alerts.join())
    assert.ok(alerts.includes('validation-failure-cluster'), alerts.join())
    const py = `import sys; sys.path.insert(0, ${JSON.stringify(scripts)})
import time, tool_audit as t
t.record_invocation("rogue_tool", ["--project-root", ${JSON.stringify(dir)}], 0, time.time())`
    spawnSync('python3', ['-B', '-c', py])
    assert.ok(JSON.parse(audit(dir, 'alerts').stdout).alerts.some(a => a.rule === 'unexpected-tool'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('volume alert fires above 100 calls per minute and export is Splunk NDJSON', () => {
  const dir = sandbox()
  try {
    const py = `import sys; sys.path.insert(0, ${JSON.stringify(scripts)})
import time, tool_audit as t
now = time.time()
for i in range(101):
    t.record_invocation("read_source", ["--project-root", ${JSON.stringify(dir)}], 0, now + i * 0.1)`
    assert.equal(spawnSync('python3', ['-B', '-c', py]).status, 0)
    assert.ok(JSON.parse(audit(dir, 'alerts').stdout).alerts.some(a => a.rule === 'volume-anomaly'))
    const first = JSON.parse(audit(dir, 'export').stdout.split('\n')[0])
    assert.equal(first.sourcetype, 'commerce_upgrade:tool_audit')
    assert.equal(first.event.tool, 'read_source')
    assert.equal(JSON.parse(audit(dir, 'summary').stdout).total, 101)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('helper scripts are wrapped and mirrored to .github', () => {
  for (const name of ['security_gate', 'review_change_plan', 'read_source', 'research_url',
    'composer_probe', 'capture_uct', 'uct_runner', 'normalize_uct', 'build_plan', 'json_to_toon']) {
    assert.match(readFileSync(join(scripts, `${name}.py`), 'utf8'), new RegExp(`logged_main\\("${name}"`), name)
  }
  for (const file of ['tool_audit.py', 'tool-audit-policy.json']) {
    assert.equal(readFileSync(join(root, '.github/scripts', file), 'utf8'), readFileSync(join(scripts, file), 'utf8'))
  }
})

const pyRun = (code, cwd) => spawnSync('python3', ['-B', '-c', `import sys; sys.path.insert(0, ${JSON.stringify(scripts)})\n${code}`],
  { encoding: 'utf8', cwd })

test('egress: hosts resolving to metadata, private or loopback addresses are refused', () => {
  const dir = sandbox()
  try {
    const result = pyRun(`
import socket, research_url as r
def fake(address):
    return lambda *a, **k: [(socket.AF_INET, socket.SOCK_STREAM, 6, '', (address, 443))]
for address, ok in (('169.254.169.254', False), ('10.0.0.5', False), ('127.0.0.1', False),
                    ('::ffff:169.254.169.254', False), ('93.184.216.34', True)):
    socket.getaddrinfo = fake(address) if ':' not in address else (lambda *a, **k: [(socket.AF_INET6, socket.SOCK_STREAM, 6, '', (address, 443, 0, 0))])
    try:
        r.resolve_public('developer.adobe.com'); got = True
    except ValueError:
        got = False
    assert got == ok, address
print('ok')`, dir)
    assert.equal(result.stdout.trim(), 'ok', result.stderr)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('egress: blocked attempts are logged and raise an egress-violation alert', () => {
  const dir = sandbox()
  try {
    const result = run('research_url.py', ['fetch', 'https://example.com/'], {}, dir)
    assert.notEqual(result.status, 0)
    const entry = logLines(dir).pop()
    assert.deepEqual(entry.egress.map(e => [e.host, e.result, e.reason]), [['example.com', 'blocked', 'not-allowlisted']])
    assert.ok(JSON.parse(audit(dir, 'alerts').stdout).alerts.some(a => a.rule === 'egress-violation'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
