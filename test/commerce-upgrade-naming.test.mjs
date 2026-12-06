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
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

// The toolkit's former internal abbreviation. It is assembled from parts so this file does not
// contain it; every name must use the public name, "commerce-upgrade".
const retiredAbbreviation = new RegExp(['c', 'c', 'u', 'a'].join(''), 'i')

test('the retired internal abbreviation appears in no file name or file content', () => {
  const listed = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: root, encoding: 'utf8', timeout: 20000 })
  assert.equal(listed.status, 0, listed.stderr)
  const offenders = []
  for (const file of listed.stdout.split('\0').filter(Boolean)) {
    if (file === 'package-lock.json') continue
    let text
    try { text = readFileSync(join(root, file), 'utf8') } catch { continue }
    if (retiredAbbreviation.test(file) || retiredAbbreviation.test(text)) offenders.push(file)
  }
  assert.deepEqual(offenders, [])
})
