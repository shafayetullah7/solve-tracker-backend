# Phase 1 / Step 1.1 — Identity ownership inventory and security invariants

Status: **complete as an architecture/source inventory**. This document does not mean verification, migrations, or end-to-end security behavior has been implemented. Baseline: backend `main` at `688bed72`, frontend `main` at `bb40d7f`, plus the backend `security/oauth-no-implicit-link` branch. Source-reviewed on 2026-12-03. No live environment or database inspection.

## Threat model

- An attacker registers a victim's email with an attacker-controlled password **before** the victim signs up. Later the victim opens an unsolicited verification message or signs in with Google.
- An attacker compromises an existing password session or tampers with an OAuth callback to attach their own Google identity.
- An attacker initiates many pending registrations for a victim email, monopolizing the address or exhausting mail quotas.
- A victim's email may be reused, forwarded, temporary, or become unavailable. Email reachability is not durable proof of a human's identity.
- Two simultaneous verification/recovery/OAuth requests race against uniqueness and token-consumption checks.
- Legacy accounts lack verified-email metadata; treating them all as verified would silently enshrine existing fraudulent registrations.

## Existing flow inventory

| Flow | Current code and behavior | Phase 1 decision |
|---|---|---|
| Password registration | `src/modules/auth/auth.controller.ts` `POST /auth/register` invokes `AuthService.register`; `createUserAccount` immediately inserts into `users` with Argon2 hash. No email proof. | Replace immediate user creation with bounded pending registration. No usable login/session until activation. |
| Password login | `AuthService.login` checks password/hash and creates session. No `emailVerifiedAt` check. | For new users, only verified active users can log in. Design controlled legacy compatibility separately. |
| Session/refresh | `AuthService.authenticate` and `refresh` verify JWT purpose and session DB record. | Keep revocation and rotation; ensure pending accounts cannot reach either path. |
| Password reset | `forgot` creates hashed, expiring token; `reset` consumes it and revokes sessions. `EmailService.sendReset` uses Resend when configured. | Preserve reset for verified active users; explicitly design legacy and unverified ownership recovery. Never let ordinary password reset silently activate an attacker-created pending password. |
| Google sign-in | `GoogleOAuthService.verifyIdToken` verifies signature, audience, issuer and `email_verified`; `AuthService.signInWithGoogle` first finds provider by Google subject, else checks email. | Provider subject is login identity. On branch, same-email existing account now yields conflict, not an automatic merge. This branch change is unmerged and not CI-verified. |
| Explicit Google linking | `GET /auth/google?mode=link` requires an access cookie and creates signed state with `linkUserId`; callback compares current user ID. `linkGoogleToUser` disallows a subject already owned by another user. | Require recent proof of local authentication (password reentry or equivalent), bind the callback to the initiating *session ID* (not only user ID), enforce expiry/replay protections and transaction-safe exclusivity. |
| Google-only registration | Verified Google identity creates `users` entry with null password and a provider identity. | May create directly as email verified by Google if subject/uniqueness checks are atomic. Distinguish provider-email verification from general local-email ownership lifecycle. |
| Google unlink/password setup | `unlinkGoogle` requires a password exists; `setPassword` establishes password for OAuth-only accounts. | Treat these as sensitive actions: require recent authentication; ensure account retains a working recovery path. |
| Frontend signup | `src/routes/register.tsx` invokes `authApi.register`, then navigates to `/login?registered=1`; login displays “Account created.” | Change to pending-verification screen; no false “created and ready” message. |
| Frontend auth API | `src/lib/api/modules/auth.api.ts` derives input types from generated OpenAPI and parses `account.googleLinked` / `hasPassword`. | Add verified status, pending/verification endpoints, update generated types and tests, preserve coordinator behavior. |
| Email delivery | `src/modules/email/email.service.ts` provides only `sendReset` (Resend / mock). Delivery exceptions are logged and swallowed. | Add purpose-specific verification delivery; report provider acceptance truthfully without leaking token or address. Preserve nondisclosing outward API where needed. |
| Rate limits | `AuthSecurityGuard` has IP/route limits in a process-local Map. | Add per-target/email and per-IP verification, resend and activation throttles. Consider shared storage if multiple replicas; do not let unauthenticated signups exhaust the Resend budget. |
| Schema | `users` contains email/passwordHash but no verified timestamp; `password_reset_tokens` exists. | Add nullable `users.email_verified_at` and dedicated pending/challenge entities with forward-only migration; do not overload reset tokens. |

## Required security invariants (acceptance contracts)

**OWN-01 — Identity separation.** A submitted email is an unverified claim. Pending registration never grants an active user row, access/refresh session, personal data privileges, or Google linking.

**OWN-02 — Initiation-bound activation.** Email challenge possession *alone* cannot activate an attacker's pending password. Activation requires both (a) the single-use emailed proof and (b) independently retained registration-initiation proof or an explicit flow that safely replaces the pending password with one chosen by the mailbox owner. A verification URL opened on a separate device must not silently activate the pending credential.

**OWN-03 — Subject-first federation.** Existing Google identities authenticate via provider subject, not email matching. For an unlinked Google subject, an email collision with any existing local account must not merge it. Explicit link is always a separate authenticated action.

**OWN-04 — Explicit linking is a sensitive operation.** Require recent local reauthentication and bind OAuth `state` to user ID **and session ID**. Validate PKCE, state expiry, exact initiation context and unique provider-subject ownership; reject cross-user and stale/replayed callbacks. Existing cookie session alone is insufficient for recent-auth enforcement.

**OWN-05 — Atomic, one-time proofs.** Token generated from CSPRNG (>=32 bytes), only hashed in storage, purpose-specific, <=15-minute expiry; consuming token and creating/verifying account must share transaction/locking or equivalent atomic constraints. Replays and races cannot create duplicate accounts or reattach identities.

**OWN-06 — Nonexclusive pending claims.** A pending record cannot indefinitely reserve a victim's email, create an irreversible name/handle lock, or block the rightful mailbox owner from safely initiating fresh proof. Use bounded expiration, replacement/recovery semantics and address-normalized uniqueness at activation.

**OWN-07 — Safe legacy migration.** Add `email_verified_at` nullable; never mass-backfill it from an address string. Preserve existing users' data and provide a recovery/reverification path. Do not abruptly cut off all legacy users until an account-safe rollout and migration tests are complete. Require security-sensitive changes to establish proof.

**OWN-08 — Mail delivery is not validation.** Resend confirms API acceptance, not permanent identity or inbox ownership. Use a verified sending domain and keep API keys out of logs. Only mark verified after application-side challenge completion; distinguish delivery failure from success internally.

**OWN-09 — Abuse and privacy.** Enforce per-IP, per-email and aggregate send limits; generic outward responses for resend/recovery; bounded data retention, safe cleanup, no raw challenges/verification URLs in logs, telemetry or referrers. Use `POST` for consumption to avoid link prefetch side effects.

**OWN-10 — Disposable email risk.** Basic domain validation and optional maintained disposable-domain data are auxiliary abuse signals; they never substitute for email proof and must not hard-ban all aliases, role addresses or custom/catch-all domains. No automatic absolute “real email” assertion.

**OWN-11 — Account recovery must undo pre-hijacking.** An unverified pending attacker password never becomes useful because a victim uses reset or Google. In legacy recovery, explicitly re-establish mailbox control, replace credential as appropriate, revoke sessions and invalidate outstanding proofs.

**OWN-12 — No partial rollout.** Additive migrations, backend capability, generated OpenAPI, frontend verification UX and integration tests must be compatible before strict enforcement. Backend deploy precedes frontend; no merges from unfinished security branch.

## Step 1.2 design decisions and implementation order

1. Introduce nullable `users.email_verified_at` and a separate expiring pending-registration schema. Represent token digest and initiation proof separately; optionally use a distinct email-verification-challenge table for legacy users.
2. Define authoritative normalization of addresses (trim + domain-case normalization; preserve local-part where provider-specific rewriting would be unsafe), with explicit database comparison semantics. Review current `z.email().toLowerCase()` before changing behavior because existing account indexes and historic emails already use it.
3. Define uniqueness/transaction strategy for activation, concurrent attempts, expired entries, registration re-initiation and legacy email collisions. Keep indexes minimal; do not insert inactive `users` records during signup.
4. Implement a narrow repository/service around pending registration and token issuance, then build Resend send/verify/resend flows, frontend contracts and UI.
5. Implement recent-auth and same-session Google linkage and legacy recovery once verified local accounts can be recognized.
6. Add controlled integration tests for every invariant, including adversarial two-browser verification, race/replay and provider failure.

## Explicit gaps / stop conditions

- No live PostgreSQL rows, existing user counts, actual email-delivery domain, or production deployment config were inspected. Migration/rollout must be validated against those separately.
- Source review does **not** demonstrate an existing verification email system; Resend is currently used for password resets only.
- The backend OAuth implicit-link fix on this branch is a tactical mitigation, **not complete Phase 1**.
- Do not assert that OAuth cookie state is automatically single-use: current cookie is HMAC-signed and time-bound but there is no persistence-backed used-state ledger; Google authorization codes are independently one-time.
- Do not treat `email_verified` on a Google ID token as proof that a different existing local password account belongs to that subject.
- Do not enable enforcement or merge until compatibility and failure-path tests are passing.
