# Plan: Dependabot security alerts and security updates

Status: **deferred until the site has its new URL** (PLAN.md §22), optional · From PLAN.md §20.4, open item 5 · Written 2026-12-22

## Goal

Hear about known vulnerabilities in the site's npm dependencies and GitHub Actions, and get a fix PR for them without waiting for the weekly version updates.

## Where things stand

- **Version updates are on** (`.github/dependabot.yml`): npm and Actions weekly on Mondays, grouped, with TypeScript and `@types/node` majors held back.
- **Dependency graph and alerts:** off. `GET /repos/bwheel/SDN_Search/vulnerability-alerts` returns 404.
- **Security updates** (`dependabot_security_updates`): disabled.
- **Secret scanning and push protection:** already on.

## Things to know before turning it on

- The site is static. Most dependencies run only at build time (Astro, Vite, saxes, Playwright), so most advisories won't affect visitors. They can still matter for CI, which holds a token that can push to `data` and deploy Pages.
- Security PRs come as soon as an advisory is published, not on Mondays. With grouped version updates and CI on every PR, expect a few extra PRs a month.
- Security updates may propose a major version that `ignore` holds back for version updates (TypeScript 7 breaks `@astrojs/check`, §13.6.5). Such a PR fails CI rather than breaking anything. Decide whether to close those by hand or to add an `ignore` that applies to security updates too.
- Optionally, group security updates (`applies-to: security-updates` in a group), so one advisory hitting several packages gives one PR.

## Steps (each a settings change, so the owner approves first)

1. Enable the dependency graph and vulnerability alerts: `gh api -X PUT repos/bwheel/SDN_Search/vulnerability-alerts`.
2. Enable security updates: `gh api -X PUT repos/bwheel/SDN_Search/automated-security-fixes`.
3. Optional, in a PR into `rewrite`: add a security-updates group to `.github/dependabot.yml`.
4. Look at the Security tab. Triage any existing alerts: fix by update, or dismiss with a reason (build-time only, not reachable).

## Optional extras (separate decisions)

- `SECURITY.md` with how to report a problem, and GitHub's private vulnerability reporting.
- CodeQL for JavaScript/TypeScript and Actions. It mostly matters for the workflows and the small amount of client code.

## Done when

- `GET …/vulnerability-alerts` returns 204, and security updates show as enabled.
- Open alerts are triaged.
- PLAN.md §20.4 item 5 is marked done.
