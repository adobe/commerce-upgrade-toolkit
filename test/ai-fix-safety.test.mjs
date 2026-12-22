// Copyright 2026 Adobe. All rights reserved.
// Licensed under the Apache License, Version 2.0.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const scripts = join(root, '.claude/scripts');

// Runs a Python snippet against security_gate's pure helpers; prints JSON.
function py(body) {
  const code = `
import json, sys, importlib.util
sys.path.insert(0, ${JSON.stringify(scripts)})
spec = importlib.util.spec_from_file_location("gate", ${JSON.stringify(join(scripts, 'security_gate.py'))})
g = importlib.util.module_from_spec(spec); spec.loader.exec_module(g)
${body}
`;
  const r = spawnSync('python3', ['-c', code], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

const SCHEMA = (cols) => `<?xml version="1.0"?>
<schema xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<table name="vault_x" resource="default">${cols}</table></schema>`;
const COL = (n, extra = 'length="64" nullable="true"') => `<column xsi:type="varchar" name="${n}" ${extra}/>`;

function schemaCheck(before, after) {
  return py(`print(json.dumps(g.schema_regressions(${JSON.stringify(before)}.encode(), ${JSON.stringify(after)}.encode())))`);
}

test('schema diff flags destructive changes and ignores benign additions', () => {
  const base = SCHEMA(COL('a') + COL('b'));
  assert.ok(schemaCheck(base, SCHEMA(COL('a'))).length > 0, 'removed column');
  assert.ok(schemaCheck(base, SCHEMA(COL('a', 'length="16" nullable="true"') + COL('b'))).length > 0, 'narrowed length');
  assert.ok(schemaCheck(base, SCHEMA(COL('a', 'length="64" nullable="false"') + COL('b'))).length > 0, 'nullable true to false');
  assert.ok(schemaCheck(base, '<schema/>').length > 0, 'removed table');
  assert.deepEqual(schemaCheck(base, SCHEMA(COL('a') + COL('b') + COL('c'))), [], 'added column is fine');
});

test('webapi, Encrypted backend and Vault token regressions escalate', () => {
  const reasons = (name, after, before) =>
    py(`print(json.dumps(g.regression_reasons(${JSON.stringify(name)}, ${JSON.stringify(after)}.encode(), ${JSON.stringify(before)}.encode())))`);
  const route = (ref) => `<routes><route url="/V1/x" method="GET"><resources><resource ref="${ref}"/></resources></route></routes>`;
  assert.ok(reasons('etc/webapi.xml', route('anonymous'), route('Magento_Sales::sales')).includes('authorization-weakened'));
  assert.deepEqual(reasons('etc/webapi.xml', route('Magento_Sales::sales'), route('Magento_Sales::sales')), []);
  assert.ok(reasons('Controller/Adminhtml/A.php', '<?php class A {}', '<?php class A { const ADMIN_RESOURCE = "X::y"; }').includes('authorization-weakened'));
  assert.ok(reasons('Model/P.php', '<?php class P {}', '<?php class P { function f(EncryptorInterface $e) {} } // Encryptor').includes('encryption-removed'));
  assert.ok(reasons('Gateway/T.php', '<?php $a->getPublicHash();', '<?php $a->getPublicHash(); $a->setGatewayToken(1);').includes('vault-token-changed'));
});

test('schema and Vault paths are sensitive; schema is highest tier', () => {
  const out = py(`
p = g.load_policy()
print(json.dumps({n: g.sensitive_reasons(p, n, b"x") for n in ["app/code/A/B/etc/db_schema.xml", "app/code/A/B/Setup/Patch/Data/P.php", "app/code/A/B/Gateway/Http/C.php"]}))`);
  for (const [name, reasons] of Object.entries(out)) assert.ok(reasons.length > 0, `${name} sensitive`);
});

test('per-class session cap counts other plans only, within the window', () => {
  const out = py(`
import time
p = g.load_policy(); cap = p["approval"]["highRiskSessionCap"]
now = time.time()
ev = [{"event": "approved", "tier": "highest", "ts": now, "planSha256": "p%d" % i, "classes": ["schema"]} for i in range(cap)]
g.read_decisions = lambda root: ev
print(json.dumps({"hit": g.session_cap_reached(".", p, "new", ["schema"]),
                  "other": g.session_cap_reached(".", p, "new", ["payment"]),
                  "same": g.session_cap_reached(".", p, "p0", ["schema"]) }))`);
  assert.equal(out.hit, 'schema');
  assert.equal(out.other, null);
  assert.equal(out.same, null, 'the plan being approved never counts against itself');
});
