import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = file => readFileSync(join(root, file), 'utf8')
const { evaluate } = await import(join(root, '.claude/hooks/guard-tool-use.mjs'))

const bash = command => evaluate({ tool_name: 'Bash', tool_input: { command }, cwd: '/p' }).allow
const write = (tool, file_path) => evaluate({ tool_name: tool, tool_input: { file_path }, cwd: '/p' }).allow

test('guard blocks git/gh writes and wrappers but allows read-only git and normal tooling', () => {
  for (const command of ['git push', 'git -C . push origin', 'bash -c "git push"', 'echo a; git commit -m x',
    'FOO=1 git push', 'xargs git rm', 'gh pr create', 'git config user.name x', 'git log --output=x', 'git']) {
    assert.equal(bash(command), false, command)
  }
  for (const command of ['git status', 'git diff HEAD', 'grep -rn "git push" docs', 'ls .github/',
    'vendor/bin/phpcs --standard=Magento2 app/code', 'docker compose exec phpfpm vendor/bin/phpunit',
    'python3 .claude/scripts/read_source.py vendor/magento/a.php', 'cat vendor/magento/a']) {
    assert.equal(bash(command), true, command)
  }
})

test('guard blocks writes to vendor, core paths, env.php, .git and its own config', () => {
  for (const command of ['sed -i s/a/b/ vendor/magento/x.php', 'echo hi > vendor/a', 'tee lib/internal/Magento/x',
    'rm app/etc/env.php', 'cp a setup/b']) assert.equal(bash(command), false, command)
  for (const [tool, file] of [['Write', 'vendor/magento/a.php'], ['Edit', '/p/vendor/x'],
    ['MultiEdit', 'lib/internal/Magento/Framework/a.php'], ['Write', '/p/app/etc/env.php'],
    ['Edit', '.claude/settings.json'], ['Write', '.git/hooks/pre-push'], ['Write', 'setup/x']]) {
    assert.equal(write(tool, file), false, file)
  }
  for (const [tool, file] of [['Edit', 'app/code/A/B/x.php'], ['Edit', 'docs/setup/x.md'], ['Edit', '.gitignore']]) {
    assert.equal(write(tool, file), true, file)
  }
})

for (const flavour of ['.claude', '.github']) {
  test(`${flavour} guard process: exit codes, Copilot deny shape, session lock and maintainer override`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-'))
    const hook = join(root, flavour, 'hooks/guard-tool-use.mjs')
    const run = (payload, env = {}) => spawnSync(process.execPath, [hook], {
      cwd: dir, input: JSON.stringify(payload), encoding: 'utf8', env: { ...process.env, COMMERCE_UPGRADE_GUARD: '', ...env }
    })
    const claude = run({ tool_name: 'Bash', tool_input: { command: 'git push origin main' }, cwd: dir })
    assert.equal(claude.status, 2)
    assert.match(claude.stderr, /git push is blocked/)
    const copilot = run({ toolName: 'bash', toolArgs: JSON.stringify({ command: 'git push' }), cwd: dir })
    assert.equal(copilot.status, 0)
    assert.equal(JSON.parse(copilot.stdout).permissionDecision, 'deny')
    assert.equal(run({ tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: dir }).status, 0)
    assert.ok(existsSync(join(dir, '.commerce-upgrade/session.lock')))
    assert.equal(run({ tool_name: 'Bash', tool_input: { command: 'git push' }, cwd: dir }, { COMMERCE_UPGRADE_GUARD: 'off' }).status, 0)
    assert.equal(spawnSync(process.execPath, [hook], { input: 'not json', encoding: 'utf8' }).status, 0)
  })
}

test('settings and Copilot hook wiring keep the guard installed', () => {
  const settings = JSON.parse(read('.claude/settings.json'))
  const entry = settings.hooks.PreToolUse[0]
  assert.match(entry.matcher, /Bash/)
  assert.match(entry.matcher, /MultiEdit/)
  assert.equal(entry.hooks[0].command, 'node .claude/hooks/guard-tool-use.mjs')
  for (const rule of ['Bash(git push *)', 'Bash(git commit *)', 'Bash(gh *)', 'MultiEdit(vendor/**)',
    'Write(lib/internal/Magento/**)', 'Write(setup/**)', 'Bash(sed -i* vendor/*)', 'Read(app/etc/env.php)',
    'Bash(*bin/magento encryption:key:change*)', 'Bash(*bin/magento encryption:data:re-encrypt*)', 'Bash(*bin/magento crypt:key:rotate*)']) {
    assert.ok(settings.permissions.deny.includes(rule), rule)
  }
  assert.ok(!settings.permissions.allow.some(rule => /git (push|commit|add|reset)/.test(rule)))
  const copilot = JSON.parse(read('.github/hooks/guard-tool-use.json'))
  assert.equal(copilot.hooks.preToolUse[0].bash, 'node .github/hooks/guard-tool-use.mjs')
  assert.equal(read('.github/hooks/guard-tool-use.mjs'), read('.claude/hooks/guard-tool-use.mjs'))
})

test('pre-push hook refuses while an agent session lock is fresh unless explicitly overridden', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prepush-'))
  const git = (...args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' })
  git('init', '-q')
  const script = join(root, '.claude/hooks/pre-push.sh')
  chmodSync(script, 0o755)
  const run = env => spawnSync('sh', [script], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...env } })
  assert.equal(run({}).status, 0)
  mkdirSync(join(dir, '.commerce-upgrade'))
  writeFileSync(join(dir, '.commerce-upgrade/session.lock'), '{}\n')
  assert.equal(run({}).status, 1)
  assert.equal(run({ COMMERCE_UPGRADE_ALLOW_PUSH: '1' }).status, 0)
})

for (const flavour of ['.claude', '.github']) {
  test(`${flavour} PII is redacted from read_source output; names and normal code survive`, () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'pii-')))
    cpSync(join(root, flavour), join(dir, flavour), { recursive: true })
    mkdirSync(join(dir, 'app/code/A/B'), { recursive: true })
    const token = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0'
    writeFileSync(join(dir, 'app/code/A/B/X.php'),
      `<?php\n// owner jane.doe@example.com\n// url https://user:hunter2@repo.example.com/x\n// ${token}\nclass X { const V = '2.4.7.1'; }\n`)
    const r = spawnSync('python3', [join(dir, flavour, 'scripts/read_source.py'), 'app/code/A/B/X.php', '--project-root', dir],
      { cwd: dir, encoding: 'utf8', env: { ...process.env, COMMERCE_UPGRADE_USER_ID: '' } })
    assert.equal(r.status, 0, r.stderr)
    assert.doesNotMatch(r.stdout, /jane\.doe|hunter2|ghp_a1B2/)
    assert.match(r.stdout, /redacted-email/)
    assert.match(r.stdout, /redacted-token/)
    assert.match(r.stdout, /2\.4\.7\.1/)
  })
}

test('security_gate final blocks core-path changes and vendor changes without composer.lock', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tamper-'))
  cpSync(join(root, '.claude'), join(dir, '.claude'), { recursive: true })
  const git = (...args) => spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' })
  git('init', '-q')
  for (const file of ['lib/internal/Magento/Framework/A.php', 'vendor/acme/m/B.php', 'composer.lock']) {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    writeFileSync(join(dir, file), 'a\n')
  }
  git('add', 'lib', 'vendor', 'composer.lock')
  git('commit', '-q', '-m', 'base')
  const probe = `import sys; sys.path.insert(0, '${join(dir, '.claude/scripts')}')
import security_gate, pathlib, json
print(json.dumps(security_gate.session_tamper(pathlib.Path('${dir}'))))`
  const run = () => JSON.parse(spawnSync('python3', ['-c', probe], { encoding: 'utf8' }).stdout)
  assert.deepEqual(run()[0], [])
  writeFileSync(join(dir, 'lib/internal/Magento/Framework/A.php'), 'b\n')
  writeFileSync(join(dir, 'vendor/acme/m/B.php'), 'b\n')
  const [blockers] = run()
  assert.ok(blockers.includes('core-path-modified:lib/internal/Magento/Framework/A.php'))
  assert.ok(blockers.some(b => b.startsWith('vendor-modified-without-composer-lock-change')))
  writeFileSync(join(dir, 'composer.lock'), 'b\n')
  assert.ok(!run()[0].some(b => b.startsWith('vendor-modified')))
})

test('guard blocks reads of secret and PII sources and dumps, but not toolkit commands', () => {
  for (const command of ['cat app/etc/env.php', 'php -r "echo file_get_contents(\'app/etc/env.php\');"',
    'docker compose exec phpfpm cat app/etc/env.php', 'less var/log/exception.log', 'tail -f var/log/system.log',
    'cat ~/.composer/auth.json', 'xargs cat < .env', 'cat backup.sql.gz', 'printenv', 'env', 'env | sort',
    'bin/magento config:show', 'bin/magento app:config:dump', 'mysqldump magento',
    'mysql -e "select email from customer_entity"', 'docker inspect phpfpm', 'bin/magento encryption:key:change', 'docker compose exec phpfpm bin/magento encryption:data:re-encrypt core_config_data', 'php bin/magento crypt:key:rotate', 'cat id_rsa', 'cat certs/site.pem']) {
    assert.equal(bash(command), false, command)
  }
  for (const command of ['bin/magento config:show catalog/search/engine', 'env PHP_MEMORY_LIMIT=2G php -v',
    'ls app/etc/env.php', 'cat .env.sample', 'docker inspect --format "{{json .Mounts}}" phpfpm',
    'bin/magento --version', 'bin/magento encryption:data:list-re-encryptors', 'bin/magento module:status', 'cat app/code/A/B/etc/di.xml', 'git status --porcelain']) {
    assert.equal(bash(command), true, command)
  }
  for (const [tool, input] of [['Read', { file_path: 'app/etc/env.php' }], ['View', { path: '/p/auth.json' }],
    ['Grep', { path: 'var/log/exception.log', pattern: 'x' }], ['Read', { file_path: '/p/.env' }]]) {
    assert.equal(evaluate({ tool_name: tool, tool_input: input, cwd: '/p' }).allow, false, tool + JSON.stringify(input))
  }
  assert.equal(evaluate({ tool_name: 'Read', tool_input: { file_path: 'app/code/A/B/Model/X.php' }, cwd: '/p' }).allow, true)
})

test('pii_redact masks key-value secrets and the stdin filter works, without touching versions', () => {
  const r = spawnSync('python3', [join(root, '.claude/scripts/pii_redact.py')], { encoding: 'utf8',
    input: "'password' => 'hunter22',\nDB_PASSWORD=abcd1234\ncrypt: {key: a1b2c3d4e5f6a7b8c9d0}\nAuthorization: Bearer abcdefghijklmnop\nmagento 2.4.7-p3\n" })
  assert.equal(r.status, 0, r.stderr)
  assert.doesNotMatch(r.stdout, /hunter22|abcd1234|a1b2c3d4e5f6|abcdefghijklmnop/)
  assert.match(r.stdout, /2\.4\.7-p3/)
})
