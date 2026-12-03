# Email ownership and safe identity linking — implementation contract

Status: **OAuth implicit-link prevention implemented on this branch; email verification is NOT implemented yet.** Do not treat this branch as completing account pre-hijacking remediation.

## Threat model and security invariants

1. An unverified email string is not an identity. Registration must not provide authenticated access, claim trusted affiliations, or permit OAuth auto-linking.
2. Google `email_verified` verifies the Google identity's email claim, but never authorizes merging it into an existing local account; use provider subject to authenticate previously linked Google identities.
3. An explicit Google link may be initiated only within an authenticated, recently reauthenticated local session, bound to an anti-CSRF state and the initiating session. Reject any provider subject belonging to a different account.
4. A registration initiated by somebody who does not control the address must not leave that person's chosen password usable after the real mailbox owner verifies or reclaims the address. A verification link alone must NOT activate an attacker-created password account.
5. All email proof tokens: CSPRNG 32 bytes; SHA-256 digest only in DB; single-use, short expiry (e.g. 15 minutes), purpose-bound, throttled, and atomically consumed.
6. Use Resend `EMAIL_DELIVERY_MODE=resend` in production. Verify the sending domain (SPF/DKIM) and keep credentials in a secret store. Do not log tokens or full URLs.

## Recommended registration flow

- Store pending registration separately from active users, rather than creating an authenticated user record before verification. Pending record contains email, password hash, expiry, and a browser-bound registration proof. Do not create user data or reserve permanent public handle during this stage.
- Send a single-use verification challenge via Resend. To activate, require both possession of the emailed token and the browser-bound initiation proof (or another explicit user-initiated credential confirmation). An unsolicited email link on its own cannot activate an attacker-selected password.
- A rightful mailbox owner must be able to begin a fresh registration or safe recovery even if somebody else initiated a pending signup for the same address. Never automatically attach the existing pending person's password or data.
- Verify that email-related token consumption and user creation occur in one transaction. Don't leave login open for pending addresses; don't let password resets authenticate an unverified pre-created account without replacing the pending credentials and invalidating other proofs.
- For existing legacy accounts, do NOT blindly backfill `email_verified_at` from email presence. Existing Google-linked accounts may be verified from trusted provider records only after review; other accounts need a re-verification/recovery rollout.
- Return neutral API responses for resend/recovery to avoid account enumeration. Apply IP, email, and mailbox-target rate limits, with delivery suppression and monitoring.

## Disposable/fake emails

Verification demonstrates access to a mailbox at that moment, NOT permanence or that the address belongs to a particular person. Resend is an outbound delivery provider, not a disposable-email classifier.

Optional signals: basic syntax/domain validation; DNS MX or documented A fallback; a maintained, periodically refreshed disposable domain dataset; bounded abuse-rate telemetry; optionally a reputable email-risk service. Block only highly confident abusive patterns or apply friction; maintain allowlists and review/appeal paths. Do not hard reject role aliases, custom domains, plus addressing, or catch-all domains. No domain list can detect all disposable inboxes, and real mailbox ownership may change with time.

## Release gates

- Dedicated integration tests for attacker-created pending registration -> victim email link (no activation), victim self-registration/recovery, expired/replayed tokens, simultaneous verify requests, malformed tokens, and email send failure.
- Integration tests for Google same-email conflict (no provider linkage), explicit authenticated link, cross-account link rejection, session fixation/CSRF, linked provider sign-in, and logout/session revocation.
- Frontend signup/verification/resend/recovery UX and generated OpenAPI client contract updated together.
- Run schema migrations, typecheck, unit tests, live PostgreSQL auth tests and browser flows before merge. Deploy backend before frontend. Preserve old user accounts via an explicit migration/notification strategy.
