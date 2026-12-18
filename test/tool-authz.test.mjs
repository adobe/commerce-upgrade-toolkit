import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, dirname, extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function walk (dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (['node_modules', '.git'].includes(name)) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, out)
    else if (['.md', '.json', '.py', '.mjs', '.yml', '.yaml', '.conf', '.php'].includes(extname(path))) out.push(path)
  }
  return out
}

test('every role in write-policy.json appears in the authorization matrix', () => {
  const roles = Object.keys(JSON.parse(readFileSync(join(root, '.claude/scripts/write-policy.json'), 'utf8')).roles)
  const doc = readFileSync(join(root, 'docs/tool-authz-policy.md'), 'utf8')
  for (const role of roles) assert.ok(doc.includes('`' + role + '`'), `${role} missing from docs/tool-authz-policy.md`)
})

test('shipped toolkit files contain no literal credentials', () => {
  const patterns = [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    /\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}/,
    /\bAKIA[0-9A-Z]{16}\b/,
    /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
    /eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/,
    /https?:\/\/[^/\s:@]+:[^/\s@]+@[\w.-]+/
  ]
  const files = ['.claude', '.github', 'docs', 'scripts', 'README.md'].flatMap(entry => {
    const path = join(root, entry)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
  const hits = []
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    for (const pattern of patterns) if (pattern.test(text)) hits.push(`${file}: ${pattern}`)
  }
  assert.deepEqual(hits, [])
})
