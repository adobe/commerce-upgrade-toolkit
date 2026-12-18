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

`--composer-bin auto` (the default) picks `composer`, or `composer2` when the default is Composer 1;
`resolve`/`fetch`/lookups need Composer 2. `--on-host` runs Composer on the host with no container
prefix, for stacks whose project directory is a Docker volume that does not share `var/` with the host
(the helper then reports `var-not-shared` instead of a misleading "not found"). While `resolve`/`fetch`
run, the scratch directory holds a link to the project's own `auth.json` so private repositories
authenticate with the keys the project already uses; the link target is never opened, listed or
stat'ed here and the link is removed afterwards.
"""
import argparse
import collections
import contextlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import tarfile
from urllib.parse import urlsplit

sys.dont_write_bytecode = True
from normalize_uct import unique_object, reject_constant, escaped

LIMIT = 20_000_000
DEFAULT_TIMEOUT = 300
PACKAGE = re.compile(r"^[a-z0-9_.-]{1,64}/[a-z0-9_.-]{1,64}$")
VERSION = re.compile(r"^[0-9][0-9A-Za-z.+_-]{0,31}$")
# A plain, non-root account name for `-u NAME`/`--user NAME` (Warden and others run Composer as www-data).
# Numeric ids, user:group and root stay rejected, so the flag can never select root or an arbitrary uid.
USER_NAME = re.compile(r"^[a-z_][a-z0-9_-]{0,31}$")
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
    ("advisory", re.compile(r"affected by security advisories", re.I)),
    ("not-found", re.compile(r"could not find (?:package|a matching version)|could not be found|not found|"
                             r"no composer\.json|is not installed", re.I)),
)


# Under var/ because it is normally shared between the host and the container, including setups where
# the container's project directory is a volume with a sync session (otherwise: var-not-shared, or
# --on-host). The helper writes
# the generated manifest here from the host and Composer reads it inside the container.
SCRATCH = "var/commerce-upgrade/tools/resolve"
EDITIONS = {"community": "magento/product-community-edition", "enterprise": "magento/product-enterprise-edition"}
PHP_VERSION = re.compile(r"^[0-9]{1,2}\.[0-9]{1,2}(?:\.[0-9]{1,2})?$")
CORE_PACKAGE = re.compile(r"^magento/(?:product-|magento-cloud|magento2-base|framework|ece-tools|"
                          r"magento-composer-installer|composer-root-update-plugin|"
                          r"composer-dependency-version-audit-plugin|inventory-composer-installer)")
STABILITY = ("stable", "RC", "beta", "alpha", "dev")
ADVISORY_ID = re.compile(r"^(?:PKSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}|GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}|"
                         r"CVE-[0-9]{4}-[0-9]{4,10})$", re.I)
MAX_AUDIT_IGNORE = 20
COMPOSER_VERSION = re.compile(rb"Composer(?: version)? (\d+)\.(\d+)")
NO_AUDIT_FROM = (2, 4)
# Everything one helper invocation needs to run Composer: container prefix (empty on the host),
# the detected Composer (binary, (major, minor) or None), project root, filtered environment, timeout.
Run = collections.namedtuple("Run", "prefix composer root environment timeout attempts")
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


class VarNotShared(ValueError):
    """The scratch directory written on the host is not visible where Composer runs."""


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


def prefix_argv(tokens, on_host=False):
    if on_host:
        if tokens:
            raise ValueError("--on-host takes no container prefix")
        return []
    if not tokens:
        raise ValueError("missing live-verified container prefix argv")
    allowed_user = set()
    for index, token in enumerate(tokens):
        if token in ("-u", "--user") and index + 1 < len(tokens):
            if USER_NAME.match(tokens[index + 1]) and tokens[index + 1] != "root":
                allowed_user.add(index)
                allowed_user.add(index + 1)
    for index, token in enumerate(tokens):
        lowered = token.lower()
        if index in allowed_user:
            continue
        if (not PREFIX_TOKEN.match(token) or lowered.split("=")[0] in DENIED_PREFIX
                or any(fragment in lowered for fragment in DENIED_FRAGMENTS)):
            raise ValueError("container prefix contains a token that is not permitted")
    # Non-interactive run: a pseudo-TTY request would make docker refuse the DEVNULL stdin.
    return ["-i" if token in ("-it", "-ti") else token for token in tokens if token != "-t"]


def composer_argv(args, binary):
    if args.op == "outdated":
        if args.package or args.version:
            raise ValueError("outdated takes no package or version")
        return [binary, "outdated", "--direct", "--format=json"] + FIXED
    if not args.package or not PACKAGE.match(args.package):
        raise ValueError("package must be a lowercase vendor/name")
    if args.op == "versions":
        if args.version:
            raise ValueError("versions takes no version")
        return [binary, "show", "--all", "--format=json", args.package] + FIXED
    if not args.version or not VERSION.match(args.version):
        raise ValueError("release requires a validated version token")
    # --all is required: without it Composer only finds versions that are already installed.
    return [binary, "show", "--all", "--format=json", args.package, args.version] + FIXED


def read_manifest(root):
    path = os.path.join(root, "composer.json")
    if os.path.islink(path) or not os.path.isfile(path) or os.path.getsize(path) > MAX_MANIFEST:
        raise ValueError("project composer.json is not a regular file within the size limit")
    with open(path, "rb") as handle:
        data = json.loads(handle.read(), object_pairs_hook=unique_object, parse_constant=reject_constant)
    if not isinstance(data, dict):
        raise ValueError("unexpected composer.json shape")
    return data


PATCH_PACKAGES = ("magento/magento-cloud-patches", "magento/quality-patches")


def third_party_requirements(manifest):
    require = manifest.get("require")
    require = require if isinstance(require, dict) else {}
    # The Cloud Patches package is resolved too (not as a third-party row) so the report can show its target version.
    names = sorted(name for name in require if isinstance(name, str) and PACKAGE.match(name)
                   and (not CORE_PACKAGE.match(name) or name == "magento/magento-cloud-patches"))
    # The patch packages come first so neither the package cap nor the isolation budget (which both follow
    # this order) can drop them on a project with hundreds of requirements.
    priority = [name for name in PATCH_PACKAGES if name in names]
    return (priority + [name for name in names if name not in priority])[:MAX_RESOLVE_PACKAGES]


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


def manifest_repositories(manifest):
    value = manifest.get("repositories")
    return list(value.values()) if isinstance(value, dict) else value if isinstance(value, list) else []


def plain_repository(repo):
    """A plain https Composer repository without credentials in its URL: the only kind the scratch copies."""
    url = repo.get("url") if isinstance(repo, dict) else None
    return bool(isinstance(repo, dict) and repo.get("type") == "composer" and isinstance(url, str)
                and re.match(r"^https://[A-Za-z0-9.-]+(?::[0-9]{1,5})?(?:/[A-Za-z0-9._~/-]*)?$", url)
                and not CREDENTIAL.search(url))


def skipped_repository_hosts(manifest):
    """Host names of the repositories that were not copied, used only to attribute a package to one of
    them by vendor name; never printed (a URL may embed credentials, urlsplit drops the userinfo)."""
    hosts = set()
    for repo in manifest_repositories(manifest):
        if not plain_repository(repo) and isinstance(repo, dict) and isinstance(repo.get("url"), str):
            try:
                host = urlsplit(repo["url"]).hostname
            except ValueError:
                host = None
            if host:
                hosts.add(host.lower())
    return hosts


def safe_repositories(manifest, exclude=frozenset()):
    repos, skipped = [], 0
    for repo in manifest_repositories(manifest):
        if plain_repository(repo):
            if repository_host(repo["url"]) in exclude:
                continue
            repos.append({"type": "composer", "url": repo["url"]})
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


def parse_audit_ignore(value, op):
    ids = sorted({item for item in (value or "").split(",") if item})
    if ids and op != "resolve":
        raise ValueError("--audit-ignore applies only to resolve")
    if len(ids) > MAX_AUDIT_IGNORE or any(not ADVISORY_ID.match(item) for item in ids):
        raise ValueError("--audit-ignore takes up to 20 advisory ids (PKSA-, GHSA- or CVE- format)")
    return ids


def write_scratch_manifest(root, manifest, requirements, edition, target_version, target_php, exclude=frozenset(), audit_ignore=()):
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
    if audit_ignore:
        document["config"]["audit"] = {"ignore": list(audit_ignore)}  # scratch manifest only, never the project
    with open(os.path.join(directory, "composer.json"), "w", encoding="utf-8") as handle:
        json.dump(document, handle, indent=2)
    return skipped


def composer_scratch_argv(binary, verb, extra=()):
    return [binary, verb, "--working-dir=" + SCRATCH] + list(extra) + FIXED


def run_composer(run, argv, timeout=None):
    return subprocess.run(run.prefix + argv, cwd=run.root, env=run.environment, stdin=subprocess.DEVNULL,
                          capture_output=True, timeout=timeout or run.timeout, check=False)


def detect_composer(prefix, root, environment, requested):
    """Pick the Composer binary and read its version once. `auto` falls back from `composer` to
    `composer2` only when the default is Composer 1; an unreadable version stays None (assume nothing)."""
    order = {"auto": ("composer", "composer2"), "composer": ("composer",), "composer2": ("composer2",)}[requested]
    probe = Run(prefix, None, root, environment, 30, 1)
    fallback = None
    for binary in order:
        try:
            done = run_composer(probe, [binary, "--version", "--no-ansi"])
        except (OSError, subprocess.TimeoutExpired):
            continue
        match = COMPOSER_VERSION.search(done.stdout[:2000]) if done.returncode == 0 else None
        if not match:
            continue
        found = (binary, (int(match.group(1)), int(match.group(2))))
        if found[1][0] >= 2:
            return found
        fallback = fallback or found
    return fallback or ("composer" if requested == "auto" else requested, None)


def composer_too_old(op, version):
    print(escaped({"op": op, "status": "failed", "kind": "composer-too-old", "exit": None,
                   "detail": "Composer %d.%d found; Composer 2 is required (install composer2 or pass "
                             "--composer-bin composer2)" % version}))
    return 1


@contextlib.contextmanager
def project_auth_link(root):
    """Link the project's own auth.json into the scratch directory so Composer authenticates private
    repositories with the keys the project already uses. Created blindly: the target is never opened,
    listed or stat'ed (a dangling link is ignored by Composer) and the link is removed afterwards."""
    link = os.path.join(scratch_dir(root), "auth.json")
    if os.path.islink(link):
        os.remove(link)
    created = False
    if not os.path.lexists(link):
        try:
            os.symlink("../" * len(SCRATCH.split("/")) + "auth.json", link)
            created = True
        except OSError:
            pass
    try:
        yield
    finally:
        if created:
            try:
                os.remove(link)
            except OSError:
                pass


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


def advisory_ids(stderr):
    raw = stderr.decode("utf-8", "replace")[:200_000]
    return sorted(set(re.findall(
        r"\b(?:PKSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}|"
        r"GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}|CVE-[0-9]{4}-[0-9]{4,10})\b", raw, re.I)))[:40]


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


def wait_for_manifest_sync(run):
    """Warden/mutagen volumes sync lazily: wait until the container reads the manifest just written."""
    path = os.path.join(scratch_dir(run.root, create=False), "composer.json")
    with open(path, "rb") as handle:
        expected = handle.read()
    for attempt in range(run.attempts):
        try:
            seen = run_composer(run, ["cat", SCRATCH + "/composer.json"], 20)
        except subprocess.TimeoutExpired:
            seen = None
        if seen is not None and seen.returncode == 0 and seen.stdout == expected:
            try:
                stale = run_composer(run, ["cat", SCRATCH + "/composer.lock"], 20)
            except subprocess.TimeoutExpired:
                stale = None
            if stale is not None and stale.returncode != 0:
                return True
        time.sleep(SYNC_DELAY)
    return False


def resolve_once(run, manifest, names, args, exclude=frozenset()):
    requirements = {name: manifest["require"][name] for name in names}
    for constraint in requirements.values():
        if not isinstance(constraint, str) or not constraint.strip() or len(constraint) > 120 or not constraint.isprintable():
            raise ValueError("project package constraint must be a non-empty printable string of at most 120 characters")
        text(constraint, 120)
    skipped = write_scratch_manifest(run.root, manifest, requirements,
                                     args.edition, args.target_version, args.target_php, exclude, args.audit_ignore)
    if run.prefix and not wait_for_manifest_sync(run):
        raise VarNotShared("var/ is not shared with the container: use --on-host or share var/ "
                           "(set varSharedWithHost: false); never mkdir inside the container")
    # --no-audit exists from Composer 2.4; older releases have no audit step and reject the flag.
    audit = ["--no-audit"] if run.composer[1] and run.composer[1] >= NO_AUDIT_FROM else []
    result = run_composer(run, composer_scratch_argv(run.composer[0], "update", [
        "--no-install", *audit, "--ignore-platform-req=ext-*", "--ignore-platform-req=lib-*"]))
    return result, skipped


def failure(op, kind, detail=None, exit=None):
    print(escaped(dict({"op": op, "status": "failed", "kind": kind, "exit": exit},
                       **({"detail": detail[:160]} if detail else {}))))
    return 1


def validate_scratch_args(args):
    """Reject malformed resolve/fetch arguments before anything is launched."""
    if args.op == "resolve" and (args.edition not in EDITIONS or not args.target_version
                                 or not VERSION.match(args.target_version) or not args.target_php
                                 or not PHP_VERSION.match(args.target_php)):
        raise ValueError("resolve requires --edition, a validated --target-version and --target-php")
    if args.op == "fetch" and (not args.package or not PACKAGE.match(args.package) or not args.version
                               or not VERSION.match(args.version)):
        raise ValueError("fetch requires a validated --package and --version")


def main_resolve(args, run, on_host):
    manifest = read_manifest(run.root)
    names = third_party_requirements(manifest)
    if not names:
        print(escaped({"op": "resolve", "status": "ok", "data": {"product": None, "packages": [], "skippedRepositories": 0}}))
        return 0
    rows, skipped, product = {}, 0, None
    excluded = set()
    subset = None
    edition_package = EDITIONS[args.edition]

    def attempt(selected):
        return resolve_once(run, manifest, selected, args, excluded)

    def unavailable(kind):
        # A repository that was dropped (401/403) or skipped (credentials in its URL, not a plain https
        # composer repository) may hold the package, so "not found" is unknown, never unresolvable.
        return kind in ("authentication", "network") or (kind == "not-found" and bool(excluded or skipped))

    skipped_hosts = skipped_repository_hosts(manifest)

    def reason_for(kind, name):
        if kind == "not-found":
            vendor = name.split("/")[0]
            if len(vendor) >= 3 and any(vendor in host for host in skipped_hosts):
                return "repository-skipped"  # the package's vendor matches a repository that was not copied
            if excluded:
                return "repository-credentials-unavailable"
            if skipped:
                return "not-found-in-reachable-repositories"  # a skipped repository may hold it: not proof
        if kind == "authentication":
            return "repository-credentials-unavailable"
        return "network-unavailable" if kind == "network" else None

    def lock_rows(selected):
        nonlocal product
        found = read_lock(run.root, set(selected) | {edition_package})
        product = found.pop(edition_package, None) or product
        return found

    def emit(extra):
        version = run.composer[1]
        for row in extra.get("packages", []):
            row["projectConstraint"] = manifest["require"][row["name"]]
        if args.audit_ignore:
            for row in extra.get("packages", []):
                if row.get("status") == "RESOLVED":
                    row["resolvedUnderException"] = True
            if isinstance(extra.get("product"), dict) and extra["product"].get("status") != "UNRESOLVABLE":
                extra["product"]["resolvedUnderException"] = True
        print(escaped({"op": "resolve", "status": "ok", "data": dict({
            "targetPhp": args.target_php, "targetVersion": args.target_version, "edition": args.edition,
            "composer": {"binary": run.composer[0], "version": "%d.%d" % version if version else None, "onHost": on_host},
            "skippedRepositories": skipped, "excludedRepositories": sorted(excluded),
            **({"advisoryException": {"ids": args.audit_ignore, "scope": "scratch-only"}} if args.audit_ignore else {})}, **extra)}))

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
            found = lock_rows(names)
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
                          "diagnostic": diagnostic_lines(probe.stderr), "advisoryIds": advisory_ids(probe.stderr)},
                      "packages": [{"status": "UNKNOWN", "name": name,
                                    "reason": "target-product-advisory-blocked" if kind == "advisory" else "target-product-unresolved"}
                                   for name in names]})
                return 0
            # The combined set cannot be installed together; isolate each package to attribute the blocker.
            for name in names[:MAX_ISOLATED_RUNS]:
                single, skipped = attempt([name])
                if single.returncode == 0:
                    found = lock_rows([name])
                    rows[name] = {"status": "RESOLVED", **found[name]} if name in found else \
                        {"status": "UNKNOWN", "name": name, "reason": "absent-from-lock"}
                else:
                    raw = (single.stdout + b"\n" + single.stderr).decode("utf-8", "replace")[:200_000]
                    kind = classify(raw)
                    rows[name] = {"status": "UNKNOWN" if unavailable(kind) else "UNRESOLVABLE",
                                  "name": name, "kind": kind, "blockers": resolver_blockers(single.stderr),
                                  "diagnostic": diagnostic_lines(single.stderr), "advisoryIds": advisory_ids(single.stderr)}
                    if reason_for(kind, name):
                        rows[name]["reason"] = reason_for(kind, name)
            for name in names[MAX_ISOLATED_RUNS:]:
                rows[name] = {"status": "UNKNOWN", "name": name, "reason": "isolation-budget-exceeded"}
            # Each package fits alongside the product on its own; confirm the resolvable ones also fit together
            # (shared transitive dependencies) and take their versions from that joint lock.
            resolvable = [name for name in names if rows[name]["status"] == "RESOLVED"]
            if resolvable:
                joint, skipped = attempt(resolvable)
                subset = joint.returncode == 0
                if subset:
                    found = lock_rows(resolvable)
                    for name in resolvable:
                        if name in found:
                            rows[name] = {"status": "RESOLVED", **found[name]}
                else:
                    rows_joint = resolver_blockers(joint.stderr)
                    for name in resolvable:
                        rows[name]["jointBlockers"] = rows_joint
    except VarNotShared as error:
        return failure("resolve", "var-not-shared", str(error))
    except subprocess.TimeoutExpired:
        return failure("resolve", "timeout")
    except (OSError, ValueError, RecursionError) as error:
        return failure("resolve", "execution-failed", str(error) if isinstance(error, ValueError) else None)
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


def main_fetch(args, run):
    directory = scratch_dir(run.root)
    if not os.path.isfile(os.path.join(directory, "composer.json")):
        raise ValueError("run resolve first: the scratch composer.json is missing")
    stem = args.package.replace("/", "__") + "-" + args.version
    os.makedirs(os.path.join(directory, "targets"), exist_ok=True)
    archive = os.path.join(directory, "targets", stem + ".tar")
    if os.path.lexists(archive):
        os.remove(archive)
    try:
        result = run_composer(run, composer_scratch_argv(run.composer[0], "archive", [
            "--format=tar", "--dir=targets", "--file=" + stem, args.package, args.version]))
    except subprocess.TimeoutExpired:
        return failure("fetch", "timeout")
    if result.returncode == 0 and not os.path.isfile(archive) and run.prefix:
        return failure("fetch", "var-not-shared", "the archive written in the container is not visible on the host; "
                       "share var/ with the container or pass --on-host", 0)
    if result.returncode != 0 or not os.path.isfile(archive) or os.path.islink(archive):
        raw = (result.stdout + b"\n" + result.stderr).decode("utf-8", "replace")[:200_000]
        return failure("fetch", classify(raw), None, result.returncode)
    destination = os.path.join(directory, "src", *args.package.split("/"))
    try:
        files, size = extract_archive(archive, destination)
    except (ValueError, tarfile.TarError, OSError) as error:
        shutil.rmtree(destination, ignore_errors=True)
        return failure("fetch", "unsafe-archive", str(error) if isinstance(error, ValueError) else None, 0)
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
    parser.add_argument("--composer-bin", choices=("auto", "composer", "composer2"), default="auto")
    parser.add_argument("--on-host", action="store_true",
                        help="run Composer on the host (no container prefix), for projects whose var/ is not "
                             "shared with the container")
    parser.add_argument("--audit-ignore", default="",
                        help="resolve only: comma-separated advisory ids ignored in the scratch manifest")
    parser.add_argument("--timeout-seconds", type=int, default=DEFAULT_TIMEOUT)
    parser.add_argument("--sync-attempts", type=int, default=SYNC_ATTEMPTS,
                        help="seconds to wait for a lazily synced volume to show the scratch manifest")
    parser.add_argument("prefix", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    try:
        tokens = args.prefix[1:] if args.prefix[:1] == ["--"] else args.prefix
        prefix = prefix_argv(tokens, args.on_host)
        root = os.path.abspath(args.project_root)
        if not os.path.isdir(root):
            raise ValueError("project root is not a directory")
        args.audit_ignore = parse_audit_ignore(args.audit_ignore, args.op)
        environment = {name: os.environ[name] for name in ENV_ALLOW if name in os.environ}
        scratch_op = args.op in ("resolve", "fetch")
        timeout = max(1, min(args.timeout_seconds, 900 if args.op == "resolve" else DEFAULT_TIMEOUT))
        if scratch_op:
            validate_scratch_args(args)
        else:
            composer_argv(args, "composer")  # validate the arguments before launching anything
        link = project_auth_link(root) if scratch_op else contextlib.nullcontext()
        with link:
            composer = detect_composer(prefix, root, environment, args.composer_bin)
            if composer[1] and composer[1][0] < 2:
                return composer_too_old(args.op, composer[1])
            run = Run(prefix, composer, root, environment, timeout, max(1, min(args.sync_attempts, 120)))
            if scratch_op:
                return main_resolve(args, run, args.on_host) if args.op == "resolve" else main_fetch(args, run)
            command = prefix + composer_argv(args, composer[0])
    except ValueError as error:
        print("Composer probe rejected: " + str(error), file=sys.stderr)
        return 1
    try:
        result = subprocess.run(command, cwd=root, env=environment, stdin=subprocess.DEVNULL,
                                capture_output=True, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired) as error:
        return failure(args.op, "timeout" if isinstance(error, subprocess.TimeoutExpired) else "execution-failed")
    raw_out, raw_err = result.stdout[:LIMIT + 1], result.stderr[:LIMIT + 1]
    if result.returncode != 0 or len(raw_out) > LIMIT:
        kind = classify((raw_out + b"\n" + raw_err).decode("utf-8", "replace")[:200_000])
        return failure(args.op, kind, None, result.returncode)
    try:
        data = json.loads(raw_out, object_pairs_hook=unique_object, parse_constant=reject_constant)
        rows = project(args.op, data)
    except Withheld:
        return failure(args.op, "output-withheld", None, 0)
    except (ValueError, RecursionError):
        return failure(args.op, "unsupported-output", None, 0)
    print(escaped({"op": args.op, "status": "ok", "package": args.package, "data": rows}))
    return 0


if __name__ == "__main__":
    from tool_audit import logged_main
    sys.exit(logged_main("composer_probe", main))
