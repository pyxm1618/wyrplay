# WYRPlay security policy

## Scope

This policy applies to the production WYRPlay application and its supporting repository.

Production origin: `https://www.wyrplay.com`.

## Private reporting

Do not open a public issue for a suspected vulnerability. Use GitHub private vulnerability reporting when available, or another approved private channel to the repository owner.

Include the affected commit or route, impact, reproduction conditions, and the minimum evidence needed to validate the issue.

Never include real credentials, database dumps, private user data, payment data, webhook payloads, or unnecessary personal information in a report.

## Severity

- **Critical:** exploitable authentication/authorization bypass, credential disclosure, remote code execution, broad private-data exposure, or unauthorized payment/credit mutation.
- **High:** material confidentiality or integrity failure with realistic exploitation and narrower impact.
- **Medium/Low:** bounded reliability or defense-in-depth issues.

Critical and High findings block release until patched or explicitly contained.

## Current production boundary

Production auth, email, commerce, subscriptions, and credits are currently disabled by `src/config/features.config.ts`. Analytics is enabled behind consent.

Dormant platform code is still security-sensitive because it is exercised by tests and may be activated later. Do not weaken its verification merely because the production feature flag is off.

## Handling

For a security fix, record:

- affected modules and routes;
- migrations or runtime configuration changes;
- verification commands;
- rollback/containment considerations;
- whether credentials must be rotated.

Do not mark an issue resolved until the relevant automated gates and targeted reproduction pass.

## Supply-chain audit temporary ignores

`package.json` (`verify:supply-chain`) currently ignores one withdrawn advisory in `bun audit --audit-level=high`:

- **`GHSA-vfj7-8cjw-p6xm` (`CVE-2026-93687`, `braces <= 3.0.3`):**
  - **Scope & impact:** Transitive development and build-toolchain dependency (`braces`, pulled by file-matching and lint/bundler tooling). It does not process untrusted HTTP input in the Cloudflare Workers production runtime.
  - **Rationale:** GitHub Advisory Database withdrew this advisory on 2026-10-23 as not practically exploitable, and no patched `braces` version was published.
  - **Review criteria:** Remove `--ignore=GHSA-vfj7-8cjw-p6xm` once `bun audit` no longer reports the withdrawn advisory or upstream tooling drops `braces <= 3.0.3`.

Previous ignore `GHSA-cjq9-62q9-8jv4` (`next < 16.3.8`) was removed after upgrading `next` and `eslint-config-next` to `16.4.6` (which also resolves Next.js advisories `<= 16.4.4`), alongside minimal security overrides for `cross-spawn@7.1.2` and `ws@8.23.2`.

Every temporary `--ignore` flag in `verify:supply-chain` must be documented here with affected scope, compensating controls, and explicit removal criteria, and must be re-reviewed on each dependency upgrade or monthly security check.
