# Phase 2 — Authorization security sign-off

**Scope:** Backend code-level authorization and public/discovery visibility.  
**Branch:** `security/phase-2-access-control` (based on `security/phase-1-production-readiness`).  
**Status:** **Conditionally complete — code-level sign-off requires the latest branch CI at HEAD to pass.**  
**Merge/deployment:** Neither performed as part of Phase 2.

This is a targeted source review and automated regression assessment. It is **not** an independent production penetration test, complete formal proof of every route, or a production security certification.

## Inventory and coverage

Source inventory includes all 21 `*.controller.ts` entry points in the backend tree: app/health, authentication and Google RISC, assessments and attempts, guides and portable imports, private notes and activity/checklist responses, learning images and media, problems/topics/progress/profile, public and authenticated discovery, and reference platforms. Detailed private/public policy mapping is in [phase-2-authorization-inventory.md](phase-2-authorization-inventory.md).

| Risk / asset | Enforced boundary | Relevant automated evidence | Confidence |
|---|---|---|---|
| Private guides, nodes and nested assessments | Session-owned guide and matching nested IDs; owner-scoped repository operations | `test-learning-privacy-integration.mjs`, `test-learning-integration.mjs` | Regression verified |
| Soft-deleted learning and concurrent tree updates | Owner-only recovery, persisted structure revision and user-row locking | `test-learning-privacy-integration.mjs` | Regression verified |
| One-shot import preview and export | Owner-scoped preview claim with PostgreSQL row lock and transactional consumption | `test-learning-privacy-integration.mjs`, `test-learning-integration.mjs` | Race regression verified |
| Profile entries and media attachment | Per-user profile entry IDs; uploader ownership | `test-profile-integration.mjs`, `test-learning-media-references.mjs` | Regression verified |
| Private activity responses and images | Guide+owner+enrollment joins; user-owned media reference | Code review of `learning-activity-responses.service.ts` and `learning-images.service.ts` | Source-reviewed; dedicated hostile activity-block matrix not exhaustive |
| Authenticated discovery direct reads, comparisons, copies | Viewer session, share visibility and viewer-initiated block policy | `test-discover-public-integration.mjs`, `test-discover-people-integration.mjs` | Regression verified |
| Following list and follow mutation | Viewer-initiated block, filtered database pagination/count | `test-discover-follow-integration.mjs`, `follows.service.spec.ts` | Regression verified |
| Anonymous public web | Explicit public-web opt-in; owner visibility; is-public per topic | `test-discover-public-integration.mjs` | Regression verified |
| Authentication / account ownership | Email challenge/browser proof, signed-in actor, OAuth session | `test-auth-integration.mjs`, `test-email-ownership-integration.mjs`, `test-google-oauth-integration.mjs` | Phase 1 regression verified |

All cross-account tests operate on **disposable PostgreSQL `_test` databases** with separately authenticated test users. HTTP tests assert both forbidden reads and forbidden mutations; real existing IDs, mixed parent-child IDs, concurrent writes, visibility downgrade and soft deletion are included. Sensitive production identities and provider credentials are not used.

## Fixed issues

1. **Import-preview race:** concurrent commits with different operation IDs could create duplicate guides. Preview claims now serialize on the same owner-scoped row and roll back on failure.
2. **Authenticated discovery block bypass:** blocked people remained accessible by alternate activity/topic/problem/compare/copy routes. Those paths now consistently validate the viewer's block.
3. **Stale discovery recommendations and peer samples:** block/unblock invalidates the local cache; peer comparisons exclude the viewer's blocked IDs.
4. **Following escape path:** the following list and follow action previously bypassed the same block policy. Filtered database counts/pages and a follow-time authorization check close the gap.

No unrelated application architecture changes were made.

## Final CI gate

Backend `.github/workflows/learning-assessment-contract.yml` on this branch runs build, lint, unit/E2E, generated API contract checks, Drizzle migration/schema drift checks, disposable PostgreSQL integration for learning, media, privacy, profile, discovery visibility, following, auth/email ownership and Google OAuth. The security-branch Drizzle schema-drift condition has been expanded to include Phase 2 and the discovery visibility-mode integration was added.

**Record the successful HEAD CI run link and commit after it completes.** A previous commit's green CI is not sufficient to sign off later revisions.

## Residual risks, not hidden by this sign-off

- **Process-local discovery cache:** a block change invalidates this process's cache only. Multi-replica production needs shared invalidation or a short approved TTL.
- **Viewer-initiated blocking:** the existing policy is directional; it does not guarantee reciprocal restrictions, and anonymous public-web content remains independently public when opted in.
- **Cloudinary media URLs:** owner-scoped API delivery URLs do not inherently make the underlying provider URL confidential. Treat secrecy/delivery policy as a Phase 6 data-protection review.
- **Race/coverage completeness:** regression coverage exercises selected high-risk nested operations, not every possible interleaving or malicious input. Dedicated activity-block and community/aggregate visibility matrices can be expanded if the threat model requires them.
- **Production verification:** no live deployment, provider/DNS validation, external penetration test, multi-replica test or real-user staging verification was performed.

## Release decision

**Code branch:** ready for an internal merge decision only after latest CI passes.  
**Production security sign-off:** **not granted**. Requires operational staging/production gates documented in Phase 1 runbook, plus resolution/explicit acceptance of relevant residual risks.

**Next roadmap phase:** Phase 3 — Input validation, injection prevention, rich-content and SSRF review. Start from the unmerged Phase 2 branch if continuing to defer merges.
