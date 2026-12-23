import test from 'node:test'
import assert from 'node:assert/strict'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkWorkflow, checkWorkflowDir } from '../scripts/check-workflow-policy.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const sha = 'a'.repeat(40)
const reasons = source => checkWorkflow(source).map(finding => finding.reason)

test('repository workflows satisfy the supply-chain policy', () => {
  assert.deepEqual(checkWorkflowDir(join(root, '.github', 'workflows')), [])
})

test('policy rejects unpinned actions, npm install, and checkout that persists credentials', () => {
  const found = reasons(`name: x
jobs:
  build:
    steps:
      - uses: actions/checkout@v4
      - run: npm install
`)
  assert.deepEqual(found.sort(), ['action-not-pinned-to-sha', 'checkout-missing-persist-credentials-false', 'npm-install-forbidden-use-npm-ci'])
})

test('policy rejects credentials in a job that runs repository code', () => {
  const withSecret = `name: x
jobs:
  publish:
    steps:
      - uses: actions/checkout@${sha}
        with:
          persist-credentials: false
      - run: npm test
        env:
          NODE_AUTH_TOKEN: \${{ secrets.NPM_TOKEN }}
`
  assert.deepEqual(reasons(withSecret), ['job-publish-runs-repo-code-with-credentials'])
  const withOidc = withSecret.replace('    steps:', '    permissions:\n      id-token: write\n    steps:').replace('secrets.NPM_TOKEN', 'secrets.GITHUB_TOKEN')
  assert.deepEqual(reasons(withOidc), ['job-publish-runs-repo-code-with-credentials'])
})

test('policy allows a credentialed job that only publishes a prebuilt tarball', () => {
  assert.deepEqual(reasons(`name: x
jobs:
  publish:
    permissions:
      id-token: write
    steps:
      - uses: actions/download-artifact@${sha} # v8
      - run: npm publish "dist/$TARBALL" --provenance
`), [])
})
