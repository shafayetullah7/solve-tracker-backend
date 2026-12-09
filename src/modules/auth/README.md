# Auth module layout

| Path | Contents |
| --- | --- |
| Root | Module wiring, controller, shared auth service and repository, and cross-cutting auth errors |
| `credentials/` | Pending registration, existing-account email verification, and password hashing |
| `http/` | Access and request security guards, rate limiting, and the auth error filter |
| `session/` | Authentication cookies and token handling |
| `schemas/` | Zod request/response schemas |
| `google/` | Google OAuth (PKCE, state, identities, JWKS) |
| `risc/` | Cross-Account Protection: JWKS cache, SET `verifySet` + `handleVerifiedEvent`, `POST /auth/google/risc` (202) — [GOOGLE_RISC_RESULTS.md](../../../docs/GOOGLE_RISC_RESULTS.md) |

Other features import guards from `http/` (`access.guard.ts` and `auth-security.guard.ts`). `AuthModule` re-exports providers for the rest of the app.
