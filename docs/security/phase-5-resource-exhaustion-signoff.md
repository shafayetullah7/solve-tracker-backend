# Phase 5 — Resource exhaustion and rate-limiting review

Scope: backend security branch `security/phase-5-resource-limits`. This is a code-level review and automated regression gate, not a production load test.

## Implemented controls

- Memory-backed authentication, import, assessment-attempt, discovery search/read, public discovery, and topic-copy rate limiters: capacity stays at 10,000 live keys per limiter. Instead of scanning every key for every request, entries are pruned periodically (30 seconds), with capacity-triggered full scans throttled to at most once per second, while accessed keys expire immediately. Read-only probes do not create new limiter keys.
- JSON body parsing: 16 KiB for authentication; separate 9 MiB parser for `POST /learning/imports/preview` and `PUT /learning/guides/:guideId/nodes/:nodeId/content/import`, while other JSON requests retain the standard parser limits. The portable JSON schema continues to enforce its 8,388,608-character source limit, supported block types, and aggregate complexity checks.
- Discovery: existing per-user read/search limits, per-client public discovery limits, and per-user copying limits remain enforced. Request page numbers are bounded at 1,000 and page sizes at 100 or lower; search text and topic filters are bounded.
- Problem/topic/guide list queries: page number capped at 1,000, page size capped at 100. This bounds SQL offsets; use keyset pagination if exceptionally deep browsing becomes a product requirement.
- Database: application PostgreSQL pool is limited to 10 connections, a 5-second connection-establishment timeout, 30-second server-side statement timeout, and 30-second idle-in-transaction timeout.
- Discovery cache: expiration sweep is periodic instead of O(cache size) on every read, while requested entries still expire immediately and capacity eviction still applies.
- Uploads: existing Multer memoryStorage image upload restrictions (5 MiB maximum, one file) are preserved.

## Verification

The branch's required GitHub Actions workflow runs type-aware lint, backend build, unit tests, end-to-end tests, PostgreSQL-backed learning/import/auth/discovery integrations, database migration checks, and OpenAPI contract validation. Relevant regression tests cover limiter expiry and capacity, oversized import rejection, a valid >100-KiB portable JSON import, and bounded paging.

Release gate: require a **successful full CI run on the final branch head**, not merely successful unit tests or a previous commit. Do not merge until this condition is met.

## Deliberate operational limitations

1. **Per-process counters:** in-memory rate limits are not coordinated between workers or replicas. A future multiple-worker/multiple-replica deployment needs shared/atomic rate-limiting state or an edge/API-gateway rate limiter. A single backend process does not have this cross-process issue.
2. **Edge protections:** CDN/reverse-proxy connection limits, request timeouts, distributed denial-of-service controls, and protection of unauthenticated `/health/ready` (which queries PostgreSQL) must be configured at deployment. These are not established by the application CI.
3. **Database guardrails:** timeout values need production latency monitoring; a genuine long-running maintenance operation should not use unrestricted application request paths. Pool limits are per backend process, not a cluster-wide connection budget.
4. **Load capacity:** this phase adds bounded resource behavior, not a validated throughput promise. Realistic concurrency/load tests and PostgreSQL monitoring are still required before claiming production capacity.
5. **No new infrastructure:** Redis, distributed workers, an API gateway, and background job infrastructure were intentionally not introduced for this single-server-oriented phase.

No migration, PR creation, or merge into `main` is included in this phase.
