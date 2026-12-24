import test from 'node:test'
import assert from 'node:assert/strict'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkSource, checkMcpConfig, checkTree } from '../scripts/check-local-listener-policy.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const reasons = source => checkSource(source).map(finding => finding.reason)

const compliantListener = `// local-channel-policy: reviewed
const http = require('node:http')
const { randomBytes, timingSafeEqual } = require('node:crypto')
const token = randomBytes(32)
fs.writeFileSync(tokenFile, token.toString('hex'), { mode: 0o600 })
const maxFailures = 5
const server = http.createServer((req, res) => {
  const host = req.headers.host
  const origin = req.headers.origin
  if (req.method !== 'POST') return res.end()
  if (req.headers['content-type'] !== 'application/json') return res.end()
  if (!req.headers['x-upgrade-session']) return res.end()
  auditLog('auth-failure')
  timingSafeEqual(a, b)
})
server.listen(0, '127.0.0.1')
`

test('the shipped toolkit has no local listener, wildcard bind, CORS header or remote MCP endpoint', () => {
  assert.deepEqual(checkTree(root), [])
})

test('an unreviewed network listener is rejected', () => {
  assert.deepEqual(reasons("const s = require('http').createServer(handler)\ns.listen(8080)\n"), ['listener-unreviewed'])
  assert.deepEqual(reasons('import http.server\nhttpd = HTTPServer(("127.0.0.1", 0), H)\n'), ['listener-unreviewed'])
})

test('wildcard binds, permissive CORS and tokens in URLs are rejected even in a reviewed listener', () => {
  assert.ok(reasons(`${compliantListener}server.listen(0, '0.0.0.0')\n`).includes('listener-wildcard-bind'))
  assert.ok(reasons("server.listen(0, '::')\n").includes('listener-wildcard-bind'))
  assert.ok(reasons(`${compliantListener}res.setHeader('Access-Control-Allow-Origin', '*')\n`).includes('listener-cors-header'))
  assert.ok(reasons(`${compliantListener}const t = url.searchParams.get('token')\n`).includes('listener-token-in-url'))
})

test('a reviewed listener must show every control from the inventory', () => {
  assert.deepEqual(reasons(compliantListener), [])
  const weak = compliantListener
    .replaceAll('timingSafeEqual', 'strictEqual')
    .replace("req.headers.origin", 'null')
    .replace("'POST'", "'GET'")
  const found = reasons(weak)
  assert.ok(found.includes('listener-missing-control:constant-time-token-compare'))
  assert.ok(found.includes('listener-missing-control:origin-header-check'))
  assert.ok(found.includes('listener-missing-control:post-only'))
  assert.ok(reasons(compliantListener.replace('randomBytes(32)', 'randomBytes(8)')).includes('listener-missing-control:256-bit-session-token'))
  assert.ok(reasons(compliantListener.replace('server.listen(0,', 'server.listen(4000,')).includes('listener-missing-control:ephemeral-port-or-unix-socket'))
})

test('comments that mention listeners do not trigger the check', () => {
  assert.deepEqual(reasons('// no server.listen( here and no 0.0.0.0 bind\n# http.server is never used\n'), [])
})

test('only loopback MCP endpoints are accepted', () => {
  assert.deepEqual(checkMcpConfig('{"servers":{"a":{"url":"http://127.0.0.1:3000/mcp"}}}').map(f => f.reason), [])
  assert.deepEqual(checkMcpConfig('{"servers":{"a":{"url":"https://example.com/mcp"}}}').map(f => f.reason), ['mcp-remote-endpoint'])
})
