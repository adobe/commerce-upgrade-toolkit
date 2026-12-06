---
name: upgrade-assessment-pdf
description: "Documentation engineer composes client-shareable print assessment for **every pre-hop plan**, from its verified evidence. Not generated after hop execution."
---

# Skill: upgrade-assessment-pdf

Documentation engineer composes client-shareable print assessment for **every pre-hop
plan**, from its verified evidence. Not generated after hop execution.

Read @.github/skills/report-branding/SKILL.md
Read @.github/instructions/write-scope.instructions.md

Outputs:
- Print HTML `.github/reports/hop-{n}-{from}-{to}-plan-assessment.html`
- PDF `output/pdf/Adobe Commerce - Upgrade Analysis Report - {projectName} - Hop {n} ({from} to {to}) Plan.pdf`

Confirmed state Project Information names, no directory fallback. No emoji/cost/hour/duration/
internal tool details/session notes/secrets. Shared white/red cover, tokens/status/blockers.
Incomplete source stays **Incomplete - UCT Not assessed**, unavailable counts/follow-up.

## Steps

1. Compose print HTML; use **Document report persistence handoff** when unable to write.
   Approved parent verifies read-back before conversion.
2. Orchestrator under approved routine/conversion scope (otherwise human runbook):
   `node .github/scripts/html-to-pdf.mjs "<print.html>" "<final.pdf>"`.
   Documentation role never executes converter.
3. Verify PDF exists and is readable. Exit 3 means no browser; preserve HTML and exact
   non-secret error, never claim PDF success. Do not install converter/browser automatically.

## Print HTML requirements

Standalone system-font CSS, no network/JS; verify A4 cover/no overflow/readable status/wrapped cells.
Embed shared branding tokens plus:
```css
@page { size: A4; margin: 25mm 18mm 22mm 18mm;
  @top-left { content: "Adobe Commerce Upgrade Assessment {date}"; font-size: 9pt; }
  @top-right { content: "{clientName}"; font-size: 9pt; }
  @bottom-right { content: counter(page); font-size: 9pt; } }
@page :first { margin: 0; @top-left { content: none; }
  @top-right { content: none; } @bottom-right { content: none; } }
.cover { box-sizing: border-box; height: 297mm; padding: 25mm 18mm;
  border-top: 4mm solid var(--brand-accent); background: var(--report-surface);
  color: var(--report-ink); }
h1 { page-break-before: always; }
.cover h1 { page-break-before: auto; color: var(--report-ink); border: 0; }
table { width: 100%; border-collapse: collapse; font-size: 9pt; table-layout: fixed; }
tr { page-break-inside: avoid; }
thead { display: table-header-group; }
td, th, code { overflow-wrap: anywhere; word-break: break-word; }
body { margin: 0; font-family: var(--report-font); font-size: 10pt; color: var(--report-ink); }
```
No separate cover page-break-after: next h1 owns the break. Whole chapters remain splittable.
Escape client/evidence strings even inside CSS content; no untrusted HTML/script interpolation.

## Document structure

Cover: Adobe Commerce / Upgrade Assessment, confirmed client/date/hop pair and persistent
evidence/blocker summary. TOC: clickable `#sec-x` numbered anchors. Preserve:
1. **Introduction** — purpose, audience, context (edition/hosting/pair), objective.
2. **Code Compatibility Assessment** — fixed 2.1 target-PHP, 2.2 target-Commerce UCT.
   Severity/count/example tables. PHPStan/PHP findings come from assessment or approved
   separate report evidence, never audit-only raw UCT JSON. UCT uses normalized accepted
   records plus numeric raw error/warning summary, with analyst-vs-tool classification note.
   Apply `upgrade-assessment` **PHP compatibility** filtering: target-PHP failures only,
   excluded level/type-noise total, static-not-runtime limitation. PHP Not assessed stays
   rendered with reason/approved human follow-up.
3. **Cloud Services Upgrade** — current/confirmed required/action for PHP, DB, search,
   Redis/Valkey, RabbitMQ, Composer, Varnish/Fastly; commentary for changed services, n/a
   for genuinely non-Cloud scope.
4. **Core Upgrade** — current/target, boundary reason and verified changes.
5. **Third-Party Compatibility** — module/install method/vendor/comments, exact support/
   update/unknown/core replacement and provenance.
6. **Custom Modules** — removal table with reason/owner confirmation; upgrade table by area
   with required changes. Unreviewed decisions marked "To confirm with client".
7. **Composer Updates** — proposed metapackage/PHP/plugin/repository/package changes.
8. **Patches** — hotfix/composer patches keep/remove/re-roll proposals and verified reasons.
9. **Upgrade Delivery Outline** — relative complexity matching HTML, staged Composer/
   extensions/patches/custom work, QA/regression/go-live prep; no invented timetable.

Sections without completed evidence retain **Not assessed**, reason and human-run follow-up;
counts stay unavailable, not zero. "None identified for this hop" only after completed
checks support it. Keep plain-language quarantine blockers and every gap visible; never
hide limitations. End with **This report is not proof of production readiness.**
and `Generated by Adobe Commerce Upgrade Toolkit`.
