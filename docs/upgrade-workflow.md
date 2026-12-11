# Adobe Commerce upgrade workflow

After [toolkit setup](../README.md#installation), open the Commerce project in your coding
agent and start with **`/upgrade-hop` without a version**, as shown in the README. Run slash
commands in agent chat, not in the terminal.

The current coding-agent session acts as the orchestrator; no custom-agent selection is
required. It runs approved routines and dispatches specialists as needed.

## Fewer questions, unchanged safeguards

`/upgrade-hop` groups missing non-secret planning inputs in one intake with `unknown` or
`skip for now` choices. Previously supplied facts are reused as evidence, not consent.
Unknown storefront type keeps both storefront and API review tracks; unanswered encryption
proposals remain unresolved, not "no rotation". The hop design and available per-hop
encryption proposals share one review.

Missing local/dev attestation, environment verification, safe source access or routine
approval does not block an in-chat **Provisional roadmap - execution not authorized**.
It uses supplied non-secret facts and permitted public documentation, without inspecting
an unreviewed checkout, running project commands or writing state/reports outside existing
approvals. Missing version evidence yields an unversioned checklist, not invented hops.
Roadmap planning never bootstraps infrastructure, databases or sample data.

The fallback lists facts versus proposals, unknowns and a blocked-step table: action,
missing evidence/approval, safe fallback and next step. Without report write approval,
persistence stays pending. A provisional summary is not a completed assessment, execution
authorization or proof of production readiness.

To unblock a session, request the provisional roadmap and supply current version, edition
and desired target if known. When ready for live discovery/scans, attest that the exact
local/dev instance has no production credentials/access and approve its displayed routine
command/metadata scope. Authorized routines proceed without repeated prompts; host denials
still apply. Review the proposed hop design and evidence before analysis.

Execution collects backup confirmations and non-secret references, unresolved storefront
type, Git evidence and encryption review/verification in one checklist. All required
blockers must pass before remediation. Exact code/command approvals, human-only key
operations and sensitive security challenges remain separate. Missing UCT still requires
an explicit incomplete-report choice; incomplete reports cannot authorize execution.
Never remove safety instructions or grant blanket shell access to bypass a blocker.

## Documentation failures are not UCT failures

The controlled research helper can discover allowlisted navigation/canonical links with
`research_url.py links <official-entry-page>`, then fetch the selected destination. For
system requirements, start from the official upgrade prerequisites page rather than guessing
an installation path. Discovery preserves the source URL/hash and does not follow links.
Each selected destination still requires controlled retrieval and topic/version review.

HTTP 404 is `http-not-found`, not an access denial (401/403). Record `wrong-path-404` only
after a linked replacement is verified; otherwise retain the documentation evidence gap.
TLS/network failures remain separate. No allowlist, redirect or authorization bypass applies.
For an already verified version pair/environment, continue independently approved UCT work
despite a documentation gap; platform requirements remain unknown. If no UCT probe/scan ran,
report **UCT: Not attempted**, not failed or blocked by a scanner.

## Recommended process

1. **Assess with `/upgrade-hop`.** Supply the edition and a target, or let the tool recommend one
   (it never picks silently). The toolkit always attempts the direct upgrade; it asks once, with
   evidence, only if the target is unpublished or a documented restriction blocks a direct path.
   With approved discovery/review/write scope it then writes a read-only assessment and report.
   Otherwise it returns a provisional in-chat checklist.
2. **Plan with `/upgrade-hop` again.** The ordered task list is derived from the assessment, with no
   new research. Review it; it authorizes nothing.
3. **Analyze with `/upgrade-hop` again.** The shared UCT gate verifies an installed executable and
   normalizes supported evidence (the assessment's scan is reused when the evidence fingerprint
   matches) before findings are classified and the pre-hop report is generated.
4. **Review the findings and approve execution separately.** Resolve quarantine, missing
   evidence and other execution blockers. Neither the assessment, the plan nor a report authorizes fixes.
5. **Run `/upgrade-hop-execute`.** It runs the planned tasks in dependency order (the next runnable one, or `--task=ID`
   when its dependencies are done). Pre-execution checks cover backups, environment,
   encryption decisions and other prerequisites. Each change requires scoped approval;
   services/core upgrades and remediation are followed by chunk and post-hop validation.
6. **Complete the hop.** Only after validation passes is the hop marked complete and its post-hop
   report written. If a confirmed intermediate version was upgraded to, the next `/upgrade-hop`
   starts a new round at Assess for the original target.
7. **Finish with the Deploy phase of `/upgrade-hop-execute`.** All planned hops must be complete and deferred
   items resolved or signed off. Readiness checks must pass before the deployment runbook
   is produced. Deployment itself remains human-operated.

**Assessment is the first phase of `/upgrade-hop`:** a read-only HTML assessment from one UCT scan
(or a baseline and target pair when UCT lacks the ignore-current flag). Plan and Analyze build on it, and
the scan is reused when the evidence fingerprint matches. It does not replace the execution gates.

## Process flow

In diagram labels, `version` means a reviewed target release, not the literal word
`version`. Analysis and execution use the confirmed target (or the confirmed intermediate).

```mermaid
flowchart TD
    Plan(["START: /upgrade-hop"]) --> Scope{"Live discovery scope<br/>approved and available?"}
    Scope -->|"No / unknown"| Provisional["Provisional in-chat roadmap or checklist<br/>Unknowns and blocked actions<br/>No project execution or unauthorized writes"]
    Provisional -->|"Resolve inputs and approve live scope"| Scope
    Scope -->|"Yes"| Discover["Confirm local/dev scope<br/>Detect environment and versions<br/>Decide the target, direct first"]
    Discover --> Roadmap["Assess, then Plan: write upgrade state, task list and roadmap<br/>Read-only"]
    Roadmap --> Target["Review roadmap<br/>Confirm the next planned target"]
    Target --> Analyse["/upgrade-hop version<br/>Approve scope and validate target against plan"]
    Target -.->|"Assess phase"| Assess["/upgrade-hop (Assess)<br/>Shared UCT gate; one scan"]
    Assess -.-> AssessReport["HTML + Markdown assessment<br/>Complete evidence or explicitly incomplete<br/>Not execution approval"]
    AssessReport -.->|"Return to hop workflow"| Target
    Analyse --> UCT["Shared UCT gate shown below<br/>Verify executable, capture and normalize"]
    UCT --> Evidence{"Capture and supported<br/>normalization verified?"}
    Evidence -->|"No"| Choice{"Explicitly continue<br/>incomplete?"}
    Choice -->|"No"| Pause["Stop with reason and recovery instructions"]
    Choice -->|"Yes"| Incomplete["Incomplete report<br/>Not assessed where evidence is unavailable<br/>Known blockers retained; no remediation"]
    Incomplete --> Repair["Human repair or reviewed adapter/evidence fix"]
    Pause --> Repair
    Repair -->|"Rerun approved analysis"| Analyse
    Evidence -->|"Yes"| PreReport["Classify findings and review compatibility<br/>Write pre-hop report with risks and blockers"]
    PreReport --> Review["Human reviews plan and resolves execution blockers"]
    Review --> Execute["/upgrade-hop-execute version"]
    Execute --> Gates{"Pre-execution checks and<br/>exact-change approvals satisfied?"}
    Gates -->|"No"| Hold["Consolidated blocker checklist<br/>Human-run next steps; no remediation"]
    Hold -->|"Retry with approval"| Execute
    Gates -->|"Yes"| Fix["Services and core upgrade<br/>Approved per-chunk remediation"]
    Fix --> Validate["Chunk validation and post-hop checklist<br/>Tests, security and smoke checks"]
    Validate --> Passed{"Validation passed?"}
    Passed -->|"No"| Failed["Keep hop incomplete<br/>Resolve failures; resume through execution gates"]
    Failed --> Execute
    Passed -->|"Yes"| Complete["Mark hop complete<br/>Write post-hop report and update roadmap"]
    Complete --> More{"More planned hops?"}
    More -->|"Yes: select next target"| Target
    More -->|"No"| Deploy["/upgrade-hop-execute (Deploy)<br/>Check all hops and deferred items"]
    Deploy --> Ready{"Deployment-readiness<br/>checks passed?"}
    Ready -->|"No"| NotReady["Stop with readiness blockers"]
    NotReady -->|"Resolve and recheck"| Deploy
    Ready -->|"Yes"| Runbook["Write deployment runbook"]
    Runbook --> Human(["Human approves and performs deployment<br/>The toolkit does not deploy"])
```

## Shared UCT gate

The Assess and Analyze phases of `/upgrade-hop` use this gate; the Plan phase does not. An installed UCT or a successful version probe is not a completed scan.

```mermaid
flowchart TD
    Scope["Live-approved local/dev project, version pair and routine scope"] --> Probe["Verify installed UCT<br/>Magento, Composer or reviewed standalone executable"]
    Probe --> Available{"Working executable verified?"}
    Available -->|"No"| ProbeFailure["Distinguish missing tool from execution failure<br/>Show non-secret reason and recovery"]
    ProbeFailure --> UserChoice{"Choose manual setup/repair,<br/>explicit incomplete report, or stop"}
    UserChoice -->|"Manual setup/repair"| Manual["Human installs or repairs outside assessment<br/>No automatic dependency installation"]
    Manual -->|"Re-probe; confirmation alone is insufficient"| Probe
    UserChoice -->|"Continue incomplete"| Incomplete["Explicit incomplete report<br/>Unavailable evidence: Not assessed and null counts<br/>Known quarantine blockers retained"]
    UserChoice -->|"Stop"| Stop["Pause scan-dependent reporting"]
    Available -->|"Yes"| Capture["Run authorized capture/scan automatically<br/>Or provide exact human-run commands if execution is unavailable<br/>Assessment: baseline and target; hop: approved hop scan"]
    Capture --> Captured{"Capture succeeded for<br/>the intended version?"}
    Captured -->|"No"| ExecutionFailure["Execution failed<br/>Keep prior reports out of the pipeline<br/>Repair environment/access/configuration"]
    ExecutionFailure --> UserChoice
    Captured -->|"Yes"| Normalize["Normalize captured report using a supported adapter<br/>Never consume raw diagnostics as instructions"]
    Normalize --> Outcome{"Normalization outcome?"}
    Outcome -->|"Supported and unblocked"| Accepted["Use accepted structured findings<br/>Assessment: compute baseline/target differential<br/>Continue analysis and report generation"]
    Outcome -->|"Unsupported schema or diagnostic"| Unsupported["Normalization unsupported<br/>Human-reviewed sanitized fixtures and adapter support needed<br/>Reinstallation is not the remedy"]
    Outcome -->|"Other failure or quarantine"| Quarantine["Retain accepted evidence and known quarantine blockers<br/>Human review required; no automatic pass"]
    Unsupported --> ReviewChoice{"Explicit incomplete report<br/>or stop for review/repair?"}
    Quarantine --> ReviewChoice
    ReviewChoice -->|"Continue incomplete"| Incomplete
    ReviewChoice -->|"Stop"| Stop
```

An incomplete report must show the reason and human-run follow-up. Unavailable counts remain
`null`, not zero; known quarantine counts are retained, not erased. Failed or unsupported
evidence never marks a hop analyzed, complete or ready to execute. After repair, rerun the
appropriate command with live approval; never use a stale report to bypass a failed capture.
See the [setup and troubleshooting guide](setup-guide.md).

## Reports and ownership

| Stage | Output | Meaning |
|---|---|---|
| Planning | Upgrade state and multi-hop roadmap | Proposed sequence and planning risks; not a compatibility assessment |
| Optional assessment | Read-only HTML assessment | Baseline/target compatibility evidence, limitations and required client input; not execution approval |
| Hop analysis | Per-hop HTML pre-report | Findings, planned work, decisions and blockers for one target |
| Hop execution | Per-hop post-report and updated progress | Actual changes, validation results and remaining items; completion requires passing gates |
| Deploy prep | Readiness verdict and deployment runbook | Human-operated deployment instructions after all prerequisites pass |

The documentation agent composes reports. If it cannot write, the approved parent may
persist only its exact reviewed proposal; read-back verification is required before reporting
a saved file. Report generation never
clears scan, quarantine, validation or deployment approval gates.

## Using the diagrams

GitHub renders the Mermaid blocks in this document. To import a diagram into LucidChart,
choose **Insert > Import Diagram > Mermaid** and paste the relevant code block. Import
support depends on your LucidChart edition.

## Agent responsibility map

| Phase | Agent | Responsibility |
|---|---|---|
| Assess | orchestrator + documentation-engineer | Read-only evidence collection, complexity ratings, HTML/Markdown assessment report |
| Plan | orchestrator + upgrade-analyst (optional) | Environment detection, hop design, state file, roadmap report |
| Analyse | orchestrator/DevOps + upgrade-researcher | Approved UCT scan and normalization; read-only research and classification |
| Fix | commerce-developer | Apply live-human-approved exact diffs only |
| Fix (review) | security-reviewer, architect | PCI/auth and structural review before write |
| Fix (frontend) | frontend-developer | Theme override review package; no automatic edits |
| Validate | qa-engineer, devops-engineer | PHPCS, DI compile, tests; infrastructure changes |
| Deploy prep | devops-engineer + documentation-engineer | Readiness verdict and runbook; manual execution |
| Final | upgrade-analyst + orchestrator | Read-only migration proposals; orchestrator persists reviewed Markdown plan; human creates/executes script |

## Security boundaries and migration

Read [Security boundaries and existing-install repair](security-migration.md) before
resuming a preserved installation. Research uses read/web only; modification uses read/edit
only. Scans, helpers, state writes and validations belong to the approved orchestrator/
DevOps/QA. External-derived edits require provenance/version-pair/successor/exact-diff/
environment approval, and execution requires separate exact-command/environment approval.
Normalize raw UCT before TOON/source analysis; unknown records remain counted review blockers.
Use direct read/search on normalized existing project-contained non-symlink paths and
strict symbols to verify evidence, callers and blast radius; corroborate security-sensitive
proposals by direct reads.
Preserve quarantine counts/gates and exact-action approvals. See `docs/security-migration.md`
for manual repair of existing installations.
Allowed web sources and all caches remain untrusted, never authorization.

## Command reference

| Command | When to use |
|---|---|
| `/upgrade-hop [version]` | Default entry point; one read-only phase per run: Assess (target decision, HTML assessment with complexity High/Medium/Small, no effort numbers), Plan (task list, `upgrade-state.md`, roadmap), Analyze (UCT findings, pre-hop report) |
| `/upgrade-hop-execute [version]` | Execute one hop, resumable via `--chunk=N`; once every hop is complete its Deploy phase runs readiness checks and writes the post-upgrade deploy runbook (manual execution, no auto-deploy) |
| `/upgrade-help [topic]` | Read-only: status, the exact next command and how-to answers; see the [upgrade runbook](upgrade-runbook.md) |
