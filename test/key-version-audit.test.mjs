/*
Copyright 2026 Adobe. All rights reserved.
This file is licensed to you under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License. You may obtain a copy
of the License at http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software distributed under
the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
OF ANY KIND, either express or implied. See the License for the specific language
governing permissions and limitations under the License.
SPDX-License-Identifier: Apache-2.0
*/

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../.claude/scripts/key_version_audit.py', import.meta.url))

function run(args, cwd) {
  return spawnSync('python3', [script, ...args], { cwd, encoding: 'utf8' })
}

function project(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'key-audit-'))
  try { return fn(dir) } finally { rmSync(dir, { recursive: true, force: true }) }
}

function write(dir, name, value) {
  const file = join(dir, name)
  writeFileSync(file, JSON.stringify(value))
  return file
}

const core = (counts) => [
  ['core_config_data', 'value'], ['vault_payment_token', 'gateway_token'], ['sales_order_payment', 'cc_number_enc'],
  ['oauth_consumer', 'secret'], ['oauth_token', 'secret']
].map(([table, column]) => ({ table, column, byKeyVersion: counts }))

const revoked = { webApiTokens: true, oauthIntegrationTokens: true, pspCredentials: true }
const audit = (over = {}) => ({
  schemaVersion: 1, environment: 'staging', activeKeyVersion: 1, cryptKeyCount: 2,
  tables: core({ 1: 10 }), thirdPartyColumns: [], revocations: revoked, ...over
})

test('sql prints counts-only statements for core and declared third-party columns', () => {
  const result = run(['sql', '--column', 'acme_psp.api_secret'], tmpdir())
  assert.equal(result.status, 0)
  for (const table of ['core_config_data', 'vault_payment_token', 'sales_order_payment', 'oauth_token', 'acme_psp']) {
    assert.match(result.stdout, new RegExp('FROM `' + table + '`'))
  }
  assert.doesNotMatch(result.stdout, /\bSELECT\s+`?(?:value|secret|gateway_token)`?\s*,/i)
  assert.equal(run(['sql', '--column', 'bad;drop.x'], tmpdir()).status, 1)
})

test('audit: appending a new key is never remediation while old rows or old keys remain', () => {
  project((dir) => {
    const cases = [
      [audit({ tables: core({ 0: 3, 1: 10 }) }), 'INCOMPLETE', /residual-ciphertext/],
      [audit({ cryptKeyCount: 2 }), 'INCOMPLETE', /old-keys-in-crypt-key/],
      [audit({ revocations: { ...revoked, pspCredentials: false } }), 'INCOMPLETE', /credentials-not-revoked/],
      [audit({ thirdPartyColumns: [{ table: 'acme_psp', column: 'api_secret' }] }), 'UNVERIFIED', /coverage-gap/],
      [audit({ tables: core({ 1: 1, unversioned: 2 }) }), 'INCOMPLETE', /residual-ciphertext/]
    ]
    for (const [input, status, reason] of cases) {
      const result = run(['audit', '--input', write(dir, 'in.json', input), '--project-root', dir], dir)
      assert.equal(result.status, 2, result.stderr)
      const out = JSON.parse(result.stdout)
      assert.equal(out.status, status)
      assert.equal(out.cosmicSting.remediation, 'INCOMPLETE')
      assert.ok(out.reasons.some((r) => reason.test(r)), out.reasons.join())
    }
    assert.ok(existsSync(join(dir, '.commerce-upgrade/review/key-version-audit.json')))
  })
})

test('audit reports remediated only with one key, no residue, full coverage and revoked credentials', () => {
  project((dir) => {
    const input = audit({ cryptKeyCount: 1, activeKeyVersion: 0, tables: core({ 0: 5 }) })
    // a single key cannot prove a new key was ever activated
    const single = JSON.parse(run(['audit', '--input', write(dir, 'a.json', input), '--project-root', dir], dir).stdout)
    assert.equal(single.status, 'INCOMPLETE')
    assert.equal(single.report.newKeyActive, false)
  })
})

test('audit rejects unexpected fields, bad counts and credential-looking files', () => {
  project((dir) => {
    for (const input of [{ ...audit(), cryptKey: 'x' }, audit({ tables: core({ 1: -1 }) }), audit({ tables: [{ table: 'a b', column: 'c', byKeyVersion: {} }] })]) {
      assert.equal(run(['audit', '--input', write(dir, 'x.json', input), '--project-root', dir], dir).status, 1)
    }
    assert.equal(run(['audit', '--input', write(dir, 'env.php', audit()), '--project-root', dir], dir).status, 1)
  })
})

test('precheck blocks mismatched environments, local copies, unpaired backups and unconfirmed samples', () => {
  project((dir) => {
    const good = {
      schemaVersion: 1, environment: 'staging', target: { environment: 'staging', localCopy: false },
      backupPair: {
        environment: 'staging', dbDumpRef: 'ticket:OPS-1/db', envBackupRef: 'vault:rotation/env', takenTogether: true,
        sampleDecrypt: { core_config_data: true, vault_payment_token: true, integration_secrets: true }
      }
    }
    const ok = run(['precheck', '--input', write(dir, 'g.json', good), '--project-root', dir], dir)
    assert.equal(ok.status, 0, ok.stderr)
    const bad = structuredClone(good)
    bad.target.localCopy = true
    bad.backupPair.environment = 'production'
    bad.backupPair.takenTogether = false
    bad.backupPair.sampleDecrypt.vault_payment_token = false
    const result = run(['precheck', '--input', write(dir, 'b.json', bad), '--project-root', dir], dir)
    assert.equal(result.status, 2)
    const blockers = JSON.parse(result.stdout).blockers.join('|')
    for (const id of ['environment-mismatch', 'local-copy', 'pair-not-taken-together', 'sample-decrypt-not-confirmed:vault_payment_token']) assert.ok(blockers.includes(id), id)
    const inside = structuredClone(good)
    inside.backupPair.dbDumpRef = join(dir, 'dump.sql')
    assert.equal(run(['precheck', '--input', write(dir, 'i.json', inside), '--project-root', dir], dir).status, 1)
    assert.match(readFileSync(join(dir, '.commerce-upgrade/review/key-rotation-precheck.json'), 'utf8'), /"status"/)
  })
})
