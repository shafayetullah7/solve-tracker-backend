# Phase 1 — Email ownership and OAuth security release runbook

Status: **Phase 1 backend and frontend were merged into `main` on 2026-12-03. Production deployment and real Resend verification are not yet confirmed.** This runbook documents operational release gates, not a record of production deployment.

## Compatibility and deployment ordering

1. Back up PostgreSQL and verify restore into a disposable environment. Record exact backend/frontend SHAs.
2. Apply the canonical Drizzle migration on the backend (additive: `users.email_verified_at`, pending registration and verification challenge tables). Run `pnpm db:check` and ensure `pnpm db:generate` creates no new migrations.
3. Configure a Resend verified sending domain and proper SPF/DKIM (follow [Resend setup with placeholder examples](resend-setup.md)). In production set `EMAIL_DELIVERY_MODE=resend`, `RESEND_API_KEY`, `RESEND_FROM`, HTTPS `FRONTEND_ORIGIN`, secure `__Host-*` cookie policy. Never use testing or development keys or mock delivery in production.
4. Deploy backend API before frontend. This is a **breaking contract** for registration: `POST /auth/register` now returns 202 with `registrationId`, not 201 with an activated user. Coordinate cutover, avoid stale frontend clients, and verify cache/CDN behavior.
5. Deploy compatible frontend with `/verify-email`, same-origin API and explicit Google-linking UI. Test signup, Resend mail, manual activation, login, recovery and Google accounts on actual HTTPS origin.
6. Reconcile existing user accounts: preserve existing sessions and profiles. `email_verified_at` remains NULL for legacy password accounts until explicit proof. Never backfill based only on email strings. Legacy session can request verification from profile. High-risk actions, including new Google linking, require verified email; communicate the change.
7. Ensure `pnpm auth:cleanup` runs periodically under a restricted service account, with a short-lived DB role or minimal privileges; it removes expired pending signups and consumed/expired legacy challenges. Run/monitor once initially, then on a conservative interval. Apply mail delivery and account-risk monitoring.
8. Verify both branches against the same backend/frontend revisions on a disposable PostgreSQL DB. Test negative cases, two-browser spoofing, expired/replayed tokens, cookie prefetch, wrong Google identity, wrong-password linking and same-session restriction.
9. For emergency rollback: roll frontend back before backend only when previous backend still provides old registration contract; otherwise coordinated rollback is required. New additive DB tables/column may remain in place; **do not drop migrations in production**.

## Security and operational limitations

- Resend confirms provider acceptance, **not** mailbox delivery or whether an address is permanent. Confirmation comes exclusively from consuming the email proof plus the initiator cookie.
- The activation cookie binds to the initiating browser. Users verifying on another browser/device must safely restart signup in that browser; do not activate somebody else's pending credentials from an unsolicited link.
- Password accounts created before this migration remain legacy-unverified, not presumed owner-verified. Password reset alone does not retroactively prove pre-existing accounts were always controlled by the current mailbox owner; sensitive changes require email proof.
- The application uses process-local request limits; distribute or front them with shared edge controls if deploying multiple replicas. Configure a mail-spend cap and alert on bounces/spikes.
- The disposable email check is an optional abuse signal, not a substitute for inbox proof. Do not hard block all personal domains, plus-tag addresses or unknown domains.
- `TEST_EMAIL_OUTBOX_FILE` must be unset in production. Mock outbox writing is restricted to `NODE_ENV=test` and a `_test` PostgreSQL database; fixture files can contain raw secret challenges and must never be uploaded to artifacts or logged.
- Do not claim all possible account pre-hijacking avenues are fixed until cross-user, concurrency and production proxy/cookie tests are complete.

## Sign-off gates

- [ ] Both branches: TypeScript, lint, unit tests and build green at current heads
- [ ] Drizzle canonical snapshot checked for no drift; migration runs twice successfully
- [ ] Backend: disposable PostgreSQL ownership adversarial tests pass
- [ ] Google OAuth HTTP integration passes with same-session, reauthentication and collision tests
- [ ] Frontend: browser and live same-origin acceptance against security backend pass
- [ ] Generated OpenAPI and frontend type contracts match
- [ ] Live Resend mail verified with test-owned inbox (no secret in URL logs)
- [ ] Existing account migration/recovery tests complete and rollout notified
- [ ] Release and rollback rehearsed in staging

No production credentials, inboxes, or deployment resources are available in this repository. Keep signoff incomplete until independently checked.

## Practical preflight before production deployment

Run from a controlled backend environment with production-shaped configuration. These checks do **not** send email, perform migrations, or print environment secret values:

```sh
pnpm auth:preflight
pnpm auth:preflight:db   # optional read-only report: counts only, no user addresses
```

The first command validates production-only configuration, HTTPS origin, secure host-only cookies, separate signing secrets, Resend mode/sender shape, and absence of the mock email outbox. The second additionally queries account counts over the configured PostgreSQL connection. It requires read access to `users` and the additive verification migration to be applied. Neither command proves that the sender domain is verified or that a message reaches the inbox.

In the Resend console, verify sender-domain status and SPF/DKIM, configure sensible delivery monitoring, and confirm provider permissions. Using a **new account and an inbox you control**, exercise registration, inbox receipt, expiry, resend and activation with the live HTTPS frontend; then ensure login succeeds only after activation. Do not paste credentials or verification tokens in issue trackers or CI logs.

Inspect the aggregate `legacy_password_unverified` count (not email addresses) before enabling enforcement for existing accounts. Validate profile-initiated verification and password reset on an explicitly authorized staging user. Check that no existing account is silently marked verified or forcibly deleted. Keep verified-email gating for higher-risk actions and do not infer past email ownership from an existing password session.

### Still manual

- Actual DNS/Resend domain verification and successful real inbox delivery
- Staging PostgreSQL backup/restore, forward migration and rollback rehearsal
- Legacy-user remediation communication, account-recovery path and release window
- Reverse-proxy TLS, cookie, CSP, logging and privacy verification

