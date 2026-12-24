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

// AC-20563: fail CI when a GitHub Actions workflow weakens the release supply chain.
// Line-based check written for this repository's workflow style (no YAML dependency).
// Findings print file:line and a reason, never workflow content.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHA_PIN = /@[0-9a-f]{40}$/;
const REPO_CODE_RUN = /\bnpm\s+(ci|install|i|test|run|exec|start)\b|\bnpx\b|\bnode\b|\bpython3?\b|\bpip3?\b|\bcomposer\b|\bmake\b|(^|\s)\.\/|\bbash\s+\S/;
const NPM_INSTALL = /\bnpm\s+(install|i)\b/;
const CREDENTIAL = /\bsecrets\.(?!GITHUB_TOKEN\b)|\bid-token:\s*write\b/;

const stripComment = line => (/^\s*#/.test(line) ? '' : line);
const indentOf = line => line.length - line.trimStart().length;

function jobsOf(lines) {
  const jobsAt = lines.findIndex(line => /^jobs:\s*$/.test(line));
  if (jobsAt === -1) return [];
  const jobs = [];
  for (let i = jobsAt + 1; i < lines.length; i++) {
    if (/^\S/.test(lines[i])) break;
    if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[i])) jobs.push({ name: lines[i].trim().slice(0, -1), start: i });
  }
  const end = lines.findIndex((line, i) => i > jobsAt && /^\S/.test(line));
  jobs.forEach((job, index) => { job.end = jobs[index + 1] ? jobs[index + 1].start : (end === -1 ? lines.length : end); });
  return jobs;
}

function stepsOf(lines, job) {
  const steps = [];
  let stepsIndent = null;
  let current = null;
  for (let i = job.start; i < job.end; i++) {
    const text = lines[i];
    if (/^\s*steps:\s*$/.test(text)) { stepsIndent = indentOf(text); current = null; continue; }
    if (stepsIndent === null || text.trim() === '') continue;
    if (indentOf(text) <= stepsIndent && !/^\s*#/.test(text)) { stepsIndent = null; current = null; continue; }
    if (indentOf(text) === stepsIndent + 2 && /^\s*- /.test(text)) {
      current = [];
      steps.push(current);
    }
    if (current) current.push({ number: i + 1, text: stripComment(text) });
  }
  return steps;
}

// `npm publish <tarball>` only uploads a prebuilt artifact; it does not execute repository code.
function runsRepositoryCode(step) {
  const start = step.findIndex(entry => /^\s*(?:-\s+)?run:/.test(entry.text));
  if (start === -1) return false;
  const body = step.slice(start).map(entry => entry.text).join('\n').replace(/^\s*(?:-\s+)?run:\s*/, '');
  return REPO_CODE_RUN.test(body);
}

export function checkWorkflow(source, file = 'workflow') {
  const lines = source.split('\n');
  const findings = [];
  const add = (number, reason) => findings.push({ file, line: number, reason });

  lines.forEach((raw, index) => {
    const line = stripComment(raw);
    const use = line.match(/^\s*(?:-\s+)?uses:\s*(\S+)/);
    if (use && !use[1].startsWith('./') && !SHA_PIN.test(use[1])) add(index + 1, 'action-not-pinned-to-sha');
    if (/^\s*(?:-\s+)?run:/.test(line) && NPM_INSTALL.test(line)) add(index + 1, 'npm-install-forbidden-use-npm-ci');
    if (/\bpull_request_target\b/.test(line)) add(index + 1, 'pull_request_target-forbidden');
  });

  for (const job of jobsOf(lines)) {
    let runsRepoCode = false;
    for (const step of stepsOf(lines, job)) {
      const text = step.map(entry => entry.text).join('\n');
      if (/uses:\s*actions\/checkout@/.test(text)) {
        runsRepoCode = true;
        if (!/persist-credentials:\s*false\b/.test(text)) add(step[0].number, 'checkout-missing-persist-credentials-false');
      }
      if (runsRepositoryCode(step) && !/^\s*(?:-\s+)?run:\s*npm\s+publish\b/m.test(text)) runsRepoCode = true;
    }
    if (!runsRepoCode) continue;
    const credentialAt = lines.slice(job.start, job.end).findIndex(entry => CREDENTIAL.test(stripComment(entry)));
    if (credentialAt !== -1) add(job.start + credentialAt + 1, `job-${job.name}-runs-repo-code-with-credentials`);
  }
  return findings;
}

export function checkWorkflowDir(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter(name => /\.ya?ml$/.test(name))
    .sort()
    .flatMap(name => checkWorkflow(readFileSync(join(dir, name), 'utf8'), `.github/workflows/${name}`));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(fileURLToPath(import.meta.url), '..', '..');
  const findings = checkWorkflowDir(join(root, '.github', 'workflows'));
  for (const finding of findings) console.error(`${finding.file}:${finding.line}: ${finding.reason}`);
  if (findings.length) {
    console.error(`Workflow policy check failed with ${findings.length} finding(s).`);
    process.exit(1);
  }
  console.log('Workflow policy check passed.');
}
