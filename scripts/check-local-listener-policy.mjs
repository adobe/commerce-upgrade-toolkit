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

// ThreatForge (local listener threat): the toolkit ships no local bridge, listener or
// remote MCP endpoint; its only channel is a child process on inherited stdio
// (docs/local-channel-inventory.md). This check keeps it that way. It fails CI when shipped
// code adds a network listener, binds a wildcard address, sends permissive CORS headers or
// registers a remote MCP endpoint. A listener is accepted only when the file carries the
// `local-channel-policy: reviewed` marker AND shows every control from the inventory.
// This is a heuristic source check, not proof of safe behavior: the marker needs human review
// and the regression tests for the listener itself. Findings print file:line and a rule id,
// never file content.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCAN_ROOTS = ['src', 'scripts', '.claude', 'setup.sh'];
const CODE_EXT = /\.(?:mjs|cjs|js|ts|py|sh)$/;
const SKIP_DIRS = new Set(['node_modules', '__pycache__', '.git']);
const SELF = 'scripts/check-local-listener-policy.mjs';
const MARKER = /local-channel-policy:\s*reviewed/;

const LISTENER = [
  /\.listen\s*\(/,
  /\bcreateServer\s*\(/,
  /\bcreateSecureServer\s*\(/,
  /\bnew\s+(?:WebSocketServer|WebSocket\.Server|net\.Server|https?\.Server)\b/,
  /\bdgram\.createSocket\s*\(/,
  /\bhttp\.server\b/,
  /\bsocketserver\b/,
  /\bHTTPServer\b/,
  /\bstart_(?:unix_)?server\s*\(/,
  /\bwebsockets\.serve\s*\(/,
  /\buvicorn\.run\s*\(/,
  /\bsocket\.socket\s*\(/,
];
const WILDCARD_BIND = [/\b0\.0\.0\.0\b/, /\bINADDR_ANY\b/, /(['"])::\1/, /\bhost\s*[:=]\s*(['"])\s*\1/];
const PERMISSIVE_CORS = /access-control-allow-origin/i;
const TOKEN_IN_URL = /searchParams\.get\(\s*['"](?:token|secret|key)['"]|[?&](?:token|secret)=\$\{|[?&](?:token|secret)=['"]\s*\+/i;

const CONTROLS = [
  ['loopback-or-unix-socket-bind', /127\.0\.0\.1|\[?::1\]?|socketPath|AF_UNIX|start_unix_server|\.sock\b/],
  ['ephemeral-port-or-unix-socket', /listen\s*\(\s*0\b|port\s*:\s*0\b|,\s*0\s*\)\s*\)|socketPath|AF_UNIX|start_unix_server/],
  ['256-bit-session-token', /randomBytes\s*\(\s*32\s*\)|token_(?:bytes|hex|urlsafe)\s*\(\s*32\s*\)/],
  ['constant-time-token-compare', /timingSafeEqual|compare_digest/],
  ['token-file-mode-0600', /0o600|\b0600\b/],
  ['host-header-check', /headers(?:\.host|\[\s*['"]host['"]\s*\])|\.get\(\s*['"]host['"]|getHeader\(\s*['"]host['"]/i],
  ['origin-header-check', /headers(?:\.origin|\[\s*['"]origin['"]\s*\])|\.get\(\s*['"]origin['"]|getHeader\(\s*['"]origin['"]/i],
  ['post-only', /['"]POST['"]/],
  ['json-content-type-only', /application\/json/],
  ['custom-request-header', /['"]x-[a-z0-9-]+['"]/i],
  ['auth-failure-rate-limit', /rate[_-]?limit|max[_-]?failures|lockout|too[_-]?many/i],
  ['auth-failure-audit-log', /audit[_-]?log|auth[_-]?failure/i],
];

const lineOf = (lines, pattern) => lines.findIndex(line => pattern.test(line)) + 1;
const isComment = line => /^\s*(?:\/\/|#|\*|\/\*)/.test(line);

export function checkSource(source, file = 'source') {
  const lines = source.split('\n');
  const code = lines.map(line => (isComment(line) ? '' : line));
  const findings = [];
  const add = (line, reason) => findings.push({ file, line, reason });

  code.forEach((line, index) => {
    if (WILDCARD_BIND.some(pattern => pattern.test(line))) add(index + 1, 'listener-wildcard-bind');
    if (PERMISSIVE_CORS.test(line)) add(index + 1, 'listener-cors-header');
    if (TOKEN_IN_URL.test(line)) add(index + 1, 'listener-token-in-url');
  });

  const listenerAt = code.findIndex(line => LISTENER.some(pattern => pattern.test(line)));
  if (listenerAt === -1) return findings;
  if (!MARKER.test(source)) {
    add(listenerAt + 1, 'listener-unreviewed');
    return findings;
  }
  const text = code.join('\n');
  for (const [name, pattern] of CONTROLS) {
    if (!pattern.test(text)) add(listenerAt + 1, `listener-missing-control:${name}`);
  }
  return findings;
}

export function checkMcpConfig(source, file = 'mcp.json') {
  const lines = source.split('\n');
  const findings = [];
  lines.forEach((line, index) => {
    const url = line.match(/"url"\s*:\s*"([^"]+)"/);
    if (url && !/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(url[1])) {
      findings.push({ file, line: index + 1, reason: 'mcp-remote-endpoint' });
    }
  });
  return findings;
}

function walk(path, out) {
  if (!existsSync(path)) return;
  const info = statSync(path);
  if (info.isFile()) { out.push(path); return; }
  for (const name of readdirSync(path).sort()) {
    if (!SKIP_DIRS.has(name)) walk(join(path, name), out);
  }
}

export function checkTree(root) {
  const files = [];
  for (const entry of SCAN_ROOTS) walk(join(root, entry), files);
  const findings = [];
  for (const path of files) {
    const rel = relative(root, path).split(sep).join('/');
    if (rel === SELF) continue;
    if (/(?:^|\/)\.?mcp\.json$/.test(rel)) {
      findings.push(...checkMcpConfig(readFileSync(path, 'utf8'), rel));
      continue;
    }
    if (CODE_EXT.test(rel)) findings.push(...checkSource(readFileSync(path, 'utf8'), rel));
  }
  for (const name of ['.mcp.json', '.vscode/mcp.json']) {
    const path = join(root, name);
    if (existsSync(path)) findings.push(...checkMcpConfig(readFileSync(path, 'utf8'), name));
  }
  return findings;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(fileURLToPath(import.meta.url), '..', '..');
  const findings = checkTree(root);
  for (const finding of findings) console.error(`${finding.file}:${finding.line}: ${finding.reason}`);
  if (findings.length) {
    console.error(`Local listener policy check failed with ${findings.length} finding(s). See docs/local-channel-inventory.md.`);
    process.exit(1);
  }
  console.log('Local listener policy check passed.');
}
