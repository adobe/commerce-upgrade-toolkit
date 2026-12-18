#!/usr/bin/env python3
# Copyright 2026 Adobe. All rights reserved.
# Licensed under the Apache License, Version 2.0.
# https://www.apache.org/licenses/LICENSE-2.0
# SPDX-License-Identifier: Apache-2.0
"""Run a standalone UCT inside a separate, locked-down container (for projects on older PHP).

UCT can need a newer PHP than the project's own container has (`assess_tools.mjs uct-platform` reports the floor). UCT analyses source
statically, so it can run elsewhere: this helper builds a fixed `docker run` argv, with no
network, no credential mounts, the project mounted read-only at its own host path (so UCT's
reported file names are host paths the normalizer accepts, with no path remapping) and only the
capture context directory writable, then executes it. Use it as the command argv for `capture_uct.py`.
"""
import argparse
import os
import re
import subprocess
import sys

sys.dont_write_bytecode = True

IMAGE = re.compile(r"^[a-z0-9][a-z0-9._/-]{0,100}(?::[A-Za-z0-9._-]{1,64})?(?:@sha256:[0-9a-f]{64})?$")
CONTEXTS = (".claude/context", ".github/context")
CREDENTIAL_PARTS = {".composer", ".ssh", ".aws", ".config", ".gnupg", ".docker", ".kube", ".npmrc"}
ALLOWED_FLAGS = {"--current-version", "--coming-version", "--json-output-path", "--html-output-path",
                 "--min-issue-level"}
ALLOWED_SWITCHES = {"--ignore-current-version-compatibility-issues", "-i", "--no-interaction", "-n"}
VERSION = re.compile(r"^\d+\.\d+\.\d+(?:-p\d+)?$")
LEVELS = {"warning", "error", "critical"}
OUTPUT = re.compile(r"^(?:\.claude|\.github)/context/\.uct-capture-[0-9a-f]{32}/report\.json$")
PACKAGE_TARGET = re.compile(r"^var/commerce-upgrade/tools/resolve/src/[a-z0-9][a-z0-9._-]{0,99}/[a-z0-9][a-z0-9._-]{0,99}$")
PHPSTAN_DIR = "var/commerce-upgrade/tools/phpstan"
PHPSTAN_STEPS = ("baseline", "current", "target")
PHPSTAN_PACKAGE_STEPS = ("package-current", "package-target")
DEFAULT_IMAGE = "commerce-upgrade-uct-runner:php8.4"
CONTAINER = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")
ENV_ALLOW = ("PATH", "HOME", "LANG", "LC_ALL", "DOCKER_HOST", "DOCKER_CONTEXT")


def reject(message):
    raise ValueError(message)


def docker_query(argv, environment):
    """One short read-only docker command; returns (exit code, trimmed stdout)."""
    try:
        done = subprocess.run(argv, env=environment, stdin=subprocess.DEVNULL, capture_output=True,
                              timeout=30, check=False)
    except (OSError, subprocess.TimeoutExpired):
        reject("docker is not available")
    return done.returncode, done.stdout.decode("utf-8", "replace").strip()


def resolve_image(args, environment):
    """The runner image: --from-container's image, --image, or the default; it must exist locally so
    `docker run` can never pull an arbitrary image."""
    if args.image and args.from_container:
        reject("use either --image or --from-container, not both")
    if args.from_container:
        if not CONTAINER.match(args.from_container):
            reject("container name is not permitted")
        code, image = docker_query(["docker", "inspect", "--format", "{{.Config.Image}}", args.from_container],
                                   environment)
        if code != 0 or not image:
            reject("container '%s' was not found; check `docker ps`" % args.from_container)
    else:
        image = args.image or DEFAULT_IMAGE
    if not IMAGE.match(image):
        reject("image name is not permitted")
    code, _ = docker_query(["docker", "image", "inspect", "--format", "{{.Id}}", image], environment)
    if code != 0:
        reject("image '%s' is not available locally. Build it (uct-install Step 3b), or pass "
               "--from-container <php container> or --image <local image with the required PHP and Node>" % image)
    return image


def clean_directory(value, label):
    if not value or not os.path.isabs(value) or os.path.islink(value) or not os.path.isdir(value):
        reject(label + " must be an existing absolute non-symlink directory")
    if re.search(r"[:,\s]", value):
        reject(label + " must not contain ':', ',' or whitespace (Docker mount syntax)")
    real = os.path.realpath(value)
    if real != os.path.abspath(value):
        reject(label + " must not contain symbolic links")
    if CREDENTIAL_PARTS.intersection(real.split(os.sep)):
        reject(label + " must not be inside a credential directory")
    return real


def phpstan_step(rest):
    """`phpstan baseline|current|target` or `phpstan package-current|package-target <fetched package dir>`:
    the runner builds the whole PHPStan command itself."""
    if rest[:1] != ["phpstan"]:
        return None
    if len(rest) == 2 and rest[1] in PHPSTAN_STEPS:
        return rest[1], None
    if len(rest) == 3 and rest[1] in PHPSTAN_PACKAGE_STEPS and PACKAGE_TARGET.match(rest[2]):
        return rest[1], rest[2]
    reject("phpstan accepts one step (" + ", ".join(PHPSTAN_STEPS) + ") or package-current/package-target "
           "with a fetched package directory under var/commerce-upgrade/tools/resolve/src/<vendor>/<name>")


def phpstan_command(step, package):
    tool = PHPSTAN_DIR
    config = tool + ("/phpstan.neon" if step == "target" else
                     "/phpstan-package.neon" if step == "package-target" else "/phpstan-current.neon")
    command = ["php", "-d", "memory_limit=-1", tool + "/vendor/bin/phpstan", "analyse", "-c", config,
               "--autoload-file=vendor/autoload.php", "--no-progress"]
    if step == "baseline":
        command.append("--generate-baseline=" + tool + "/phpstan-baseline.neon")
    else:
        command.append("--error-format=json")
    return command + ([package] if package else ["app/code", "app/design"])


def phpstan_output(tool, step, package):
    if step == "baseline":
        return None
    if not package:
        return os.path.join(tool, "phpstan-%s.json" % step)
    return os.path.join(tool, "phpstan-pkg-%s-%s.json" % (package.rsplit("src/", 1)[1].replace("/", "__"), step[len("package-"):]))


def scan_args(rest):
    """Accept only a fixed UCT command shape; anything else is rejected before launch."""
    if rest == ["--version"]:
        return rest, False
    if rest[:2] == ["help", "upgrade:check"] and len(rest) == 2:
        return rest, False
    if not rest or rest[0] != "upgrade:check":
        reject("only --version, help upgrade:check and upgrade:check are permitted")
    target = rest[1] if len(rest) > 1 else None
    if target != "." and not (target and PACKAGE_TARGET.match(target)):
        reject("scan target must be the project root '.' or a fetched package directory "
               "under var/commerce-upgrade/tools/resolve/src/<vendor>/<name>")
    result, wrote = ["upgrade:check", target], False
    index = 2
    while index < len(rest):
        arg = rest[index]
        name, sep, value = arg.partition("=")
        if arg in ALLOWED_SWITCHES:
            result.append(arg)
        elif name in ALLOWED_FLAGS and sep:
            if name in ("--current-version", "--coming-version") and not VERSION.match(value):
                reject(name + " must be digits.digits.digits[-pN]")
            elif name == "--min-issue-level" and value not in LEVELS:
                reject("--min-issue-level must be warning, error or critical")
            elif name == "--json-output-path":
                if not OUTPUT.match(value):
                    reject("--json-output-path must be the capture helper's private report path")
                wrote = True
            elif name == "--html-output-path":
                reject("HTML output is not supported through the runner")
            result.append(arg)
        else:
            reject("unsupported UCT argument: " + name)
        index += 1
    return result, wrote


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", help="local image with the required PHP and Node "
                        "(default: " + DEFAULT_IMAGE + ")")
    parser.add_argument("--from-container", metavar="NAME",
                        help="use the image of this running container, for example your PHP container "
                        "(it must provide the required PHP and Node); instead of --image")
    parser.add_argument("--uct-path", help="host directory of the standalone UCT "
                        "(default: <project root>/var/commerce-upgrade/uct-standalone)")
    parser.add_argument("--project-root", default=".")
    parser.add_argument("--context-dir", choices=CONTEXTS, default=".github/context")
    parser.add_argument("--memory", default="6g")
    parser.add_argument("--timeout-seconds", type=int, default=3600)
    parser.add_argument("uct", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    try:
        environment = {name: os.environ[name] for name in ENV_ALLOW if name in os.environ}
        if args.image is not None and not IMAGE.match(args.image):
            reject("image name is not permitted")
        if not re.match(r"^[1-9]\d{0,3}[mg]$", args.memory):
            reject("memory must look like 6g")
        root = clean_directory(os.path.abspath(args.project_root), "--project-root")
        default = os.path.join(root, "var", "commerce-upgrade", "uct-standalone")
        # Check the credential-directory rule on the path as given, before resolving defaults.
        rest = args.uct[1:] if args.uct[:1] == ["--"] else args.uct
        parsed = phpstan_step(rest)
        base = ["docker", "run", "--rm", "--network", "none", "--cap-drop", "ALL",
                "--security-opt", "no-new-privileges", "--read-only", "--tmpfs", "/tmp",
                "--memory", args.memory, "--user", "%d:%d" % (os.getuid(), os.getgid()),
                "-e", "HOME=/tmp"]
        stdout_path = None
        if parsed:
            step, package = parsed
            # PHPStan runs here, in the newer PHP image, so it can parse and emulate target-PHP code that the
            # project's own (older) PHP cannot. Only its own tool directory is writable.
            if not os.path.isdir(os.path.join(root, PHPSTAN_DIR)):
                reject("PHPStan is not installed under " + PHPSTAN_DIR + "; write its configs and run the install step first")
            tool = clean_directory(os.path.join(root, PHPSTAN_DIR), "PHPStan tool directory")
            if not os.path.isfile(os.path.join(tool, "vendor", "bin", "phpstan")):
                reject("PHPStan is not installed under " + PHPSTAN_DIR + "; run the install step first")
            image = resolve_image(args, environment)
            command = base + ["-v", root + ":" + root + ":ro", "-v", tool + ":" + tool, "-w", root, image] + phpstan_command(step, package)
            stdout_path = phpstan_output(tool, step, package)
            if stdout_path:
                if os.path.islink(stdout_path):
                    reject("PHPStan output path must not be a symbolic link")
        else:
            uct = clean_directory(args.uct_path or os.path.join(root, "var", "commerce-upgrade", "uct-standalone"), "--uct-path")
            if not os.path.isfile(os.path.join(uct, "bin", "uct")):
                reject("--uct-path does not contain bin/uct")
            uct_args, writes = scan_args(rest)
            context = clean_directory(os.path.join(root, args.context_dir), "context directory") if writes else None
            image = resolve_image(args, environment)
            command = base + ["-v", uct + ":/uct:ro", "-v", root + ":" + root + ":ro"]
            if context:
                command += ["-v", context + ":" + context]
            # UCT writes an HTML report under its own var/ even when none is requested.
            command += ["--tmpfs", "/uct/var:rw,mode=1777", "-w", root, image,
                        "php", "-d", "memory_limit=-1", "/uct/bin/uct"] + uct_args
        timeout = max(1, min(args.timeout_seconds, 14400))
    except ValueError as error:
        print("UCT runner rejected: " + str(error), file=sys.stderr)
        return 1
    try:
        if stdout_path:
            with open(stdout_path, "wb") as output:
                code = subprocess.run(command, env=environment, stdin=subprocess.DEVNULL, stdout=output,
                                      timeout=timeout, check=False).returncode
        else:
            code = subprocess.run(command, env=environment, stdin=subprocess.DEVNULL, timeout=timeout,
                                  check=False).returncode
        if code != 0 and args.from_container:
            print("UCT runner hint: an application container's image often starts through an entrypoint "
                  "that uses sudo, which this runner's no-new-privileges setting blocks. If the failure "
                  "mentions sudo or the entrypoint, use a dedicated image with the required PHP and Node "
                  "(--image, uct-install Step 3b) instead of --from-container.", file=sys.stderr)
        return code
    except subprocess.TimeoutExpired:
        print("UCT runner timed out", file=sys.stderr)
        return 124
    except OSError:
        print("UCT runner could not launch docker", file=sys.stderr)
        return 127


if __name__ == "__main__":
    from tool_audit import logged_main
    sys.exit(logged_main("uct_runner", main))
