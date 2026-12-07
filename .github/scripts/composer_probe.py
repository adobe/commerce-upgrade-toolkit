#!/usr/bin/env python3
# Copyright 2026 Adobe. All rights reserved.
# Licensed under the Apache License, Version 2.0.
# https://www.apache.org/licenses/LICENSE-2.0
# SPDX-License-Identifier: Apache-2.0
"""Run one read-only Composer metadata query inside the approved dev container.

Two further ops, `resolve` and `fetch`, work only in the scratch directory
`var/commerce-upgrade/tools/resolve` and never touch the project's composer.json, composer.lock or vendor/:
`resolve` writes a generated composer.json (target Commerce product, the project's third-party
requirements and `config.platform.php` set to the target PHP) and runs a lock-only
`composer update --no-install`; `fetch` runs `composer archive` for one resolved package and
extracts the tarball with strict member validation. Nothing fetched is ever executed. They are
outside the routine scope and need a separate exact-action approval.

The container's ambient Composer credentials (for example the Warden ~/.composer mount that
holds repo.magento.com and vendor license keys) authenticate the query implicitly. This helper
never reads, lists, forwards or prints any credential: it builds a fixed Composer argv from
validated tokens, runs it with a filtered host environment, and returns only whitelisted,
escaped metadata fields. Raw Composer output and stderr are never returned.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
import tarfile

sys.dont_write_bytecode = True
from normalize_uct import unique_object, reject_constant, escaped

LIMIT = 20_000_000
DEFAULT_TIMEOUT = 300
PACKAGE = re.compile(r"^[a-z0-9_.-]{1,64}/[a-z0-9_.-]{1,64}$")
VERSION = re.compile(r"^[0-9][0-9A-Za-z.+_-]{0,31}$")
PREFIX_TOKEN = re.compile(r"^[A-Za-z0-9_@%+=:,./-]{1,200}$")
DENIED_PREFIX = {"sh", "bash", "zsh", "dash", "ksh", "-c", "-e", "--env", "--env-file", "-u",
                 "--user", "--privileged", "-v", "--volume", "--mount", "composer"}
DENIED_FRAGMENTS = ("composer_auth", "auth.json", ".composer", ".ssh", "ssh-auth", "id_rsa", "id_ed25519")
ENV_ALLOW = ("PATH", "HOME", "LANG", "LC_ALL", "DOCKER_HOST", "DOCKER_CONTEXT")
FIXED = ["--no-interaction", "--no-ansi", "--no-plugins", "--no-scripts"]
CREDENTIAL = re.compile(
    r"://[^/\s:@]+:[^/\s@]+@|-----BEGIN|\b(?:ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{20,}"
    r"|\b[0-9a-f]{32}\b|(?i:bearer\s+[A-Za-z0-9._~+/-]{16,})"
    r"|(?i:\"?(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key)\"?\s*[:=])")
FAILURES = (
    ("authentication", re.compile(r"\b(?:401|403)\b|could not authenticate|authentication required|"
                                   r"invalid credentials|bad credentials|forbidden|unauthori[sz]ed", re.I)),
    ("network", re.compile(r"could not resolve host|timed out|connection (?:refused|reset)|"
                           r"curl error|network is unreachable|ssl", re.I)),
    ("not-found", re.compile(r"could not find (?:package|a matching version)|could not be found|not found|"
                             r"no composer\.json|is not installed", re.I)),
)


# Under var/ because it is the one directory every Docker setup shares between the host and the
# container, including setups where the container's project directory is a volume. The helper writes
# the generated manifest here from the host and Composer reads it inside the container.
SCRATCH = "var/commerce-upgrade/tools/resolve"
EDITIONS = {"community": "magento/product-community-edition", "enterprise": "magento/product-enterprise-edition"}
PHP_VERSION = re.compile(r"^[0-9]{1,2}\.[0-9]{1,2}(?:\.[0-9]{1,2})?$")
CORE_PACKAGE = re.compile(r"^magento/(?:product-|magento-cloud|magento2-base|framework|ece-tools|"
                          r"magento-composer-installer|composer-root-update-plugin|"
                          r"composer-dependency-version-audit-plugin|inventory-composer-installer)")
STABILITY = ("stable", "RC", "beta", "alpha", "dev")
AUTH_FAILED_URL = re.compile(r"https?://([A-Za-z0-9.-]+)[^\s\"']*[\"']?[\s\S]{0,120}?(?:\b(?:401|403)\b|required authentication)", re.I)
AUTH_FAILED_HOST = re.compile(r"(?:authenticate against|credentials for|authentication required for)\s+([A-Za-z0-9.-]+)", re.I)
MAX_REPO_EXCLUSION_ROUNDS = 6
SYNC_ATTEMPTS, SYNC_DELAY = 20, 1.0
RESOLVER_LINE = re.compile(r"^\s*(?:Problem \d+|-\s).{0,300}$")
MAX_RESOLVE_PACKAGES = 150
MAX_ISOLATED_RUNS = 40
MAX_MEMBERS, MAX_MEMBER_BYTES, MAX_TOTAL_BYTES, MAX_MANIFEST = 50_000, 20_000_000, 200_000_000, 4_000_000


class Withheld(ValueError):
    pass


def text(value, limit=200):
    if not isinstance(value, str):
        return None
    value = "".join(ch if ch.isprintable() else " " for ch in value)[:limit]
    if CREDENTIAL.search(value):
        raise Withheld("credential-shaped content")
    return value


def optional_text(value, limit=200):
    try:
        return text(value, limit)
    except Withheld:
        return None


def package_map(value):
    if not isinstance(value, dict):
        return {}
    result = {}
    for key, constraint in list(value.items())[:150]:
        if isinstance(key, str) and isinstance(constraint, str) and re.match(r"^[a-z0-9_.*/-]{1,130}$", key):
            result[key] = text(constraint, 120)
    return result


def abandoned(value):
    return value if isinstance(value, bool) else text(value, 120) if isinstance(value, str) else False


def project(op, data):
    if op == "outdated":
        rows = data.get("installed") if isinstance(data, dict) else None
        if not isinstance(rows, list):
            raise ValueError("unexpected outdated shape")
        return [{"name": text(row.get("name"), 130), "version": text(row.get("version"), 40),
                 "latest": text(row.get("latest"), 40), "latestStatus": text(row.get("latest-status"), 40),
                 "abandoned": abandoned(row.get("abandoned")), "description": optional_text(row.get("description"))}
                for row in rows[:2000] if isinstance(row, dict)]
    if not isinstance(data, dict):
        raise ValueError("unexpected show shape")
    result = {"name": text(data.get("name"), 130), "abandoned": abandoned(data.get("abandoned")),
              "type": text(data.get("type"), 60)}
    if op == "versions":
        versions = data.get("versions")
        result["versions"] = [v for v in (versions if isinstance(versions, list) else [])[:500]
                              if isinstance(v, str) and VERSION.match(v.lstrip("v"))]
    else:
        result.update({"version": text(data.get("versions", [None])[0] if isinstance(data.get("versions"), list)
                                       and data["versions"] else None, 40),
                       "released": text(data.get("released") or data.get("time"), 40),
                       "requires": package_map(data.get("requires")),
                       "conflicts": package_map(data.get("conflicts"))})
    return result


def classify(raw):
    for kind, pattern in FAILURES:
        if pattern.search(raw):
            return kind
    return "failed"


def prefix_argv(tokens):
    if not tokens:
        raise ValueError("missing live-verified container prefix argv")
    for token in tokens:
        lowered = token.lower()
        if (not PREFIX_TOKEN.match(token) or lowered.split("=")[0] in DENIED_PREFIX
                or any(fragment in lowered for fragment in DENIED_FRAGMENTS)):
            raise ValueError("container prefix contains a token that is not permitted")
    # Non-interactive run: a pseudo-TTY request would make docker refuse the DEVNULL stdin.
    return ["-i" if token in ("-it", "-ti") else token for token in tokens if token != "-t"]


def composer_argv(args):
    if args.op == "outdated":
        if args.package or args.version:
            raise ValueError("outdated takes no package or version")
        return ["composer", "outdated", "--direct", "--format=json"] + FIXED
    if not args.package or not PACKAGE.match(args.package):
        raise ValueError("package must be a lowercase vendor/name")
    if args.op == "versions":
        if args.version:
            raise ValueError("versions takes no version")
        return ["composer", "show", "--all", "--format=json", args.package] + FIXED
    if not args.version or not VERSION.match(args.version):
        raise ValueError("release requires a validated version token")
    # --all is required: without it Composer only finds versions that are already installed.
    return ["composer", "show", "--all", "--format=json", args.package, args.version] + FIXED


def read_manifest(root):
    path = os.path.join(root, "composer.json")
    if os.path.islink(path) or not os.path.isfile(path) or os.path.getsize(path) > MAX_MANIFEST:
        raise ValueError("project composer.json is not a regular file within the size limit")
    with open(path, "rb") as handle:
        data = json.loads(handle.read(), object_pairs_hook=unique_object, parse_constant=reject_constant)
    if not isinstance(data, dict):
        raise ValueError("unexpected composer.json shape")
    return data


def third_party_requirements(manifest):
    require = manifest.get("require")
    require = require if isinstance(require, dict) else {}
    names = sorted(name for name in require if isinstance(name, str) and PACKAGE.match(name)
                   and not CORE_PACKAGE.match(name))
    return names[:MAX_RESOLVE_PACKAGES]


def repository_host(url):
    match = re.match(r"^https://([A-Za-z0-9.-]+)", url) if isinstance(url, str) else None
    return match.group(1).lower() if match else None


def manifest_repository_hosts(manifest):
    value = manifest.get("repositories")
    hosts = set()
    for repo in (list(value.values()) if isinstance(value, dict) else value if isinstance(value, list) else []):
        host = repository_host(repo.get("url")) if isinstance(repo, dict) else None
        if host:
            hosts.add(host)
    return hosts


def failed_auth_hosts(stderr, manifest):
    raw = stderr.decode("utf-8", "replace")[:200_000]
    seen = {match.group(1).lower() for match in AUTH_FAILED_URL.finditer(raw)}
    seen |= {match.group(1).lower() for match in AUTH_FAILED_HOST.finditer(raw)}
    return seen & manifest_repository_hosts(manifest)


def safe_repositories(manifest, exclude=frozenset()):
    repos, skipped = [], 0
    value = manifest.get("repositories")
    for repo in (list(value.values()) if isinstance(value, dict) else value if isinstance(value, list) else []):
        url = repo.get("url") if isinstance(repo, dict) else None
        if (isinstance(repo, dict) and repo.get("type") == "composer" and isinstance(url, str)
                and re.match(r"^https://[A-Za-z0-9.-]+(?::[0-9]{1,5})?(?:/[A-Za-z0-9._~/-]*)?$", url)
                and not CREDENTIAL.search(url)):
            if repository_host(url) in exclude:
                continue
            repos.append({"type": "composer", "url": url})
        else:
            skipped += 1
    return repos, skipped


def scratch_dir(root, create=True):
    parts = SCRATCH.split("/")
    path = os.path.join(root, *parts)
    chain = [os.path.join(root, *parts[:count]) for count in range(1, len(parts) + 1)]
    if any(os.path.islink(entry) for entry in chain):
        raise ValueError("scratch path must not be a symlink")
    if create:
        os.makedirs(path, exist_ok=True)
    real_root = os.path.realpath(root)
    if os.path.commonpath([real_root, os.path.realpath(path)]) != real_root:
        raise ValueError("scratch path escapes the project root")
    return path


def write_scratch_manifest(root, manifest, requirements, edition, target_version, target_php, exclude=frozenset()):
    repos, skipped = safe_repositories(manifest, exclude)
    stability = manifest.get("minimum-stability")
    document = {
        "name": "commerce-upgrade/resolve", "description": "Throwaway target-version resolution", "type": "project",
        "require": dict(requirements, **{EDITIONS[edition]: target_version}),
        "repositories": repos,
        "config": {"platform": {"php": target_php}, "allow-plugins": False, "sort-packages": True},
        "minimum-stability": stability if stability in STABILITY else "stable", "prefer-stable": True,
    }
    directory = scratch_dir(root)
    lock = os.path.join(directory, "composer.lock")
    if os.path.lexists(lock):
        os.remove(lock)
    with open(os.path.join(directory, "composer.json"), "w", encoding="utf-8") as handle:
        json.dump(document, handle, indent=2)
    return skipped


COMPOSER_BIN = "composer"


def composer_scratch_argv(verb, extra=()):
    return [COMPOSER_BIN, verb, "--working-dir=" + SCRATCH] + list(extra) + FIXED


def run_composer(prefix, argv, root, environment, timeout):
    return subprocess.run(prefix + argv, cwd=root, env=environment, stdin=subprocess.DEVNULL,
                          capture_output=True, timeout=timeout, check=False)


def resolver_blockers(stderr):
    lines = []
    for line in stderr.decode("utf-8", "replace").splitlines():
        if RESOLVER_LINE.match(line):
            try:
                lines.append(" ".join(text(line, 300).split()))
            except Withheld:
                continue
        if len(lines) >= 12:
            break
    return lines


def diagnostic_lines(stderr):
    lines = []
    for line in stderr.decode("utf-8", "replace").splitlines():
        if line.strip() and not line.lstrip().startswith(("Loading", "Updating dependencies", "Info from")):
            try:
                lines.append(" ".join(text(line, 200).split()))
            except Withheld:
                continue
    return lines[:6]


def read_lock(root, requested):
    path = os.path.join(scratch_dir(root, create=False), "composer.lock")
    for _ in range(SYNC_ATTEMPTS * 2):
        if os.path.isfile(path) and os.path.getsize(path) > 0:
            break
        time.sleep(SYNC_DELAY)
    if os.path.islink(path) or not os.path.isfile(path) or os.path.getsize(path) > 60_000_000:
        raise ValueError("resolved lock is missing")
    with open(path, "rb") as handle:
        lock = json.loads(handle.read(), object_pairs_hook=unique_object, parse_constant=reject_constant)
    found = {}
    for entry in lock.get("packages", []) if isinstance(lock, dict) else []:
        if isinstance(entry, dict) and entry.get("name") in requested:
            found[entry["name"]] = {
                "name": text(entry.get("name"), 130), "version": text(entry.get("version"), 40),
                "released": optional_text(entry.get("time"), 40), "type": text(entry.get("type"), 60),
                "requires": package_map(entry.get("require")), "abandoned": abandoned(entry.get("abandoned"))}
    return found


def wait_for_manifest_sync(prefix, root, environment):
    """Warden/mutagen volumes sync lazily: wait until the container reads the manifest just written."""
    path = os.path.join(scratch_dir(root, create=False), "composer.json")
    with open(path, "rb") as handle:
        expected = handle.read()
    for attempt in range(SYNC_ATTEMPTS):
        try:
            seen = run_composer(prefix, ["cat", SCRATCH + "/composer.json"], root, environment, 20)
        except subprocess.TimeoutExpired:
            seen = None
        if seen is not None and seen.returncode == 0 and seen.stdout == expected:
            try:
                stale = run_composer(prefix, ["cat", SCRATCH + "/composer.lock"], root, environment, 20)
            except subprocess.TimeoutExpired:
                stale = None
            if stale is not None and stale.returncode != 0:
                return True
        time.sleep(SYNC_DELAY)
    return False


def resolve_once(prefix, root, environment, timeout, manifest, names, args, exclude=frozenset()):
    skipped = write_scratch_manifest(root, manifest, {name: "*" for name in names},
                                     args.edition, args.target_version, args.target_php, exclude)
    wait_for_manifest_sync(prefix, root, environment)
    result = run_composer(prefix, composer_scratch_argv("update", [
        "--no-install", "--no-audit", "--ignore-platform-req=ext-*", "--ignore-platform-req=lib-*"]),
        root, environment, timeout)
    return result, skipped


def main_resolve(args, tokens):
    if args.edition not in EDITIONS or not args.target_version or not VERSION.match(args.target_version) \
            or not args.target_php or not PHP_VERSION.match(args.target_php):
        raise ValueError("resolve requires --edition, a validated --target-version and --target-php")
    root = os.path.abspath(args.project_root)
    if not os.path.isdir(root):
        raise ValueError("project root is not a directory")
    prefix = prefix_argv(tokens)
    environment = {name: os.environ[name] for name in ENV_ALLOW if name in os.environ}
    timeout = max(1, min(args.timeout_seconds, 900))
    manifest = read_manifest(root)
    names = third_party_requirements(manifest)
    if not names:
        print(escaped({"op": "resolve", "status": "ok", "data": {"product": None, "packages": [], "skippedRepositories": 0}}))
        return 0
    rows, skipped, product = {}, 0, None
    excluded = set()
    subset = None

    def attempt(selected):
        return resolve_once(prefix, root, environment, timeout, manifest, selected, args, excluded)

    def unavailable(kind):
        return kind in ("authentication", "network") or (excluded and kind == "not-found")

    def emit(extra):
        print(escaped({"op": "resolve", "status": "ok", "data": dict({
            "targetPhp": args.target_php, "targetVersion": args.target_version, "edition": args.edition,
            "skippedRepositories": skipped, "excludedRepositories": sorted(excluded)}, **extra)}))

    try:
        result, skipped = attempt(names)
        # A repository that answers 401/403 must not block packages served by the others: drop it and retry.
        for _ in range(MAX_REPO_EXCLUSION_ROUNDS):
            if result.returncode == 0:
                break
            hosts = failed_auth_hosts(result.stderr, manifest) - excluded
            if not hosts:
                break
            excluded |= hosts
            result, skipped = attempt(names)
        if result.returncode == 0:
            found = read_lock(root, set(names) | {EDITIONS[args.edition]})
            product = found.pop(EDITIONS[args.edition], None)
            for name in names:
                rows[name] = ({"status": "RESOLVED", **found[name]} if name in found else
                              {"status": "UNKNOWN", "name": name, "reason": "absent-from-lock"})
        else:
            probe, skipped = attempt([])
            if probe.returncode != 0:
                raw = (probe.stdout + b"\n" + probe.stderr).decode("utf-8", "replace")[:200_000]
                kind = classify(raw)
                emit({"combined": False, "product": {
                          "status": "UNKNOWN" if kind in ("authentication", "network") else "UNRESOLVABLE",
                          "kind": kind, "exit": probe.returncode, "blockers": resolver_blockers(probe.stderr),
                          "diagnostic": diagnostic_lines(probe.stderr)},
                      "packages": [{"status": "UNKNOWN", "name": name, "reason": "target-product-unresolved"}
                                   for name in names]})
                return 0
            # The combined set cannot be installed together; isolate each package to attribute the blocker.
            for name in names[:MAX_ISOLATED_RUNS]:
                single, skipped = attempt([name])
                if single.returncode == 0:
                    found = read_lock(root, {name, EDITIONS[args.edition]})
                    product = product or found.pop(EDITIONS[args.edition], None)
                    rows[name] = {"status": "RESOLVED", **found[name]} if name in found else \
                        {"status": "UNKNOWN", "name": name, "reason": "absent-from-lock"}
                else:
                    raw = (single.stdout + b"\n" + single.stderr).decode("utf-8", "replace")[:200_000]
                    kind = classify(raw)
                    rows[name] = {"status": "UNKNOWN" if unavailable(kind) else "UNRESOLVABLE",
                                  "name": name, "kind": kind, "blockers": resolver_blockers(single.stderr),
                                  "diagnostic": diagnostic_lines(single.stderr)}
                    if excluded and kind in ("authentication", "not-found"):
                        rows[name]["reason"] = "repository-unavailable"
            for name in names[MAX_ISOLATED_RUNS:]:
                rows[name] = {"status": "UNKNOWN", "name": name, "reason": "isolation-budget-exceeded"}
            # Each package fits alongside the product on its own; confirm the resolvable ones also fit together
            # (shared transitive dependencies) and take their versions from that joint lock.
            resolvable = [name for name in names if rows[name]["status"] == "RESOLVED"]
            if resolvable:
                joint, skipped = attempt(resolvable)
                subset = joint.returncode == 0
                if subset:
                    found = read_lock(root, set(resolvable) | {EDITIONS[args.edition]})
                    product = found.pop(EDITIONS[args.edition], None) or product
                    for name in resolvable:
                        if name in found:
                            rows[name] = {"status": "RESOLVED", **found[name]}
                else:
                    rows_joint = resolver_blockers(joint.stderr)
                    for name in resolvable:
                        rows[name]["jointBlockers"] = rows_joint
    except subprocess.TimeoutExpired:
        print(escaped({"op": "resolve", "status": "failed", "kind": "timeout", "exit": None}))
        return 1
    except (OSError, ValueError, RecursionError) as error:
        print(escaped({"op": "resolve", "status": "failed", "kind": "execution-failed", "exit": None,
                       "detail": str(error)[:120] if isinstance(error, ValueError) else None}))
        return 1
    combined = all(row["status"] == "RESOLVED" for row in rows.values())
    extra = {"combined": combined, "product": product, "packages": [rows[name] for name in names]}
    if subset is not None:
        extra["resolvableSubsetCombined"] = subset
    emit(extra)
    return 0


def extract_archive(archive, destination):
    shutil.rmtree(destination, ignore_errors=True)
    os.makedirs(destination)
    count = total = 0
    with tarfile.open(archive, "r:*") as tar:
        for member in tar:
            parts = member.name.split("/")
            if (member.name.startswith("/") or ".." in parts or "\x00" in member.name
                    or not (member.isreg() or member.isdir())):
                raise ValueError("archive contains a member that is not a plain relative file or directory")
            count += 1
            total += member.size
            if count > MAX_MEMBERS or member.size > MAX_MEMBER_BYTES or total > MAX_TOTAL_BYTES:
                raise ValueError("archive exceeds the size limits")
            target = os.path.normpath(os.path.join(destination, member.name))
            if os.path.commonpath([destination, target]) != destination:
                raise ValueError("archive member escapes the destination")
            if member.isdir():
                os.makedirs(target, exist_ok=True)
                continue
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with tar.extractfile(member) as source, open(target, "wb") as sink:
                shutil.copyfileobj(source, sink)
            os.chmod(target, 0o644)
    return count, total


def main_fetch(args, tokens):
    if not args.package or not PACKAGE.match(args.package) or not args.version or not VERSION.match(args.version):
        raise ValueError("fetch requires a validated --package and --version")
    root = os.path.abspath(args.project_root)
    directory = scratch_dir(root)
    if not os.path.isfile(os.path.join(directory, "composer.json")):
        raise ValueError("run resolve first: the scratch composer.json is missing")
    prefix = prefix_argv(tokens)
    environment = {name: os.environ[name] for name in ENV_ALLOW if name in os.environ}
    timeout = max(1, min(args.timeout_seconds, DEFAULT_TIMEOUT))
    stem = args.package.replace("/", "__") + "-" + args.version
    os.makedirs(os.path.join(directory, "targets"), exist_ok=True)
    archive = os.path.join(directory, "targets", stem + ".tar")
    if os.path.lexists(archive):
        os.remove(archive)
    try:
        result = run_composer(prefix, composer_scratch_argv("archive", [
            "--format=tar", "--dir=targets", "--file=" + stem, args.package, args.version]), root, environment, timeout)
    except subprocess.TimeoutExpired:
        print(escaped({"op": "fetch", "status": "failed", "kind": "timeout", "exit": None}))
        return 1
    if result.returncode != 0 or not os.path.isfile(archive) or os.path.islink(archive):
        raw = (result.stdout + b"\n" + result.stderr).decode("utf-8", "replace")[:200_000]
        print(escaped({"op": "fetch", "status": "failed", "kind": classify(raw), "exit": result.returncode}))
        return 1
    destination = os.path.join(directory, "src", *args.package.split("/"))
    try:
        files, size = extract_archive(archive, destination)
    except (ValueError, tarfile.TarError, OSError) as error:
        shutil.rmtree(destination, ignore_errors=True)
        print(escaped({"op": "fetch", "status": "failed", "kind": "unsafe-archive", "exit": 0,
                       "detail": str(error)[:120] if isinstance(error, ValueError) else None}))
        return 1
    print(escaped({"op": "fetch", "status": "ok", "package": args.package, "data": {
        "version": args.version, "path": SCRATCH + "/src/" + args.package, "files": files, "bytes": size}}))
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-root", default=".")
    parser.add_argument("--op", choices=("outdated", "versions", "release", "resolve", "fetch"), required=True)
    parser.add_argument("--edition")
    parser.add_argument("--target-version")
    parser.add_argument("--target-php")
    parser.add_argument("--package")
    parser.add_argument("--version")
    parser.add_argument("--composer-bin", choices=("composer", "composer2"), default="composer")
    parser.add_argument("--timeout-seconds", type=int, default=DEFAULT_TIMEOUT)
    parser.add_argument("prefix", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    global COMPOSER_BIN
    COMPOSER_BIN = args.composer_bin
    try:
        tokens = args.prefix[1:] if args.prefix[:1] == ["--"] else args.prefix
        if args.op in ("resolve", "fetch"):
            return main_resolve(args, tokens) if args.op == "resolve" else main_fetch(args, tokens)
        command = prefix_argv(tokens) + composer_argv(args)
        root = os.path.abspath(args.project_root)
        if not os.path.isdir(root):
            raise ValueError("project root is not a directory")
        environment = {name: os.environ[name] for name in ENV_ALLOW if name in os.environ}
        timeout = max(1, min(args.timeout_seconds, DEFAULT_TIMEOUT))
    except ValueError as error:
        print("Composer probe rejected: " + str(error), file=sys.stderr)
        return 1
    try:
        result = subprocess.run(command, cwd=root, env=environment, stdin=subprocess.DEVNULL,
                                capture_output=True, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired) as error:
        kind = "timeout" if isinstance(error, subprocess.TimeoutExpired) else "execution-failed"
        print(escaped({"op": args.op, "status": "failed", "kind": kind, "exit": None}))
        return 1
    raw_out, raw_err = result.stdout[:LIMIT + 1], result.stderr[:LIMIT + 1]
    if result.returncode != 0 or len(raw_out) > LIMIT:
        kind = classify((raw_out + b"\n" + raw_err).decode("utf-8", "replace")[:200_000])
        print(escaped({"op": args.op, "status": "failed", "kind": kind, "exit": result.returncode}))
        return 1
    try:
        data = json.loads(raw_out, object_pairs_hook=unique_object, parse_constant=reject_constant)
        rows = project(args.op, data)
    except Withheld:
        print(escaped({"op": args.op, "status": "failed", "kind": "output-withheld", "exit": 0}))
        return 1
    except (ValueError, RecursionError):
        print(escaped({"op": args.op, "status": "failed", "kind": "unsupported-output", "exit": 0}))
        return 1
    print(escaped({"op": args.op, "status": "ok", "package": args.package, "data": rows}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
