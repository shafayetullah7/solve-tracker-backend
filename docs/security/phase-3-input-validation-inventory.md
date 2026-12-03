# Phase 3 — Input validation and injection prevention

**Branch:** `security/phase-3-input-validation` based on unmerged `security/phase-2-access-control`.  
**Status:** Initial high-risk input audit and link-validation hardening; not a complete injection/SSRF/XSS sign-off.

## Attack surface / first audit

| Input family | Source boundary and initial observation | Next checks |
|---|---|---|
| Rich lesson text, callouts, code and math | Strict typed block schemas with 64k text bounds; Markdown source intentionally preserved verbatim (including Rust generics and literal HTML) | Audit frontend AST-to-DOM rendering and link handling for XSS, not destructive backend stripping |
| External lesson links | Authored link schema had HTTP(S) prefix regex; portable JSON link schema only checked length | **Fixed:** shared parsed HTTP(S) URL validator rejects executable/data/file schemes, credentials, malformed authorities, control characters and backslashes |
| Problem links | Uses normalized URL parser and supported platform check | Test disguised hosts, embedded credentials, hostname homographs and redirects; no server fetch was found in this path |
| Portable JSON | 8 MiB maximum raw import; strict portable blocks, 2000 node cap, uniqueness/cycle checks; protected one-shot preview commit from Phase 2 | Probe deeply nested/bomb-like JSON, large assessment arrays and invalid payload error consistency |
| Images | User-owned Cloudinary IDs instead of arbitrary image URL; upload type checks and image magic-byte inspection | Review image dimensions/pixel decompression, SVG disallow rules, Cloudinary transformations and public delivery policies |
| Queries | Most audited repositories use Drizzle parameterized operations and guarded SQL fragments | Inventory raw SQL interpolations and dynamic identifiers; test request-derived sorting/filtering values |
| External outbound requests | URL values are generally stored, not fetched, in reviewed learning link/import flow | Search all server-side `fetch`, HTTP client, redirect-following and webhook/provider URL paths for SSRF and request forgery |

## Confirmed finding — portable link validator inconsistency

A portable JSON import could supply a link block with `javascript:`, `data:`, or otherwise invalid external URI because its schema checked `max(2048)` but not the URL scheme. The regular authoring flow's HTTP prefix check was also insufficient to reject malformed authority and embedded credentials. Import ultimately passed the link through authored normalization, but the unsafe import preview could still be accepted, producing inconsistent validation stages and avoidable risk.

**Remediation:** Both the authored link schema and portable schema now reference `learningExternalLinkUrlSchema`, which validates a complete parsed HTTP(S) URL, requires an explicit authority, and rejects credentials, leading/trailing whitespace, backslashes and ASCII control characters. No server-side URL fetch was added. Known-good external HTTP(S) navigation remains supported.

**Tests:** `learning-block-payload.spec.ts` and `learning-portable.schema.spec.ts` cover executable schemes, malformed URLs, credentials and valid HTTPS navigation. Build, lint and the existing backend PostgreSQL security CI remain the release gate.

## Step 3.2 — SQL query construction review

Reviewed the request-bearing repository paths for problems, topics, user profile, progress, learning guides and mutations, assessments and attempts, discovery/people/topic material, follows, media and authentication. Drizzle's `eq`, `inArray`, `ilike` and tagged `sql` templates keep user-controlled values bound rather than pasted into query strings.

**Reviewed high-risk constructions:**
- `ProblemsRepository.buildListWhere`: search text is escaped to a literal `ILIKE` contains pattern and passed as a bound parameter; owner predicate is mandatory. `listOrderBy` chooses only fixed columns and `asc/desc` variants. HTTP query schema uses a strict `sort`/ `order` enum.
- `LearningGuidesRepository.listOwned`: `strpos(lower(column), ${search})` binds a user search string; owner constraint is always included. The `now() - interval '30 days'` fragments are SQL constants.
- `LearningGuideMutationsRepository`: node reorder uses `sql.join` on typed, validated UUIDs and integer positions, interpolating as bound parameters rather than raw identifiers. It scopes updates to an owned guide.
- `TopicMaterialRepository`: aggregate SQL fragments embed schema-column SQL objects and numeric server constants, not arbitrary request-supplied SQL.
- `PeopleRepository` and `DiscoverRepository`: filters are assembled with Drizzle expressions and bounded public visibility conditions.

**Regression added:**
- PostgreSQL HTTP test with SQL-looking search strings (`' OR 1=1 --`, destructive and UNION syntax) confirms results do not widen or escape owner scope; ordinary literal searches still work.
- Strict query-schema unit tests reject malicious `sort` and `order` strings and bound search length while allowing the search value to remain literal text.

**Finding:** No exploitable SQL injection was confirmed in the reviewed request-facing query paths. Therefore no query rewriting or new SQL abstraction was justified. This is a **code-review and regression conclusion, not a guarantee** for every script, migration, external integration or future change. The platform-seeding SQL in `scripts/test-problems-integration.mjs` uses trusted internal catalog data, not HTTP input, and is outside these request-path tests.

## Phase 3 stages

- **3.1 Input boundary inventory and link URL hardening:** underway, first fix committed
- **3.2 Database query audit:** initial source review and regression tests completed; further edge cases can be checked during final sign-off
- **3.3 Rich content safety:** audit frontend Markdown, math, diagrams and code renderers, sanitization, safe anchors and dangerous HTML/DOM APIs
- **3.4 Import and parsing resilience:** malformed JSON, recursion, limits, partial writes and exception handling
- **3.5 Media and server-side outbound requests:** upload size/type/dimension checks, Cloudinary and SSRF analysis
- **3.6 Final security regression and sign-off:** full backend and frontend CI, report evidence and remaining risks

**Not yet verified:** browser DOM behavior or frontend rendering of imported links, external provider behavior, production CSP, image-processing library vulnerability updates, and infrastructure-level SSRF defenses.

**Merge and deploy:** Both intentionally deferred.

## Product scope update — JSON-only guide imports

Study-guide **creation by import** accepts only portable JSON v1. Removed Markdown from the import API enum, Markdown parsing from the import service, and Markdown import selection from the frontend. The PostgreSQL enum deliberately retains its historical `markdown` value to avoid data-destructive migration of existing previews. Existing Markdown **lesson-body rendering** and Markdown **export** remain separate, unchanged features. Import rate limiting, preview expiry and one-shot commit behavior are retained.
