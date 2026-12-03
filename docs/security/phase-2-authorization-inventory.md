# Phase 2 — Authorization and cross-user isolation inventory

Status: **in progress**, isolated on `security/phase-2-access-control`, based on `security/phase-1-production-readiness`. This is a targeted source inventory and test plan, not a claim that all authorization issues have been discovered. No production/staging traffic was probed.

## Authorization contract

- Authenticated endpoints must obtain the actor identity from the authenticated session (`req.auth.user.id`), never client-supplied owner/learner IDs.
- Each read, mutation, export, or secondary-resource lookup must constrain its database access to the actor or an explicitly authorized public visibility policy.
- An unknown identifier and an identifier owned by another user should have indistinguishable private-resource responses (normally HTTP 404), without leaking data.
- Parent authorization must precede nested resource selection. Supplying another guide's node, assessment, attempt, media, or block ID must not bypass ownership.
- Mutations must recheck authorization inside the transaction/locking scope when durable state changes depend on ownership.
- Public discovery is an intentional exception: enforce visibility flags, blocking, export projections, and public response schemas instead of exposing private tables.
- A 401/403 response is not enough to prove IDOR protection; tests must use **real IDs belonging to a second authenticated user**.

## Controller route surface — source reviewed

| Controller group | Actor and guard | Owned/resource boundary | Tests and follow-up |
|---|---|---|---|
| `learning-guides` | `AuthSecurityGuard, AccessGuard`; all private handlers pass `req.auth.user.id` | `LearningGuidesRepository.findOwned`, `findOwnedTree`, owner-scoped enrollments/nodes/links | Cross-user guide/tree/enrollment/export/recovery/duplicate/nested-content tests added |
| `assessments`, `attempts` | Both guards; actor derived from session | `AttemptsService.assertLearner` first checks owned guide and enrollment, validates assessment/attempt IDs | Cross-user assessment, draft, attempt reads, attempt creation tests added |
| `learning-notes`, `learning-activity-responses`, `learning-checklist-progress` | Both guards; actor derived from session | Owner-scoped guide/node/enrollment joins | Cross-user note reads/deletion and checklist reads added; activity-block mutations remain for later fixture expansion |
| `learning-images`, `media` | Both guards; actor derived from session | Owned guide/media joins and `MediaRepository.findOwned` | Confirm ownership predicates; image link/Cloudinary **public URL confidentiality** is a separate data-protection concern |
| `learning-portability` | Both guards and import-rate guard | Owner-scoped import/commit and guide export/copy | Export and guide duplication denied across accounts; import ownership requires dedicated preview fixture |
| `problems`, `topics`, `progress` | Both guards; actor derived from session | User-owned problem/topic queries and owner-specific progress | Existing learning/privacy integration covers cross-user problem references; deepen mutation coverage |
| `profile`, `auth` | Both guards for `users/me`; sensitive auth routes with login or access guards | Session actor, owner-scoped profile rows, credentials and sessions | Verify foreign work/education entry identifiers and sensitive update behavior |
| `discover`, `people` | Auth/visibility/mode/rate guards | Explicit discovery eligibility, block state and public projection | Existing privacy test checks public response fields and hidden learning identifiers; adversarial visibility matrix to expand |
| `public/people` | Intentionally no `AccessGuard`, uses discover-full-mode and public rate guards | Explicit public visibility and bounded projections | Public response scan already exists; test hidden profiles and owner blocked views |
| `platforms`, `health` | Public/reference or health-only service endpoints | No private ownership resource | Confirm intentional public exposure |
| Google RISC webhook | Signed Google event verification, not session-cookie user auth | Google provider subject and event validation | Separate webhook threat model, not standard private IDOR route |

## Confirmed findings at this step

1. The sampled private controllers consistently use authenticated actor identity; source inspection did **not** establish an exploitable IDOR in these paths.
2. Nested assessment and attempt reads authorize the parent guide before accessing attempt content. Existing services also check the assessment/guide combination.
3. The existing PostgreSQL privacy test included some cross-user checks; Phase 2 expands those checks to real nested identifiers and unauthorised mutation attempts.
4. Further verification is required for profile entry mutation IDs, media provenance and upload authorization, activity response blocks, and public discovery visibility. Do not mark Phase 2 fully signed off yet.

## Execution stages and exit gates

- **2.1 Surface inventory:** map protected/public controllers, actor provenance and ownership joins — initial review completed.
- **2.2 Cross-user API matrix:** independently authenticated owner/attacker; real IDs for guides, nodes, assessment, attempts, notes, media, topics, problems and profile entries. Require no cross-account read/write.
- **2.3 Nested and race scenarios:** mixed parent-child identifiers, concurrent changes, soft-deleted resources and import/export; ensure ownership remains transactionally authoritative.
- **2.4 Discovery/public projection:** exercise no-sharing, sharing, blocked users, public web and search responses; reject leakage of private notes/guide IDs, answer keys and unpublished content.
- **2.5 Remediation:** fix only reproducible service/repository enforcement gaps, add regression tests adjacent to the fault.
- **2.6 CI and sign-off:** migrations, integration tests, lint, build, endpoint inventory and public exposure assertions pass; report any unverified environment/deployment cases.

## Step 2.3 — Nested IDs, soft deletion and concurrent mutations

**Code finding and remediation:** `LearningPortabilityService.commitImport` previously read an unconsumed owner-scoped preview, performed a separate guide import mutation, and then deleted the preview. Two simultaneous requests with *different operation IDs* could both read the same preview and create duplicate guides before either deleted the preview.

The service now locks the owner-scoped preview row in a PostgreSQL transaction, executes the existing user-locked guide mutation, then consumes the preview within the same outer transaction. The losing request sees no preview and returns 404. If the mutation fails, the preview remains available because consumption is rolled back. This deliberately does not introduce a new generic locking framework.

**Expanded PostgreSQL integration coverage:**
- Reject a curriculum node belonging to one guide when used as a parent under another guide owned by the same user.
- Reject node content and assessment/attempt identifiers transplanted between different guides.
- Allow exactly one of two concurrent node writes at a single expected structure revision; verify no partial second node was committed.
- Soft-delete a node, confirm normal content reads reject it, verify only its owner can view recovery metadata and restore it.
- Reject a second user's attempt to commit an owned import preview.
- Commit the same preview concurrently with two different operation IDs; exactly one import succeeds and exactly one new guide persists.

**Gate:** `node scripts/test-learning-privacy-integration.mjs` in the full backend CI workflow, backed only by disposable PostgreSQL. This step is not signed off until the latest branch CI run succeeds.

## Step 2.4 — Discovery visibility and authenticated block boundaries

**Confirmed issue:** The authenticated `/people/:handle` profile read checked whether the requesting viewer had blocked the subject, but sibling endpoints for activity, topic boards, public-topic details, public-topic problems, peer comparisons and topic copies did not consistently enforce the same block policy. A logged-in viewer could still use direct URLs to inspect or copy a profile they had blocked, despite that profile being removed from discovery search.

**Remediation:** Each affected authenticated path now receives the actor from the session and invokes `DiscoverSafetyService.assertNotBlocked(viewerId, subjectUserId)` before retrieving or mutating subject data. `PeopleCopyService` and `CompareService` reuse the existing safety service rather than introducing a new authorization mechanism. Peer benchmarks also exclude blocked IDs.

**Cache issue:** `/discover/for-you` uses an in-process cached recommendation payload. Block/unblock now increments the discovery cache version after database mutation, invalidating previously cached recommendations within that process. This does **not** provide instantaneous invalidation across multiple server replicas; multi-instance deployments require shared invalidation or a deployment-approved short cache TTL.

**Anonymous public web remains opt-in:** `/public/people/*` has no authenticated viewer and cannot apply a viewer's personal block list. Access continues to require `users.public_web=true`, the appropriate `practice_visibility` setting, and `topics.is_public=true` for individual topic content. The API omits private topic IDs and private profile fields.

**Regression coverage:** `scripts/test-discover-public-integration.mjs` now exercises real seeded profiles and topics, including blocked direct routes and copies, the cached-discovery version change, unblocking, anonymous public-web opt-in, guessed private topic IDs, and visibility downgrade from topics to summary. This script is run within the existing disposable PostgreSQL backend CI workflow.

**Policy note:** The existing block model is *viewer-initiated* (`blocker_id -> blocked_id`). This phase makes that direction consistent across authenticated discovery. A stronger reciprocal block policy (preventing a blocked target from seeing the blocker's otherwise shared content) is a separate product/security decision; do not silently change it under an IDOR fix.

**Exit gate:** Build, unit tests, migration checks, existing learning/privacy tests and the expanded public-discovery PostgreSQL regression must all pass at the branch HEAD. Production proxies and multi-replica cache behavior remain unverified.

## Step 2.5 — Targeted authorization remediation review

**Follow surfaces:** Direct authenticated discovery routes were hardened in Step 2.4, but `FollowsService` still allowed a user to follow a profile they had blocked and to list previously followed blocked profiles under `/users/me/following`. This bypassed the same viewer-initiated block policy via a separate endpoint. The follow action now uses `DiscoverSafetyService.assertNotBlocked` and the following list excludes blocked IDs **in its database count and pagination query**, not only in presentation filtering. The existing `DiscoverSafetyModule` is reused; reciprocal blocking is not introduced.

**Verification:** Unit assertions cover denied follow and pagination filter arguments. The disposable PostgreSQL integration test follows a profile, blocks it, verifies the list and total hide it, verifies a new follow is denied, and checks access returns after unblocking. This test is now part of the branch CI workflow.

**Reviewed without changes:** Learning activity responses validate parent guide ownership and enrollment before reading/writing drafts. Learning media image resolution joins the owner, guide, link and original uploader. Media upload receipts are resolved only by uploader. These ownership checks did not establish a confirmed IDOR in the reviewed paths; changing them without a failing test would add risk without evidence.

**Outstanding deployment-specific qualification:** The in-memory discovery cache invalidation is process-local. Multiple replicas require shared invalidation or a short bounded TTL. Block policy here remains one-directional per existing product semantics. Do not characterize either as fixed by this patch.

**Gate:** Do not sign off Step 2.5 until the latest backend workflow passes both the follows regression and all prior auth/learning/privacy/discovery tests.

## Test hygiene

Run HTTP/PostgreSQL tests **only** against a dedicated database with `TEST_DATABASE_URL` ending in `_test`. Registration and email delivery use a controlled mock. Never test cross-user access using a real account without authorization.
