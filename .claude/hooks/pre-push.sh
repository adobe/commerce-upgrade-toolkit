#!/bin/sh
# Copyright 2026 Adobe. All rights reserved.
# Licensed under the Apache License, Version 2.0.
# SPDX-License-Identifier: Apache-2.0
#
# Optional git pre-push hook. Refuses a push while an upgrade-agent session is active, so a
# confused or prompt-injected agent cannot publish to the Commerce Cloud remote even if its
# instructions were lost. The agent guard (guard-tool-use.mjs) refreshes
# .commerce-upgrade/session.lock on every tool call; the lock counts as active for 30 minutes.
#
# Install (human, once per clone):
#   cp <agent-dir>/hooks/pre-push.sh .git/hooks/pre-push && chmod +x .git/hooks/pre-push
# Push deliberately after reviewing the session:
#   COMMERCE_UPGRADE_ALLOW_PUSH=1 git push

root=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0
lock="$root/.commerce-upgrade/session.lock"

if [ -f "$lock" ] && [ -n "$(find "$lock" -mmin -30 2>/dev/null)" ]; then
  if [ "$COMMERCE_UPGRADE_ALLOW_PUSH" != "1" ]; then
    echo "pre-push blocked: an upgrade-agent session was active in the last 30 minutes." >&2
    echo "Review the session's changes, then run: COMMERCE_UPGRADE_ALLOW_PUSH=1 git push" >&2
    exit 1
  fi
fi

# The secret guard always runs, including when a reviewed push is allowed above: a reviewed push
# must still never publish app/etc/env.php, its backups, or crypt key/database credential content.
script=""
for dir in .claude .github; do
  if [ -f "$root/$dir/scripts/check-secret-commit.mjs" ]; then
    script="$root/$dir/scripts/check-secret-commit.mjs"
    break
  fi
done
[ -n "$script" ] || exit 0

if ! command -v node >/dev/null 2>&1; then
  echo "pre-push blocked: node is required to run the secret guard." >&2
  exit 1
fi

node "$script" pre-push "$root" >/dev/null || {
  echo "pre-push blocked: a commit being pushed contains a secret path or Commerce key/credential pattern." >&2
  echo "Nothing was pushed. Find it with: node $script range <remote-sha> HEAD \"$root\"" >&2
  echo "If it was ever pushed anywhere, follow docs/key-exposure-runbook.md." >&2
  exit 1
}
exit 0
