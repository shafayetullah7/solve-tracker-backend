# Production installation checklist

## 1. Before merging
Confirm both dev branches pass CI. Review changes before merging to main.
Keep DEPLOY_ENABLED false in both repositories. Set frontend build variables
before merging because main publishes images.

## 2. GitHub configuration
Both repositories: DEPLOY_HOST (VPS hostname or IP), DEPLOY_PORT=22,
DEPLOY_USER=deploy, DEPLOY_ENABLED=false.
Production environment secrets: DEPLOY_SSH_PRIVATE_KEY and
DEPLOY_SSH_KNOWN_HOSTS. Generate a dedicated Ed25519 key locally; obtain
the host key from the trusted server console. Restrict production to main.
Required frontend repository build variable: VITE_PUBLIC_SITE_URL=https://practice.aponika.com.
Set VITE_API_BASE_URL=https://practice-api.aponika.com as a second frontend build variable.
Google sign-in and Discover are included in the frontend image.
GITHUB_TOKEN publishes images; VPS uses a separate read:packages credential.

## 3. VPS configuration
As `deploy`, confirm `docker --context rootless info` reports `name=rootless`
and the `rootless` context points to `unix:///run/user/$(id -u)/docker.sock`.
The user Docker service must stay available after logout. Verify that
`shared-postgres` and `solve-tracker-data` are accessible in that context.
Route the HTTPS API hostname practice-api.aponika.com to 127.0.0.1:3101 with paths unchanged.
Use a dedicated solve_tracker database. Verify database connectivity and
retain a verified backup before any migration of existing data.

Install compose.production.yaml in `/home/deploy/applications/solve-tracker`.
Install deploy/{dispatch,release,bootstrap}.sh as
`/opt/scripts/solve-tracker-{dispatch,release,bootstrap}`, root:root mode 0755.
Install deploy/rootless.sh as `/opt/scripts/solve-tracker-rootless`,
root:root mode 0644, and deploy/ssh-gate.sh as
`/usr/local/libexec/solve-tracker-ssh-gate`, root:root mode 0755.
The script directories remain root-owned. Use a `deploy`-owned application
directory and keep its configuration directory at mode 0700 and credential
files at mode 0600. The deployment scripts share the application's
`.deploy.lock`. Follow [ssh-access.md](ssh-access.md) for the forced command
and removal of the old sudo rule.

Create config/backend.env and config/frontend.env from each repository's
.env.production.example, and config/migration.env from migration.env.example.
Supply real database, JWT, Resend, Cloudinary and Google OAuth credentials on the VPS only.
Set GOOGLE_OAUTH_REDIRECT_URI=https://practice-api.aponika.com/auth/google/callback
and register the exact URI in the Google Cloud Console. See [Google OAuth](../PRODUCTION.md#google-oauth).
Never copy local development environment files or put runtime secrets in GHCR.

## 4. First deployment only
For an existing rootless installation, retain the current `images.env` and
`releases/` in the application directory. Bootstrap is for an empty installation.
Keep the stopped rootful containers and volumes for recovery until backups and
application functionality have been verified.

Merge only after approval. Confirm publish jobs succeeded for both repositories.
Use the three immutable digest references from job summaries in bootstrap.env
(no comments or blank lines). Backend and migration revisions must match.
Run `/opt/scripts/solve-tracker-bootstrap` as `deploy`.
If bootstrap fails, inspect pending state and follow recovery.md.
Verify HTTPS endpoints, direct browser API connectivity, password and Google sign-in, Discover, cookies, email and media.
Verify Cloudflare Full (strict) and avoid caching private HTML or API responses.
Verify restricted SSH key rejects arbitrary commands and port forwarding.

## 5. Activate CD
Only after validating backups, the live rootless installation, and the restricted SSH command, set DEPLOY_ENABLED=true
in both repositories. Trigger a controlled release and confirm the committed
state, application health and logs. Check rollback in a disposable environment
before relying on it in production. Database schema rollback is manual.
Retain backup credentials and encryption recovery material outside the VPS.
Monitor deployment failures, certificate renewals and backup results.
Centralized observability is deferred. This checklist is not evidence that
the live server has been configured or tested.
