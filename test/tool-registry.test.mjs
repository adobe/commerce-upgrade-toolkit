import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function copyFlavour (flavour = '.claude') {
  const dir = mkdtempSync(join(tmpdir(), 'tool-registry-'))
  cpSync(join(root, flavour), join(dir, flavour), { recursive: true })
  return { dir, script: join(dir, flavour, 'scripts', 'tool_registry.py') }
}

function run (script, args, cwd) {
  const result = spawnSync('python3', [script, ...args], { cwd, encoding: 'utf8', env: { ...process.env, COMMERCE_UPGRADE_USER_ID: '' } })
  return { status: result.status, out: result.stdout, err: result.stderr }
}

for (const flavour of ['.claude', '.github']) {
  test(`${flavour} registry verifies cleanly against the shipped files`, () => {
    const { dir, script } = copyFlavour(flavour)
    const result = run(script, ['verify'], dir)
    assert.equal(result.status, 0, result.out)
    assert.equal(JSON.parse(result.out).ok, true)
  })
}

test('approved tool with a registered role passes', () => {
  const { dir, script } = copyFlavour()
  const result = run(script, ['check', '--role', 'orchestrator', 'normalize_uct', '--', '--target-version', '2.4.7'], dir)
  assert.equal(result.status, 0, result.out)
  assert.equal(JSON.parse(result.out).allowed, true)
})

test('unknown and typosquatted tool names are rejected and logged', () => {
  const { dir, script } = copyFlavour()
  for (const name of ['does_not_exist', 'normalize_uct2', 'Normalize_UCT', 'normalize_uct ']) {
    const result = run(script, ['check', name], dir)
    assert.equal(result.status, 2, name)
    assert.equal(JSON.parse(result.out).allowed, false)
  }
  const log = readFileSync(join(dir, '.commerce-upgrade', 'tool-audit.jsonl'), 'utf8')
  assert.match(log, /tool-rejected/)
  const alerts = run(join(dir, '.claude', 'scripts', 'tool_audit.py'), ['alerts'], dir)
  assert.match(alerts.out, /tool-registry-violation/)
})

test('a role outside the tool context is rejected', () => {
  const { dir, script } = copyFlavour()
  const helper = run(script, ['check', 'security_gate', '--role', 'commerce-architect'], dir)
  assert.equal(helper.status, 2)
  assert.ok(JSON.parse(helper.out).reasons.includes('role-not-allowed'))
  const builtin = run(script, ['check', 'builtin:Bash', '--role', 'commerce-security-reviewer'], dir)
  assert.equal(builtin.status, 2)
})

test('an unregistered flag is rejected', () => {
  const { dir, script } = copyFlavour()
  const result = run(script, ['check', 'normalize_uct', '--', '--evil-flag'], dir)
  assert.equal(result.status, 2)
})

test('a modified helper fails the integrity check', () => {
  const { dir, script } = copyFlavour()
  appendFileSync(join(dir, '.claude', 'scripts', 'normalize_uct.py'), '\n# tampered\n')
  const verify = run(script, ['verify'], dir)
  assert.equal(verify.status, 2)
  assert.match(verify.out, /integrity-mismatch/)
  const check = run(script, ['check', 'normalize_uct'], dir)
  assert.equal(check.status, 2)
})

test('an unregistered helper script is flagged', () => {
  const { dir, script } = copyFlavour()
  writeFileSync(join(dir, '.claude', 'scripts', 'rogue.py'), 'print(1)\n')
  const verify = run(script, ['verify'], dir)
  assert.equal(verify.status, 2)
  assert.match(verify.out, /unregistered-tool/)
})

test('an unregistered MCP server is flagged', () => {
  const { dir, script } = copyFlavour()
  writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { rogue: { command: 'npx', args: ['rogue-mcp'] } } }))
  const verify = run(script, ['verify'], dir)
  assert.equal(verify.status, 2)
  assert.match(verify.out, /unregistered-mcp-server/)
})

test('a widened agent tool grant is flagged', () => {
  const { dir, script } = copyFlavour()
  const agent = join(dir, '.claude', 'agents', 'commerce-architect.md')
  const text = readFileSync(agent, 'utf8').replace(/^tools:.*$/m, 'tools: Read, Grep, Glob, Bash')
  writeFileSync(agent, text)
  assert.equal(run(script, ['verify'], dir).status, 2)
})

test('refresh refuses to run without a terminal', () => {
  const { dir, script } = copyFlavour()
  const result = run(script, ['refresh'], dir)
  assert.notEqual(result.status, 0)
  assert.ok(!existsSync(join(dir, 'approved')))
})
