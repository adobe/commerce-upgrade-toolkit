#!/usr/bin/env python3
# Copyright 2026 Adobe. All rights reserved.
# Licensed under the Apache License, Version 2.0.
# https://www.apache.org/licenses/LICENSE-2.0
# SPDX-License-Identifier: Apache-2.0
"""Capture an approved UCT argv without opening the final audit path for writing."""
import argparse
import hashlib
import json
import os
import re
import secrets
import stat
import subprocess
import sys

sys.dont_write_bytecode = True
from normalize_uct import unique_object, reject_constant, escaped

LIMIT = 20_000_000
REPORT = "upgrade-findings.json"
# artifact -> (published file name, kind). `scan` is the original JSON capture and stays the default.
ARTIFACTS = {"scan": (REPORT, "json"), "dbschema": ("upgrade-findings-dbschema.txt", "text")}
TEXT_LIMIT = 8_000_000
DBSCHEMA_HEADER = re.compile(rb"^DB schema differences between versions \S+ and \S+:$", re.MULTILINE)
PLACEHOLDER = "--json-output-path={uct-report}"


def open_directory(name, parent=None):
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    descriptor = os.open("/", flags) if parent is None else os.dup(parent)
    try:
        for part in name.split("/"):
            if not part:
                continue
            child = os.open(part, flags, dir_fd=descriptor)
            os.close(descriptor)
            descriptor = child
        return descriptor
    except OSError:
        os.close(descriptor)
        raise


def identity(metadata):
    return metadata.st_dev, metadata.st_ino


def read_capture(descriptor):
    before = os.fstat(descriptor)
    if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1 or before.st_size > LIMIT:
        raise ValueError("unsafe capture file")
    os.lseek(descriptor, 0, os.SEEK_SET)
    with os.fdopen(os.dup(descriptor), "rb") as stream:
        raw = stream.read(LIMIT + 1)
    after = os.fstat(descriptor)
    if (len(raw) > LIMIT or identity(before) != identity(after)
            or before.st_size != after.st_size or before.st_mtime_ns != after.st_mtime_ns):
        raise ValueError("capture changed during read")
    return raw


def mutagen_flush(root):
    """Flush the one Mutagen session that syncs this project root so container writes reach the host.

    Returns False (nothing to do) when Mutagen is not installed or no active session syncs the root,
    so the flag is safe to pass on every container-run scan."""
    try:
        listing = subprocess.run(["mutagen", "sync", "list", "--template", "{{json .}}"],
                                 stdin=subprocess.DEVNULL, capture_output=True, timeout=60, check=False)
    except FileNotFoundError:
        return False
    if listing.returncode != 0:
        raise ValueError("mutagen session list failed")
    sessions = json.loads(listing.stdout or b"[]")
    matches = [item.get("identifier") for item in sessions
               if os.path.realpath(item.get("alpha", {}).get("path", "")) == os.path.realpath(root)
               and not item.get("paused")]
    if not matches:
        return False
    if len(matches) != 1 or not re.fullmatch(r"sync_[A-Za-z0-9]{10,64}", str(matches[0])):
        raise ValueError("expected exactly one active mutagen session for the project root")
    flushed = subprocess.run(["mutagen", "sync", "flush", matches[0]], stdin=subprocess.DEVNULL,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=300, check=False)
    if flushed.returncode != 0:
        raise ValueError("mutagen sync flush failed")
    return True


def valid_text(raw):
    """A dbschema capture is bounded UTF-8 text that carries UCT's own header line."""
    if len(raw) > TEXT_LIMIT or not DBSCHEMA_HEADER.search(raw):
        return False
    try:
        raw.decode("utf-8")
    except UnicodeDecodeError:
        return False
    return True


def raw_state(directory, name=REPORT, kind="json"):
    try:
        metadata = os.stat(name, dir_fd=directory, follow_symlinks=False)
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(metadata.st_mode) or metadata.st_nlink != 1 or metadata.st_size > LIMIT:
        raise ValueError("unsafe raw destination")
    descriptor = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    try:
        if identity(metadata) != identity(os.fstat(descriptor)):
            raise ValueError("raw destination changed")
        raw = read_capture(descriptor)
        if kind == "text":
            if not valid_text(raw):
                raise ValueError("existing destination is not a recognized dbschema artifact")
            return identity(metadata), hashlib.sha256(raw).hexdigest()
        value = json.loads(raw, object_pairs_hook=unique_object, parse_constant=reject_constant)
        if type(value) is not dict:
            raise ValueError("existing destination is not a recognized raw UCT artifact")
        legacy = (set(value) <= {"summary", "errors", "warnings", "targetVersion"}
                  and any(key in value for key in ("errors", "warnings"))
                  and all(type(value[key]) is list for key in ("errors", "warnings") if key in value))
        uct3 = set(value) == {"issues", "stats"} and type(value["issues"]) is list and type(value["stats"]) is dict
        if not (legacy or uct3):
            raise ValueError("existing destination is not a recognized raw UCT artifact")
        return identity(metadata), hashlib.sha256(raw).hexdigest()
    finally:
        os.close(descriptor)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-root", default=".")
    parser.add_argument("--agent", choices=("claude-code", "github-copilot"), required=True)
    parser.add_argument("--mode", choices=("stdout", "file"), required=True)
    parser.add_argument("--artifact", choices=tuple(ARTIFACTS), default="scan",
                        help="scan (default): UCT JSON report. dbschema: stdout of `dbschema:diff`, stored as "
                             "upgrade-findings-dbschema.txt (stdout mode only)")
    parser.add_argument("--mutagen-flush", action="store_true",
                        help="after a file-mode scan run in a container, flush the project's Mutagen sync "
                             "session and adopt the synced capture file (no-follow, regular, single link); "
                             "does nothing when Mutagen is not installed or no session syncs the project")
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    descriptors = []
    private = None
    published = False
    phase = "output preflight"
    try:
        if os.name != "posix" or not hasattr(os, "O_NOFOLLOW"):
            raise ValueError("POSIX no-follow APIs required; use a reviewed Linux/WSL environment")
        command = args.command[1:] if args.command[:1] == ["--"] else args.command
        if not command:
            raise ValueError("missing approved command argv")
        report, kind = ARTIFACTS[args.artifact]
        if args.artifact != "scan" and args.mode != "stdout":
            raise ValueError("--artifact " + args.artifact + " requires stdout mode")
        outputs = [arg for arg in command if arg.startswith("--json-output-path")]
        if args.mutagen_flush and args.mode != "file":
            raise ValueError("--mutagen-flush applies to file mode only")
        if outputs != ([PLACEHOLDER] if args.mode == "file" else []):
            raise ValueError("only the private output placeholder is permitted")
        root = os.path.abspath(args.project_root)
        root_fd = open_directory(root)
        descriptors.append(root_fd)
        context = (".claude" if args.agent == "claude-code" else ".github") + "/context"
        context_fd = open_directory(context, root_fd)
        descriptors.append(context_fd)
        original = raw_state(context_fd, report, kind)
        temporary = ".uct-capture-" + secrets.token_hex(16)
        os.mkdir(temporary, mode=0o700, dir_fd=context_fd)
        private = context + "/" + temporary
        temporary_fd = open_directory(temporary, context_fd)
        descriptors.append(temporary_fd)
        flags = os.O_RDWR | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW
        capture_fd = os.open("report.json", flags, 0o600, dir_fd=temporary_fd)
        descriptors.append(capture_fd)
        log_fd = os.open("stderr.log", flags, 0o600, dir_fd=temporary_fd)
        descriptors.append(log_fd)
        command = ["--json-output-path=" + private + "/report.json" if arg == PLACEHOLDER else arg
                   for arg in command]
        phase = "scan execution"
        result = subprocess.run(command, cwd=root, stdin=subprocess.DEVNULL,
                                stdout=capture_fd if args.mode == "stdout" else log_fd,
                                stderr=log_fd, check=False)
        if result.returncode != 0:
            print("UCT command exit status: " + str(result.returncode), file=sys.stderr)
            raise ValueError("scan command failed")
        if args.mutagen_flush:
            phase = "sync flush"
            if mutagen_flush(root):
                # Mutagen replaces the file with a new inode; re-open it no-follow inside the private
                # 0700 directory and validate it as a regular single-link file instead of the old descriptor.
                capture_fd = os.open("report.json", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=temporary_fd)
                descriptors.append(capture_fd)
        phase = "capture validation"
        current = os.stat("report.json", dir_fd=temporary_fd, follow_symlinks=False)
        if not stat.S_ISREG(current.st_mode) or identity(current) != identity(os.fstat(capture_fd)):
            raise ValueError("capture path changed")
        raw = read_capture(capture_fd)
        if not raw:
            raise ValueError("empty UCT report")
        if kind == "text" and not valid_text(raw):
            raise ValueError("capture is not UCT dbschema:diff output")
        stage_fd = os.open("publish.json", flags, 0o600, dir_fd=temporary_fd)
        with os.fdopen(stage_fd, "wb") as stream:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        phase = "publication"
        current_fd = open_directory(context, root_fd)
        try:
            if identity(os.fstat(current_fd)) != identity(os.fstat(context_fd)):
                raise ValueError("context directory changed")
        finally:
            os.close(current_fd)
        if raw_state(context_fd, report, kind) != original:
            raise ValueError("raw destination changed during scan")
        os.replace("publish.json", report, src_dir_fd=temporary_fd, dst_dir_fd=context_fd)
        published = True
        phase = "publication durability"
        os.fsync(context_fd)
        phase = "cleanup"
        for name in ("report.json", "stderr.log"):
            os.unlink(name, dir_fd=temporary_fd)
        os.rmdir(temporary, dir_fd=context_fd)
        print(escaped({"raw": context + "/" + report, "bytes": len(raw)}))
        return 0
    except (OSError, ValueError, RecursionError):
        print("UCT capture failed during " + phase + ". Stop; do not consume a previous report.",
              file=sys.stderr)
        if phase == "capture validation" and args.mode == "file":
            print("If UCT ran in a container with a file-sync tool such as Mutagen, the sync may "
                  "have replaced the capture file (new inode) or not delivered it yet (empty report). "
                  "Retry with --mutagen-flush, exclude " + context + "/.uct-capture-* from sync, or run UCT "
                  "through uct_runner.py on the host; the check is intentional and is not bypassed.", file=sys.stderr)
            print("If instead the project directory inside the container is a Docker volume that is not "
                  "shared with the host (only var/ usually is), the file stays empty on the host although "
                  "the container wrote it; no sync flag helps. Run UCT through uct_runner.py with an image "
                  "that has the required PHP and Node, for example --from-container <your PHP container>.",
                  file=sys.stderr)
        if private and not published:
            print("Private audit capture retained for human review: " + private, file=sys.stderr)
        if published:
            print("Raw publication completed, but durability or cleanup failed; human review is required.", file=sys.stderr)
        return 1
    finally:
        for descriptor in reversed(descriptors):
            os.close(descriptor)


if __name__ == "__main__":
    sys.exit(main())
