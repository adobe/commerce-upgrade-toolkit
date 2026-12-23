#!/bin/sh
# Copyright 2026 Adobe. All rights reserved.
# Licensed under the Apache License, Version 2.0.
# SPDX-License-Identifier: Apache-2.0
#
# Optional git pre-commit hook. Refuses a commit whose staged changes add app/etc/env.php, a copy or
# backup of it, other secret paths (auth.json, .env, keys), the toolkit's own state directories, or
# content shaped like a Commerce crypt key or database credential block. It prints only paths and
# rule ids, never the matched content, and changes nothing.
#
# Install (human, once per clone):
#   cp <agent-dir>/hooks/pre-commit.sh .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit

root=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0

script=""
for dir in .claude .github; do
  if [ -f "$root/$dir/scripts/check-secret-commit.mjs" ]; then
    script="$root/$dir/scripts/check-secret-commit.mjs"
    break
  fi
done
[ -n "$script" ] || exit 0

if ! command -v node >/dev/null 2>&1; then
  echo "pre-commit blocked: node is required to run the secret guard." >&2
  exit 1
fi

node "$script" staged "$root" >/dev/null || {
  echo "pre-commit blocked: the staged changes contain a secret path or Commerce key/credential pattern." >&2
  echo "Run: node $script staged \"$root\"   (shows paths and rules, never content)" >&2
  echo "Then unstage the file (git restore --staged <path>) and add it to .gitignore. See docs/key-exposure-runbook.md." >&2
  exit 1
}
exit 0
