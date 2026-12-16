// Copyright 2026 Adobe. All rights reserved.
// Licensed under the Apache License, Version 2.0.
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path) => readFileSync(join(root, path), 'utf8');

test('generated discovery metadata identifies each security-sensitive upgrade skill purpose', () => {
  for (const [name, purpose] of [
    ['encryption-and-passwords', /password hashing.*encryption-key rotation/],
    ['marketplace-extension-analysis', /extensions.*compatibility matrix/],
    ['upgrade-hop-execute', /deployment-readiness.*deploy runbook/],
    ['upgrade-uca-scan', /Normalize.*Upgrade Compatibility Tool.*findings/],
  ]) {
    const text = read(`.github/skills/${name}/SKILL.md`);
    const description = text.match(/^description: (.+)$/m)?.[1];
    assert.ok(description, name);
    assert.match(description, purpose);
    assert.doesNotMatch(description, /^Read @|\.claude\//);
    assert.match(text, /Read @\.github\/instructions\/untrusted-data\.instructions\.md/);
  }
});

test('only the three workflow commands are user-invocable; every other skill stays internal', () => {
  const invocable = readdirSync(join(root, '.github/skills'))
    .filter((name) => !/^user-invocable: false$/m.test(read(`.github/skills/${name}/SKILL.md`)))
    .sort();
  assert.deepEqual(invocable, ['upgrade-help', 'upgrade-hop', 'upgrade-hop-execute']);
});

test('an assessment report update is one complete write and stops on unresolved editor changes', () => {
  assert.match(read('.claude/skills/upgrade-assessment.md'), /single complete write[\s\S]*unresolved editor\s+changes[\s\S]*report-proposal/);
  assert.match(read('.claude/agents/commerce-documentation-engineer.md'), /single complete write, never incremental patches/);
  for (const file of ['.claude/agents/commerce-documentation-engineer.md', '.claude/skills/upgrade-hop-report.md', 'docs/upgrade-runbook.md']) {
    assert.doesNotMatch(read(file), /never overwrit(?:e|ing|ten) an earlier report|never overwritten\)/, file);
  }
});

test('all generated skill descriptions port canonical paths consistently with their bodies', () => {
  for (const name of readdirSync(join(root, '.github/skills'))) {
    const text = read(`.github/skills/${name}/SKILL.md`);
    const description = text.match(/^description: (.+)$/m)?.[1];
    assert.ok(description, name);
    assert.doesNotMatch(description, /\.claude\//, name);
  }
});

test('PHP assessment uses PHPStan without reviving PHPCS compatibility scanning', () => {
  const retired = /--standard=PHPCompatibility|--runtime-set testVersion|tools\/phpcs|php_codesniffer|phpcompatibility\/php-compatibility|PHPCompatibility (?:resolution|findings merge)|PHPCompatibility\/PHPStan/i;
  for (const prefix of ['.claude', '.github']) {
    const dirs = prefix === '.claude' ? ['commands', 'skills'] : ['skills'];
    const files = dirs.flatMap(dir => readdirSync(join(root, prefix, dir), { withFileTypes: true })
      .map(entry => prefix === '.claude' ? `${prefix}/${dir}/${entry.name}` : `${prefix}/${dir}/${entry.name}/SKILL.md`));
    for (const file of files) assert.doesNotMatch(read(file), retired, file);
    const assessment = read(prefix === '.claude' ? '.claude/skills/upgrade-assessment.md'
      : '.github/skills/upgrade-assessment/SKILL.md');
    assert.match(assessment, /phpstan-plan --current/);
    assert.match(assessment, /phpVersion/);
    assert.match(assessment, /never written into the audit-only raw UCT capture\s+file/);
    assert.match(read(prefix === '.claude' ? '.claude/skills/phpcs-magento2.md'
      : '.github/skills/phpcs-magento2/SKILL.md'), /--standard=Magento2/,
    'Magento coding-standard validation remains available');
  }
});

test('Claude-only guidance is not copied into the Copilot instructions', () => {
  const claude = read('CLAUDE.md')
  const copilot = read('.github/copilot-instructions.md')
  assert.match(claude, /## Superpowers Skills/, 'Claude Code keeps its plugin guidance')
  assert.doesNotMatch(copilot, /superpowers|claude plugins install/i)
  assert.match(copilot, /\n---\n\n## Output Policy\n/, 'the following section and its separator survive the removal')
  assert.match(copilot, /GitHub Copilot Instructions/)
})

test('a Cloud metapackage pin that differs from the installed product is informational and never blocks planning', () => {
  for (const prefix of ['.claude', '.github']) {
    const skill = (name) => read(prefix === '.claude' ? `${prefix}/skills/${name}.md` : `${prefix}/skills/${name}/SKILL.md`)
    const command = (name) => read(prefix === '.claude' ? `${prefix}/commands/${name}.md` : `${prefix}/skills/${name}/SKILL.md`)
    const detection = skill('environment-detection')
    assert.match(detection, /not an environment\s+mismatch/)
    assert.match(detection, /never goes in `envMismatches` and never makes `status` incomplete/)
    assert.match(detection, /versionDivergence: none \| "metapackage \{X\} vs installed \{Y\}"/)
    const hop = command('upgrade-hop')
    assert.match(hop, /`versionDivergence` \(informational, with both versions\)/)
    assert.match(hop, /fromVersion` is the installed product version, resolved from the locked product package in `composer\.lock`/)
    assert.match(hop, /never the Cloud metapackage version/)
    assert.match(detection, /never the\s+metapackage/)
    assert.doesNotMatch(hop, /authoritative metapackage version/)
    assert.match(command('upgrade-hop-execute'), /not an identity\s+mismatch: list it as an ADVISORY item/)
    assert.match(read(`${prefix}/context/upgrade-state.md`), /^versionDivergence: ~$/m)
  }
})

test('workflows use the helpers added for container-volume setups instead of ad-hoc commands', () => {
  for (const prefix of ['.claude', '.github']) {
    const command = (name) => read(prefix === '.claude' ? `${prefix}/commands/${name}.md` : `${prefix}/skills/${name}/SKILL.md`)
    const skill = (name) => read(prefix === '.claude' ? `${prefix}/skills/${name}.md` : `${prefix}/skills/${name}/SKILL.md`)
    const guardrail = read(prefix === '.claude' ? `${prefix}/guardrails/websearch-scope.md` : `${prefix}/instructions/websearch-scope.instructions.md`)
    const assessment = skill('upgrade-assessment')
    for (const text of [assessment, command('upgrade-hop')]) {
      assert.match(text, /phpstan-plan --current <currentPhp> --target <targetPhp>/)
      assert.match(text, /phpstan-diff <current\.json> <target\.json>/)
    }
    assert.match(assessment, /var\/commerce-upgrade\/tools\/phpstan\//)
    assert.doesNotMatch(assessment, /--generate-baseline=var\/commerce-upgrade/, 'the baseline command now comes from phpstan-plan')
    assert.match(assessment, /takes the same `require`\/`conflict`\/description\/abandoned metadata from the package's\s+`composer\.lock` entry/)
    assert.match(guardrail, /`--find REGEX`/)
    const uct = skill('uct-install')
    assert.match(uct, /--from-container <php container>/)
    assert.match(uct, /Capture validation fails \(empty or changed host file\)/)
    assert.match(uct, /never pulls one/)
  }
})

test('upgrade-help is read-only, runs only the next-steps helper and matches the runbook', () => {
  const runbook = read('docs/upgrade-runbook.md');
  for (const path of ['.claude/commands/upgrade-help.md', '.github/skills/upgrade-help/SKILL.md']) {
    const text = read(path);
    assert.match(text, /This command only reads and explains/, path);
    assert.match(text, /Its checklist informs and is \*\*not\*\* approval/, path);
    assert.match(text, /Never open\s+`app\/etc\/env\.php`, `auth\.json`, `\.env`/, path);
    const helpers = [...text.matchAll(/assess_tools\.mjs\s+(\S+)/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(helpers)], ['next-steps'], `${path} may only run the read-only status helper`);
    assert.doesNotMatch(text, /capture_uct|uct_runner|composer_probe|research_url|review_change_plan|security_gate/, path);
    assert.match(text, /Read @\.(claude\/guardrails|github\/instructions)\/untrusted-data/, path);
  }
  const topics = read('.claude/commands/upgrade-help.md').match(/Topics: ([^.]+)\./)?.[1]
    .split(',').map((t) => t.replace(/[`\s]|^and/g, '').replace(/^and/, ''));
  assert.ok(topics?.length >= 8, 'topics are listed');
  for (const topic of topics) assert.match(runbook, new RegExp(`^## ${topic}: `, 'm'), `runbook section ${topic}`);
  // Every phase the router can report, and its command, has a row in the help table.
  const help = read('.claude/commands/upgrade-help.md');
  for (const [phase, command] of [['assess', '/upgrade-hop'], ['plan', '/upgrade-hop'], ['analyze', '/upgrade-hop'],
    ['execute', '/upgrade-hop-execute'], ['deploy', '/upgrade-hop-execute']]) {
    const row = help.split('\n').find((l) => l.startsWith(`| \`${phase}\``));
    assert.ok(row?.includes(`\`${command}`), `help maps phase ${phase} to ${command}`);
  }
  assert.match(help, /state file is missing/);
  for (const command of ['/upgrade-help', '/upgrade-hop', '/upgrade-hop-execute']) {
    assert.ok(runbook.includes(command), `runbook mentions ${command}`);
  }
  // Only these docs are installed into a project, so the runbook may not link to any other relative file.
  for (const [, target] of runbook.matchAll(/\]\((?!https?:)([^)#]+)/g)) {
    assert.ok(['upgrade-workflow.md', 'security-migration.md'].includes(target), `unshipped relative link ${target}`);
  }
});

test('every command registered for Copilot skill generation exists', () => {
  const registry = read('scripts/generate-github-assets.mjs').match(/SKILL_COMMANDS = new Set\(\[([^\]]+)\]/)?.[1];
  const names = [...registry.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
  assert.equal(names.length, 3, 'upgrade-hop, upgrade-hop-execute, upgrade-help');
  assert.ok(!names.includes('upgrade-deploy-prep'), 'deploy preparation is the final phase of upgrade-hop-execute');
  assert.equal(readdirSync(join(root, '.claude/commands')).includes('upgrade-deploy-prep.md'), false);
  for (const name of names) {
    assert.ok(readdirSync(join(root, '.claude/commands')).includes(`${name}.md`), `${name} has no command file`);
  }
  assert.ok(!names.includes('upgrade-assessment'), 'assessment is a phase of upgrade-hop, not a command');
  assert.equal(readdirSync(join(root, '.claude/commands')).includes('upgrade-assessment.md'), false);
});

test('retired command names are not referenced as live commands', () => {
  for (const file of ['.claude/guardrails/deployment-safety.md', '.claude/agents/commerce-qa-engineer.md',
    '.claude/agents/commerce-devops-engineer.md', '.claude/agents/commerce-security-reviewer.md']) {
    assert.doesNotMatch(read(file), /upgrade-validate|upgrade-fix\b/, file);
  }
  assert.equal(readdirSync(join(root, '.claude')).includes('prompts'), false, 'orphan prompts stay removed');
});

test('all upgrade entry points run in the current session without selecting a custom agent', () => {
  for (const name of ['upgrade-hop', 'upgrade-hop-execute', 'upgrade-help']) {
    for (const path of [`.claude/commands/${name}.md`, `.github/skills/${name}/SKILL.md`]) {
      const text = read(path);
      assert.match(text, /current Copilot\/Claude session as `orchestrator`/, path);
      assert.match(text, /No custom-agent selection or CLI agent flag is required/, path);
      assert.match(text, /not an entry-point prerequisite/, path);
      assert.match(text, /Retain effective host permissions and all non-production, scope and sensitive-action gates/, path);
      const step = text.search(/^#{2,3} Step [01]/m);
      assert.ok(step > text.indexOf('## Session orchestration'), path);
    }
  }
  for (const path of ['CLAUDE.md', '.github/copilot-instructions.md']) {
    assert.match(read(path), /Upgrade skills execute directly in the current session as `orchestrator`/);
  }
  assert.match(read('.claude/guardrails/write-scope.md'), /Do not gate execution on the selected agent's name/);
  for (const path of ['README.md', 'docs/security-migration.md', '.github/copilot-settings-notes.md']) {
    assert.doesNotMatch(read(path), /copilot --agent commerce-upgrade-analyst/, path);
  }
});

test('generated frontmatter descriptions are quoted so colons cannot break skill loading', () => {
  for (const name of readdirSync(join(root, '.github/skills'))) {
    const description = read(`.github/skills/${name}/SKILL.md`).match(/^description: (.+)$/m)?.[1];
    assert.ok(description?.startsWith('"') && description.endsWith('"'), name);
    assert.doesNotThrow(() => JSON.parse(description), name);
  }
});

test('the execute workflow gives the exact typed-approval phrase and never treats missing tools as passed', () => {
  for (const file of ['.claude/commands/upgrade-hop-execute.md', '.github/skills/upgrade-hop-execute/SKILL.md']) {
    const text = read(file);
    assert.match(text, /`APPROVE <first 12 hex of the plan hash>`/, file);
    assert.match(text, /typing only `APPROVE` is rejected/, file);
    assert.match(text, /never report it as passed/, file);
    assert.match(text, /No agent role may edit `m2-hotfixes\/`/, file);
    assert.match(text, /build_plan\.py --name <finding>/, file);
    assert.match(text, /Refuse any path inside the repository/, file);
    assert.match(text, /assess_tools\.mjs state-validate \./, file);
  }
  assert.match(read('docs/upgrade-runbook.md'), /Typing only `APPROVE` is rejected/);
});

test('analysis checks the evidence fingerprint before reusing a scan', () => {
  for (const file of ['.claude/commands/upgrade-hop.md', '.github/skills/upgrade-hop/SKILL.md']) {
    const text = read(file);
    assert.match(text, /assess_tools\.mjs fingerprint \. --target \{targetVersion\}/, file);
    assert.match(text, /stale\s+evidence is never reused/, file);
  }
});

test('planning derives and validates the task list from the assessment without writing it from the helper', () => {
  for (const file of ['.claude/commands/upgrade-hop.md', '.github/skills/upgrade-hop/SKILL.md']) {
    const text = read(file);
    assert.match(text, /assess_tools\.mjs plan-tasks context\/upgrade-assessment\.json/, file);
    assert.match(text, /assess_tools\.mjs validate-tasks/, file);
    assert.match(text, /the helper only\s+prints/, file);
  }
});

test('the retired /upgrade-assessment and /upgrade-deploy-prep commands are not offered anywhere users or agents read', () => {
  const files = ['CLAUDE.md', 'README.md', 'docs/upgrade-runbook.md', 'docs/upgrade-workflow.md', 'docs/setup-guide.md',
    'scripts/lib/setup-claude.mjs', 'scripts/lib/setup-github.mjs',
    ...readdirSync(join(root, '.claude/commands')).map((name) => `.claude/commands/${name}`)];
  for (const file of files) assert.doesNotMatch(read(file), /(?<![\w.\/-])\/upgrade-(?:assessment|deploy-prep)(?![\w.-])|upgrade-assessment <version>/, file);
  assert.match(read('.claude/skills/upgrade-assessment.md'), /Not a command: `\/upgrade-hop` applies it/);
  for (const file of ['.claude/commands/upgrade-hop-execute.md', '.github/skills/upgrade-hop-execute/SKILL.md']) {
    const text = read(file);
    assert.match(text, /## PHASE: DEPLOY/, file);
    assert.match(text, /Execute never starts silently/, file);
    assert.match(text, /this phase performs no deployment/, file);
    assert.match(text, /Phase: deploy. runs DEPLOY/, file);
  }
});

test('command descriptions carry the plain-language trigger phrases and are not truncated', () => {
  for (const [name, phrases] of [
    ['upgrade-hop', [/upgrade assessment/, /which version/, /UCT or compatibility scan/, /continue the upgrade/]],
    ['upgrade-hop-execute', [/next task/, /deployment-readiness/, /deploys nothing/]],
    ['upgrade-help', [/where are we/, /what next/, /Read-only\.$/]],
  ]) {
    for (const path of [`.claude/commands/${name}.md`, `.github/skills/${name}/SKILL.md`]) {
      const line = path.startsWith('.claude')
        ? read(path).split('\n')[0]
        : read(path).match(/^description: "(.+)"$/m)?.[1];
      assert.ok(line && !line.endsWith('...'), `${path} description is complete`);
      for (const phrase of phrases) assert.match(line, phrase, path);
    }
  }
});

test('README prompts and docs only point at commands that exist', () => {
  const commands = new Set(readdirSync(join(root, '.claude/commands')).map((name) => `/${name.replace(/\.md$/, '')}`));
  assert.deepEqual([...commands].sort(), ['/upgrade-help', '/upgrade-hop', '/upgrade-hop-execute']);
  const readme = read('README.md');
  assert.match(readme, /### Natural-language prompts/);
  assert.match(readme, /Never put credentials, keys or tokens in a prompt/);
  for (const file of ['README.md', 'docs/upgrade-runbook.md', 'docs/upgrade-workflow.md']) {
    for (const [token] of read(file).matchAll(/(?<![\w.\/-])\/upgrade-[a-z-]+/g)) {
      assert.ok(commands.has(token), `${file} mentions ${token}, which is not a command`);
    }
  }
});

test('execute is driven by the task list and every task type maps to an existing gated step', () => {
  for (const file of ['.claude/commands/upgrade-hop-execute.md', '.github/skills/upgrade-hop-execute/SKILL.md']) {
    const text = read(file);
    assert.match(text, /assess_tools\.mjs next-task context\/upgrade-tasks\.json/, file);
    assert.match(text, /\[--task=ID\]/, file);
    assert.match(text, /never forces? one|never force one/, file);
    assert.match(text, /A task is never marked `done` on a failed or unverified step/, file);
    for (const type of ['service', 'core', 'composer', 'custom-code', 'third-party', 'decision', 'checklist']) {
      assert.ok(text.includes('| `' + type + '`') || text.includes('`' + type + '`'), `${file} maps ${type}`);
    }
    assert.match(text, /do not start it before\s+the pre-execution gates have passed/, file);
  }
  const hop = read('.claude/commands/upgrade-hop.md');
  assert.match(hop, /\| 0 Detect \|/);
});
