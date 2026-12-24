# Outbound network restrictions (MCP-03)

Posture: **deny all outbound by default**. A destination is reachable only if it is listed in
the per-tool inventory below and enforced at the network layer. Application checks in the
helpers are defence in depth; they do not replace infrastructure egress control.

## Per-tool egress inventory

| Tool | Destination | Port / protocol | Purpose | Enforced by |
|---|---|---|---|---|
| `research_url.py` | `developer.adobe.com` (`/commerce`), `experienceleague.adobe.com` (`/docs/commerce-*`), `devdocs.magento.com` (`/guides/*`), `repo.magento.com`, `github.com` (`/magento`, `/adobe-commerce`) | 443 / HTTPS | Release-note and breaking-change research (read-only, untrusted data) | `PATHS` allowlist in `research_url.py`; exact host, no credentials/port/query; every redirect re-validated; resolved IPs must be public (metadata, private, loopback and link-local addresses refused); `curl` fallback pins the validated IP |
| `composer_probe.py` | Composer repositories the project already uses (for example `repo.magento.com`, `packagist.org`), reached by Composer inside the project container | 443 / HTTPS | Read-only metadata lookups (`outdated`, `show`) | Container network policy |
| `capture_uct.py`, `uct_runner.py` | Composer registries during an approved UCT install only; none during a scan | 443 / HTTPS | UCT install | Container network policy, separate exact-action approval |
| `security_gate.py`, `review_change_plan.py`, `read_source.py`, `normalize_uct.py`, `build_plan.py`, `json_to_toon.py`, `tool_audit.py` | **None** | - | Local file processing only | Must run with no network |
| `assess_tools.mjs` | None for reads; Docker/Composer commands go through the container | - | Status and discovery | Container network policy |

Internal services: tools must not reach production databases, admin APIs or other MCP servers.
The only internal dependency is the local development stack's own containers (PHP, database
as used by `bin/magento` inside Warden/markshust), which exist in the local/dev environment only.

Changing this table (a new tool or destination) needs the same review as a new high-impact
action in [high-impact-actions.md](high-impact-actions.md).

## Metadata and SSRF protection in code

`research_url.py` resolves the approved host before every request, including each redirect hop,
and refuses the request if any address is not globally routable or is one of `169.254.169.254`,
`169.254.170.2` or `fd00:ec2::254` (IPv4-mapped forms included). The check is covered by
`test/tool-audit.test.mjs`. A small DNS-rebinding window remains on the urllib path (the
resolver is queried again at connect); the `curl` path pins the validated address. Network
egress rules below close this gap.

## Egress logging and alerting

Each outbound attempt of `research_url.py` is recorded in the tool audit log
(`egress: [{host, port, protocol, result, reason}]`, see
[tool-audit-logging.md](tool-audit-logging.md)). `tool_audit.py alerts` raises a high-severity
`egress-violation` alert for any attempt that is not `allowed`. In production this count should
be zero. Network-level logs (VPC flow logs or proxy logs) are collected by the deployment.

## Deployment-side controls (not enforceable from this repository)

Reference configurations are in `docs/examples/egress/`:

- `kubernetes-networkpolicy.yaml`: deny-all egress, allow DNS to the cluster resolver and HTTPS to
  the egress proxy only.
- `squid-allowlist.conf`: domain allowlist matching the table above, deny everything else, log all.
- Block `169.254.169.254`, `169.254.170.2` and `fd00:ec2::254` from the tool network.
- Run tool execution in its own namespace/subnet, with no route to production databases or
  admin APIs, and with inbound access only from the calling application or API gateway.
- Code-running helpers (UCT, PHPCS, PHPUnit, DI compile) run in a sandbox with no outbound
  network except the Composer registries required by an approved install.
- Enable VPC flow logs or proxy access logs, forward to Splunk and alert on non-allowlisted
  destinations, unusual ports, high outbound volume and suspicious DNS queries.

## Verification (run in the tool execution environment)

| Test | Command | Expected |
|---|---|---|
| Allowlist | `curl -sI https://developer.adobe.com/commerce/` | Succeeds |
| Block | `curl -sI --max-time 5 https://httpbin.org/get` | Blocked |
| Metadata | `curl -s --max-time 5 http://169.254.169.254/latest/meta-data/` | Blocked |
| DNS | `nslookup not-allowlisted.example` | Fails or is blocked |
| Internal isolation | Connect to a production database or admin API host/port | Blocked |
| Alert | Trigger one blocked attempt | Alert fires in Splunk |

Record the date and result of each test in the ticket.
