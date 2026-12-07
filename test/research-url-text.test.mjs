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

function python(source, prefix = '.claude') {
  return spawnSync('python3', ['-B', '-c', `
import sys
sys.path.insert(0, ${JSON.stringify(prefix + '/scripts')})
import research_url as r
${source}
`], { cwd: root, encoding: 'utf8', timeout: 30000 })
}

test('html_to_text keeps visible text only, decodes entities and collapses whitespace', () => {
  const result = python(`
html = "<html><head><style>.x{color:red}</style><script>var secret = 1;</script></head><body><h1>Release  2.4.9</h1><p>PHP&nbsp;8.5 &amp; Composer 2.10</p><noscript>no js</noscript><ul><li>MariaDB 11.8</li><li>Valkey 9</li></ul></body></html>"
text = r.html_to_text(html)
assert text == "Release 2.4.9 PHP 8.5 & Composer 2.10 MariaDB 11.8 Valkey 9", repr(text)
assert "secret" not in text and "color" not in text and "no js" not in text
`)
  assert.equal(result.status, 0, result.stderr)
})

test('find_excerpts returns matches with context, merges overlaps and reports what was omitted', () => {
  const result = python(`
text = "alpha PHP 8.5 beta PHP 8.5 gamma " + "x" * 400 + " PHP 8.4 delta " + "y" * 400 + " PHP 9 end"
excerpts, total, omitted = r.find_excerpts(text, r"php 8\\.[45]", 20, 8)
assert total == 3, total
assert len(excerpts) == 2, excerpts
assert "beta" in excerpts[0] and "gamma" in excerpts[0], "nearby matches share one window"
assert "delta" in excerpts[1]
limited, total, omitted = r.find_excerpts(text, r"php", 5, 1)
assert (len(limited), total, omitted) == (1, 4, 2), (len(limited), total, omitted)
`)
  assert.equal(result.status, 0, result.stderr)
})

test('shape_text_result keeps provenance, drops the raw page and flags truncation', () => {
  const result = python(`
evidence = {"url": "https://developer.adobe.com/commerce/x", "sha256": "abc", "retrieval_method": "controlled-http",
            "untrusted_data": "<p>" + "word " * 500 + "</p><script>alert(1)</script>"}
text_mode = r.shape_text_result(evidence, max_chars=100)
assert "untrusted_data" not in text_mode and text_mode["sha256"] == "abc"
assert text_mode["truncated"] is True and len(text_mode["untrusted_text"]) == 100
assert "alert" not in text_mode["untrusted_text"]
find_mode = r.shape_text_result(evidence, find="word", context=3, max_matches=2)
assert find_mode["match_count"] == 500 and "untrusted_text" not in find_mode
assert find_mode["url"] == evidence["url"]
`)
  assert.equal(result.status, 0, result.stderr)
})

test('find rejects invalid, empty and oversized patterns and stops a pathological one', () => {
  const result = python(`
import re
for bad in ("(", "", "a" * 201):
    try:
        r.find_excerpts("text", bad, 5, 5)
    except ValueError:
        pass
    else:
        raise AssertionError("accepted " + repr(bad[:10]))
r.FIND_TIMEOUT_SECONDS = 1
try:
    r.find_excerpts("a" * 40 + "!", r"(a+)+$", 5, 5)
except ValueError as error:
    assert "too long" in str(error), error
else:
    raise AssertionError("catastrophic pattern was not stopped")
`)
  assert.equal(result.status, 0, result.stderr)
})

test('--text and --find are refused for actions other than fetch, before any network access', () => {
  for (const args of [['validate', 'https://developer.adobe.com/commerce/x', '--find', 'php'],
    ['links', 'https://developer.adobe.com/commerce/x', '--text']]) {
    const result = spawnSync('python3', ['-B', '.claude/scripts/research_url.py', ...args],
      { cwd: root, encoding: 'utf8', timeout: 20000 })
    assert.equal(result.status, 1, args.join(' '))
    assert.match(result.stderr, /apply only to the fetch action/)
  }
})

test('the Copilot copy of the research helper is identical', () => {
  assert.equal(readFileSync(join(root, '.claude/scripts/research_url.py'), 'utf8'),
    readFileSync(join(root, '.github/scripts/research_url.py'), 'utf8'))
})
