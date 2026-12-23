# Release security runbook

For maintainers of `@adobe/commerce-upgrade-toolkit`. The package is installed into merchant Commerce
projects, where `tools-setup` runs it next to `app/etc/env.php`, `auth.json` and the Composer home. A
tampered release therefore reaches merchant secrets, so the release path is treated as high impact.

## How a release is built

`.github/workflows/on-push-publish-to-npm.yml` runs when a pull request into `release/*` is merged.

| Job | Runs repository code | Credentials |
|---|---|---|
| `build-test` | Yes: `npm ci --ignore-scripts`, `npm test`, `npm pack` | None. No secrets, no `id-token`. |
| `publish` | No: no checkout, no install. It publishes the tarball built by `build-test`. | `id-token: write` (npm trusted publishing), under the `npm-release` environment. |

- `publish` re-checks the tarball SHA-256 produced by `build-test` before publishing with `--provenance`.
- All actions are pinned to commit SHAs and checkout uses `persist-credentials: false`.
- `npm run check:workflows` (run in CI) fails on an unpinned action, `npm install`, a checkout that keeps
  credentials, `pull_request_target`, or secrets/`id-token` in a job that runs repository code.
- Dependabot updates the SHA pins through reviewed pull requests.

## One-time setup (repository and npm administrators)

These settings are not part of the repository and must be applied by an administrator.

1. **GitHub Environment `npm-release`.** Add required reviewers from the toolkit maintainers and restrict
   deployment to `release/*` branches. Do not store an npm token in it.
2. **npm trusted publisher.** In the package settings on npmjs.com, add a GitHub Actions trusted publisher
   for repository `adobe/commerce-upgrade-toolkit`, workflow file `on-push-publish-to-npm.yml` and
   environment `npm-release`. All three must match exactly; renaming the workflow file breaks publishing.
3. **Branch protection for `release/*`.** Require pull request review, the `Test and security (Node 22)`
   check and code-owner review. Disallow force pushes and deletion.
   Add a `.github/CODEOWNERS` file naming the maintainer team for `.github/workflows/`, `.github/CODEOWNERS`,
   `package.json`, `package-lock.json` and `.claude/scripts/`; there is none yet.
4. **Retire the old token.** After the first successful trusted-publishing release, revoke the previous
   automation token on npm and delete the corresponding GitHub secret at repository and organization level.
5. **Package settings.** Require two-factor authentication and, once trusted publishing works, disallow
   publishing with tokens.

## Verify earlier releases

For each published version you want to trust:

1. Check out the matching git tag and run `npm ci --ignore-scripts`, then `npm pack --ignore-scripts`.
2. Compare the packed tarball with the published one: `npm view @adobe/commerce-upgrade-toolkit@<version> dist.integrity`
   against the integrity of your local tarball, and diff the unpacked contents if they differ.
3. Review the workflow run that published it for unexpected dependency versions.
4. Versions published before provenance was enabled have no attestation. Treat a mismatch as a
   compromise and use the response below.

## If a release may be compromised

1. **Contain.** Stop the publish workflow (disable it or remove environment approvals). Revoke or rotate the
   npm credential and any GitHub token the workflow could reach.
2. **Deprecate.** Run `npm deprecate @adobe/commerce-upgrade-toolkit@"<affected range>" "<reason>"` for the
   affected versions and publish a clean fixed version from a trusted commit. Use `npm unpublish` only if the
   registry policy allows it; deprecation keeps the evidence.
3. **Scope.** List who ran `aio commerce upgrade tools-setup` or installed the affected versions (support
   channels, merchant and partner contacts). Treat every Commerce project that installed them as exposed.
4. **Notify.** Tell affected users which versions to remove (`aio plugins:uninstall`, delete the downloaded
   toolkit folders) and that a human must rotate secrets reachable from the project root: the crypt key
   through the supported key-change procedure, Composer repository keys, Cloud tokens and the `aio` login.
   Agents never rotate keys.
5. **Escalate.** Start the Commerce Security Fire Drill and use the Commerce Team IR Readiness Template on the
   internal wiki. Record the timeline, affected versions and the root cause.
6. **Close.** Re-run `npm run check:workflows`, review the workflow history, and document what changed.
