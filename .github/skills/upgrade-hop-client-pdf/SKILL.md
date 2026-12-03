---
name: upgrade-hop-client-pdf
description: "Applied by the `commerce-documentation-engineer` agent, immediately after it writes a hop's pre-hop HTML plan report (`-plan.html`, from `/upgrade-hop`). It is NOT generated after `/upgrade-hop-execute`. Produces a **client-shareable PDF..."
---

# Skill: upgrade-hop-client-pdf

Applied by the `commerce-documentation-engineer` agent, immediately after it writes a
hop's pre-hop HTML plan report (`-plan.html`, from `/upgrade-hop`). It is NOT generated after
`/upgrade-hop-execute`. Produces a
**client-shareable PDF** in the "Adobe Commerce Upgrade Analysis Report" format (cover page,
table of contents, numbered sections, running header, page numbers).

The PDF is generated for **every hop's pre-hop plan**, from the same data as the HTML report. Never use emoji (headless Chromium renders them as blank boxes). Never
include cost/dollar figures, internal tool names (UCA internals beyond "Upgrade
Compatibility Tool"), session notes, or secrets.

**Output paths** (same stem as the HTML report):
- Intermediate print HTML: `.github/reports/hop-{n}-{from}-{to}-plan-client.html`
- Final PDF: `output/pdf/Adobe Commerce - Upgrade Analysis Report - {projectName} - Hop {n} ({from} to {to}) Plan.pdf`

`{projectName}` / `{clientName}` come from `## Project Information` in
`context/upgrade-state.md` (Step 0 gate). If absent, ask the user; never use the repo directory name anywhere in the PDF.

Read @.github/skills/report-branding/SKILL.md
Use the shared text identity, inline tokens, white cover with red top border and status
colours. Repeat the source report's evidence status and blocker summary on the cover;
retain reasons, unavailable counts and follow-up in the relevant numbered sections.
An incomplete source report remains **Incomplete - UCT Not assessed** in print/PDF.

## Steps

1. Documentation agent: compose the print HTML (below) and use the
   **Document report persistence handoff** in `write-scope` if child writes are unavailable.
   The parent verifies the saved HTML by read-back before conversion. The documentation
   agent is document-only and never executes the converter.
2. Orchestrator (current session, routine scope; else return as a human-run runbook):
   `node .github/scripts/html-to-pdf.mjs "<print.html>" "<final.pdf>"`
3. Confirm the PDF exists. If conversion fails (exit 3 = no browser), keep the HTML and
   report the exact error — do not claim the PDF was produced.

## Print HTML requirements

Self-contained, no external CDN, no JS required. After building, sanity-check that page 1
text and evidence status are readable and the cover fits A4 without blank overflow pages.
Embed the `report-branding` token block, then include this print CSS:

```css
@page { size: A4; margin: 25mm 18mm 22mm 18mm;
  @top-left   { content: "Adobe Commerce Upgrade Analysis Report  {date M/D/YYYY}"; font-size: 9pt; color:#555 }
  @top-right  { content: "{clientName}"; font-size: 9pt; color:#555 }
  @bottom-right { content: counter(page); font-size: 9pt; color:#555 } }
@page :first { margin: 0; @top-left{content:none} @top-right{content:none} @bottom-right{content:none} }
.cover { box-sizing: border-box; height: 297mm; padding: 25mm 18mm;
  border-top: 4mm solid var(--brand-accent); background: var(--report-surface);
  color: var(--report-ink); /* NO page-break-after (h1 below breaks) */ }
h1 { page-break-before: always }  /* "Table of contents" and every numbered section are h1 → new page */
.cover h1 { page-break-before: auto }  /* REQUIRED: the cover title is an h1 too — without this it jumps to page 2 */
table { width:100%; border-collapse:collapse; font-size:9pt; page-break-inside:auto }
tr { page-break-inside:avoid } thead { display:table-header-group }
table { table-layout: fixed } td, th, code { overflow-wrap: anywhere; word-break: break-word }  /* REQUIRED: one overflowing cell shrinks the whole PDF */
.cover h1 { color:var(--report-ink); border:0 }
.cover td { background:transparent; color:var(--report-ink); border:0 }
body { margin:0; font-family:var(--report-font); font-size:10pt; color:var(--report-ink) }
```

## Document structure (mirror the reference report exactly)

1. **Cover page** — "Adobe Commerce / Upgrade Analysis Report", client name, date, hop label
   ("Hop {n}: {from} → {to}").
2. **Table of contents** — numbered section list with `<a href="#sec-x">` anchors
   (clickable in the PDF).
3. **1. Introduction** — 1.1 Purpose of the Document, 1.2 Target Audience, 1.3 Context
   (project, edition, current → target version, hosting), 1.4 Objective.
4. **2. Code Compatibility Assessment** — always render both fixed
   subsections: 2.1 PHP {targetPhp} Compatibility (PHPStan/PHP findings) and 2.2 Adobe
   Commerce {to} Compatibility (UCT scan). Each has a table: severity (Critical/High/Medium/
   Low) × count × example, from `upgrade-findings.json`/`.md`. 2.1 comes from the PHP
   section (PHPStan, plus PHPCompatibility if run); 2.2 from UCT. If PHPStan was not run,
   keep 2.1 with `NOT ASSESSED`, the reason and the human-run commands; never drop it or show
   it as clean. 2.1 lists only the findings that remain after the PHPStan baseline
   (issues already present at the current PHP are suppressed, per `upgrade-assessment` §3.1),
   notes they are not necessarily critical errors, and that it is static analysis, not a
   runtime test. State that raw UCT errors/warnings (`rawErrorCount`/`rawWarningCount`) were
   classified into these buckets.
5. **3. Cloud Services Upgrade** — table: Service | Current | Required for {to} | Action
   (PHP, MySQL/MariaDB, OpenSearch, Redis/Valkey, RabbitMQ, Composer, Varnish/Fastly) from
   the services matrix in upgrade-state.md. One bullet of commentary per changed service.
6. **4. Adobe Commerce Core Upgrade** — Upgrade Overview (Current Version / Target
   Version), Key Considerations (boundary reason from `hopPlan`, notable core changes).
7. **5. Third-Party Module Compatibility** — table grouped by functional area:
   5.1 "Target versions resolved by Composer" (`# | Package | Installed | Target (Composer) |
   Composer | Note`, fixed layout, `Not resolved` badge + numbered footnote for the reason),
   then 5.2 `# | Module Name | Installation Method (composer/app-code) | Vendor | Comments`
   (compatible version / update needed / unsupported / replaced-by-core). Source:
   `composer.json`/`composer.lock`, `upgrade-assessment.json` and marketplace-extension-analysis results.
8. **6. Custom Modules** — "Custom modules to be removed" table (# | Module | Description
   | Reason | Owner/confirm) and "Custom modules to be upgraded" table grouped by area
   (# | Module | Description | Required changes). Source: `app/code/`,
   module-inventory.md, findings per module. Draft recommendations from code evidence and
   mark anything needing a client decision as **"To confirm with client"**.
9. **7. Composer Updates** — required `composer.json` changes (metapackage, PHP
   constraint, plugins, repositories) and packages to bump/remove.
10. **8. Patches** — each patch under `m2-hotfixes/`, `patches/` or composer-patches:
    keep / remove (superseded in {to}) / re-roll, with the reason.
11. **9. Timeline for the Upgrade** — total effort (use the tier's hours; story points
    only if the project tracks them), sprint-by-sprint plan (Composer upgrade, third-party
    upgrades, patch removal, custom module fixes, QA/regression, go-live prep). Hop
    effort must match the HTML report. No dollars.


Sections with no data: keep the heading. If the check was not completed, write
**Not assessed**, its reason and human-run follow-up; counts stay unavailable, not zero.
Write "None identified for this hop" only when completed checks support that statement.
Retain all quarantine blockers and the limitation "This report is not proof of production
readiness." End with "Generated by Adobe Commerce Upgrade Toolkit".
