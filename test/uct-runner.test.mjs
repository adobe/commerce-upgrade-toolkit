// Copyright 2026 Adobe. All rights reserved.
// Licensed under the Apache License, Version 2.0.
// https://www.apache.org/licenses/LICENSE-2.0
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, chmodSync, rmSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const OUT = '.github/context/.uct-capture-' + 'a'.repeat(32) + '/report.json';

function fixture(run) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'uct-runner-')));
  try {
    const project = join(dir, 'project'), uct = join(dir, 'uct'), bin = join(dir, 'bin');
    for (const path of [join(project, '.github/context'), join(uct, 'bin'), bin]) mkdirSync(path, { recursive: true });
    writeFileSync(join(uct, 'bin/uct'), '');
    writeFileSync(join(bin, 'docker'), `#!/bin/sh\nprintf '%s\\n' "$@" > "${dir}/argv.txt"\nenv > "${dir}/env.txt"\n`);
    chmodSync(join(bin, 'docker'), 0o755);
    const call = (args, env = {}) => {
      const result = spawnSync('python3', ['-B', join(root, '.claude/scripts/uct_runner.py'),
        '--project-root', project, ...args], { cwd: project, encoding: 'utf8', timeout: 20000,
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, COMPOSER_AUTH: 'secret', ...env } });
      let argv = null;
      try { argv = readFileSync(join(dir, 'argv.txt'), 'utf8').trim().split('\n'); } catch { /* not launched */ }
      return { result, argv };
    };
    run({ dir, project, uct, call });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('runner builds a hardened docker argv with a read-only project and writable context only', () => fixture(({ project, uct, call, dir }) => {
  const { result, argv } = call(['--image', 'commerce-upgrade-uct-runner:php8.4', '--uct-path', uct, '--',
    'upgrade:check', '.', '--current-version=2.4.4-p9', '--coming-version=2.4.9',
    '--ignore-current-version-compatibility-issues', `--json-output-path=${OUT}`,
    '--min-issue-level=warning', '--no-interaction']);
  assert.equal(result.status, 0, result.stderr);
  const text = argv.join(' ');
  for (const flag of ['--network none', '--cap-drop ALL', 'no-new-privileges', '--read-only']) assert.ok(text.includes(flag), flag);
  assert.ok(argv.includes(`${project}:${project}:ro`), 'project is mounted read-only at its host path');
  assert.equal(argv[argv.indexOf('-w') + 1], project);
  assert.ok(argv.includes(`${uct}:/uct:ro`));
  assert.ok(argv.includes(`${project}/.github/context:${project}/.github/context`));
  assert.equal(argv.filter(arg => arg.startsWith(`${project}`) && arg.includes(':')).length, 2,
    'only the read-only project and the context directory are mounted from the project');
  assert.ok(!text.includes(':/app'), 'no /app remapping');
  assert.doesNotMatch(text, /\.composer|\.ssh|auth\.json|COMPOSER_AUTH/);
  assert.ok(!readFileSync(join(dir, 'env.txt'), 'utf8').includes('COMPOSER_AUTH'), 'credential env not forwarded');
  assert.equal(argv[argv.indexOf('commerce-upgrade-uct-runner:php8.4') + 1], 'php');
}));

test('runner defaults the image and finds UCT only under <project>/var/commerce-upgrade/uct-standalone', () => fixture(({ dir, project, call }) => {
  const home = join(dir, 'home');
  const legacy = join(home, '.claude/tools/uct-standalone', 'project');
  mkdirSync(join(legacy, 'bin'), { recursive: true });
  writeFileSync(join(legacy, 'bin/uct'), '');
  const ignored = call(['--', '--version'], { HOME: home });
  assert.equal(ignored.result.status, 1, 'home-directory installs are not used');
  assert.match(ignored.result.stderr, /existing absolute non-symlink directory/);
  const local = join(project, 'var/commerce-upgrade/uct-standalone');
  mkdirSync(join(local, 'bin'), { recursive: true });
  writeFileSync(join(local, 'bin/uct'), '');
  const found = call(['--', '--version'], { HOME: home });
  assert.equal(found.result.status, 0, found.result.stderr);
  assert.ok(found.argv.includes(`${local}:/uct:ro`));
  assert.ok(found.argv.includes('commerce-upgrade-uct-runner:php8.4'));
}));

test('runner version probe mounts no writable context', () => fixture(({ project, uct, call }) => {
  const { result, argv } = call(['--image', 'commerce-upgrade-uct-runner:php8.4', '--uct-path', uct, '--', '--version']);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!argv.some(arg => arg === `${project}/.github/context:${project}/.github/context`));
}));

test('runner rejects unsafe images, paths and UCT arguments before launching docker', () => fixture(({ project, uct, call, dir }) => {
  symlinkSync(uct, join(dir, 'link'));
  mkdirSync(join(dir, '.composer/uct/bin'), { recursive: true });
  writeFileSync(join(dir, '.composer/uct/bin/uct'), '');
  const base = ['--image', 'commerce-upgrade-uct-runner:php8.4', '--uct-path', uct, '--'];
  const cases = [
    [['--image', 'img --privileged', '--uct-path', uct, '--', '--version'], /image name/],
    [['--image', 'commerce-upgrade-uct-runner:php8.4', '--uct-path', join(dir, 'link'), '--', '--version'], /symbolic|non-symlink/],
    [['--image', 'commerce-upgrade-uct-runner:php8.4', '--uct-path', join(dir, '.composer/uct'), '--', '--version'], /credential/],
    [['--image', 'commerce-upgrade-uct-runner:php8.4', '--uct-path', 'relative', '--', '--version'], /absolute/],
    [[...base, 'upgrade:check', '/etc'], /project root/],
    [[...base, 'upgrade:check', '.', '--coming-version=2.4.9; rm'], /digits/],
    [[...base, 'upgrade:check', '.', '--json-output-path=/tmp/x.json'], /private report path/],
    [[...base, 'upgrade:check', '.', '--html-output-path=x'], /HTML/],
    [[...base, 'upgrade:check', '.', '--output', 'x'], /unsupported/],
    [[...base, 'refactor', '.'], /only --version/],
    [[...base, 'sh', '-c', 'id'], /only --version/],
  ];
  for (const [args, pattern] of cases) {
    const { result, argv } = call(args);
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.stderr, pattern);
    assert.equal(argv, null, 'docker must not launch');
  }
}));

function imageFixture(run) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'uct-runner-image-')));
  try {
    const project = join(dir, 'project'), bin = join(dir, 'bin');
    mkdirSync(join(project, 'var/commerce-upgrade/uct-standalone/bin'), { recursive: true });
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(project, 'var/commerce-upgrade/uct-standalone/bin/uct'), '');
    // Distinguishes the read-only queries (`inspect`, `image inspect`) from `run`, and logs every call.
    writeFileSync(join(bin, 'docker'), `#!/bin/sh
printf '%s\\n' "$*" >> "${dir}/calls.log"
if [ "$1" = run ]; then printf '%s\\n' "$@" > "${dir}/run.txt"; exit 0; fi
if [ "$1" = inspect ]; then [ -f "${dir}/no-container" ] && exit 1; printf 'markshust/magento-php:8.4-fpm-3\\n'; exit 0; fi
if [ "$1" = image ]; then [ -f "${dir}/no-image" ] && exit 1; printf 'sha256:abc\\n'; exit 0; fi
exit 0
`);
    chmodSync(join(bin, 'docker'), 0o755);
    const call = (args) => {
      const result = spawnSync('python3', ['-B', join(root, '.claude/scripts/uct_runner.py'), '--project-root', project, ...args],
        { cwd: project, encoding: 'utf8', timeout: 20000, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
      const read = (name) => { try { return readFileSync(join(dir, name), 'utf8').trim().split('\n'); } catch { return []; } };
      return { result, run: read('run.txt'), calls: read('calls.log') };
    };
    run({ dir, call });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('--from-container runs UCT in the image of an existing container', () => imageFixture(({ call }) => {
  const { result, run, calls } = call(['--from-container', 'nsw-phpfpm-1', '--', '--version']);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(calls.slice(0, 2), ['inspect --format {{.Config.Image}} nsw-phpfpm-1', 'image inspect --format {{.Id}} markshust/magento-php:8.4-fpm-3']);
  assert.ok(run.includes('markshust/magento-php:8.4-fpm-3'));
  assert.ok(run.includes('--network') && run.includes('none'), 'the hardened argv is unchanged');
}));

test('a failing --from-container run explains the sudo/no-new-privileges limitation', () => imageFixture(({ dir, call }) => {
  writeFileSync(join(dir, 'bin/docker'), readFileSync(join(dir, 'bin/docker'), 'utf8').replace('exit 0; fi\nif [ "$1" = inspect ]', 'exit 3; fi\nif [ "$1" = inspect ]'));
  const { result } = call(['--from-container', 'nsw-phpfpm-1', '--', '--version']);
  assert.equal(result.status, 3);
  assert.match(result.stderr, /sudo.*no-new-privileges.*dedicated image/s);
  const image = call(['--image', 'markshust/magento-php:8.4-fpm-3', '--', '--version']);
  assert.equal(image.result.status, 3);
  assert.doesNotMatch(image.result.stderr, /sudo/, 'the hint is only for --from-container');
}));

test('a missing image is refused with guidance and docker run is never launched', () => imageFixture(({ dir, call }) => {
  writeFileSync(join(dir, 'no-image'), '');
  for (const args of [['--', '--version'], ['--image', 'registry.example/other:1', '--', '--version']]) {
    const { result, run } = call(args);
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.stderr, /not available locally.*--from-container/s);
    assert.deepEqual(run, [], 'no implicit pull of an arbitrary image');
  }
}));

test('--from-container rejects unknown containers, unsafe names and a combination with --image', () => imageFixture(({ dir, call }) => {
  writeFileSync(join(dir, 'no-container'), '');
  const unknown = call(['--from-container', 'missing', '--', '--version']);
  assert.equal(unknown.result.status, 1);
  assert.match(unknown.result.stderr, /container 'missing' was not found/);
  rmSync(join(dir, 'no-container'));
  const unsafe = call(['--from-container', 'a;rm -rf /', '--', '--version']);
  assert.match(unsafe.result.stderr, /container name is not permitted/);
  assert.ok(!unsafe.calls.some((c) => c.includes('rm -rf')), 'an unsafe name never reaches docker');
  const both = call(['--from-container', 'nsw-phpfpm-1', '--image', 'x/y:1', '--', '--version']);
  assert.match(both.result.stderr, /either --image or --from-container/);
  assert.deepEqual(both.run, []);
}));

test('runner is mirrored exactly for both agent flavours', () => {
  assert.equal(readFileSync(join(root, '.claude/scripts/uct_runner.py'), 'utf8'),
    readFileSync(join(root, '.github/scripts/uct_runner.py'), 'utf8'));
});

test('runner scans a fetched package directory and refuses any other target', () => fixture(({ project, uct, call }) => {
  const target = 'var/commerce-upgrade/tools/resolve/src/amasty/base';
  const base = ['--image', 'commerce-upgrade-uct-runner:php8.4', '--uct-path', uct, '--'];
  const ok = call([...base, 'upgrade:check', target, '--coming-version=2.4.9', `--json-output-path=${OUT}`]);
  assert.equal(ok.result.status, 0, ok.result.stderr);
  assert.equal(ok.argv[ok.argv.indexOf('/uct/bin/uct') + 2], target);
  for (const bad of ['var/commerce-upgrade/tools/resolve/src/../../../../etc', 'app/code/Vendor/Module', 'var/commerce-upgrade/tools/resolve/src/amasty']) {
    const rejected = call([...base, 'upgrade:check', bad]);
    assert.equal(rejected.result.status, 1, bad);
    assert.match(rejected.result.stderr, /project root/);
  }
}));

test('runner runs PHPStan in its own image with only the tool directory writable', () => fixture(({ project, call }) => {
  const tool = join(project, 'var/commerce-upgrade/tools/phpstan');
  const missing = call(['--image', 'commerce-upgrade-uct-runner:php8.4', '--', 'phpstan', 'current']);
  assert.equal(missing.result.status, 1);
  assert.match(missing.result.stderr, /PHPStan is not installed/);
  mkdirSync(join(tool, 'vendor/bin'), { recursive: true });
  writeFileSync(join(tool, 'vendor/bin/phpstan'), '');
  const { result, argv } = call(['--image', 'commerce-upgrade-uct-runner:php8.4', '--', 'phpstan', 'current']);
  assert.equal(result.status, 0, result.stderr);
  const text = argv.join(' ');
  assert.ok(argv.includes(`${project}:${project}:ro`));
  assert.ok(argv.includes(`${tool}:${tool}`));
  assert.ok(text.includes('--network none'));
  assert.ok(argv.includes('--error-format=json'));
  assert.ok(argv.includes('var/commerce-upgrade/tools/phpstan/phpstan-current.neon'));
  assert.equal(readFileSync(join(tool, 'phpstan-current.json'), 'utf8').length >= 0, true, 'stdout goes to the tool directory');
  const baseline = call(['--image', 'commerce-upgrade-uct-runner:php8.4', '--', 'phpstan', 'baseline']);
  assert.ok(baseline.argv.includes('--generate-baseline=var/commerce-upgrade/tools/phpstan/phpstan-baseline.neon'));
  const bad = call(['--image', 'commerce-upgrade-uct-runner:php8.4', '--', 'phpstan', 'analyse']);
  assert.equal(bad.result.status, 1);
}));

test('runner runs PHPStan on a fetched package directory only', () => fixture(({ project, call }) => {
  const tool = join(project, 'var/commerce-upgrade/tools/phpstan');
  mkdirSync(join(tool, 'vendor/bin'), { recursive: true });
  writeFileSync(join(tool, 'vendor/bin/phpstan'), '');
  const pkg = 'var/commerce-upgrade/tools/resolve/src/acme/module';
  const { result, argv } = call(['--image', 'commerce-upgrade-uct-runner:php8.4', '--', 'phpstan', 'package-target', pkg]);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(argv.includes(pkg));
  assert.ok(argv.includes('var/commerce-upgrade/tools/phpstan/phpstan-package.neon'));
  assert.ok(!argv.includes('app/code'));
  for (const bad of ['../etc', 'app/code', '/tmp/x']) {
    assert.equal(call(['--image', 'commerce-upgrade-uct-runner:php8.4', '--', 'phpstan', 'package-current', bad]).result.status, 1, bad);
  }
}));
