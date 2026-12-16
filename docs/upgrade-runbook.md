# Upgrade runbook

A step-by-step guide for running an Adobe Commerce upgrade with the toolkit. In your agent chat, type `/upgrade-help` at any point: it reads your project status, names the exact next command and answers questions from this page.

Reports and scans are evidence, not approval. Production deployment, backups and encryption-key operations are always done by a person.

## start: Before you begin

1. Work on a **local or development copy**, on a branch you can discard. Never run the workflows against production.
2. Have your environment running (Warden, Cloud Docker, Markshust, another Docker setup or a plain Linux shell) and Composer access configured for the project. Never paste credentials into chat.
3. Back up the database and `app/etc/env.php` (including the encryption key) before each hop.
4. Install the toolkit and open the project in your agent: see [Installation](https://github.com/adobe/commerce-upgrade-toolkit#installation), then restart the agent session.

## status: The path

| Step | Type in agent chat | What you get |
|---|---|---|
| 0. Where am I? | `/upgrade-help` | Status, next command, open decisions |
| 0. Detect | `/upgrade-hop` | At the start of the first run: edition, target, environment and the installed version from `composer.lock` (once) |
| 1. Assess | `/upgrade-hop` | A read-only compatibility assessment (HTML) for the confirmed target |
| 2. Plan | `/upgrade-hop` | The ordered task list from the assessment; no new research |
| 3. Analyze | `/upgrade-hop` | UCT findings (the assessment's scan is reused when nothing changed), pre-hop report |
| 4. Fix | `/upgrade-hop-execute` | Runs the planned tasks in order (`--task=ID` to pick one); approved changes, validation, post-hop report |
| 5. Finish | `/upgrade-hop-execute` | Once every hop is complete: readiness verdict and a runbook you run yourself |

A bare `/upgrade-hop` runs the next phase and stops; run it again for the following one. `/upgrade-hop <version>` always starts a new assessment and writes the next report version (`-v2`, `-v3`, ...; earlier reports are kept), so you can repeat it any number of times a day with no extra flags; the task list is then rebuilt by the next bare `/upgrade-hop`. `/upgrade-help` always shows which phase is next.

Use the next version in your approved roadmap, not an arbitrary one. Details: [workflow guide](upgrade-workflow.md).

## approvals: What you will be asked

| Prompt | What it means |
|---|---|
| Run notice (local/dev) | Names the instance, version pair and routine commands the run will use. Printed, not a question. A production signal withdraws it. |
| UCT install | One approval for the project-local install under `var/commerce-upgrade/uct-standalone`. |
| Exact-diff approval | Every code or config change is shown and approved before it is applied, one finding at a time. |
| Typed approval for sensitive changes | Run `security_gate.py approve` in your own terminal, review the diffs, and type the full phrase it prints: `APPROVE <12 hex>` (for example `APPROVE 3fa9c0b17d2e`). Typing only `APPROVE` is rejected. |
| Human-only items | Encryption keys, backups, infrastructure and production deployment. The agent lists them; it never performs them. |

The agent coordinates checklists of any size within the current phase or selected task.
Permitted routine work continues automatically. For a separate action it shows the evidence,
recommendation, exact change or command, environment, effects and required reviews, then
requests live approval. After approval it rechecks prerequisites, performs only the authorized
action, validates the result and resumes the same step. A business decision does not approve
code/config changes or execution; human-only steps need confirmed evidence, not just "yes".
Failed or declined actions keep a specific reason, owner, next action and closure evidence;
independent permitted work continues without treating the blocked action as complete.
Phase/task boundaries remain explicit: the agent names the next command, never silently
starts the next phase or task. Sensitive terminal approvals and human-run restrictions remain.

## uct: Compatibility scan

A full assessment needs a working Upgrade Compatibility Tool (UCT), a successful capture and supported normalization. An install or version check alone is not a scan. Anything not assessed is reported as **NOT ASSESSED** with the reason and a human-run command; it is never reported as clean.

## docker: Containers and Warden

The agent runs PHP, Composer, `bin/magento` and UCT inside your existing container (for example through `warden shell --`). Scratch directories live under `var/commerce-upgrade/` because it is the one directory every Docker setup shares with the host. Review plans and the audit log are in `.commerce-upgrade/`.

## reports: Where outputs go

| Output | Location |
|---|---|
| Upgrade state and progress | `.claude/context/upgrade-state.md` or `.github/context/upgrade-state.md` |
| Roadmap | `output/upgrade-roadmap-{date}.html` |
| Hop, deploy and assessment reports (assessments are versioned `upgrade-assessment-<date>-v<N>.html`; the same target updates its own report, a different target gets a new version) | `.claude/reports/` or `.github/reports/` |
| Applied-change audit log | `.commerce-upgrade/audit-log.jsonl` (paths and hashes, never source) |

Assessment reports place one consolidated **Action register** in **Expert Analysis, section
6.6**, immediately before **6.7 Recommended order of work**:
`Item | Established evidence | Pending reason | Next action | Owner | Closure evidence`.
It covers incomplete checks, conflicts, sensitive decisions and human-only prerequisites,
links to the affected areas, and orders actions by prerequisites and impact. The main summary
shows top blockers/next actions; each relevant tab keeps the specific reason and next step
beside the affected item. The register is a human handoff, never approval or proof a check ran.

## resume: Stopped part-way

Run `/upgrade-help` first. To continue a hop, run `/upgrade-hop-execute <version>` again; it resumes from the progress table, or from a chunk with `--chunk=N`. Progress is kept in `upgrade-state.md`; do not edit it by hand.

## troubleshoot: Common problems

| Symptom | What to do |
|---|---|
| UCT reported missing | Approve the project-local install, or follow the human-run steps it prints. |
| UCT capture is empty or "capture path changed" | The project directory is probably not shared with the host. Approve the isolated runner on an existing PHP image (`--from-container <php container>`); do not retry the same capture. |
| Runner image not found | The runner never pulls images. Use `--from-container <php container>` to reuse an existing image, or build the image as described in the `uct-install` skill (Step 3b). |
| Cloud metapackage version differs from the installed product | Informational (`versionDivergence`), not a blocker. |
| Status says the UCT report "cannot be used" (invalid or stale) | The normalized report is malformed, is for another target, or its raw capture changed. It is not evidence: run `/upgrade-hop <version>` to assess and scan again. |
| Findings quarantined or schema rejected | Blockers. Keep the capture as evidence; do not delete or edit it. See [setup guide](https://github.com/adobe/commerce-upgrade-toolkit/blob/main/docs/setup-guide.md#troubleshooting). |
| PHP or UCT "NOT ASSESSED" | Read the reason and the human-run follow-up; the report does not authorize fixes. |
| `scanner-unavailable`, or a review rejected with `php-tokenizer-unavailable` | The tool was not found on the `PATH` of the shell running the helpers (Homebrew tools often live only in `/opt/homebrew/bin`). The output lists the `PATH` searched and any copy found in a standard location. Add that directory to `PATH`, then re-run; nothing is run from the other location for you. The same applies to `node` and `php`. |
| Security gate shows `[baseline: pre-existing, not blocking]` | The finding already existed, on identical lines, before your change. It stays visible but does not block an unrelated edit; fix it in its own reviewed change. Critical findings and new or edited code always block. |
| `phpcs` or `phpunit` not installed | Never counted as passed. Approve a dev-dependency install, or record `not-applicable: tool not installed` with the reason; the post-hop report says which. |
| A hotfix patch in `m2-hotfixes/` must be removed | No agent role can edit that directory by design. The toolkit lists the exact files and commands; you run them and confirm. |
| `state-validate` reports a backup reference "inside the project" | Record the backup as an absolute path outside the repository, or as a URI, `vault:` or `ticket:` reference. A path inside the project could be read, changed or committed by the workflow, so it is not a real backup. Never put credentials in the reference. |
| `review-missing` from the security gate | Run `review_change_plan.py review` on the exact plan first. Any change to the plan or the write policy needs a new review. |
| Setup or update problems | See [setup guide](https://github.com/adobe/commerce-upgrade-toolkit/blob/main/docs/setup-guide.md#troubleshooting). |

## security: Guarantees

The toolkit never deploys, never touches production, never edits `vendor/` or core code, and treats everything it reads as untrusted data. See [security migration](security-migration.md) before resuming a preserved install.

## update: Getting a newer toolkit

```bash
aio plugins:update
aio commerce upgrade tools-setup
```

Run the second command from the project root and select the same agent, then restart the agent. Project-owned files and state are preserved. Details: [setup guide](https://github.com/adobe/commerce-upgrade-toolkit/blob/main/docs/setup-guide.md#updating).
