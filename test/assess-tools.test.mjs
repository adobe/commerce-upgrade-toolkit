/*
Copyright 2026 Adobe. All rights reserved.
Licensed under the Apache License, Version 2.0.
SPDX-License-Identifier: Apache-2.0
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { frontendInventory, cloudMetapackage, treePlan, uctPlatform, phpConstraintFloor, nextTask, workflowPhase, assessmentStatus, recommendTarget, planTasks, validateTasks, evidenceFingerprint, checkFingerprint, normalizeUctFlags, validateBackupRef, validateState, classifyDocker, upgradeMethod, scanEvidence, installedCommerceVersion, evaluateGates, diffUct, classifyPatch, suggestComplexity, rollup, complexitySummary, validate, isSensitivePath, satisfies, customModuleEvidence, patchEvidence, qptLookup, loadQptInfo, recommendPatch, dryRunPatch, uctPrerequisite, nextSteps, thirdPartyEvidence, normalizeTargetEvidence, phpstanId, phpstanPlan, phpstanDiff, projectHeader, assessProgress, ASSESS_STEPS, toolkitVersion, reportPath, moduleFindings, moduleCoverage, uctCount, tasksCurrent } from '../.claude/scripts/assess_tools.mjs'

const f = (over = {}) => ({ code: 'MC-1', type: 'critical', file: 'a.php', line: 1,
  symbol: 'Magento\\Example\\Model::removedMethod', message: 'removed', ...over })

test('UCT prerequisites accept verified installed modes but do not declare a scan clean', () => {
  for (const [probe, mode] of [
    [{ inProjectExitCode: 0 }, 'in-project'],
    [{ inProjectExitCode: 1, composerExitCode: 0 }, 'composer'],
    [{ inProjectExitCode: 1, standaloneExitCode: 0 }, 'standalone-fallback']
  ]) {
    const result = uctPrerequisite(probe)
    assert.equal(result.status, 'available')
    assert.equal(result.mode, mode)
    assert.equal(result.scanAllowed, true)
    assert.equal(result.incompleteReportAllowed, false)
    assert.match(result.reason, /scan and normalization results are still required/)
  }
});

test('missing, declined and failed UCT require an explicit incomplete-report decision', () => {
  for (const [installationOutcome, status] of [
    ['not-attempted', 'missing'], ['declined', 'declined'],
    ['failed', 'failed'], ['completed', 'failed']
  ]) {
    const input = { inProjectExitCode: 1, standaloneExitCode: 1, installationOutcome }
    const paused = uctPrerequisite(input)
    assert.equal(paused.status, status)
    assert.equal(paused.scanAllowed, false)
    assert.equal(paused.mode, null)
    assert.equal(paused.incompleteReportAllowed, false)
    const incomplete = uctPrerequisite({ ...input, continueIncomplete: true })
    assert.equal(incomplete.scanAllowed, false)
    assert.equal(incomplete.incompleteReportAllowed, true)
    assert.ok(incomplete.reason)
  }
  assert.equal(uctPrerequisite().status, 'missing', 'unrun probes do not prove availability')
  assert.equal(uctPrerequisite({ standaloneExitCode: 0, installationOutcome: 'completed' }).status,
    'available', 'human installation must be reverified')
  const external = uctPrerequisite({ inProjectExitCode: 1, standaloneExitCode: 255, externalRunnerExitCode: 0 })
  assert.equal(external.mode, 'external-runner')
  assert.equal(external.scanAllowed, true)
  assert.equal(uctPrerequisite({ inProjectExitCode: 0, externalRunnerExitCode: 0 }).mode, 'in-project')
  assert.throws(() => uctPrerequisite({ externalRunnerExitCode: '0' }), /exit codes/)
  assert.throws(() => uctPrerequisite({ inProjectExitCode: true }), /exit codes/)
  assert.throws(() => uctPrerequisite({ composerExitCode: '0' }), /exit codes/)
  assert.throws(() => uctPrerequisite({ continueIncomplete: 'yes' }), /incomplete-report decision/)
});

test('UCT probe execution failures do not suggest reinstalling a missing tool', () => {
  const result = uctPrerequisite({ inProjectExitCode: 1, composerExitCode: 1,
    standaloneExitCode: 1, probeFailure: 'execution-failed', continueIncomplete: true })
  assert.equal(result.status, 'execution-failed')
  assert.equal(result.scanAllowed, false)
  assert.equal(result.incompleteReportAllowed, true)
  assert.match(result.reason, /repair the PHP\/environment\/access failure/)
  assert.equal(uctPrerequisite({ composerExitCode: 0, probeFailure: 'execution-failed' }).status,
    'available', 'one working executable avoids unnecessary installation')
  assert.throws(() => uctPrerequisite({ probeFailure: 'guess' }), /invalid UCT/)
});

test('UCT prerequisite CLI classifies live evidence without modifying project dependencies', () => {
  const root = mkdtempSync(join(tmpdir(), 'uct-prerequisite-'))
  const helper = new URL('../.claude/scripts/assess_tools.mjs', import.meta.url)
  try {
    const composer = join(root, 'composer.json'), lock = join(root, 'composer.lock')
    writeFileSync(composer, '{"require":{"magento/product-enterprise-edition":"2.4.8-p5"}}')
    writeFileSync(lock, '{"packages":[]}')
    const before = [readFileSync(composer, 'utf8'), readFileSync(lock, 'utf8')]
    const probes = join(root, 'probes.json')
    for (const installationOutcome of ['not-attempted', 'declined', 'failed']) {
      writeFileSync(probes, JSON.stringify({ inProjectExitCode: 1, standaloneExitCode: null,
        installationOutcome, continueIncomplete: true }))
      const result = spawnSync(process.execPath, [fileURLToPath(helper), 'uct-prerequisite', probes],
        { cwd: root, encoding: 'utf8' })
      assert.equal(result.status, 0, result.stderr)
      const evidence = JSON.parse(result.stdout)
      assert.equal(evidence.scanAllowed, false)
      assert.equal(evidence.incompleteReportAllowed, true)
      assert.deepEqual([readFileSync(composer, 'utf8'), readFileSync(lock, 'utf8')], before)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
});

test('diffUct ignores line shifts and keeps only target-introduced findings', () => {
  const result = diffUct([f({ line: 5 })], [f({ line: 9 }), f({ file: 'b.php' })])
  assert.equal(result.introducedCount, 1)
  assert.equal(result.introduced[0].file, 'b.php')
  assert.equal(result.resolvedCount, 0)
})

test('diffUct reports resolved findings and respects duplicates', () => {
  const result = diffUct([f(), f()], [f()])
  assert.equal(result.resolvedCount, 1)
  assert.equal(result.introducedCount, 0)
})

test('diffUct uses code, file and strict symbol, not wording or classification', () => {
  const result = diffUct([f()], [f({ line: 99, type: 'renamed-classification',
    message: 'different wording' }), f({ symbol: 'Magento\\Example\\Model::anotherMethod' })])
  assert.equal(result.introducedCount, 1)
  assert.equal(result.introduced[0].symbol, 'Magento\\Example\\Model::anotherMethod')
  assert.equal(result.resolvedCount, 0)
  for (const change of [{ code: 'MC-2' }, { file: 'other.php' }]) {
    const changed = diffUct([f()], [f(change)])
    assert.equal(changed.introducedCount, 1)
    assert.equal(changed.resolvedCount, 1)
  }
})

test('diffUct rejects raw or malformed identity fields instead of matching undefined symbols', () => {
  for (const value of [null, [], f({ symbol: undefined }), f({ symbol: 'Class::method(); run()' }),
    f({ file: '../a.php' }), f({ file: '/a.php' }), f({ code: '' })]) {
    assert.throws(() => diffUct([value], []), /normalized code/)
    assert.throws(() => diffUct([], [value]), /normalized code/)
  }
  assert.equal(diffUct([], []).introducedCount, 0)
})

test('suggestComplexity follows the High/Medium/Low rules', () => {
  assert.equal(suggestComplexity({}).level, 'Low')
  assert.equal(suggestComplexity({ businessLogic: true }).level, 'Medium')
  assert.equal(suggestComplexity({ businessLogic: true, schemaChange: true }).level, 'High')
  assert.equal(suggestComplexity({ integration: true }).level, 'High')
  assert.equal(suggestComplexity({ sensitive: true }).level, 'High')
  assert.equal(suggestComplexity({ evidence: false }).level, 'UNKNOWN')
})

test('isSensitivePath flags payment and auth code', () => {
  assert.equal(isSensitivePath('app/code/Acme/Payment/Model/X.php'), true)
  assert.equal(isSensitivePath('app/code/Acme/Banner/Model/X.php'), false)
})

const doc = () => ({
  schemaVersion: 1,
  project: {},
  versions: {},
  complexity: { low: 1, medium: 0, high: 0, unknown: 0 },
  gaps: [],
  sections: Object.fromEntries(['phpCompatibility', 'commerceCompatibility', 'services', 'core', 'thirdParty',
    'customModules', 'patches', 'composer', 'delivery'].map((k) => [k, {}]))
})

test('validate accepts a consistent document and rollup counts rows', () => {
  const d = doc()
  d.sections.customModules.rows = [{ complexity: 'Low', reason: 'mechanical' }]
  assert.deepEqual(validate(d), [])
  assert.equal(rollup(d).counts.low, 1)
})

const assessedDoc = () => {
  const d = doc()
  for (const k of ['phpCompatibility', 'commerceCompatibility', 'services', 'thirdParty', 'customModules', 'patches']) {
    d.sections[k] = { status: 'assessed', rows: [] }
  }
  d.sections.commerceCompatibility = { status: 'assessed', scanMode: 'ignore-current-flag', baselineRun: null, targetRun: 'run-1', differentialRows: [], quarantineCount: 0 }
  return d
}

test('complexitySummary never turns missing or unvalidated evidence into Low', () => {
  const empty = complexitySummary(doc())
  for (const a of Object.values(empty.areas)) assert.equal(a.tier, 'UNKNOWN')
  assert.equal(empty.overall.tier, 'UNKNOWN')

  const d = assessedDoc()
  d.sections.patches.rows = [
    { patch: 'a', action: 'DROP', complexity: 'Low', reason: 'fixed upstream' },
    { patch: 'b', action: 'REVIEW', complexity: 'Low', reason: 'no dry-run' },
    { patch: 'c', action: 'KEEP', complexity: 'Low', reason: 'clean apply', validationOutcome: 'UNABLE_TO_VALIDATE' }]
  d.sections.customModules.rows = [{ module: 'A', complexity: 'UNKNOWN', reason: 'source unreadable' }]
  d.sections.commerceCompatibility.quarantineCount = 2
  const s = complexitySummary(d)
  assert.equal(s.areas.patches.tier, 'UNKNOWN')
  assert.equal(s.areas.customModules.tier, 'UNKNOWN')
  assert.equal(s.areas.codeCompatibility.tier, 'UNKNOWN')
  assert.match(s.areas.codeCompatibility.reason, /quarantined/)
  assert.equal(s.areas.cloudServices.tier, 'Low')
  assert.equal(s.overall.tier, 'UNKNOWN')
  assert.doesNotMatch(JSON.stringify(s), /effort|hours|days/i)
})

test('complexitySummary applies patch mapping, UPGRADE_PACKAGE escalation and PCI/auth escalation', () => {
  const d = assessedDoc()
  d.sections.patches.rows = [
    { patch: 'pkg', action: 'UPGRADE_PACKAGE', complexity: 'Low', reason: 'compatible bump' },
    { patch: 'pkg2', action: 'UPGRADE_PACKAGE', complexity: 'Low', reason: 'custom changes', customized: true },
    { patch: 'rb', action: 'KEEP_AND_REBASE', complexity: 'Low', reason: 'offsets' }]
  let s = complexitySummary(d)
  assert.equal(s.areas.patches.tier, 'Medium')
  assert.deepEqual(s.areas.patches.counts, { low: 1, medium: 2, high: 0, unknown: 0 })
  d.sections.patches.rows = [{ patch: 'pkg', action: 'UPGRADE_PACKAGE', complexity: 'Low', reason: 'compatible bump' }]
  assert.equal(complexitySummary(d).areas.patches.tier, 'Low')

  d.sections.customModules.rows = [{ module: 'Acme_Pay', path: 'app/code/Acme/Pay', complexity: 'Medium', reason: 'plugin changed', sensitive: true }]
  d.sections.thirdParty.rows = [{ package: 'a/b', decision: 'KEEP', complexity: 'Low', reason: 'bump', sensitive: true }]
  s = complexitySummary(d)
  assert.equal(s.areas.customModules.tier, 'High')
  assert.equal(s.areas.thirdParty.tier, 'High')
  d.sections.customModules.rows = [{ module: 'Acme_Pay', path: 'app/code/Acme/Pay', complexity: 'Medium', reason: 'plugin changed', sensitive: false }]
  assert.equal(complexitySummary(d).areas.customModules.tier, 'Medium')
})

test('a sensitive-looking path alone never raises the tier; it only asks for confirmation', () => {
  const d = assessedDoc()
  d.sections.customModules.rows = [{ module: 'Acme_Author', path: 'app/code/Acme/Author', complexity: 'Low', reason: 'mechanical' }]
  const a = complexitySummary(d).areas.customModules
  assert.equal(a.tier, 'Low')
  assert.match(a.reason, /Sensitivity unconfirmed \(path only, rating unchanged\): Acme_Author/)
  d.sections.customModules.rows[0].sensitive = false
  assert.doesNotMatch(complexitySummary(d).areas.customModules.reason, /Sensitivity unconfirmed/)
})

test('overall complexity is the highest area tier with Unknown above Low and called out', () => {
  const d = assessedDoc()
  d.sections.services.rows = [{ service: 'Elasticsearch', changeType: 'migration', complexity: 'Low', reason: 'to OpenSearch' }]
  d.sections.thirdParty.rows = [{ package: 'x/y', decision: 'BLOCKED', complexity: 'Low', reason: 'abandoned' }]
  d.sections.patches.rows = [{ patch: 'p', action: 'REVIEW', complexity: 'UNKNOWN', reason: 'needs dry-run' }]
  const s = complexitySummary(d)
  assert.equal(s.areas.cloudServices.tier, 'High')
  assert.equal(s.areas.thirdParty.tier, 'High')
  assert.equal(s.overall.tier, 'High')
  assert.deepEqual(s.overall.unknownAreas, ['Patches'])
  assert.match(s.overall.reason, /Unknown areas still need evidence: Patches/)

  const ok = assessedDoc()
  assert.equal(complexitySummary(ok).overall.tier, 'Low')
  ok.sections.customModules.rows = [{ module: 'A', complexity: 'Medium', reason: 'logic' }]
  ok.sections.patches.rows = [{ patch: 'p', action: 'REVIEW', complexity: 'UNKNOWN', reason: 'needs dry-run' }]
  assert.equal(complexitySummary(ok).overall.tier, 'Medium')
})

test('validate rejects a complexitySummary whose tiers differ from the rows', () => {
  const d = assessedDoc()
  d.sections.patches.rows = [{ patch: 'p', action: 'REVIEW', complexity: 'UNKNOWN', reason: 'needs dry-run' }]
  d.gaps = ['patch p needs dry-run']
  d.complexity = { ...rollup(d).counts }
  d.complexitySummary = rollup(d).summary
  assert.deepEqual(validate(d), [])
  d.complexitySummary.areas.patches.tier = 'Low'
  d.complexitySummary.overall.tier = 'Low'
  const errors = validate(d).join('\n')
  assert.match(errors, /areas\.patches\.tier is Low but the assessment rows give UNKNOWN/)
  assert.match(errors, /overall\.tier is Low/)
  delete d.complexitySummary.areas.customModules
  assert.match(validate(d).join('\n'), /areas\.customModules is missing/)
})

test('validate --require-summary fails without complexitySummary but plain validate stays backward compatible', () => {
  const d = assessedDoc()
  delete d.complexitySummary
  assert.ok(!validate(d).some((e) => /complexitySummary/.test(e)))
  assert.ok(validate(d, { requireSummary: true }).some((e) => /complexitySummary is required/.test(e)))
  d.complexitySummary = complexitySummary(d)
  assert.ok(!validate(d, { requireSummary: true }).some((e) => /complexitySummary/.test(e)))
})

test('assessment template has the summary above the tabs, per-area complexity, no evidence banner and no Effort column', () => {
  const html = readFileSync(fileURLToPath(new URL('../.claude/context/upgrade-assessment-template.html', import.meta.url)), 'utf8')
  assert.match(html, /<div class="complexity-summary" id="complexity-summary">/)
  assert.ok(html.includes('{{COMPLEXITY_SUMMARY_ROWS}}'))
  assert.ok(html.indexOf('{{COMPLEXITY_SUMMARY_ROWS}}') < html.indexOf('class="tabs"'))
  assert.doesNotMatch(html, /<div class="evidence-banner">|\{\{STATUS_CHIPS\}\}|\{\{BLOCKER_SUMMARY\}\}/)
  for (const k of ['CODE', 'SERVICES', 'THIRDPARTY', 'CUSTOM', 'PATCH']) assert.ok(html.includes(`{{${k}_AREA_COMPLEXITY}}`), k)
  for (const id of ['services-table', 'thirdparty-table', 'custom-table', 'patch-table']) {
    assert.match(html.match(new RegExp(`<table id="${id}"[\\s\\S]*?</thead>`))[0], /Complexity/, id)
  }
  assert.doesNotMatch(html, /<th[^>]*>[^<]*Effort/)
})

test('validate rejects effort figures, bad enums, unreasoned and mismatched ratings', () => {
  const d = doc()
  d.sections.patches.rows = [{ complexity: 'Huge', action: 'NOPE' }]
  d.sections.delivery.sprints = 3
  d.complexity.low = 4
  const errors = validate(d).join('\n')
  assert.match(errors, /complexity must be one of/)
  assert.match(errors, /action must be one of/)
  assert.match(errors, /reason is required/)
  assert.match(errors, /effort\/duration figures/)
  assert.match(errors, /complexity\.low/)
})

test('validate requires gaps for UNKNOWN rows', () => {
  const d = doc()
  d.complexity = { low: 0, medium: 0, high: 0, unknown: 1 }
  d.sections.thirdParty.rows = [{ complexity: 'UNKNOWN', reason: 'no vendor data', decision: 'REVIEW' }]
  assert.match(validate(d).join('\n'), /gaps is empty/)
})

test('incomplete UCT assessments validate only with explicit gaps and unavailable evidence', () => {
  const d = doc()
  d.complexity.low = 0
  d.sections.commerceCompatibility = {
    status: 'not-assessed', reason: 'UCT installation declined; install manually and rerun',
    baselineRun: null, targetRun: null, differentialRows: [], debtCategories: [],
    quarantineCount: null
  }
  d.gaps = ['UCT: Not assessed; human-run installation declined']
  assert.deepEqual(validate(d), [])
  d.sections.commerceCompatibility.quarantineCount = 0
  assert.match(validate(d).join('\n'), /null run\/count evidence/)
  d.sections.commerceCompatibility.quarantineCount = null
  d.sections.commerceCompatibility.targetRun = 'old-scan.json'
  assert.match(validate(d).join('\n'), /null run\/count evidence/)
  d.sections.commerceCompatibility.targetRun = null
  d.gaps = []
  assert.match(validate(d).join('\n'), /UCT is Not assessed but gaps is empty/)
});

test('assessed UCT requires both scans and retains quarantine evidence gaps', () => {
  const d = doc()
  d.complexity.low = 0
  d.sections.commerceCompatibility = {
    status: 'assessed', baselineRun: 'baseline-normalized.json', targetRun: 'target-normalized.json',
    differentialRows: [], quarantineCount: 1
  }
  assert.match(validate(d).join('\n'), /quarantine blockers require gaps/)
  d.gaps = ['UCT: one quarantined finding needs review']
  assert.deepEqual(validate(d), [])
  d.sections.commerceCompatibility.baselineRun = null
  assert.match(validate(d).join('\n'), /requires both run references/)
});

test('single-scan UCT mode needs only a target run and rejects a baseline reference', () => {
  const d = doc()
  d.complexity.low = 0
  d.sections.commerceCompatibility = {
    status: 'assessed', scanMode: 'ignore-current-flag', baselineRun: null,
    targetRun: 'target-normalized.json', differentialRows: [], quarantineCount: 0
  }
  assert.deepEqual(validate(d), [])
  d.sections.commerceCompatibility.baselineRun = 'baseline-normalized.json'
  assert.match(validate(d).join('\n'), /ignore-current-flag mode requires a null baselineRun/)
  d.sections.commerceCompatibility.baselineRun = null
  d.sections.commerceCompatibility.targetRun = null
  assert.match(validate(d).join('\n'), /ignore-current-flag mode requires/)
  d.sections.commerceCompatibility.scanMode = 'guess'
  assert.match(validate(d).join('\n'), /scanMode must be one of/)
});

test('both agent flavors gate scan reports without adding UCT to roadmap planning', () => {
  const read = relative => readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8')
  for (const prefix of ['.claude', '.github']) {
    const command = name => prefix === '.claude'
      ? `${prefix}/commands/${name}.md` : `${prefix}/skills/${name}/SKILL.md`
    const skill = prefix === '.claude' ? '.claude/skills/uct-install.md'
      : '.github/skills/uct-install/SKILL.md'
    const hop = read(command('upgrade-hop'))
    const assess = hop.split('## PHASE 1: ASSESS')[1].split('## PHASE 2: PLAN')[0]
    assert.ok(assess.indexOf('**UCT prerequisite.**') < assess.indexOf('Write `context/upgrade-assessment.json`'))
    assert.match(assess, /Never install dependencies except/)
    assert.match(assess, /quarantineCount: null/)
    const analysis = hop.split('## PHASE 3: ANALYZE')[1]
    assert.ok(analysis.indexOf('**UCT prerequisite') < analysis.indexOf('Apply the `upgrade-uca-scan`'))
    assert.doesNotMatch(hop.split('## PHASE 2: PLAN')[1].split('## PHASE 3: ANALYZE')[0], /Assessment prerequisite|uctPrerequisite/)
    assert.match(analysis, /Leave the hop unanalysed/)
    assert.match(analysis, /Do not mark an incomplete hop analysed/)
    assert.doesNotMatch(analysis, /skill to install and run the scan|falls back automatically to a\nstandalone install/)
    assert.match(read(command('upgrade-hop-execute')), /currentHop\.uctAssessment\.status.*`not-assessed`/)
    assert.match(read(skill), /install UCT into the\s+project/)
    assert.match(read(skill), /Set `continueIncomplete: true` only after that explicit live choice/)
    assert.match(read(skill), /php vendor\/bin\/uct --version/)
    assert.match(read(skill), /composerExitCode/)
    assert.match(read(skill), /UCT is required for a completed compatibility assessment\. Choose:/)
    for (const failure of ['execution-failed', 'normalization-unsupported']) {
      assert.ok(read(skill).includes(failure))
      assert.ok(assess.includes(failure))
      assert.ok(analysis.includes(failure))
    }
  }
});

test('classifyPatch triages patches and never guesses when evidence is missing', () => {
  assert.equal(classifyPatch({ fixedUpstream: true }).action, 'DROP')
  assert.equal(classifyPatch({ type: 'cloud' }).action, 'UPGRADE_PACKAGE')
  assert.equal(classifyPatch({ fixedUpstream: false, applies: 'offset' }).action, 'KEEP_AND_REBASE')
  assert.equal(classifyPatch({ fixedUpstream: false, applies: false }).action, 'REWORK')
  assert.equal(classifyPatch({ vendorReleaseHasFix: true }).action, 'REPLACE_WITH_VENDOR_RELEASE')
  assert.equal(classifyPatch({}).action, 'REVIEW')
})

test('satisfies evaluates composer PHP constraints and never guesses', () => {
  assert.equal(satisfies('~8.1.0||~8.2.0||~8.3.0', '8.5.0'), false)
  assert.equal(satisfies('>=7.3', '8.5.0'), true)
  assert.equal(satisfies('^8.1', '8.5.0'), true)
  assert.equal(satisfies('~5.5.0|~5.6.0|>=7.0.0', '8.5.0'), true)
  assert.equal(satisfies('8.4.*', '8.5.0'), false)
  assert.equal(satisfies('dev-master', '8.5.0'), null)
  assert.equal(satisfies('', '8.5.0'), null)
})

test('customModuleEvidence derives purpose and required-by from module structure', () => {
  const root = mkdtempSync(join(tmpdir(), 'cm-'))
  const mk = (v, m, seq) => {
    mkdirSync(join(root, 'app/code', v, m, 'etc'), { recursive: true })
    mkdirSync(join(root, 'app/code', v, m, 'Plugin'))
    const dep = seq ? `<sequence><module name="${seq}"/></sequence>` : ''
    writeFileSync(join(root, 'app/code', v, m, 'etc/module.xml'), `<config><module name="${v}_${m}" setup_version="1.0.0">${dep}</module></config>`)
  }
  mk('Acme', 'Base')
  mk('Acme', 'Child', 'Acme_Base')
  const rows = customModuleEvidence(root)
  const base = rows.find((r) => r.module === 'Acme_Base')
  assert.match(base.required, /^Yes - required by Acme_Child/)
  assert.match(base.purpose, /plugins/)
  assert.match(rows.find((r) => r.module === 'Acme_Child').required, /^Client to confirm/)
})

test('patchEvidence drops catalog patches whose range excludes the target and keeps hotfixes for dry-run', () => {
  const root = mkdtempSync(join(tmpdir(), 'pt-'))
  mkdirSync(join(root, 'vendor/magento/quality-patches'), { recursive: true })
  mkdirSync(join(root, 'm2-hotfixes'))
  writeFileSync(join(root, '.magento.env.yaml'), 'stage:\n  build:\n    QUALITY_PATCHES:\n      - ACSD-1\n      - ACSD-2\n')
  writeFileSync(join(root, 'vendor/magento/quality-patches/support-patches.json'), JSON.stringify({
    'ACSD-1': { title: 'Old fix', packages: { 'magento/magento2-base': { '>=2.4.0 <2.4.6': { file: 'x' } } } },
    'ACSD-2': { title: 'Current fix', packages: { 'magento/magento2-base': { '>=2.4.5': { file: 'y' } } } }
  }))
  writeFileSync(join(root, 'm2-hotfixes/CUSTOM-X.patch'), '--- a/vendor/acme/mod/A.php\n+++ b/vendor/acme/mod/A.php\n')
  const { rows } = patchEvidence(root, { target: '2.4.9' })
  assert.equal(rows.find((r) => r.patch === 'ACSD-1').verdict, 'DROP')
  assert.equal(rows.find((r) => r.patch === 'ACSD-2').verdict, 'KEEP')
  const hot = rows.find((r) => r.patch === 'CUSTOM-X.patch')
  assert.equal(hot.verdict, 'REVIEW')
  assert.match(hot.appliesToTarget, /Dry-run required/)
  assert.match(hot.targetPackage, /acme\/mod/)
})

test('next-steps reports stale files, unset choices and UCT state, and only proposes actions', () => {
  const root = mkdtempSync(join(tmpdir(), 'next-steps-'))
  try {
    const project = join(root, 'shop')
    mkdirSync(join(project, '.github/context'), { recursive: true })
    mkdirSync(join(project, 'context'), { recursive: true })
    mkdirSync(join(project, '.commerce-upgrade/review'), { recursive: true })
    writeFileSync(join(project, '.github/context/.commerce-upgrade-version'), '1.0.10')
    writeFileSync(join(project, '.github/context/upgrade-state.md'), 'fromVersion: ~\nphase: new\n')
    writeFileSync(join(project, 'context/upgrade-state.md'), 'fromVersion: 2.4.4\n')
    mkdirSync(join(project, '.github/context/.uct-capture-' + 'a'.repeat(32)))
    const first = nextSteps(project)
    assert.equal(first.agent, 'github-copilot')
    assert.equal(first.next.id, 'cleanup')
    const status = Object.fromEntries(first.steps.map((s) => [s.id, s.status]))
    assert.equal(status.assess, 'todo')
    assert.equal(status.plan, 'info', 'planning waits for the assessment')
    assert.equal(status['hop-strategy'], undefined)
    assert.equal(status.uct, 'todo')
    assert.match(first.steps.find((s) => s.id === 'uct').action, /Step 3b/)
    const byId = Object.fromEntries(first.options.map((o) => [o.id, o]))
    assert.equal(byId.cleanup.mode, 'human')
    assert.ok(byId.cleanup.humanCommands.some((c) => c === 'mv context/upgrade-state.md /tmp/commerce-upgrade-old-upgrade-state.md'))
    assert.ok(byId.cleanup.humanCommands.some((c) => /^rm -rf \.github\/context\/\.uct-capture-a{32}$/.test(c)))
    assert.equal(byId.assess.mode, 'agent')
    assert.equal(byId.assess.invoke, 'assessment-phase')
    assert.equal(byId.plan, undefined, 'only the next phase is offered')
    assert.equal(byId['hop-strategy'], undefined)
    assert.equal(byId.uct.invoke, 'uct-prerequisite-probe')
    assert.ok(!first.options.some((o) => o.mode === 'agent' && o.id === 'cleanup'), 'cleanup is never agent-run')

    mkdirSync(join(project, 'var/commerce-upgrade/uct-standalone/bin'), { recursive: true })
    writeFileSync(join(project, 'var/commerce-upgrade/uct-standalone/bin/uct'), '')
    assert.match(nextSteps(project).steps.find((s) => s.id === 'uct').title, /external PHP runner/)

    writeFileSync(join(project, '.commerce-upgrade/review/uct-prerequisite.json'), JSON.stringify({ externalRunnerExitCode: 0 }))
    rmSync(join(project, 'context'), { recursive: true })
    rmSync(join(project, '.github/context/.uct-capture-' + 'a'.repeat(32)), { recursive: true })
    writeFileSync(join(project, '.github/context/upgrade-state.md'),
      'fromVersion: 2.4.4-p9\ntoVersion: 2.4.9\nimplementationType: luma\nphase: planned\n')
    const clean = nextSteps(project)
    assert.equal(clean.steps.find((s) => s.id === 'cleanup').status, 'done')
    assert.equal(clean.steps.find((s) => s.id === 'uct').title, 'UCT verified (external-runner)')
    assert.equal(clean.next.id, 'assess', 'the assessment is the first step')
    assert.deepEqual(clean.options.map((o) => o.id), ['assess'])
    assert.equal(clean.options[0].target, '2.4.9')
    assert.deepEqual([clean.phase, clean.command], ['assess', '/upgrade-hop'])
    writeFileSync(join(project, '.github/context/upgrade-findings.json'), '{"issues":[{"fileName": "/app/app/code/A/B.php"}]}')
    const stale = nextSteps(project)
    assert.equal(stale.next.id, 'cleanup')
    assert.ok(stale.options.find((o) => o.id === 'cleanup').humanCommands.some((c) => c.startsWith('rm -f .github/context/upgrade-findings.json')))
    writeFileSync(join(project, '.github/context/upgrade-findings.json'), '{"issues":[{"fileName": "/Users/x/shop/app/code/A/B.php"}]}')
    assert.equal(nextSteps(project).steps.find((s) => s.id === 'cleanup').status, 'done')
    assert.throws(() => nextSteps(join(root, 'missing')), /flavour/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('next-steps does not ask to verify UCT again once a scan has produced a normalized report', () => {
  const root = mkdtempSync(join(tmpdir(), 'next-steps-uct-'))
  try {
    const project = join(root, 'shop')
    mkdirSync(join(project, '.github/context'), { recursive: true })
    mkdirSync(join(project, 'var/commerce-upgrade/uct-standalone/bin'), { recursive: true })
    writeFileSync(join(project, 'var/commerce-upgrade/uct-standalone/bin/uct'), '')
    writeFileSync(join(project, '.github/context/.commerce-upgrade-version'), '1.0.13')
    writeFileSync(join(project, '.github/context/upgrade-state.md'), 'fromVersion: 2.4.8-p5\ntoVersion: 2.4.9\nphase: planned\n')
    const before = nextSteps(project).steps.find((s) => s.id === 'uct')
    assert.equal(before.status, 'todo')
    assert.match(before.title, /external PHP runner/, 'without any scan evidence the runner check is still offered')

    writeFileSync(join(project, '.github/context/upgrade-findings.normalized.json'), validNormalized('2.4.9', 0))
    const after = nextSteps(project)
    const uct = after.steps.find((s) => s.id === 'uct')
    assert.deepEqual([uct.status, uct.title], ['done', 'UCT verified (a scan has produced a normalized report)'])
    assert.ok(!after.options.some((o) => o.id === 'uct'), 'no stale uct-prerequisite-probe option remains')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

const validAssessment = (to, from = '2.4.7') => JSON.stringify({ ...doc(), complexity: { low: 0, medium: 0, high: 0, unknown: 0 },
  versions: { from, to, hops: [] } })

const validNormalized = (target, quarantined = 0, raw = '0'.repeat(64)) => JSON.stringify({
  normalizerVersion: 1, targetVersion: target, accepted: [],
  quarantine: Array.from({ length: quarantined }, (_, i) => ({ id: i + 1 })),
  counts: { accepted: 0, quarantined, total: quarantined }, blocked: quarantined > 0, rawSha256: raw })

const ALL_PASSED = ['gateScope', 'gateFrontend', 'gateConfigBackup', 'gateDbMedia', 'gateGit', 'gateEncryption', 'gateQuiesce']
  .map((k) => `${k}: passed\n`).join('') + 'preExecutionGates: passed\n'
  + 'configKeyRef: vault:backups/config-2026\ndbBackupRef: s3://backups/db-2026.sql.gz\nmediaBackupRef: n/a\n'
  + 'quiesceRef: ticket:quiesce-evidence\n'

test('next-steps does not call a project outstanding-free while quarantine, approvals or gates are open', () => {
  const root = mkdtempSync(join(tmpdir(), 'next-steps-open-'))
  try {
    const project = join(root, 'shop')
    const ctx = join(project, '.github/context')
    const review = join(project, '.commerce-upgrade/review')
    mkdirSync(ctx, { recursive: true })
    mkdirSync(review, { recursive: true })
    writeFileSync(join(ctx, '.commerce-upgrade-version'), '1.0.15')
    writeFileSync(join(ctx, 'upgrade-state.md'), 'fromVersion: 2.4.8\ntoVersion: 2.4.9\nphase: planned\n' + ALL_PASSED)
    writeFileSync(join(ctx, 'upgrade-assessment.json'), validAssessment('2.4.9', '2.4.8'))
    writeFileSync(join(project, '.commerce-upgrade/review/uct-prerequisite.json'), JSON.stringify({ externalRunnerExitCode: 0 }))
    const normalized = (q) => validNormalized('2.4.9', q)
    writeFileSync(join(ctx, 'upgrade-findings.normalized.json'), normalized(0))
    const render = () => spawnSync(process.execPath, [fileURLToPath(new URL('../.claude/scripts/assess_tools.mjs', import.meta.url)), 'next-steps', project, '--agent', 'github-copilot', '--text'], { encoding: 'utf8' }).stdout
    const clean = nextSteps(project)
    assert.equal(clean.next, null)
    assert.match(render(), /Nothing outstanding among the items this helper checks/)
    assert.match(render(), /Not checked here: service versions/)

    writeFileSync(join(ctx, 'upgrade-findings.normalized.json'), normalized(13))
    const quarantined = nextSteps(project)
    assert.equal(quarantined.next.id, 'quarantine')
    assert.equal(quarantined.steps.find((x) => x.id === 'quarantine').status, 'blocked')
    assert.match(quarantined.next.title, /13 quarantined UCT record/)
    assert.doesNotMatch(render(), /Nothing outstanding/)

    writeFileSync(join(ctx, 'upgrade-findings.normalized.json'), normalized(0))
    const gate = (name, status, recordedAt, finding) => writeFileSync(join(review, name),
      JSON.stringify({ status, recordedAt, finding }))
    gate('security-gate-hop1-chunk3-aaaaaaaaaaaa.json', 'pending-approval', '2026-01-01T00:00:00Z', 'issue:uct:1')
    gate('security-gate-hop1-chunk3-bbbbbbbbbbbb.json', 'blocked', '2026-01-01T00:00:00Z', 'issue:uct:2')
    gate('security-gate-hop1-chunk3-cccccccccccc.json', 'blocked', '2026-01-01T00:00:00Z', 'issue:uct:3')
    gate('security-gate-hop1-chunk3-dddddddddddd.json', 'accepted', '2026-01-02T00:00:00Z', 'issue:uct:3')
    const open = nextSteps(project)
    const byId = Object.fromEntries(open.steps.map((x) => [x.id, x]))
    assert.match(byId.approvals.title, /^1 change plan/)
    assert.match(byId['security-gate'].title, /^1 change plan/, 'a retry that was accepted supersedes its blocked record')
    assert.equal(byId.approvals.mode, 'human')
    assert.ok(!open.options.some((o) => o.id === 'approvals'), 'approval is never an agent action')

    writeFileSync(join(ctx, 'upgrade-state.md'), 'fromVersion: 2.4.8\ntoVersion: 2.4.9\nphase: planned\ngateEncryption: blocked\n')
    assert.equal(nextSteps(project).steps.find((x) => x.id === 'pre-execution-gates').status, 'blocked')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('the installed Commerce version comes from the locked product, never the Cloud metapackage', () => {
  const root = mkdtempSync(join(tmpdir(), 'installed-version-'))
  try {
    const lock = (packages) => writeFileSync(join(root, 'composer.lock'), JSON.stringify({ packages: packages.map(([name, version]) => ({ name, version })) }))
    const meta = ['magento/magento-cloud-metapackage', '2.4.7']
    lock([meta, ['magento/product-enterprise-edition', '2.4.7-p3'], ['magento/magento2-base', '2.4.7-p3']])
    const cloud = installedCommerceVersion(root)
    assert.deepEqual([cloud.status, cloud.version, cloud.edition, cloud.metapackageVersion],
      ['resolved', '2.4.7-p3', 'cloud', '2.4.7'])
    assert.equal(cloud.versionDivergence, 'metapackage 2.4.7 vs installed 2.4.7-p3')
    assert.equal(cloud.source, 'composer.lock:magento/product-enterprise-edition')

    lock([meta, ['magento/product-enterprise-edition', 'v2.4.7-p3']])
    assert.equal(installedCommerceVersion(root).version, '2.4.7-p3', 'a leading v is dropped')
    lock([['magento/product-enterprise-edition', '2.4.8']])
    assert.equal(installedCommerceVersion(root).versionDivergence, null)
    lock([['magento/product-community-edition', '2.4.6-p4']])
    assert.deepEqual([installedCommerceVersion(root).edition, installedCommerceVersion(root).version], ['community', '2.4.6-p4'])

    const agree = installedCommerceVersion(root, { cliVersion: '2.4.6-p4' })
    assert.equal(agree.status, 'resolved')
    const clash = installedCommerceVersion(root, { cliVersion: '2.4.6-p5' })
    assert.equal(clash.status, 'review')
    assert.equal(clash.version, '2.4.6-p4', 'the lock is not silently replaced by the CLI value')
    assert.match(clash.reasons[0], /2\.4\.6-p5 .* composer\.lock has 2\.4\.6-p4/)

    lock([meta])
    const onlyMeta = installedCommerceVersion(root)
    assert.deepEqual([onlyMeta.status, onlyMeta.version, onlyMeta.metapackageVersion], ['unknown', null, '2.4.7'])
    lock([['magento/product-enterprise-edition', 'dev-main']])
    assert.equal(installedCommerceVersion(root).status, 'unknown')
    lock([['magento/product-enterprise-edition', '2.4.7'], ['magento/product-community-edition', '2.4.6']])
    assert.equal(installedCommerceVersion(root).status, 'review')
    lock([['magento/magento2-base', '2.4.7']])
    assert.equal(installedCommerceVersion(root).status, 'review', 'base alone does not establish the edition')
    rmSync(join(root, 'composer.lock'))
    assert.equal(installedCommerceVersion(root).status, 'unknown')

    lock([meta, ['magento/product-enterprise-edition', '2.4.7-p3']])
    const tool = fileURLToPath(new URL('../.claude/scripts/assess_tools.mjs', import.meta.url))
    const cli = spawnSync(process.execPath, [tool, 'installed-version', root, '--cli', '2.4.7-p3'], { encoding: 'utf8' })
    assert.equal(cli.status, 0)
    assert.equal(JSON.parse(cli.stdout).version, '2.4.7-p3')
    assert.equal(spawnSync(process.execPath, [tool, 'installed-version', root, '--cli', 'abc'], { encoding: 'utf8' }).status, 1)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('a UCT report only counts as evidence when it is well formed, current and for the target', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-evidence-'))
  try {
    const ctx = join(root, '.github/context')
    mkdirSync(ctx, { recursive: true })
    writeFileSync(join(ctx, '.commerce-upgrade-version'), '1.0.15')
    const state = 'fromVersion: 2.4.8\ntoVersion: 2.4.9\nphase: planned\n'
    writeFileSync(join(ctx, 'upgrade-state.md'), state)
    const put = (text) => writeFileSync(join(ctx, 'upgrade-findings.normalized.json'), text)
    const status = () => scanEvidence(ctx, state).status
    assert.equal(status(), 'none')

    put(validNormalized('2.4.9'))
    assert.equal(status(), 'valid')
    put(validNormalized('2.4.9', 3))
    assert.deepEqual([status(), scanEvidence(ctx, state).quarantined], ['quarantined', 3])

    for (const [text, reason] of [
      ['not json', /not valid JSON/],
      ['{"accepted":[],"quarantine":[]}', /expected fields/],
      [JSON.stringify({ ...JSON.parse(validNormalized('2.4.9')), normalizerVersion: 2 }), /normalizer version/],
      [JSON.stringify({ ...JSON.parse(validNormalized('2.4.9')), counts: { accepted: 5, quarantined: 0, total: 5 } }), /counts do not match/],
      [JSON.stringify({ ...JSON.parse(validNormalized('2.4.9', 2)), blocked: false }), /blocked flag/],
    ]) {
      put(text)
      const evidence = scanEvidence(ctx, state)
      assert.equal(evidence.status, 'invalid', text)
      assert.match(evidence.reasons[0], reason)
    }

    put(validNormalized('2.4.8'))
    const wrong = scanEvidence(ctx, state)
    assert.equal(wrong.status, 'stale')
    assert.match(wrong.reasons[0], /for 2\.4\.8, but the target is 2\.4\.9/)

    const raw = '{"issues":[]}'
    const digest = createHash('sha256').update(raw).digest('hex')
    writeFileSync(join(ctx, 'upgrade-findings.json'), raw)
    put(validNormalized('2.4.9', 0, digest))
    assert.equal(status(), 'valid')
    writeFileSync(join(ctx, 'upgrade-findings.json'), raw + ' ')
    assert.match(scanEvidence(ctx, state).reasons[0], /raw UCT capture changed/)

    const steps = nextSteps(root).steps
    assert.equal(steps.find((x) => x.id === 'scan').status, 'todo')
    assert.match(steps.find((x) => x.id === 'scan').title, /cannot be used \(stale\)/)
    assert.equal(nextSteps(root).options.find((o) => o.id === 'scan').target, '2.4.9')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('Docker flavour is recognised from image names, not only from a Warden env file', () => {
  const ps = (...rows) => rows.map((r) => r.join('\t')).join('\n')
  const warden = classifyDocker(ps(['nsw-php-fpm-1', 'wardenenv/php-fpm:8.3'], ['nsw-db-1', 'wardenenv/mariadb:10.6'],
    ['traefik', 'traefik:v2'], ['dnsmasq', 'wardenenv/dnsmasq:latest']))
  assert.equal(warden.dockerType, 'warden', 'no .warden/warden-env.yml is needed')
  assert.equal(warden.prefixHint, 'warden shell --')
  assert.deepEqual(warden.containers, ['nsw-php-fpm-1', 'nsw-db-1'], 'global services are not project containers')
  assert.equal(classifyDocker(ps(['a-php-fpm-1', 'ghcr.io/wardenenv/php-fpm:8.4'])).dockerType, 'warden')

  assert.equal(classifyDocker(ps(['x-phpfpm-1', 'markshust/magento-php:8.3-fpm']), { markshustCompose: true }).dockerType, 'markshust')
  assert.equal(classifyDocker(ps(['x-phpfpm-1', 'markshust/magento-php:8.3-fpm'])).dockerType, 'custom', 'markshust needs its compose evidence')
  const custom = classifyDocker(ps(['shop-app-1', 'acme/php-fpm:8.3'], ['shop-db-1', 'mysql:8']))
  assert.deepEqual([custom.dockerType, custom.candidates], ['custom', ['shop-app-1']])
  assert.equal(classifyDocker(ps(['dnsmasq', 'wardenenv/dnsmasq:latest'], ['traefik', 'traefik:v2'])).dockerType, 'unknown', 'only global services is not an environment')
  assert.equal(classifyDocker('').dockerType, 'unknown')
  assert.equal(classifyDocker(ps(['db', 'wardenenv/mariadb:10.6'])).dockerType, 'custom', 'no php container: not enough for Warden')
  assert.equal(classifyDocker(ps(['y-php-fpm-1', 'acme/php-fpm:8.3']), { wardenEnvFile: true }).dockerType, 'warden', 'the env file is still accepted')
})

test('the Composer upgrade method follows what the project can actually do', () => {
  const base = { from: '2.4.7-p3', target: '2.4.8', edition: 'enterprise', composer: '2.7.1', requireCommerce: true }
  const m = upgradeMethod(base)
  assert.equal(m.method, 'require-commerce')
  assert.deepEqual(m.commands[0], ['composer', 'require-commerce', 'magento/product-enterprise-edition', '2.4.8', '--no-update'])
  assert.ok(m.commands[1].includes('--dry-run') && !m.commands[2].includes('--dry-run'), 'a dry-run preview precedes the real update')
  assert.equal(m.requiresExactActionApproval, true)

  const noPlugin = upgradeMethod({ ...base, requireCommerce: false })
  assert.equal(noPlugin.method, 'install-plugin-first')
  assert.match(noPlugin.reasons[0], /magento\/composer-root-update-plugin/)
  assert.deepEqual(noPlugin.commands[0].slice(0, 3), ['composer', 'require', 'magento/composer-root-update-plugin'])

  const legacy = upgradeMethod({ ...base, requireCommerce: false, pluginUnavailable: true })
  assert.deepEqual([legacy.method, legacy.risk, legacy.humanRun], ['legacy-human', 'higher', true])
  assert.match(legacy.followUp, /template/)

  const cloud = upgradeMethod({ ...base, edition: 'cloud', target: '2.4.9-p1' })
  assert.equal(cloud.constraint, null)
  assert.match(cloud.reasons.join(' '), /real published metapackage versions/)
  const pinned = upgradeMethod({ ...base, edition: 'cloud', target: '2.4.9-p1', metapackageCurrent: '2.4.8', metapackageUpper: '2.4.10' })
  assert.deepEqual(pinned.commands[0], ['composer', 'require-commerce', 'magento/magento-cloud-metapackage:>=2.4.8 <2.4.10', '--no-update'])

  const old = upgradeMethod({ ...base, from: '2.3.7', composer: '1.10.26', requireCommerce: false })
  assert.deepEqual([old.method, old.suggestedIntermediate, old.requiresExactActionApproval], ['intermediate-first', '2.4.2', false])
  assert.equal(upgradeMethod({ ...base, from: '2.4.2', composer: '1.10.26' }).method, 'blocked')
  const c1 = upgradeMethod({ ...base, from: '2.4.1', target: '2.4.2', composer: '1.10.26', requireCommerce: false })
  assert.equal(c1.method, 'legacy-human', 'a Composer 1 project up to 2.4.2 is not blocked, but the plugin is not assumed to work')
  assert.match(c1.reasons[0], /Composer 1/)

  assert.throws(() => upgradeMethod({ ...base, target: '2.4.7' }), /newer/)
  assert.throws(() => upgradeMethod({ ...base, edition: 'x' }), /edition/)
  assert.throws(() => upgradeMethod({ ...base, composer: 'abc' }), /composer/)
  assert.throws(() => upgradeMethod({ ...base, target: '2.4.9; rm -rf' }), /bad release/)
})

const svc = (mariadb, php, opensearch = '2.19') => ({ supported: true, source: 'https://docs.example/requirements', services: { mariadb, php, opensearch } })
const targetFacts = (over = {}) => ({
  installed: '2.4.7-p3', edition: 'cloud',
  published: ['2.4.7-p3', '2.4.7-p4', '2.4.8', '2.4.8-p1', '2.4.9-p1'],
  matrix: { '2.4.7-p3': svc('10.4', '8.3'), '2.4.7-p4': svc('10.4', '8.3'), '2.4.8': svc('10.6', '8.4'),
    '2.4.8-p1': svc('10.6', '8.4'), '2.4.9-p1': svc('11.4', '8.4') },
  constraints: [], blockers: [], ...over })

test('phpConstraintFloor reads the lowest PHP a Composer constraint accepts', () => {
  const f = (c) => phpConstraintFloor(c)?.slice(0, 2).join('.')
  assert.equal(f('>=7.4'), '7.4')
  assert.equal(f('>=8.4'), '8.4')
  assert.equal(f('^8.2'), '8.2')
  assert.equal(f('~8.1.0 || ~8.2.0 || ~8.3.0'), '8.1', 'the lowest alternative wins')
  assert.equal(f('>=8.1 <8.5'), '8.1', 'an upper bound does not raise the floor')
  assert.equal(f('8.3.*'), '8.3')
  assert.equal(f('*'), '0.0')
  assert.equal(phpConstraintFloor(''), null)
  assert.equal(phpConstraintFloor(undefined), null)
})

test('uctPlatform takes the PHP floor from the installed lock, not from a UCT version it assumes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'uct-platform-'))
  try {
    writeFileSync(join(dir, 'composer.json'), JSON.stringify({ require: { php: '>=7.4' } }))
    const noLock = uctPlatform(dir, { phpVersion: '8.1.27' })
    assert.deepEqual([noLock.status, noLock.requiredPhp, noLock.source, noLock.lock], ['resolved', '7.4', 'composer.json require.php', 'absent'])
    assert.equal(noLock.runtime, 'container', 'the declared floor alone fits an older container')

    writeFileSync(join(dir, 'composer.lock'), JSON.stringify({ packages: [
      { name: 'symfony/console', version: 'v6.4.35', require: { php: '>=8.1' } },
      { name: 'symfony/process', version: 'v8.0.5', require: { php: '>=8.4' } },
      { name: 'a/none', version: '1.0.0', require: {} }] }))
    const locked = uctPlatform(dir, { phpVersion: '8.1.27' })
    assert.deepEqual([locked.requiredPhp, locked.source, locked.lockedBy, locked.runtime], ['8.4', 'composer.lock', 'symfony/process v8.0.5', 'external-runner'])
    assert.equal(uctPlatform(dir, { phpVersion: '8.4.1' }).runtime, 'container', 'a container at the floor needs no separate runner')
    assert.equal(uctPlatform(dir).runtime, undefined, 'no container PHP given, no runtime verdict')

    writeFileSync(join(dir, 'composer.lock'), 'not json')
    assert.deepEqual([uctPlatform(dir).requiredPhp, uctPlatform(dir).lock], ['7.4', 'invalid'])
    assert.throws(() => uctPlatform(dir, { phpVersion: '8.4; rm' }), /bad --php/)
    rmSync(join(dir, 'composer.json'))
    assert.equal(uctPlatform(dir).status, 'unreadable')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('with no target the recommendation is the smaller jump unless the newest release adds nothing riskier', () => {
  const r = recommendTarget(targetFacts())
  assert.equal(r.status, 'ok')
  assert.deepEqual(r.options.map((o) => [o.kind, o.version]), [['latest-patch-on-line', '2.4.7-p4'], ['latest-stable', '2.4.9-p1']])
  assert.deepEqual(r.options.filter((o) => o.recommended).map((o) => o.version), ['2.4.7-p4'], 'the patch line avoids the mariadb and php changes')
  assert.ok(r.options[1].prerequisites.includes('mariadb: 10.4 to 11.4') && r.options[1].prerequisites.includes('php: 8.3 to 8.4'))
  assert.deepEqual(r.options[0].prerequisites, [])

  const noPatch = recommendTarget(targetFacts({ published: ['2.4.7-p3', '2.4.8', '2.4.9-p1'] }))
  assert.deepEqual(noPatch.options.map((o) => o.kind), ['latest-stable'])
  assert.equal(noPatch.options[0].recommended, true)
  assert.equal(recommendTarget(targetFacts({ published: ['2.4.7-p3'] })).status, 'no-candidate')
})

test('compliance rationale reports per-constraint state and deadline warnings', () => {
  const c = (extra = {}) => ({ component: 'mariadb', minimum: '10.6', source: 'https://vendor.example/notice', ...extra })
  const r = recommendTarget(targetFacts({ constraints: [c()] }))
  assert.deepEqual(r.compliance.rows.map((x) => [x.component, x.installedState, x.resolvedVersion, x.resolvedState]), [['mariadb', 'unmet', '2.4.8', 'satisfied']])
  assert.deepEqual(r.compliance.warnings, [], 'no deadline, no warning')

  // 2026-12-09 is a Wednesday: Fri 2026-12-11 is 2 business days away, Thu 2026-12-10 is 1.
  const near = recommendTarget(targetFacts({ constraints: [c({ deadline: '2026-12-10' })], today: '2026-12-09', cloud: true }))
  assert.equal(near.compliance.rows[0].businessDaysLeft, 1)
  assert.ok(near.compliance.warnings.some((w) => /at least 2 business days/.test(w)))
  const enough = recommendTarget(targetFacts({ constraints: [c({ deadline: '2026-12-11' })], today: '2026-12-09', cloud: true }))
  assert.ok(!enough.compliance.warnings.some((w) => /business days' notice/.test(w)))
  const nonCloud = recommendTarget(targetFacts({ constraints: [c({ deadline: '2026-12-10' })], today: '2026-12-09' }))
  assert.ok(!nonCloud.compliance.warnings.some((w) => /business days' notice/.test(w)))

  const late = recommendTarget(targetFacts({ constraints: [c({ deadline: '2026-12-01' })], today: '2026-12-09' }))
  assert.ok(late.compliance.warnings.some((w) => /overdue/.test(w)))
  const met = recommendTarget(targetFacts({ constraints: [c({ minimum: '10.4', deadline: '2026-12-01' })], today: '2026-12-09' }))
  assert.equal(met.status, 'services-only')
  assert.deepEqual(met.compliance.warnings, [], 'an already-met constraint is never overdue')

  assert.throws(() => recommendTarget(targetFacts({ constraints: [c({ deadline: '2026-12-10' })] })), /today/)
  assert.throws(() => recommendTarget(targetFacts({ constraints: [c({ deadline: 'soon' })], today: '2026-12-09' })), /YYYY-MM-DD/)
  assert.equal(recommendTarget(targetFacts()).compliance, undefined, 'no constraints, no section')
})

test('a compliance constraint picks the lowest release that verifiably satisfies it, or needs only a services upgrade', () => {
  const need = (minimum) => ({ constraints: [{ component: 'mariadb', minimum }] })
  const r = recommendTarget(targetFacts(need('10.6')))
  assert.equal(r.options[0].kind, 'nearest-compliant')
  assert.deepEqual([r.options[0].version, r.options[0].recommended], ['2.4.8', true], 'the lowest compliant release, not the latest')
  assert.match(r.options[0].reasons.join(' '), /smaller jump wins/)

  const already = recommendTarget(targetFacts(need('10.4')))
  assert.equal(already.status, 'services-only')
  assert.match(already.services_only.reason, /already supports/)
  assert.equal(already.options.length, 0)

  const none = recommendTarget(targetFacts(need('12.0')))
  assert.equal(none.status, 'needs-evidence')
  assert.match(none.notes.join(' '), /no published release satisfies every verified constraint/)

  const patchLevel = recommendTarget(targetFacts({ constraints: [{ component: 'security-patch', minimum: '2.4.7-p4' }] }))
  assert.deepEqual([patchLevel.options[0].version, patchLevel.options[0].recommended], ['2.4.7-p4', true])

  const unverified = targetFacts(need('10.6'))
  delete unverified.matrix['2.4.8'].services.mariadb
  delete unverified.matrix['2.4.8-p1'].services.mariadb
  const u = recommendTarget(unverified)
  assert.ok(!u.options.some((o) => o.recommended && o.version === '2.4.8'), 'unverified evidence is never pre-selected')
  assert.notEqual(u.options.find((o) => o.recommended)?.version, '2.4.8')

  const other = recommendTarget(targetFacts({ constraints: [{ component: 'other', description: 'vendor notice 1234' }] }))
  assert.equal(other.status, 'needs-evidence', 'a freeform constraint can never be verified automatically')
  assert.throws(() => recommendTarget(targetFacts({ constraints: [{ component: 'mariadb', minimum: 'x' }] })), /valid minimum/)
})

test('a requested target is respected unless unpublished or blocked by a documented restriction', () => {
  const exact = recommendTarget(targetFacts({ requested: '2.4.8' }))
  assert.deepEqual(exact.options.map((o) => [o.kind, o.version, o.recommended]), [['requested', '2.4.8', true]])

  const typo = recommendTarget(targetFacts({ requested: '2.4.9' }))
  assert.deepEqual(typo.options.map((o) => [o.kind, o.version, o.recommended]), [['nearest-published', '2.4.9-p1', true]])
  assert.match(typo.notes[0], /2\.4\.9 is not a published release/)

  assert.equal(recommendTarget(targetFacts({ requested: '2.4.7-p3' })).status, 'invalid-target')
  assert.equal(recommendTarget(targetFacts({ requested: '2.4.6' })).status, 'invalid-target')

  const unverifiedTarget = targetFacts({ requested: '2.4.8' })
  delete unverifiedTarget.matrix['2.4.8']
  const nv = recommendTarget(unverifiedTarget)
  assert.equal(nv.options[0].recommended, false, 'shown, but not pre-selected without evidence')
  assert.match(nv.options[0].unverified[0], /no supported-services data/)
})

test('a blocked direct path proposes the highest reachable intermediate with alternatives and the evidence', () => {
  const facts = targetFacts({
    installed: '2.4.4', requested: '2.4.8',
    published: ['2.4.4', '2.4.5-p9', '2.4.6', '2.4.6-p5', '2.4.7', '2.4.8'],
    matrix: Object.fromEntries(['2.4.5-p9', '2.4.6', '2.4.6-p5', '2.4.7', '2.4.8'].map((v) => [v, svc('10.6', '8.3')])),
    blockers: [{ fromBefore: '2.4.6', toAfter: '2.4.6-p5', reason: 'framework migration requires 2.4.6 first', source: 'https://docs.example/release-notes' }] })
  const r = recommendTarget(facts)
  assert.equal(r.status, 'direct-blocked')
  assert.deepEqual(r.blocker, { reason: 'framework migration requires 2.4.6 first', source: 'https://docs.example/release-notes', target: '2.4.8' })
  assert.deepEqual(r.options.map((o) => [o.kind, o.version]), [['intermediate', '2.4.6-p5'], ['alternative', '2.4.5-p9']])
  assert.deepEqual(r.options.map((o) => o.recommended), [true, false])

  assert.equal(recommendTarget({ ...facts, requested: '2.4.6-p5' }).status, 'ok', 'a target inside the limit is not blocked')
  assert.equal(recommendTarget({ ...facts, installed: '2.4.6' }).status, 'ok', 'an installed release past the boundary is not blocked')
  const gone = { ...svc('10.6', '8.3'), supported: false }
  const justPatch = { ...facts, matrix: { ...facts.matrix, '2.4.6-p5': gone } }
  assert.equal(recommendTarget(justPatch).options[0].version, '2.4.6', 'the next reachable supported release is suggested instead')
  const unsupported = { ...facts, matrix: { ...facts.matrix, '2.4.6-p5': gone, '2.4.6': gone } }
  assert.equal(recommendTarget(unsupported).options[0].version, '2.4.5-p9', 'an unsupported release is never suggested')
  const noEvidence = recommendTarget({ ...facts, matrix: {} })
  assert.equal(noEvidence.status, 'direct-blocked')
  assert.ok(noEvidence.options.every((o) => !o.recommended), 'no pre-selection without evidence')
  assert.throws(() => recommendTarget({ ...facts, blockers: [{ toAfter: '2.4.6', reason: 'x' }] }), /reason, a source/)
})

test('an out-of-support installed release moves to the lowest supported release first', () => {
  const facts = targetFacts()
  facts.matrix['2.4.7-p3'].supported = false
  facts.matrix['2.4.7-p4'].supported = false
  const r = recommendTarget(facts)
  assert.deepEqual(r.options.map((o) => [o.kind, o.version]).slice(0, 2), [['lowest-supported', '2.4.8'], ['latest-patch-on-line', '2.4.7-p4']])
  assert.deepEqual(r.options.filter((o) => o.recommended).map((o) => o.version), ['2.4.8'], 'the smallest jump to a supported release')
  assert.throws(() => recommendTarget({ installed: 'x', published: [] }), /installed must be a release version/)
  assert.throws(() => recommendTarget({ installed: '2.4.7', published: ['2.4.8-beta1'] }), /published must be a list/)
})

test('recommend-target works from the command line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'recommend-'))
  try {
    const tool = fileURLToPath(new URL('../.claude/scripts/assess_tools.mjs', import.meta.url))
    const run = (facts) => { writeFileSync(join(dir, 'f.json'), JSON.stringify(facts)); return spawnSync(process.execPath, [tool, 'recommend-target', join(dir, 'f.json')], { encoding: 'utf8' }) }
    const ok = run(targetFacts())
    assert.equal(ok.status, 0, ok.stderr)
    assert.equal(JSON.parse(ok.stdout).options.find((o) => o.recommended).version, '2.4.7-p4')
    assert.equal(run(targetFacts({ constraints: [{ component: 'mariadb', minimum: '10.4' }] })).status, 0, 'services-only is a clear answer')
    assert.equal(run(targetFacts({ constraints: [{ component: 'mariadb', minimum: '12.0' }] })).status, 2)
    assert.equal(run({ installed: 'x' }).status, 1)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

const taskAssessment = () => {
  const d = doc()
  d.versions = { from: '2.4.7-p3', to: '2.4.8', hops: [] }
  d.sections.services = { rows: [
    { service: 'OpenSearch', current: '2.11', target: '2.19', changeType: 'upgrade', complexity: 'Low', reason: 'minor bump' },
    { service: 'PHP', current: '8.3', target: '8.4', changeType: 'upgrade', complexity: 'Medium', reason: 'runtime' },
    { service: 'Redis', current: '7.0', target: '7.0', changeType: 'none', complexity: 'Low', reason: 'unchanged' }] }
  d.sections.composer = { changes: [{ name: 'allow-plugins' }] }
  d.sections.thirdParty = { rows: [
    { package: 'acme/keep', decision: 'KEEP', complexity: 'Low', reason: 'compatible' },
    { package: 'acme/payment-gateway', decision: 'UPGRADE_MINOR', complexity: 'High', reason: 'payment code' },
    { package: 'acme/abandoned', decision: 'REPLACE', complexity: 'Medium', reason: 'abandoned' },
    { package: 'acme/stuck', decision: 'BLOCKED', complexity: 'High', reason: 'no compatible release' }] }
  d.sections.customModules = { rows: [
    { module: 'Acme_Payment', path: 'app/code/Acme/Payment', complexity: 'High', reason: 'payment' },
    { module: 'Acme_Banner', path: 'app/code/Acme/Banner', complexity: 'Low', reason: 'mechanical' }], removalCandidates: ['Acme_Legacy'] }
  d.sections.patches = { rows: [
    { patch: 'MDVA-1.patch', action: 'DROP', complexity: 'Low', reason: 'fixed in core' },
    { patch: 'custom.patch', action: 'REVIEW', complexity: 'UNKNOWN', reason: 'needs review' },
    { patch: 'keep.patch', action: 'KEEP', complexity: 'Low', reason: 'still needed' }] }
  d.gaps = ['UCT NOT ASSESSED: runner unavailable', 'third-party acme/stuck BLOCKED: no release']
  d.complexity = { ...rollup(d).counts }
  return d
}

test('the task list is derived deterministically from the assessment, in dependency order', () => {
  const a = taskAssessment()
  const plan = planTasks(a, { fingerprint: 'a'.repeat(64) })
  assert.deepEqual([plan.schemaVersion, plan.fromVersion, plan.toVersion, plan.hop, plan.assessmentFingerprint], [1, '2.4.7-p3', '2.4.8', 1, 'a'.repeat(64)])
  assert.deepEqual(planTasks(a, { fingerprint: 'a'.repeat(64) }), plan, 'same assessment, same tasks and ids')
  const ids = plan.tasks.map((t) => t.id)
  assert.deepEqual(validateTasks(plan, a), [])

  assert.deepEqual(ids.filter((i) => i.startsWith('gap:')), ['gap:1', 'gap:2'], 'every gap becomes a task')
  assert.ok(!ids.includes('service:redis'), 'an unchanged service needs no task')
  assert.ok(!ids.some((i) => /keep/.test(i)), 'KEEP rows and patches need no task')
  assert.deepEqual(ids.filter((i) => i.startsWith('service:')), ['service:opensearch', 'service:php'])
  const by = Object.fromEntries(plan.tasks.map((t) => [t.id, t]))
  assert.deepEqual(by['core:platform'].dependsOn, ['service:opensearch', 'service:php', 'gap:2'], 'services and blocking gaps come first')
  assert.deepEqual(by['composer:changes'].dependsOn, ['core:platform'])
  assert.deepEqual(by['third-party:acme-payment-gateway'].gates, ['security-review'])
  assert.deepEqual([by['third-party:acme-stuck'].actor, by['third-party:acme-abandoned'].actor, by['patch:custom-patch'].actor, by['patch:mdva-1-patch'].actor],
    ['decision', 'human-run', 'decision', 'human-run'])
  assert.deepEqual(by['custom-code:acme-payment'].gates, ['exact-diff-approval', 'security-gate', 'security-review'])
  assert.deepEqual(by['custom-code:acme-banner'].gates, ['exact-diff-approval', 'security-gate'])
  assert.equal(by['custom-code:acme-banner'].expandsInAnalyze, true)
  assert.ok(['third-party:acme-payment-gateway', 'composer:changes'].every((d) => by['custom-code:acme-banner'].dependsOn.includes(d)))
  assert.equal(by['decommission:acme-legacy'].actor, 'decision')
  assert.equal(by['custom-code:acme-payment'].complexity, 'High')
  assert.deepEqual(plan.tasks.slice(-3).map((t) => t.id), ['checklist:frontend', 'checklist:testing', 'checklist:go-live'])
  assert.deepEqual(plan.tasks.map((t) => t.order), plan.tasks.map((_, i) => i + 1))
  const at = (id) => ids.indexOf(id)
  for (const t of plan.tasks) for (const d of t.dependsOn) assert.ok(at(d) < at(t.id), `${t.id} comes after ${d}`)
  assert.doesNotMatch(JSON.stringify(plan), /hours|effort|duration/i)
  assert.throws(() => planTasks({ schemaVersion: 2 }), /not valid/)
})

test('task validation rejects cycles, missing dependencies, unsourced tasks, effort fields and dropped assessment rows', () => {
  const a = taskAssessment()
  const good = () => planTasks(a)
  const errors = (mutate, assessment = a) => { const p = good(); mutate(p); return validateTasks(p, assessment) }
  const find = (p, id) => p.tasks.find((t) => t.id === id)
  assert.match(errors((p) => { find(p, 'core:platform').dependsOn.push('checklist:go-live') })[0], /dependency cycle/)
  assert.match(errors((p) => { find(p, 'core:platform').dependsOn.push('nope:x') })[0], /missing task nope:x/)
  assert.match(errors((p) => { find(p, 'core:platform').dependsOn.push('core:platform') })[0], /depends on itself/)
  assert.match(errors((p) => { p.tasks.push({ ...find(p, 'core:platform') }) })[0], /duplicated/)
  assert.match(errors((p) => { delete find(p, 'core:platform').source })[0], /source must name/)
  assert.match(errors((p) => { find(p, 'core:platform').hours = 3 })[0], /effort\/duration figures are not allowed/)
  assert.match(errors((p) => { find(p, 'core:platform').actor = 'robot' })[0], /actor must be/)
  assert.match(errors((p) => { find(p, 'core:platform').status = 'maybe' })[0], /status must be/)
  assert.match(errors((p) => { find(p, 'core:platform').gates = ['skip-everything'] })[0], /gates must only contain/)
  assert.match(errors((p) => { find(p, 'custom-code:acme-banner').gates = [] })[0], /exact-diff-approval/)
  assert.ok(errors((p) => { p.tasks = p.tasks.filter((t) => t.id !== 'gap:2') }).some((e) => /assessment gap 2 has no task/.test(e)))
  assert.ok(errors((p) => { p.tasks = p.tasks.filter((t) => t.id !== 'third-party:acme-stuck') }).some((e) => /acme\/stuck.*no task/.test(e)))
  assert.ok(errors((p) => { p.tasks = p.tasks.filter((t) => t.id !== 'custom-code:acme-banner') }).some((e) => /Acme_Banner has no task/.test(e)))
  assert.deepEqual(validateTasks({ schemaVersion: 1, tasks: [] }), ['tasks must be a non-empty array'])
  assert.deepEqual(validateTasks([]), ['root must be an object'])
})

test('the next task is the first runnable one, resumes interrupted work first and never skips a dependency', () => {
  const plan = planTasks(taskAssessment())
  const set = (...pairs) => { for (const [id, status] of pairs) plan.tasks.find((t) => t.id === id).status = status }
  const first = nextTask(plan)
  assert.equal(first.status, 'ready')
  assert.equal(first.task.id, 'gap:1', 'open assessment gaps come first')
  assert.equal(first.total, plan.tasks.length)
  assert.equal(first.counts.pending, plan.tasks.length)

  for (const t of plan.tasks) if (t.id.startsWith('gap:')) t.status = 'done'
  assert.equal(nextTask(plan).task.id, 'service:opensearch')
  assert.deepEqual([nextTask(plan).task.workstream, nextTask(plan).task.chunk, nextTask(plan).task.actor], ['service', 1, 'human-run'])

  set(['service:opensearch', 'done'], ['service:php', 'in-progress'])
  assert.equal(nextTask(plan).task.id, 'service:php', 'interrupted work resumes first')
  set(['service:php', 'done'])
  const core = nextTask(plan)
  assert.equal(core.task.id, 'core:platform')
  assert.deepEqual(core.task.gates, ['backup', 'exact-action-approval', 'dirty-baseline'])
  assert.ok(core.blocked.some((b) => /waiting on core:platform/.test(b.reason)), 'later tasks are reported as waiting')

  const asked = nextTask(plan, { only: 'custom-code:acme-banner' })
  assert.equal(asked.status, 'blocked', 'a requested task never skips its dependencies')
  assert.ok(asked.waitingOn.includes('core:platform'))
  assert.equal(nextTask(plan, { only: 'service:php' }).status, 'already-done')
  assert.equal(nextTask(plan, { only: 'core:platform' }).status, 'ready')
  assert.throws(() => nextTask(plan, { only: 'nope:x' }), /no such task/)

  set(['core:platform', 'done'], ['composer:changes', 'done'], ['third-party:acme-abandoned', 'blocked'])
  const other = nextTask(plan)
  assert.equal(other.status, 'ready', 'independent work still runs while one task is blocked')
  assert.notEqual(other.task.id, 'third-party:acme-abandoned')
  assert.ok(other.blocked.some((b) => b.id === 'third-party:acme-abandoned' && b.reason === 'marked blocked'))
  set(['core:platform', 'pending'], ['composer:changes', 'pending'], ['third-party:acme-abandoned', 'pending'])
  set(['core:platform', 'blocked'])
  for (const t of plan.tasks) t.status = t.id === 'core:platform' ? 'blocked' : (t.dependsOn.includes('core:platform') ? 'pending' : 'done')
  const noRun = nextTask(plan)
  assert.deepEqual([noRun.status, noRun.task], ['stuck', null])

  for (const t of plan.tasks) t.status = t.id.startsWith('decommission') ? 'skipped' : 'done'
  assert.deepEqual([nextTask(plan).status, nextTask(plan).task], ['all-done', null], 'skipped counts as finished')
  assert.throws(() => nextTask({ schemaVersion: 1, tasks: [] }), /not valid/)
})

test('next-task works from the command line with the documented exit codes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'next-task-'))
  try {
    const tool = fileURLToPath(new URL('../.claude/scripts/assess_tools.mjs', import.meta.url))
    const plan = planTasks(taskAssessment())
    const run = (...extra) => { writeFileSync(join(dir, 't.json'), JSON.stringify(plan)); return spawnSync(process.execPath, [tool, 'next-task', join(dir, 't.json'), ...extra], { encoding: 'utf8' }) }
    const ready = run()
    assert.equal(ready.status, 0, ready.stderr)
    assert.equal(JSON.parse(ready.stdout).task.id, 'gap:1')
    assert.equal(run('--task', 'core:platform').status, 2, 'blocked on its dependencies')
    assert.equal(run('--task', 'Bad Id').status, 1)
    for (const t of plan.tasks) t.status = 'done'
    assert.equal(run().status, 3)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('plan-tasks and validate-tasks work from the command line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'plan-tasks-'))
  try {
    const tool = fileURLToPath(new URL('../.claude/scripts/assess_tools.mjs', import.meta.url))
    writeFileSync(join(dir, 'assessment.json'), JSON.stringify(taskAssessment()))
    const planned = spawnSync(process.execPath, [tool, 'plan-tasks', join(dir, 'assessment.json'), '--fingerprint', 'b'.repeat(64)], { encoding: 'utf8' })
    assert.equal(planned.status, 0, planned.stderr)
    writeFileSync(join(dir, 'tasks.json'), planned.stdout)
    const ok = spawnSync(process.execPath, [tool, 'validate-tasks', join(dir, 'tasks.json'), '--assessment', join(dir, 'assessment.json')], { encoding: 'utf8' })
    assert.deepEqual([ok.status, JSON.parse(ok.stdout).valid], [0, true])
    const broken = JSON.parse(planned.stdout)
    broken.tasks[0].dependsOn = [broken.tasks[0].id]
    writeFileSync(join(dir, 'broken.json'), JSON.stringify(broken))
    assert.equal(spawnSync(process.execPath, [tool, 'validate-tasks', join(dir, 'broken.json')], { encoding: 'utf8' }).status, 2)
    assert.equal(spawnSync(process.execPath, [tool, 'plan-tasks', join(dir, 'assessment.json'), '--fingerprint', 'zz'], { encoding: 'utf8' }).status, 1)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the evidence fingerprint changes with every input the evidence depends on and refuses unidentifiable state', () => {
  const root = mkdtempSync(join(tmpdir(), 'fingerprint-'))
  try {
    const lock = (version) => writeFileSync(join(root, 'composer.lock'), JSON.stringify({ packages: [{ name: 'magento/product-enterprise-edition', version }] }))
    writeFileSync(join(root, 'composer.json'), '{"name":"a/b"}')
    lock('2.4.7-p3')
    const git = (head = 'a'.repeat(40), dirty = false) => () => ({ head, dirty })
    const opts = { target: '2.4.8', uctVersion: '3.0.1', uctFlags: '--ignore-current-version-compatibility-issues', targetPhp: '8.4', git: git() }
    const base = evidenceFingerprint(root, opts)
    assert.equal(base.reusable, true, base.blockers.join())
    assert.match(base.fingerprint, /^[0-9a-f]{64}$/)
    assert.equal(base.inputs.fromVersion, '2.4.7-p3')
    assert.equal(evidenceFingerprint(root, opts).fingerprint, base.fingerprint, 'deterministic')
    assert.equal(evidenceFingerprint(root, { ...opts, uctFlags: ' --ignore-current-version-compatibility-issues ' }).fingerprint, base.fingerprint)
    assert.equal(normalizeUctFlags('--b --a=1 --b'), '--a=1 --b', 'flag order and duplicates do not matter')

    const differs = (change, label) => assert.notEqual(evidenceFingerprint(root, { ...opts, ...change }).fingerprint, base.fingerprint, label)
    differs({ target: '2.4.9' }, 'target')
    differs({ uctVersion: '3.0.2' }, 'uct version')
    differs({ uctFlags: '' }, 'uct flags')
    differs({ targetPhp: '8.5' }, 'target php')
    differs({ git: git('b'.repeat(40)) }, 'git head')
    writeFileSync(join(root, 'composer.json'), '{"name":"a/c"}')
    differs({}, 'composer.json')
    writeFileSync(join(root, 'composer.json'), '{"name":"a/b"}')
    lock('2.4.7-p4')
    differs({}, 'composer.lock and the installed version')
    assert.equal(evidenceFingerprint(root, opts).inputs.fromVersion, '2.4.7-p4')
    lock('2.4.7-p3')

    const dirty = evidenceFingerprint(root, { ...opts, git: git('a'.repeat(40), true) })
    assert.equal(dirty.reusable, false)
    assert.match(dirty.blockers[0], /uncommitted changes/)
    assert.match(evidenceFingerprint(root, { ...opts, git: git(null, null) }).blockers[0], /git HEAD is unknown/)
    rmSync(join(root, 'composer.lock'))
    const noLock = evidenceFingerprint(root, opts)
    assert.equal(noLock.reusable, false)
    assert.ok(noLock.blockers.some((b) => /composer\.lock/.test(b)))

    for (const bad of [{ target: 'latest' }, { uctVersion: 'x' }, { targetPhp: '8' }, { uctFlags: '--ok; rm -rf /' }]) {
      assert.throws(() => evidenceFingerprint(root, { ...opts, ...bad }), /bad/)
    }
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('checking a recorded fingerprint reports match, what changed, or that nothing can be reused', () => {
  const current = { fingerprint: 'f'.repeat(64), reusable: true, blockers: [],
    inputs: { schema: 1, fromVersion: '2.4.7-p3', targetVersion: '2.4.8', gitHead: 'b'.repeat(40), composerLockSha256: 'c'.repeat(64), targetPhp: '8.4' } }
  const state = (fp, inputs) => `assessmentFingerprint: ${fp}\nassessmentInputs: ${inputs}\n`
  assert.equal(checkFingerprint('', current).status, 'none')
  assert.equal(checkFingerprint(state('f'.repeat(64), '~'), current).status, 'match')
  const old = { ...current.inputs, gitHead: 'a'.repeat(40), targetPhp: '8.3' }
  const changed = checkFingerprint(state('e'.repeat(64), JSON.stringify(old)), current)
  assert.deepEqual([changed.status, changed.changed], ['changed', ['gitHead', 'targetPhp']])
  assert.match(changed.reason, /changed: gitHead, targetPhp/)
  const opaque = checkFingerprint(state('e'.repeat(64), 'not json'), current)
  assert.deepEqual([opaque.status, opaque.changed], ['changed', []])
  assert.match(opaque.reason, /cannot be itemised/)
  const blocked = checkFingerprint(state('f'.repeat(64), '~'), { ...current, reusable: false, blockers: ['git HEAD is unknown'] })
  assert.deepEqual([blocked.status, blocked.reason], ['not-reusable', 'git HEAD is unknown'], 'an equal hash is not enough when the state is unidentifiable')
})

test('a real git repository is identified by HEAD and tracked changes, and the CLI checks the recorded fingerprint', () => {
  const root = mkdtempSync(join(tmpdir(), 'fingerprint-git-'))
  try {
    const git = (...a) => spawnSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=/dev/null', ...a], { encoding: 'utf8' })
    assert.equal(git('init', '-q').status, 0)
    mkdirSync(join(root, '.github/context'), { recursive: true })
    writeFileSync(join(root, '.github/context/.commerce-upgrade-version'), '1.0.15')
    writeFileSync(join(root, 'composer.json'), '{}')
    writeFileSync(join(root, 'composer.lock'), JSON.stringify({ packages: [{ name: 'magento/product-community-edition', version: '2.4.7' }] }))
    git('add', '.'); assert.equal(git('commit', '-q', '-m', 'init').status, 0)
    const tool = fileURLToPath(new URL('../.claude/scripts/assess_tools.mjs', import.meta.url))
    const flags = ['--target', '2.4.8', '--uct-version', '3.0.1', '--target-php', '8.4']
    const run = (...extra) => spawnSync(process.execPath, [tool, 'fingerprint', root, ...flags, ...extra], { encoding: 'utf8' })

    const first = run()
    assert.equal(first.status, 0, first.stdout)
    const fp = JSON.parse(first.stdout)
    assert.equal(fp.reusable, true)
    writeFileSync(join(root, '.github/context/upgrade-state.md'), `assessmentFingerprint: ${fp.fingerprint}\nassessmentInputs: ${JSON.stringify(fp.inputs)}\n`)
    git('add', '.'); git('commit', '-q', '-m', 'state')
    assert.equal(JSON.parse(run('--check').stdout).check.status, 'changed', 'the new commit changed HEAD')

    const rec = JSON.parse(run().stdout)
    writeFileSync(join(root, '.github/context/upgrade-state.md'), `assessmentFingerprint: ${rec.fingerprint}\nassessmentInputs: ${JSON.stringify(rec.inputs)}\n`)
    const dirtyState = JSON.parse(run('--check').stdout)
    assert.equal(dirtyState.check.status, 'not-reusable', 'an uncommitted state file is a tracked change')
    git('add', '.'); git('commit', '-q', '-m', 'record')
    const recordedAfter = JSON.parse(run().stdout)
    writeFileSync(join(root, '.github/context/upgrade-state.md'), `assessmentFingerprint: ${recordedAfter.fingerprint}\nassessmentInputs: ${JSON.stringify(recordedAfter.inputs)}\n`)
    writeFileSync(join(root, 'composer.json'), '{"changed":true}')
    const dirty = run()
    assert.equal(dirty.status, 2)
    assert.equal(JSON.parse(dirty.stdout).reusable, false)
    assert.equal(spawnSync(process.execPath, [tool, 'fingerprint', root, '--target', 'x', '--uct-version', '3.0.1', '--target-php', '8.4'], { encoding: 'utf8' }).status, 1)
  } finally {
    // A machine-level git wrapper may still be writing under .git when the test ends; a leftover temp directory is harmless.
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) } catch (error) { if (error.code !== 'ENOTEMPTY') throw error }
  }
})

test('next-steps treats evidence as stale once the project changed after it was recorded', () => {
  const root = mkdtempSync(join(tmpdir(), 'next-steps-fp-'))
  try {
    const ctx = join(root, '.github/context')
    mkdirSync(ctx, { recursive: true })
    writeFileSync(join(ctx, '.commerce-upgrade-version'), '1.0.15')
    writeFileSync(join(root, 'composer.json'), '{}')
    const lock = (v) => writeFileSync(join(root, 'composer.lock'), JSON.stringify({ packages: [{ name: 'magento/product-enterprise-edition', version: v }] }))
    lock('2.4.7')
    const sha = (f) => createHash('sha256').update(readFileSync(join(root, f))).digest('hex')
    const inputs = { fromVersion: '2.4.7', composerLockSha256: sha('composer.lock'), composerJsonSha256: sha('composer.json') }
    const state = `fromVersion: 2.4.7\ntoVersion: 2.4.8\nphase: planned\nassessmentFingerprint: ${'a'.repeat(64)}\nassessmentInputs: ${JSON.stringify(inputs)}\n`
    writeFileSync(join(ctx, 'upgrade-state.md'), state)
    writeFileSync(join(ctx, 'upgrade-findings.normalized.json'), validNormalized('2.4.8'))
    assert.equal(scanEvidence(ctx, state, { projectRoot: root }).status, 'valid')
    lock('2.4.7-p1')
    const stale = scanEvidence(ctx, state, { projectRoot: root })
    assert.equal(stale.status, 'stale')
    assert.match(stale.reasons[0], /composerLockSha256, fromVersion/)
    assert.match(nextSteps(root).steps.find((x) => x.id === 'scan').title, /cannot be used \(stale\)/)
    assert.equal(scanEvidence(ctx, state.replace(/assessmentInputs:.*\n/, 'assessmentInputs: ~\n'), { projectRoot: root }).status, 'valid', 'without recorded inputs the existing checks apply')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('backup references must be external, credential-free labels', () => {
  const project = join(tmpdir(), 'shop-project')
  const bad = (ref, why) => {
    const r = validateBackupRef(ref, project)
    assert.equal(r.valid, false, ref)
    assert.match(r.reason, why, ref)
  }
  bad('', /no reference/)
  bad(`${project}/app/etc/env.php`, /inside the project/)
  bad(`${project}/var/backup.sql`, /inside the project/)
  bad(project, /inside the project/)
  bad('app/etc/env copy.php', /relative or home path/)
  bad('./backups/db.sql', /relative or home path/)
  bad('~/backups/db.sql', /relative or home path/)
  bad('s3://user:hunter2@bucket/db.sql', /credentials/)
  bad('https://host/db.sql?token=abc', /credentials/)
  bad('vault:a\u0007b', /control characters/)
  for (const ok of ['/Volumes/backup/db-2026.sql.gz', `${project}-backups/db.sql`, 'vault:kv/backups/config', 'ticket:OPS-1234',
    's3://backups/db.sql.gz', 'https://storage.example.com/db.sql.gz']) assert.equal(validateBackupRef(ok, project).valid, true, ok)
  assert.equal(validateBackupRef('/tmp/shop-projectX/db.sql', project).valid, true, 'a sibling prefix is not inside the project')
})

test('state validation rejects malformed hop fields and gates passed without a backup reference', () => {
  const project = join(tmpdir(), 'shop-project')
  const errors = (text) => validateState(text, project).errors
  assert.deepEqual(errors(''), [])
  assert.deepEqual(errors(ALL_PASSED + 'currentHopPhase: executing\ncurrentHopTarget: 2.4.8\ncompletedChunks: 1,2,3\nchunk1Status: complete\nplatformUpgradeStatus: complete\nplatformUpgradeMethod: require-commerce\nrecoveryStatus: none\n'), [])
  const bad = errors('currentHopPhase: done\nchunk1Status: ok\nplatformUpgradeMethod: composer\nrecoveryStatus: maybe\ncurrentHopTarget: latest\ncompletedChunks: 1,7\ngateGit: yes\n')
  for (const key of ['currentHopPhase', 'chunk1Status', 'platformUpgradeMethod', 'recoveryStatus', 'currentHopTarget', 'completedChunks', 'gateGit']) {
    assert.ok(bad.some((e) => e.startsWith(key)), key)
  }
  assert.ok(errors(`configKeyRef: ${project}/app/etc/env.php\n`)[0].match(/^configKeyRef: .*inside the project/))
  assert.ok(errors('gateConfigBackup: passed\n').some((e) => /gateConfigBackup is passed but configKeyRef/.test(e)))
  assert.ok(errors('gateDbMedia: passed\ndbBackupRef: vault:db\n').some((e) => /mediaBackupRef/.test(e)))
  assert.deepEqual(errors('gateDbMedia: passed\ndbBackupRef: vault:db\nmediaBackupRef: advisory-gap-acknowledged\n'), [])
  assert.ok(errors('mediaBackupRef: n/a\ndbBackupRef: n/a\n').some((e) => e.startsWith('dbBackupRef')), 'n/a is only valid for media')
  const log = (rows) => '## Mutation log\n\n| Time (UTC) | Event | Reference |\n|---|---|---|\n' + rows + '\n## Other\n'
  assert.deepEqual(errors(log('| 2026-12-08T10:00:00Z | mutation-started | dev-prehop |')), [])
  assert.ok(errors(log('| yesterday | mutation-started | x |'))[0].match(/malformed/))
  assert.ok(errors(log('| 2026-12-08T10:00:00Z | Mutation Started | x |'))[0].match(/malformed/))
  assert.ok(errors(log('| 2026-12-08T10:00:00Z | setup:upgrade-run |  |'))[0].match(/malformed/))
})

test('the gates helper refuses a passed backup gate whose reference is inside the project', () => {
  const root = mkdtempSync(join(tmpdir(), 'gates-refs-'))
  try {
    const ok = evaluateGates(ALL_PASSED, { projectRoot: root })
    assert.equal(ok.overall, 'passed')
    const inRepo = evaluateGates(ALL_PASSED.replace('vault:backups/config-2026', `${root}/app/etc/env.php`), { projectRoot: root })
    assert.equal(inRepo.overall, 'blocked')
    assert.match(inRepo.violations.join(';'), /gateConfigBackup is passed but configKeyRef/)
    assert.equal(evaluateGates(ALL_PASSED.replace('configKeyRef: vault:backups/config-2026\n', '')).overall, 'passed', 'without a project root only ordering is checked')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('the workflow phase follows the assessment, the task list and the hop state, one deterministic answer', () => {
  const phase = (over) => workflowPhase({ assessment: 'current', hasTasks: true, hopPhase: null, finalTarget: null, resolvedTarget: '2.4.8', ...over })
  assert.deepEqual(phase({ assessment: 'none' }), { phase: 'assess', command: '/upgrade-hop' })
  assert.equal(phase({ assessment: 'stale' }).phase, 'assess', 'a stale assessment is redone')
  assert.equal(phase({ assessment: 'invalid', hasTasks: true }).phase, 'assess')
  assert.deepEqual(phase({ hasTasks: false }), { phase: 'plan', command: '/upgrade-hop' })
  assert.equal(phase({}).phase, 'analyze')
  assert.deepEqual(phase({ hopPhase: 'analysed' }), { phase: 'execute', command: '/upgrade-hop-execute' })
  assert.equal(phase({ hopPhase: 'executing' }).phase, 'execute')
  assert.deepEqual(phase({ hopPhase: 'complete' }), { phase: 'deploy', command: '/upgrade-hop-execute' })
  assert.deepEqual(phase({ hopPhase: 'complete', finalTarget: '2.4.8' }), { phase: 'deploy', command: '/upgrade-hop-execute' }, 'the final target was reached')
  assert.equal(phase({ hopPhase: 'complete', finalTarget: '2.4.9' }).phase, 'assess', 'an intermediate hop is done: start a new round for the original target')
})

test('next-steps reports the phase from the files in the project and prints it', () => {
  const root = mkdtempSync(join(tmpdir(), 'next-steps-phase-'))
  try {
    const ctx = join(root, '.github/context')
    mkdirSync(ctx, { recursive: true })
    writeFileSync(join(ctx, '.commerce-upgrade-version'), '1.0.15')
    writeFileSync(join(root, 'composer.json'), '{}')
    writeFileSync(join(root, 'composer.lock'), JSON.stringify({ packages: [{ name: 'magento/product-enterprise-edition', version: '2.4.7' }] }))
    const state = (extra = '') => writeFileSync(join(ctx, 'upgrade-state.md'), `fromVersion: 2.4.7\ntoVersion: 2.4.8\nphase: new\n${extra}`)
    const assessment = (to = '2.4.8') => writeFileSync(join(ctx, 'upgrade-assessment.json'), validAssessment(to))
    const run = () => nextSteps(root)
    const render = () => spawnSync(process.execPath, [fileURLToPath(new URL('../.claude/scripts/assess_tools.mjs', import.meta.url)), 'next-steps', root, '--agent', 'github-copilot', '--text'], { encoding: 'utf8' }).stdout

    state()
    assert.deepEqual([run().phase, run().command], ['assess', '/upgrade-hop'])
    assert.match(render(), /Phase: assess -> \/upgrade-hop/)

    assessment()
    assert.equal(run().phase, 'plan')
    assert.equal(run().next.id, 'plan')
    writeFileSync(join(ctx, 'upgrade-tasks.json'), '{}')
    assert.equal(run().phase, 'analyze')
    state('currentHopPhase: analysed\n')
    assert.deepEqual([run().phase, run().command], ['execute', '/upgrade-hop-execute'])
    state('currentHopPhase: complete\nresolvedTarget: 2.4.8\n')
    assert.equal(run().phase, 'deploy')

    state()
    assessment('2.4.9')
    assert.equal(run().phase, 'assess', 'an assessment for another target is not current')
    assert.match(run().steps.find((x) => x.id === 'assess').title, /cannot be used \(stale\)/)
    assessment()
    writeFileSync(join(ctx, 'upgrade-assessment.json'), '{"schemaVersion":1}')
    assert.match(run().steps.find((x) => x.id === 'assess').title, /cannot be used \(invalid\)/)
    assessment()
    state(`assessmentInputs: ${JSON.stringify({ composerLockSha256: 'f'.repeat(64) })}\n`)
    assert.equal(run().phase, 'assess', 'a changed lockfile makes the assessment stale')
    assert.equal(assessmentStatus(ctx, readFileSync(join(ctx, 'upgrade-state.md'), 'utf8'), root).status, 'stale')

    rmSync(join(ctx, 'upgrade-state.md'))
    const none = run()
    assert.deepEqual([none.phase, none.command], [null, null])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('Gate 4 cannot be recorded before Gates 1-3 and the overall status is derived, not trusted', () => {
  const state = (lines) => lines.join('\n') + '\n'
  assert.deepEqual(evaluateGates(state([])).overall, 'open')
  assert.equal(evaluateGates(null).overall, 'open')
  assert.equal(evaluateGates(state(['gateScope: passed', 'gateFrontend: passed', 'gateConfigBackup: passed',
    'gateDbMedia: passed', 'gateGit: passed', 'gateEncryption: passed', 'gateQuiesce: passed'])).overall, 'passed')

  const early = evaluateGates(state(['gateScope: passed', 'gateFrontend: passed', 'gateEncryption: passed']))
  assert.equal(early.overall, 'blocked')
  assert.match(early.violations[0], /Gate 4: encryption is recorded as passed while Gate 1: configuration\/key backup is open/)

  const gap = evaluateGates(state(['gateScope: passed', 'gateConfigBackup: passed']))
  assert.match(gap.violations[0], /Gate 1.* passed while Frontend type is open/)

  const stale = evaluateGates(state(['preExecutionGates: passed', 'gateScope: passed']))
  assert.equal(stale.overall, 'blocked')
  assert.match(stale.violations[0], /preExecutionGates is recorded as passed/)

  assert.equal(evaluateGates(state(['gateScope: passed', 'gateFrontend: blocked'])).overall, 'blocked')
  assert.equal(evaluateGates(state(['gateScope: passed', 'gateFrontend: yes'])).gates[1].status, 'open', 'unknown values are not a pass')
  assert.equal(evaluateGates(state(['encryptionGate: passed'])).gates[5].status, 'passed', 'legacy key still read')
  assert.match(evaluateGates(state(['encryptionGate: passed'])).violations[0], /Gate 4/)
})

test('writer quiescence is required and completed hops need restoration evidence', () => {
  const root = mkdtempSync(join(tmpdir(), 'quiesce-'))
  try {
    const missing = ALL_PASSED.replace('gateQuiesce: passed\n', '')
    assert.equal(evaluateGates(missing).overall, 'blocked')
    assert.equal(evaluateGates(missing).gates.at(-1).status, 'open')
    assert.ok(validateState(ALL_PASSED.replace('quiesceRef: ticket:quiesce-evidence\n', ''), root).errors.some(e => /gateQuiesce.*quiesceRef/.test(e)))
    assert.ok(validateState('gateQuiesce: yes\n', root).errors.some(e => /gateQuiesce/.test(e)))
    const completed = ALL_PASSED + 'currentHopPhase: complete\n'
    assert.ok(validateState(completed, root).errors.some(e => /quiesceRestoreRef/.test(e)))
    assert.equal(validateState(completed + 'quiesceRestoreRef: ticket:restored\n', root).valid, true)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('the gates command exits 0 only when every gate passed in order', () => {
  const root = mkdtempSync(join(tmpdir(), 'gates-cli-'))
  try {
    mkdirSync(join(root, '.github/context'), { recursive: true })
    writeFileSync(join(root, '.github/context/.commerce-upgrade-version'), '1.0.15')
    const tool = fileURLToPath(new URL('../.claude/scripts/assess_tools.mjs', import.meta.url))
    const run = () => spawnSync(process.execPath, [tool, 'gates', root], { encoding: 'utf8' })
    writeFileSync(join(root, '.github/context/upgrade-state.md'), 'gateEncryption: passed\n')
    const bad = run()
    assert.equal(bad.status, 2)
    assert.equal(JSON.parse(bad.stdout).overall, 'blocked')
    writeFileSync(join(root, '.github/context/upgrade-state.md'), ALL_PASSED)
    assert.equal(run().status, 0)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('third-party rows keep Composer, Commerce (UCT) and PHP compatibility separate', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tp-'))
  try {
    const names = ['a/ok', 'a/issues', 'a/blocked', 'a/unscanned', 'a/major']
    writeFileSync(join(dir, 'composer.json'), JSON.stringify({ require: Object.fromEntries(names.map((n) => [n, '*'])) }))
    writeFileSync(join(dir, 'composer.lock'), JSON.stringify({ packages: names.map((name) => ({ name, version: '1.0.0' })) }))
    const targetEvidence = normalizeTargetEvidence({
      data: { packages: [
        { name: 'a/ok', status: 'RESOLVED', version: '1.2.0' }, { name: 'a/issues', status: 'RESOLVED', version: '1.0.0' },
        { name: 'a/blocked', status: 'UNRESOLVABLE', blockers: ['Problem 1'] }, { name: 'a/unscanned', status: 'RESOLVED', version: '1.1.0' },
        { name: 'a/major', status: 'RESOLVED', version: '2.0.0' }] },
      uct: { 'a/ok': { critical: 0 }, 'a/issues': { critical: 2 }, 'a/major': { critical: 0 } },
      php: { 'a/ok': { findings: 0 }, 'a/issues': { findings: 0 }, 'a/major': { status: 'NOT_NEEDED' } } })
    const rows = Object.fromEntries(thirdPartyEvidence(dir, { targetEvidence }).rows.map((r) => [r.package, r]))
    assert.deepEqual([rows['a/ok'].decision, rows['a/ok'].targetVersion, rows['a/ok'].composerCompat, rows['a/ok'].commerceCompat], ['UPGRADE_MINOR', '1.2.0', 'Resolved', 'Compatible'])
    assert.deepEqual([rows['a/issues'].decision, rows['a/issues'].complexity, rows['a/issues'].commerceCompat], ['REVIEW', 'High', 'Issues'])
    assert.deepEqual([rows['a/blocked'].decision, rows['a/blocked'].composerCompat], ['BLOCKED', 'Unresolvable'])
    assert.equal(rows['a/unscanned'].decision, 'REVIEW')
    assert.equal(rows['a/unscanned'].commerceCompat, 'Not assessed', 'resolution alone is never a pass')
    assert.deepEqual([rows['a/major'].decision, rows['a/major'].phpTargetCompat], ['UPGRADE_MAJOR', 'Same PHP'])
    const plain = thirdPartyEvidence(dir).rows[0]
    assert.deepEqual([plain.composerCompat, plain.commerceCompat, plain.targetVersion], ['Not assessed', 'Not assessed', null])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('an unresolved package explains why and what to do next, and is never a pass', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tp-unknown-'))
  try {
    const names = ['a/skipped', 'a/creds', 'a/odd', 'a/gone']
    writeFileSync(join(dir, 'composer.json'), JSON.stringify({ require: Object.fromEntries(names.map((n) => [n, '*'])) }))
    writeFileSync(join(dir, 'composer.lock'), JSON.stringify({ packages: names.map((name) => ({ name, version: '1.0.0', require: { php: '>=8.1' } })) }))
    const reasons = { 'a/skipped': 'repository-skipped', 'a/creds': 'repository-credentials-unavailable', 'a/odd': 'something-new' }
    const targetEvidence = normalizeTargetEvidence({ data: { packages: [
      ...Object.entries(reasons).map(([name, reason]) => ({ name, status: 'UNKNOWN', reason })),
      { name: 'a/gone', status: 'UNKNOWN', kind: 'timeout' }] } })
    const rows = Object.fromEntries(thirdPartyEvidence(dir, { targetEvidence }).rows.map((r) => [r.package, r]))
    assert.match(rows['a/skipped'].composerDetail[0], /URL embeds credentials/)
    assert.match(rows['a/skipped'].followUp, /auth\.json/)
    assert.match(rows['a/skipped'].reason, /^A Composer repository for this package was skipped.*Installed release declares PHP >=8\.1/)
    assert.match(rows['a/creds'].followUp, /auth\.json or the global Composer auth/)
    for (const name of ['a/odd', 'a/gone']) {
      assert.match(rows[name].followUp, /Re-run the resolution/, 'an unknown code gets the generic context, not an empty or unsafe one')
      assert.match(rows[name].composerDetail[0], /could not be resolved for the target/)
    }
    for (const row of Object.values(rows)) {
      assert.equal(row.decision, 'REVIEW', row.package)
      assert.equal(row.composerCompat, 'Not assessed')
      assert.ok(row.followUp)
      assert.equal(row.complexity, 'UNKNOWN', 'the rating stays UNKNOWN in the data; the report shows it as Unknown')
    }
    const plain = thirdPartyEvidence(dir).rows[0]
    assert.match(plain.followUp, /Resolve this package for the target/, 'a package without resolution evidence still states its next step')
    assert.equal(plain.compatibility, 'Unresolved')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('third-party evidence falls back to composer.lock when vendor/ is not readable on the host', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tp-lock-'))
  try {
    writeFileSync(join(dir, 'composer.json'), JSON.stringify({ require: { 'a/modern': '*', 'a/old': '*', 'a/gone': '*', 'a/unlocked': '*' } }))
    writeFileSync(join(dir, 'composer.lock'), JSON.stringify({ packages: [
      { name: 'a/modern', version: '2.1.0', description: 'Checkout payment widget', require: { php: '~8.3.0||~8.4.0||~8.5.0', 'magento/framework': '^103' }, conflict: { 'magento/module-quote': '<101' } },
      { name: 'a/old', version: '1.0.0', require: { php: '~7.4.0||~8.1.0' } },
      { name: 'a/gone', version: '0.9.0', abandoned: 'b/replacement', require: { php: '>=8.1' } }] }))
    const rows = Object.fromEntries(thirdPartyEvidence(dir, { php: '8.5.0' }).rows.map((r) => [r.package, r]))
    assert.equal(rows['a/modern'].phpCompatible, 'Yes')
    assert.equal(rows['a/modern'].commerceConstraint, 'magento/framework ^103')
    assert.deepEqual(rows['a/modern'].conflicts, ['magento/module-quote'])
    assert.match(rows['a/modern'].evidence, /composer\.lock \(installed 2\.1\.0; vendor manifest not readable on this host\)/)
    assert.equal(rows['a/old'].phpCompatible, 'No')
    assert.equal(rows['a/old'].decision, 'REVIEW')
    assert.deepEqual([rows['a/gone'].decision, rows['a/gone'].flags], ['REPLACE', ['ABANDONED']])
    assert.equal(rows['a/unlocked'].complexity, 'UNKNOWN', 'a package in neither vendor/ nor the lock stays unknown')
    assert.match(rows['a/unlocked'].reason, /not readable/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('phpstan-plan converts PHP versions to PHPStan ids and prints the baseline method without running it', () => {
  assert.equal(phpstanId('8.5'), 80500)
  assert.equal(phpstanId('8.4.27'), 80400)
  assert.throws(() => phpstanId('eight'), /bad php version/)
  assert.throws(() => phpstanId('8.5; rm -rf /'), /bad php version/)

  const same = phpstanPlan({ current: '8.4.27', target: '8.4' })
  assert.deepEqual([same.samePhp, same.steps.length, same.files.length], [true, 0, 0])
  assert.match(same.note, /no PHP change to assess/)

  const plan = phpstanPlan({ current: '8.4.27', target: '8.5' })
  const dir = 'var/commerce-upgrade/tools/phpstan'
  assert.deepEqual([plan.samePhp, plan.currentPhpId, plan.targetPhpId, plan.toolDir], [false, 80400, 80500, dir])
  const files = Object.fromEntries(plan.files.map((f) => [f.path, f.content]))
  assert.match(files[`${dir}/phpstan-current.neon`], /phpVersion: 80400\n {4}level: 6\n {4}tmpDir: tmp/)
  assert.match(files[`${dir}/phpstan.neon`], /includes:\n {4}- phpstan-baseline\.neon\nparameters:\n {4}phpVersion: 80500/)
  assert.match(files[`${dir}/phpstan.neon`], /reportUnmatchedIgnoredErrors: false/)
  assert.deepEqual(plan.steps.map((s) => s.id), ['install', 'version', 'baseline', 'current', 'target'])
  const step = Object.fromEntries(plan.steps.map((s) => [s.id, s]))
  assert.deepEqual(step.install.run.slice(0, 5), ['composer', 'require', `--working-dir=${dir}`, '--dev', 'phpstan/phpstan'])
  assert.ok(!step.install.run.some((a) => /phpstan\/phpstan[:^~@]/.test(a)), 'no version constraint: latest stable')
  for (const id of ['baseline', 'current', 'target']) {
    assert.equal(step[id].viaRunner, true, id)
    assert.ok(step[id].run.join(' ').includes('uct_runner.py'), id)
    assert.deepEqual(step[id].run.slice(-2), ['phpstan', id], 'the runner builds the PHPStan command itself')
  }
  assert.equal(step.install.viaRunner, undefined, 'only the install runs through the project container prefix')
  assert.equal(step.target.writesTo, `${dir}/phpstan-target.json`)
  assert.match(plan.note, /NOT the project container/)
  assert.deepEqual(plan.thenRun.slice(2), ['phpstan-diff', `${dir}/phpstan-current.json`, `${dir}/phpstan-target.json`])
})

function phpstanReport(files, errors = []) {
  return { totals: { errors: errors.length }, files: Object.fromEntries(Object.entries(files).map(([file, messages]) =>
    [file, { errors: messages.length, messages }])), errors }
}

test('phpstan-diff keeps only findings introduced by the PHP change and groups them by rule and module', () => {
  const ROOT = '/var/www/html/'
  const pre = { message: 'Class Vendor\\Test\\Case not found.', line: 3, ignorable: false, identifier: 'class.notFound' }
  const current = phpstanReport({
    [`${ROOT}app/code/Doe/Shop/Test/Unit/A.php`]: [pre],
    [`${ROOT}app/code/Doe/Shop/Model/B.php`]: [{ message: 'Old typing issue.', line: 9, ignorable: true, identifier: 'missingType.parameter' }]
  })
  const target = phpstanReport({
    [`${ROOT}app/code/Doe/Shop/Test/Unit/A.php`]: [pre],
    [`${ROOT}app/code/Doe/Shop/Model/B.php`]: [
      { message: 'Implicit conversion from float to int loses precision.', line: 20, ignorable: true, identifier: 'cast.deprecated' },
      { message: 'Implicit conversion from float to int loses precision.', line: 5, ignorable: true, identifier: 'cast.deprecated' }],
    [`${ROOT}app/code/Doe/Cart/Block/C.php`]: [{ message: 'Parameter #1 is implicitly nullable.', line: 12, ignorable: true, identifier: 'parameter.implicitlyNullable' }],
    [`${ROOT}app/design/frontend/NSW/doe/templates/x.phtml`]: [{ message: 'Call to removed function.', line: 1, ignorable: false, identifier: 'function.notFound' }],
    [`${ROOT}app/code/Doe/Shop/Test/Unit/D.php`]: [{ message: 'Class Vendor\\Test\\Case not found.', line: 3, ignorable: false, identifier: 'class.notFound' }]
  }, ['one general error'])
  const result = phpstanDiff(current, target)
  assert.deepEqual(result.counts, { currentTotal: 2, currentNonIgnorable: 1, targetTotal: 6, subtractedPreExisting: 1, introducedByPhpChange: 5 })
  assert.deepEqual(result.generalErrors, { current: 0, target: 1 })
  assert.deepEqual(result.byRule[0], { rule: 'cast.deprecated', count: 2 })
  assert.deepEqual(result.byModule[0], { module: 'Doe_Shop', count: 3 }, 'same message in another file is not subtracted')
  assert.ok(result.byModule.some((m) => m.module === 'theme frontend/NSW/doe' && m.count === 1))
  assert.deepEqual(result.rows.map((r) => [r.rel, r.line]).slice(0, 3), [
    ['app/code/Doe/Cart/Block/C.php', 12], ['app/code/Doe/Shop/Model/B.php', 5], ['app/code/Doe/Shop/Model/B.php', 20]], 'rows are sorted by path then line')
  assert.ok(result.rows.every((r) => !r.rel.startsWith('/')), 'container prefixes are stripped')
  assert.match(result.note, /do not replace runtime testing/)
  assert.throws(() => phpstanDiff({ totals: {} }, target), /not a PHPStan JSON report/)
  assert.throws(() => phpstanDiff(current, [1, 2]), /not a PHPStan JSON report/)
})

test('phpstan-plan and phpstan-diff work from the command line and reject bad input', () => {
  const run = (...args) => spawnSync(process.execPath, [join(process.cwd(), '.claude/scripts/assess_tools.mjs'), ...args], { encoding: 'utf8' })
  const plan = run('phpstan-plan', '--current', '8.4', '--target', '8.5')
  assert.equal(plan.status, 0, plan.stderr)
  assert.equal(JSON.parse(plan.stdout).targetPhpId, 80500)
  assert.match(JSON.parse(plan.stdout).thenRun[1], /assess_tools\.mjs$/)
  assert.equal(run('phpstan-plan', '--current', 'x', '--target', '8.5').status, 1)
  assert.equal(run('phpstan-plan', '--target', '8.5').status, 1)
  const dir = mkdtempSync(join(tmpdir(), 'phpstan-'))
  try {
    writeFileSync(join(dir, 'a.json'), JSON.stringify(phpstanReport({ '/x/app/code/A/B/c.php': [{ message: 'm', line: 1, ignorable: true, identifier: 'r' }] })))
    writeFileSync(join(dir, 'bad.json'), '[]')
    const ok = run('phpstan-diff', join(dir, 'a.json'), join(dir, 'a.json'))
    assert.equal(ok.status, 0, ok.stderr)
    assert.equal(JSON.parse(ok.stdout).counts.introducedByPhpChange, 1)
    assert.equal(run('phpstan-diff', join(dir, 'a.json'), join(dir, 'bad.json')).status, 1)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('validate rejects a pass decision that rests on Composer resolution alone', () => {
  const data = { schemaVersion: 1, sections: { thirdParty: { rows: [
    { package: 'a/x', decision: 'KEEP', complexity: 'Low', reason: 'r', composerCompat: 'Resolved', commerceCompat: 'Not assessed' },
    { package: 'a/y', decision: 'KEEP', complexity: 'Low', reason: 'r', composerCompat: 'Unresolvable', commerceCompat: 'Compatible' }] } } }
  const errors = validate(data).join('\n')
  assert.match(errors, /rows\[0\] decision KEEP needs Composer resolution and UCT analysis/)
  assert.match(errors, /rows\[1\] is Unresolvable by Composer but decision is KEEP/)
})

function patchFixture() {
  const root = mkdtempSync(join(tmpdir(), 'pt2-'))
  const project = join(root, 'project')
  const tree = join(root, 'tree')
  mkdirSync(join(project, 'm2-hotfixes'), { recursive: true })
  mkdirSync(join(project, 'vendor/magento/quality-patches'), { recursive: true })
  mkdirSync(join(tree, 'vendor/acme/mod'), { recursive: true })
  writeFileSync(join(tree, 'vendor/acme/mod/A.php'), '<?php\nclass A\n{\n    public function run()\n    {\n        return 1;\n    }\n}\n')
  writeFileSync(join(tree, 'vendor/acme/mod/B.php'), '<?php\nclass B\n{\n    public function run()\n    {\n        return 2;\n    }\n}\n')
  const diff = (f, from, to) => `--- a/vendor/acme/mod/${f}\n+++ b/vendor/acme/mod/${f}\n@@ -4,4 +4,4 @@ class ${f[0]}\n     public function run()\n     {\n-        return ${from};\n+        return ${to};\n     }\n`
  writeFileSync(join(project, 'm2-hotfixes/OK.patch'), diff('A.php', 1, 5))
  writeFileSync(join(project, 'm2-hotfixes/CONFLICT.patch'), diff('B.php', 9, 5))
  writeFileSync(join(project, 'm2-hotfixes/DONE.patch'), diff('A.php', 0, 1))
  writeFileSync(join(project, 'vendor/magento/quality-patches/patches-info.json'), JSON.stringify({ version: '9.9.9', patches: [
    { id: 'ACSD-10', description: 'Fixes crash on checkout.', releases: ['2.4.7', '2.4.8'], categories: ['Checkout'], components: ['magento/module-checkout'] },
    { id: 'ACSD-11', description: 'Old fix.', deprecated: true, replacedWith: 'ACSD-11-V2', releases: ['2.4.9'] }
  ] }))
  writeFileSync(join(project, '.magento.env.yaml'), 'stage:\n  build:\n    QUALITY_PATCHES:\n      - ACSD-10\n      - ACSD-11\n')
  return { project, tree }
}

test('dryRunPatch distinguishes clean apply, conflict and already-applied patches', () => {
  const { project, tree } = patchFixture()
  assert.equal(dryRunPatch(tree, join(project, 'm2-hotfixes/OK.patch')).outcome, 'APPLICABLE')
  assert.equal(dryRunPatch(tree, join(project, 'm2-hotfixes/CONFLICT.patch')).outcome, 'CONFLICT')
  assert.equal(dryRunPatch(tree, join(project, 'm2-hotfixes/DONE.patch')).outcome, 'ALREADY_APPLIED_IN_TREE')
})

test('patchEvidence with a tree reports outcome, environment, recommendation and never writes to the tree', () => {
  const { project, tree } = patchFixture()
  const before = readFileSync(join(tree, 'vendor/acme/mod/A.php'), 'utf8')
  const out = patchEvidence(project, { target: '2.4.9', tree, treeKind: 'vanilla' })
  const row = (n) => out.rows.find((r) => r.patch === n)
  assert.equal(row('OK.patch').validationOutcome, 'APPLICABLE')
  assert.equal(row('OK.patch').recommendation, 'RETAIN')
  assert.match(row('OK.patch').validationEnvironment, /vanilla/)
  assert.equal(row('CONFLICT.patch').recommendation, 'ADAPT')
  assert.equal(row('DONE.patch').recommendation, 'MANUAL_REVIEW')
  assert.equal(row('DONE.patch').validationOutcome, 'ALREADY_APPLIED_IN_TREE')
  assert.match(row('DONE.patch').recommendationBasis, /upstream inclusion not established/)
  assert.ok(!out.obsolete.some((r) => r.patch === 'DONE.patch'))
  const upgraded = patchEvidence(project, { target: '2.4.9', tree, treeKind: 'upgraded-project' })
  assert.equal(upgraded.rows.find((r) => r.patch === 'DONE.patch').recommendation, 'MANUAL_REVIEW')
  assert.doesNotMatch(row('OK.patch').purpose, /^Changes \d+ file/)
  assert.match(row('OK.patch').purpose, /A|run/)
  assert.ok(out.limitations.some((l) => /vanilla/.test(l)))
  assert.equal(readFileSync(join(tree, 'vendor/acme/mod/A.php'), 'utf8'), before)
})

test('QPT metadata drives purpose, lifecycle and recommendation for quality patches', () => {
  const { project } = patchFixture()
  const out = patchEvidence(project, { target: '2.4.9' })
  const old = out.rows.find((r) => r.patch === 'ACSD-10')
  assert.equal(old.purpose, 'Fixes crash on checkout.')
  assert.equal(old.purposeSource, 'qpt')
  assert.equal(old.validationOutcome, 'POSSIBLY_OBSOLETE')
  assert.match(old.recommendationBasis, /2\.4\.8/)
  assert.equal(old.recommendation, 'MANUAL_REVIEW')
  const rep = out.rows.find((r) => r.patch === 'ACSD-11')
  assert.equal(rep.recommendation, 'REPLACE')
  assert.match(rep.recommendationBasis, /ACSD-11-V2/)
  assert.equal(out.qptCatalogVersion, '9.9.9')
  const local = patchEvidence(project, { target: '2.4.9' }).rows.find((r) => r.patch === 'OK.patch')
  assert.equal(local.validationOutcome, 'UNABLE_TO_VALIDATE')
  assert.match(local.appliesToTarget, /Dry-run required/)
  assert.equal(local.recommendation, 'MANUAL_REVIEW')
})

test('recommendPatch and validate reject unsupported or generic patch claims', () => {
  assert.equal(recommendPatch({ verdict: 'REVIEW' }).action, 'REVIEW')
  assert.equal(recommendPatch({ type: 'local-hotfix', verdict: 'DROP' }).action, 'REVIEW')
  assert.equal(recommendPatch({ verdict: 'REVIEW', validation: { outcome: 'POSSIBLY_OBSOLETE',
    detail: 'patch is already present in the tree (reverse apply succeeds)' } }).action, 'REVIEW')
  const d = { sections: Object.fromEntries(['phpCompatibility', 'commerceCompatibility', 'services', 'core', 'thirdParty',
    'customModules', 'patches', 'composer', 'delivery'].map((k) => [k, {}])), gaps: [] }
  d.sections.patches.rows = [{ complexity: 'Low', reason: 'x', action: 'KEEP', purpose: 'Changes 5 file(s) in magento/module-x',
    recommendation: 'RETAIN', validationOutcome: 'APPLICABLE' }]
  const errors = validate(d)
  assert.ok(errors.some((e) => /generic file-count/.test(e)))
  assert.ok(errors.some((e) => /validationEnvironment/.test(e)))
  assert.ok(errors.some((e) => /recommendationBasis/.test(e)))
})

test('the Cloud metapackage resolves by base version to the latest published patch release', () => {
  const published = ['2.4.10-p1', '2.4.9-p3', '2.4.9-p2', '2.4.9-p1', '2.4.8-p3', '2.4.8-p2', '2.4.8-p1', '2.4.8', '2.4.7-p3', '2.2.7']
  const resolve = (v, list = published) => cloudMetapackage({ commerceVersion: v, published: list })
  assert.equal(resolve('2.4.9').metapackageVersion, '2.4.9-p3', 'no plain 2.4.9 is published')
  assert.equal(resolve('2.4.8-p1').metapackageVersion, '2.4.8-p3')
  assert.equal(resolve('2.4.8-p1').status, 'resolved')
  assert.equal(resolve('2.4.8-p1').constraint, '>=2.4.8 <2.4.9')
  assert.equal(resolve('2.4.10').constraint, '>=2.4.10 <2.4.11')
  assert.equal(resolve('2.4.9', ['2.4.9-p9', '2.4.9-p10']).metapackageVersion, '2.4.9-p10')
  assert.equal(resolve('2.4.7', ['2.4.7']).metapackageVersion, '2.4.7')
  const none = resolve('2.4.6')
  assert.deepEqual([none.status, none.metapackageVersion], ['unresolved', null])
  assert.equal(resolve('2.4.9-p5').status, 'review', 'the latest published release is older than requested')
  assert.throws(() => resolve('2.4.9;rm'), /bad commerce version/)
})

test('tree-plan adds an ID-specific scratch-tree exception only when approved IDs are supplied', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tp-ai-'))
  try {
    assert.equal(treePlan(dir, { target: '2.4.9' }).commands.length, 2)
    const plan = treePlan(dir, { target: '2.4.9', auditIgnore: ['PKSA-abcd-efgh-ijkl'] })
    assert.equal(plan.commands.length, 3)
    assert.deepEqual(plan.commands[1].slice(-3), ['--json', 'audit.ignore', '["PKSA-abcd-efgh-ijkl"]'])
    assert.deepEqual(plan.advisoryException, { ids: ['PKSA-abcd-efgh-ijkl'], scope: 'scratch-tree-only' })
    assert.throws(() => treePlan(dir, { target: '2.4.9', auditIgnore: ['x;rm'] }), /advisory/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a package resolved only under an advisory exception is never Low, KEEP or a confirmed pass', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tp-exc-'))
  try {
    writeFileSync(join(dir, 'composer.json'), JSON.stringify({ require: { 'a/ok': '^1.0' } }))
    writeFileSync(join(dir, 'composer.lock'), JSON.stringify({ packages: [{ name: 'a/ok', version: '1.0.0', require: { php: '>=8.1' } }] }))
    const evidence = normalizeTargetEvidence({ data: { packages: [{ name: 'a/ok', status: 'RESOLVED', version: '1.0.0', resolvedUnderException: true }] },
      uct: { 'a/ok': { critical: 0 } }, php: { 'a/ok': { findings: 0 } } })
    const row = thirdPartyEvidence(dir, { targetEvidence: evidence }).rows[0]
    assert.equal(row.advisoryException, true)
    assert.equal(row.decision, 'REVIEW')
    assert.notEqual(row.complexity, 'Low')
    assert.equal(row.confirmedCompatible, false)
    assert.match(row.reason, /not a security pass/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('frontend inventory detects the storefront type from themes and packages, never from the stock Luma package', () => {
  const project = (setup) => {
    const dir = mkdtempSync(join(tmpdir(), 'fe-inv-'))
    setup(dir)
    return dir
  }
  const theme = (dir, name, parent, files = {}) => {
    const base = join(dir, 'app/design/frontend', name)
    mkdirSync(base, { recursive: true })
    writeFileSync(join(base, 'theme.xml'), `<theme><title>x</title>${parent ? `<parent>${parent}</parent>` : ''}</theme>`)
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(join(base, file, '..'), { recursive: true })
      writeFileSync(join(base, file), content)
    }
  }
  const lock = (dir, names, extra = {}) => writeFileSync(join(dir, 'composer.lock'), JSON.stringify({ packages: names.map((name) => ({ name })), ...extra }))
  const dirs = []
  try {
    const luma = project((d) => {
      lock(d, ['magento/theme-frontend-luma'])
      theme(d, 'Acme/shop', 'Magento/luma', { 'Magento_Catalog/templates/a.phtml': '', 'Magento_Catalog/templates/b.phtml': '',
        'Magento_Theme/layout/default.xml': '<page/>', 'web/css/source/_theme.less': '', 'web/js/app.js': '',
        'requirejs-config.js': '', 'node_modules/x/ignored.js': '' })
      symlinkSync(tmpdir(), join(d, 'app/design/frontend/Acme/shop/web/linked'))
    })
    dirs.push(luma)
    const a = frontendInventory(luma)
    assert.deepEqual([a.implementationType, a.status], ['luma', 'detected'])
    assert.deepEqual(a.totals, { template: 2, layout: 1, styles: 1, js: 1, requirejs: 1 })
    assert.equal(a.overridesToReview, 6)
    assert.equal(a.themes[0].parent, 'Magento/luma')
    assert.match(a.coverage.overrideDiff, /NOT ASSESSED/)

    const inherited = project((d) => { theme(d, 'Acme/base', 'Magento/blank'); theme(d, 'Acme/child', 'Acme/base') })
    dirs.push(inherited)
    const chain = frontendInventory(inherited)
    assert.equal(chain.implementationType, 'luma')
    assert.deepEqual(chain.themes.find((t) => t.name === 'Acme/child').inheritance, ['Acme/base', 'Magento/blank'])

    const hyva = project((d) => { lock(d, ['hyva-themes/magento2-default-theme']); theme(d, 'Acme/hyva', 'Hyva/default') })
    dirs.push(hyva)
    assert.equal(frontendInventory(hyva).implementationType, 'hyva')

    const both = project((d) => { lock(d, ['magento/pwa']); theme(d, 'Acme/shop', 'Magento/luma') })
    dirs.push(both)
    assert.equal(frontendInventory(both).implementationType, 'both')

    const headless = project((d) => { writeFileSync(join(d, 'package.json'), JSON.stringify({ dependencies: { '@magento/pwa-studio': '1' } })) })
    dirs.push(headless)
    const h = frontendInventory(headless)
    assert.deepEqual([h.implementationType, h.overridesToReview], ['headless', 0])

    const ambiguous = project((d) => { theme(d, 'Acme/luma', 'Magento/luma'); theme(d, 'Acme/hyva', 'Hyva/default') })
    dirs.push(ambiguous)
    const amb = frontendInventory(ambiguous)
    assert.deepEqual([amb.implementationType, amb.status], [null, 'ambiguous'])
    assert.match(amb.note, /never skip frontend work/)

    const stock = project((d) => lock(d, ['magento/theme-frontend-luma', 'magento/module-catalog']))
    dirs.push(stock)
    const none = frontendInventory(stock)
    assert.deepEqual([none.implementationType, none.status], [null, 'unknown'])
  } finally { for (const d of dirs) rmSync(d, { recursive: true, force: true }) }
})

test('treePlan builds a version-agnostic, non-executing plan and rejects bad targets', async () => {
  const { treePlan } = await import('../.claude/scripts/assess_tools.mjs')
  const plan = treePlan(mkdtempSync(join(tmpdir(), 'tp-')), { target: '2.4.7-p3' })
  assert.equal(plan.requiresExactActionApproval, true)
  assert.ok(plan.commands[0].includes('2.4.7-p3'))
  assert.ok(plan.thenRun.includes('--tree'))
  assert.equal(plan.thenRun[1], 'assess_tools.mjs', 'the script path is supplied by the caller, never a fixed flavour path')
  assert.equal(treePlan('.', { target: '2.4.7', script: '.claude/scripts/assess_tools.mjs' }).thenRun[1], '.claude/scripts/assess_tools.mjs')
  assert.throws(() => treePlan('.', { target: '2.4.9;rm' }))
})

test('dryRunPatch resolves a relative patch path against the caller, not the tree', async () => {
  const { dryRunPatch } = await import('../.claude/scripts/assess_tools.mjs')
  const base = mkdtempSync(join(tmpdir(), 'rel-'))
  const tree = join(base, 'tree'); mkdirSync(tree)
  writeFileSync(join(tree, 'a.txt'), 'one\n')
  writeFileSync(join(base, 'p.patch'), '--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-one\n+two\n')
  const prev = process.cwd(); process.chdir(base)
  try { assert.equal(dryRunPatch(tree, 'p.patch').outcome, 'APPLICABLE') } finally { process.chdir(prev) }
})

test('dryRunPatch reports missing target files as UNABLE_TO_VALIDATE, not CONFLICT', async () => {
  const { dryRunPatch } = await import('../.claude/scripts/assess_tools.mjs')
  const base = mkdtempSync(join(tmpdir(), 'miss-'))
  const tree = join(base, 'tree'); mkdirSync(tree)
  const patch = join(base, 'p.patch')
  writeFileSync(patch, '--- a/none.txt\n+++ b/none.txt\n@@ -1 +1 @@\n-one\n+two\n')
  assert.equal(dryRunPatch(tree, patch).outcome, 'UNABLE_TO_VALIDATE')
})

test('projectHeader shows detected values plainly and omits what it cannot detect', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hdr-'))
  try {
    writeFileSync(join(dir, 'composer.json'), JSON.stringify({ name: 'acme/shop', require: { 'magento/product-enterprise-edition': '2.4.0' } }))
    const header = projectHeader(dir)
    assert.deepEqual(header.lines, [{ label: 'Project', value: 'acme/shop' }, { label: 'Edition', value: 'Adobe Commerce' }])
    assert.doesNotMatch(header.html, /unconfirmed|not confirmed|Hosting/i)
    writeFileSync(join(dir, 'composer.json'), JSON.stringify({ name: 'magento/project-enterprise-edition' }))
    assert.deepEqual(projectHeader(dir).lines, [])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('complexitySummary gives customer-readable highlights without array paths', () => {
  const d = assessedDoc()
  d.sections.thirdParty.rows = [
    { package: 'vendor/a', decision: 'BLOCKED', complexity: 'Low', reason: 'no compatible release' },
    { package: 'vendor/b', decision: 'UPGRADE', complexity: 'Low', reason: 'minor bump' }]
  const s = complexitySummary(d)
  const tp = s.areas.thirdParty
  assert.equal(tp.highlights[0], '2 items assessed: 1 High, 1 Low.')
  assert.ok(tp.highlights.some((h) => h.startsWith('vendor/a: High')))
  assert.doesNotMatch(tp.highlights.join(' '), /sections\.|\[\d+\]/)
  assert.ok(s.overall.highlights.some((h) => /^High complexity: .*Third-Party Modules/.test(h)))
})

test('assess-progress resumes at the first unresolved step and keeps going past an approval wait', () => {
  const evidence = ASSESS_STEPS.slice(0, 9)
  const fresh = assessProgress({ steps: {} })
  assert.equal(fresh.next, 'platformServices')
  assert.equal(fresh.complete, false)

  const steps = Object.fromEntries(evidence.map((id) => [id, { status: 'done' }]))
  steps.thirdParty = { status: 'awaiting-approval', reason: 'composer_probe resolve needs exact-action approval' }
  const waiting = assessProgress({ target: '2.4.9', steps }, { target: '2.4.9' })
  assert.equal(waiting.next, null, 'finalization never starts while evidence is unresolved')
  assert.deepEqual(waiting.waitingOn.map((w) => w.id), ['thirdParty'])

  steps.thirdParty = { status: 'gap', reason: 'approval declined' }
  const finalizing = assessProgress({ target: '2.4.9', steps }, { target: '2.4.9' })
  assert.equal(finalizing.next, 'dataFile')
  assert.deepEqual(finalizing.gaps, [{ id: 'thirdParty', reason: 'approval declined' }])

  for (const id of ASSESS_STEPS.slice(9)) steps[id] = { status: 'done' }
  assert.equal(assessProgress({ target: '2.4.9', steps }, { target: '2.4.9' }).complete, true)
})

test('assess-progress rejects bad input and treats a different target as a fresh start', () => {
  assert.throws(() => assessProgress({ steps: { nope: { status: 'done' } } }), /unknown step/)
  assert.throws(() => assessProgress({ steps: { patches: { status: 'gap' } } }), /needs a non-empty reason/)
  assert.throws(() => assessProgress({ steps: { report: { status: 'maybe' } } }), /status must be/)
  const stale = assessProgress({ target: '2.4.8', steps: { platformServices: { status: 'done' } } }, { target: '2.4.9' })
  assert.equal(stale.stale, true)
  assert.equal(stale.next, 'platformServices')
})

test('assess-progress works from the command line; a missing file means start fresh', () => {
  const dir = mkdtempSync(join(tmpdir(), 'assess-progress-'))
  try {
    const tool = fileURLToPath(new URL('../.claude/scripts/assess_tools.mjs', import.meta.url))
    const missing = spawnSync(process.execPath, [tool, 'assess-progress', join(dir, 'none.json'), '--target', '2.4.9'], { encoding: 'utf8' })
    assert.equal(missing.status, 3, missing.stderr)
    assert.equal(JSON.parse(missing.stdout).next, 'platformServices')
    assert.equal(spawnSync(process.execPath, [tool, 'assess-progress', join(dir, 'none.json'), '--target', 'bad'], { encoding: 'utf8' }).status, 1)
    writeFileSync(join(dir, 'p.json'), JSON.stringify({ steps: Object.fromEntries(ASSESS_STEPS.map((id) => [id, { status: 'done' }])) }))
    assert.equal(spawnSync(process.execPath, [tool, 'assess-progress', join(dir, 'p.json')], { encoding: 'utf8' }).status, 0)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

const consumerProject = (version = '1.2.3') => {
  const root = mkdtempSync(join(tmpdir(), 'tk-'))
  mkdirSync(join(root, '.claude/context'), { recursive: true })
  writeFileSync(join(root, '.claude/context/.commerce-upgrade-version'), `${version}\n`)
  return root
}

test('toolkitVersion reads the installed marker and refuses the toolkit repository itself', () => {
  const root = consumerProject()
  assert.deepEqual(toolkitVersion(root), { status: 'supported', version: '1.2.3', agent: 'claude-code', base: '.claude' })
  writeFileSync(join(root, '.claude/context/.commerce-upgrade-version'), 'oops')
  assert.equal(toolkitVersion(root).status, 'invalid-marker')
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: '@adobe/commerce-upgrade-toolkit' }))
  assert.equal(toolkitVersion(root).status, 'self-install')
  assert.equal(reportPath(root, { date: '2026-01-02' }).status, 'blocked')
  assert.equal(toolkitVersion(mkdtempSync(join(tmpdir(), 'tk-none-'))).status, 'not-installed')
})

test('reportPath updates the report for the same target in place and versions a different target', () => {
  const root = consumerProject('1.2.3')
  const report = (name, target, revision, extra = '') => {
    mkdirSync(join(root, '.claude/reports'), { recursive: true })
    writeFileSync(join(root, '.claude/reports', name), `<meta name="assessment-target" content="${target}" /><meta name="assessment-revision" content="${revision}" /><p>Toolkit v1.2.3</p>${extra}`)
  }
  const first = reportPath(root, { date: '2026-01-02', target: '2.4.9' })
  assert.deepEqual([first.mode, first.revision, first.path], ['new', 1, '.claude/reports/upgrade-assessment-2026-01-02-v1.html'])
  assert.equal(first.previous, null)

  report('upgrade-assessment-2026-01-02-v1.html', '2.4.9', 1)
  const again = reportPath(root, { date: '2026-01-05', target: '2.4.9' })
  assert.deepEqual([again.mode, again.reportVersion, again.revision, again.path],
    ['update', 1, 2, '.claude/reports/upgrade-assessment-2026-01-02-v1.html'], 'the same target rewrites its own file, even on another day')
  assert.equal(again.previous, null)

  const other = reportPath(root, { date: '2026-01-05', target: '2.4.9-p1' })
  assert.deepEqual([other.mode, other.reportVersion, other.revision, other.path],
    ['new', 1, 1, '.claude/reports/upgrade-assessment-2026-01-05-v1.html'])
  assert.equal(other.previous.reportVersion, 1)

  report('upgrade-assessment-2026-01-05-v1.html', '2.4.9-p1', 3)
  const both = reportPath(root, { date: '2026-01-05', target: '2.4.9-p1' })
  assert.deepEqual([both.mode, both.revision, both.path], ['update', 4, '.claude/reports/upgrade-assessment-2026-01-05-v1.html'])
  assert.equal(both.previous.file, '.claude/reports/upgrade-assessment-2026-01-02-v1.html', 'previous is the report for another target')
  assert.equal(reportPath(root, { date: '2026-01-06', target: '2.4.9' }).path, '.claude/reports/upgrade-assessment-2026-01-02-v1.html')

  assert.equal(reportPath(root, { date: '2026-01-05' }).path, '.claude/reports/upgrade-assessment-2026-01-05-v2.html', 'without a target every run is a new version')
  assert.throws(() => reportPath(root, { date: '2026-01-05', target: '2.4.9;x' }), /bad target/)
})

test('reportPath matches an older report without the target marker through the saved data file, and never rewrites a pre-versioning file', () => {
  const root = consumerProject('1.2.3')
  mkdirSync(join(root, '.claude/reports'), { recursive: true })
  writeFileSync(join(root, '.claude/reports/upgrade-assessment-2026-01-02-v1.html'), '<p>Toolkit v1.0.15</p>')
  writeFileSync(join(root, '.claude/context/upgrade-assessment.json'), JSON.stringify({ versions: { to: '2.4.9' },
    report: { version: 1, file: '.claude/reports/upgrade-assessment-2026-01-02-v1.html' } }))
  const legacy = reportPath(root, { date: '2026-01-03', target: '2.4.9' })
  assert.deepEqual([legacy.mode, legacy.path, legacy.revision], ['update', '.claude/reports/upgrade-assessment-2026-01-02-v1.html', 2])
  assert.equal(reportPath(root, { date: '2026-01-03', target: '2.4.8' }).mode, 'new')

  const unversioned = consumerProject('1.2.3')
  mkdirSync(join(unversioned, '.claude/reports'), { recursive: true })
  writeFileSync(join(unversioned, '.claude/reports/upgrade-assessment-2026-01-02.html'),
    '<meta name="assessment-target" content="2.4.9" /><p>Toolkit v1.0.0</p>')
  const fresh = reportPath(unversioned, { date: '2026-01-02', target: '2.4.9' })
  assert.deepEqual([fresh.mode, fresh.path], ['new', '.claude/reports/upgrade-assessment-2026-01-02-v2.html'])
})

test('a re-assessment of the same target makes the task list stale through the report revision', () => {
  const root = mkdtempSync(join(tmpdir(), 'tasks-revision-'))
  try {
    const ctx = join(root, '.github/context')
    mkdirSync(ctx, { recursive: true })
    const file = '.github/reports/upgrade-assessment-2026-12-15-v1.html'
    writeFileSync(join(ctx, 'upgrade-tasks.json'), JSON.stringify({ assessmentReport: file, tasks: [] }))
    writeFileSync(join(ctx, 'upgrade-assessment.json'), JSON.stringify({ report: { version: 1, file, revision: 1 } }))
    assert.equal(tasksCurrent(ctx).current, true, 'revision 1 keeps the plain file name, so earlier task lists still match')
    writeFileSync(join(ctx, 'upgrade-assessment.json'), JSON.stringify({ report: { version: 1, file, revision: 2 } }))
    assert.equal(tasksCurrent(ctx).current, false, 'the same file rewritten as revision 2 is a newer assessment')
    writeFileSync(join(ctx, 'upgrade-tasks.json'), JSON.stringify({ assessmentReport: `${file}#r2`, tasks: [] }))
    assert.equal(tasksCurrent(ctx).current, true)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('reportPath gives each run a new version for the day and keeps history, including legacy files', () => {
  const root = consumerProject('1.2.3')
  const first = reportPath(root, { date: '2026-01-02' })
  assert.equal(first.path, '.claude/reports/upgrade-assessment-2026-01-02-v1.html')
  assert.equal(first.previous, null)
  mkdirSync(join(root, '.claude/reports'), { recursive: true })
  writeFileSync(join(root, '.claude/reports/upgrade-assessment-2026-01-02.html'), '<p>Toolkit v1.0.0</p>')
  const second = reportPath(root, { date: '2026-01-02' })
  assert.equal(second.reportVersion, 2)
  assert.equal(second.previous.legacy, true)
  writeFileSync(join(root, '.claude/reports/upgrade-assessment-2026-01-02-v2.html'), '<p>Toolkit v1.2.3</p>')
  const third = reportPath(root, { date: '2026-01-02' })
  assert.equal(third.reportVersion, 3)
  assert.equal(third.history.length, 2)
  assert.equal(third.previous.toolkitVersion, '1.2.3')
  assert.equal(reportPath(root, { date: '2026-01-03' }).reportVersion, 1)
  assert.throws(() => reportPath(root, { date: '../x' }), /bad date/)
})

test('a data file written by another toolkit version is stale', () => {
  const root = consumerProject('1.2.3')
  const ctx = join(root, '.claude/context')
  writeFileSync(join(ctx, 'upgrade-assessment.json'), JSON.stringify({ ...JSON.parse(validAssessment('2.4.9')), toolkitVersion: '1.0.0' }))
  assert.equal(assessmentStatus(ctx, '', root).status, 'current')
  const status = assessmentStatus(ctx, '', root, { toolkit: toolkitVersion(root).version })
  assert.equal(status.status, 'stale')
  assert.match(status.reasons[0], /v1\.0\.0.*v1\.2\.3/)
})

test('validate checks toolkitVersion and report, and requires toolkitVersion for report generation', () => {
  const d = assessedDoc()
  assert.ok(!validate(d).some((e) => /toolkitVersion/.test(e)))
  assert.ok(validate(d, { requireSummary: true }).some((e) => /toolkitVersion is required/.test(e)))
  d.toolkitVersion = 'v1'
  d.report = { version: 1, file: 'x.html' }
  const errors = validate(d).join('\n')
  assert.match(errors, /toolkitVersion must be/)
  assert.match(errors, /report must be/)
  d.toolkitVersion = '1.2.3'
  d.report = { version: 2, file: '.claude/reports/upgrade-assessment-2026-01-02-v2.html' }
  assert.ok(!validate(d).some((e) => /toolkitVersion|report must/.test(e)))
  d.report = { version: 2, file: '.claude/reports/upgrade-assessment-2026-01-02-v2.html', revision: 3 }
  assert.ok(!validate(d).some((e) => /report must/.test(e)))
  for (const revision of [0, 1.5, '2']) {
    d.report = { version: 2, file: '.claude/reports/upgrade-assessment-2026-01-02-v2.html', revision }
    assert.match(validate(d).join('\n'), /report must be/, `revision ${JSON.stringify(revision)} is rejected`)
  }
})

const moduleDoc = () => {
  const d = assessedDoc()
  d.sections.phpCompatibility.rows = [{ module: 'Acme_A', severity: 'error' }, { module: 'Acme_A', severity: 'error' }]
  d.sections.commerceCompatibility.differentialRows = [{ module: 'Acme_A', code: 'MC-1' }]
  d.sections.customModules.rows = [
    { module: 'Acme_A', complexity: 'Medium', reason: 'r', uctFindings: 1, phpFindings: 2, comment: '3 findings: removed API usage', dependsOn: ['Vendor_Ext'] },
    { module: 'Acme_B', complexity: 'Low', reason: 'r', uctFindings: 0, phpFindings: 0, comment: 'No findings; no change needed' }]
  return d
}

test('custom module counts, ratings and comments must match the underlying findings', () => {
  const d = moduleDoc()
  assert.deepEqual(moduleFindings(d).modules, { Acme_A: { uct: 1, php: 2 } })
  assert.deepEqual(moduleFindings(d).collapse, ['Acme_B'], 'only the Low module with no findings collapses')
  d.sections.customModules.rows.push({ module: 'Acme_C', complexity: 'High', reason: 'r', ratingBasis: 'integration code', uctFindings: 0, phpFindings: 0, comment: 'No findings; integration code needs review' })
  assert.deepEqual(moduleFindings(d).collapse, ['Acme_B'], 'a High module with no findings stays visible')
  d.sections.customModules.rows.pop()
  d.sections.phpCompatibility.status = 'not-assessed'
  assert.deepEqual(moduleFindings(d).collapse, [], 'an unscanned module is not a zero')
  d.sections.phpCompatibility.status = 'assessed'
  assert.ok(!validate(d).some((e) => /customModules/.test(e)))
  d.sections.customModules.rows[0].phpFindings = 5
  assert.ok(validate(d).some((e) => /phpFindings is 5 but the PHP rows for Acme_A give 2/.test(e)))
  d.sections.customModules.rows[0].phpFindings = 2
  d.sections.customModules.rows[0].comment = 'No issues found'
  assert.ok(validate(d).some((e) => /comment says there are no findings/.test(e)))
})

test('a custom-module comment must not name a zero finding count', () => {
  const d = moduleDoc()
  const row = d.sections.customModules.rows[0]
  row.comment = '0 UCT critical finding(s), 2 PHP 8.5 finding(s)'
  assert.ok(validate(d).some((e) => /names a zero finding count/.test(e)))
  d.sections.customModules.rows[1].comment = '0 UCT critical finding(s), 0 PHP 8.5 finding(s); both scans completed'
  row.comment = '2 PHP 8.5 findings (parameter.implicitlyNullable), mechanical fixes'
  assert.ok(validate(d).some((e) => /rows\[1\]\.comment names a zero finding count/.test(e)))
  d.sections.customModules.rows[1].comment = 'No issues found'
  assert.ok(!validate(d).some((e) => /zero finding count/.test(e)))
  row.comment = '10 PHP 8.5 findings, 20 UCT findings'
  assert.ok(!validate(d).some((e) => /zero finding count/.test(e)))
})

test('a High or Medium module with no findings needs a rating basis', () => {
  const d = moduleDoc()
  Object.assign(d.sections.customModules.rows[1], { complexity: 'High', comment: 'Checkout logic' })
  assert.ok(validate(d).some((e) => /Acme_B|rows\[1\] is rated High but has no UCT or PHP findings/.test(e)))
  d.sections.customModules.rows[1].ratingBasis = 'Overrides checkout totals; business logic needs review'
  assert.ok(!validate(d).some((e) => /rated High but has no/.test(e)))
})

test('code-compatibility coverage separates reviewed modules from unreviewed dependencies', () => {
  const d = moduleDoc()
  const cov = moduleCoverage(d)
  assert.deepEqual(cov.reviewedModules, ['Acme_A', 'Acme_B'])
  assert.deepEqual(cov.unreviewedDependencies.map((x) => [x.module, x.dependedOnBy]), [['Vendor_Ext', ['Acme_A']]])
  d.sections.phpCompatibility.coverage = { reviewedModules: ['Acme_B'], unreviewedDependencies: [{ module: 'Acme_B', reason: '' }] }
  const errors = validate(d).join('\n')
  assert.match(errors, /missing Acme_A/)
  assert.match(errors, /needs a module and the reason/)
  assert.match(errors, /Acme_A is neither reviewed nor listed/)
  d.sections.phpCompatibility.coverage = cov
  assert.ok(!validate(d).some((e) => /coverage/.test(e)))
})

test('patchEvidence reports package versions, custom hotfixes, obsolete flags and verification steps without listing core patches in packages', () => {
  const root = mkdtempSync(join(tmpdir(), 'pt-pkg-'))
  mkdirSync(join(root, 'vendor/magento/quality-patches'), { recursive: true })
  mkdirSync(join(root, 'm2-hotfixes'))
  writeFileSync(join(root, 'composer.lock'), JSON.stringify({ packages: [{ name: 'magento/magento-cloud-patches', version: '1.0.5' }, { name: 'magento/quality-patches', version: '1.1.50' }] }))
  writeFileSync(join(root, '.magento.env.yaml'), 'stage:\n  build:\n    QUALITY_PATCHES:\n      - ACSD-1\n')
  writeFileSync(join(root, 'vendor/magento/quality-patches/support-patches.json'), JSON.stringify({
    'ACSD-1': { title: 'Old fix', packages: { 'magento/magento2-base': { '>=2.4.0 <2.4.6': { file: 'x' } } } },
    'ACSD-9': { title: 'Old hotfix', packages: { 'magento/magento2-base': { '>=2.4.0 <2.4.6': { file: 'x' } } } }
  }))
  writeFileSync(join(root, 'm2-hotfixes/ACSD-9-fix.patch'), '--- a/vendor/magento/module-x/A.php\n+++ b/vendor/magento/module-x/A.php\n')
  writeFileSync(join(root, 'm2-hotfixes/CUSTOM-X.patch'), '--- a/vendor/acme/mod/A.php\n+++ b/vendor/acme/mod/A.php\n')
  const resolution = normalizeTargetEvidence({ data: { packages: [{ name: 'magento/magento-cloud-patches', status: 'RESOLVED', version: '1.0.9' }, { name: 'magento/quality-patches', status: 'RESOLVED', version: '1.1.87' }] } })
  const r = patchEvidence(root, { target: '2.4.9', targetEvidence: resolution })
  assert.deepEqual(r.packages.map((p) => [p.package, p.current, p.target]), [
    ['magento/magento-cloud-patches', '1.0.5', '1.0.9'], ['magento/quality-patches', '1.1.50', '1.1.87']],
  'the status written by composer_probe.py (uppercase RESOLVED) is read')
  const unresolved = patchEvidence(root, { target: '2.4.9' })
  assert.match(unresolved.packages[1].note, /Target version not resolved/)
  assert.deepEqual(r.customHotfixes.map((h) => h.patch).sort(), ['ACSD-9-fix.patch', 'CUSTOM-X.patch'])
  assert.deepEqual(r.obsolete.map((o) => [o.patch, o.flag]), [['ACSD-9-fix.patch', 'REMOVE']])
  assert.ok(r.verification.some((v) => /magento-patches status/.test(v.command)))
  assert.ok(r.rows.filter((x) => x.type === 'adobe-quality').every((x) => x.delivery === 'package'))
})

test('a resolved package that was never analysed must carry a recorded reason before the report is validated', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tp-skip-'))
  try {
    writeFileSync(join(dir, 'composer.json'), JSON.stringify({ require: { 'a/skipped': '*', 'a/explained': '*' } }))
    writeFileSync(join(dir, 'composer.lock'), JSON.stringify({ packages: ['a/skipped', 'a/explained'].map((name) => ({ name, version: '1.0.0' })) }))
    const targetEvidence = normalizeTargetEvidence({
      data: { packages: [{ name: 'a/skipped', status: 'RESOLVED', version: '1.1.0' }, { name: 'a/explained', status: 'RESOLVED', version: '1.1.0' }] },
      uct: { 'a/explained': { status: 'NOT_RUN', reason: 'fetch failed: repository credentials unavailable' } },
      php: { 'a/explained': { status: 'NOT_RUN', reason: 'PHP analysis needs the fetched source' } } })
    const rows = Object.fromEntries(thirdPartyEvidence(dir, { targetEvidence }).rows.map((r) => [r.package, r]))
    assert.equal(rows['a/skipped'].analysisUnexplained, true)
    assert.equal(rows['a/explained'].analysisUnexplained, undefined)
    assert.match(rows['a/explained'].notAssessedReason, /repository credentials unavailable/)
    const data = (row) => ({ sections: { thirdParty: { rows: [row] } } })
    assert.ok(validate(data(rows['a/skipped']), { requireSummary: true }).some((e) => /never downloaded and analysed/.test(e)))
    assert.ok(!validate(data(rows['a/explained']), { requireSummary: true }).some((e) => /never downloaded and analysed/.test(e)))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('uctCount tallies a raw UCT report by level', () => {
  assert.deepEqual(uctCount({ issues: [{ level: 'CRITICAL' }, { level: 'CRITICAL' }, { level: 'WARNING' }, { level: 'ERROR' }], stats: {} }),
    { critical: 2, error: 1, warning: 1, total: 4, note: uctCount({ issues: [] }).note })
  assert.equal(uctCount({ errors: [1, 2], warnings: [3] }).total, 3)
  assert.throws(() => uctCount([]), /not a UCT report/)
})

test('a new assessment report makes the task list stale and status offers the re-assess command', () => {
  const root = mkdtempSync(join(tmpdir(), 'tasks-current-'))
  try {
    const ctx = join(root, '.github/context')
    mkdirSync(ctx, { recursive: true })
    assert.deepEqual(tasksCurrent(ctx), { exists: false, current: false })
    writeFileSync(join(ctx, 'upgrade-tasks.json'), JSON.stringify({ assessmentReport: '.github/reports/upgrade-assessment-2026-12-15-v1.html', tasks: [] }))
    writeFileSync(join(ctx, 'upgrade-assessment.json'), JSON.stringify({ report: { version: 1, file: '.github/reports/upgrade-assessment-2026-12-15-v1.html' } }))
    assert.equal(tasksCurrent(ctx).current, true)
    writeFileSync(join(ctx, 'upgrade-assessment.json'), JSON.stringify({ report: { version: 2, file: '.github/reports/upgrade-assessment-2026-12-15-v2.html' } }))
    assert.deepEqual(tasksCurrent(ctx), { exists: true, current: false })
    writeFileSync(join(ctx, 'upgrade-tasks.json'), JSON.stringify({ tasks: [] }))
    assert.equal(tasksCurrent(ctx).current, false, 'a list without the marker is stale once reports are versioned')

    writeFileSync(join(ctx, '.commerce-upgrade-version'), '1.0.15')
    writeFileSync(join(ctx, 'upgrade-state.md'), 'fromVersion: 2.4.0-p1\ntoVersion: 2.4.9-p1\nresolvedTarget: 2.4.9-p1\nphase: planned\n')
    const result = nextSteps(root, { agent: 'github-copilot' })
    assert.equal(result.reassess, '/upgrade-hop 2.4.9-p1')
    assert.equal(result.steps.find((s) => s.id === 'plan').status === 'done', false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
