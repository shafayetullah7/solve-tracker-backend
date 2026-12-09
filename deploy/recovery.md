# Release recovery

Install release.sh as /opt/scripts/solve-tracker-release, root:root 0755.
Only invoke through the dispatcher, which holds the shared flock.
For first installation use bootstrap.env and the bootstrap script as described
in INSTALLATION.md. It creates images.env only after successful verification.

Each transaction records previous.env, candidate.env and component under
releases/. A pending marker blocks subsequent releases if migration fails,
rollback fails, or the process is interrupted. Inspect the recorded directory,
database migration status, docker compose ps and logs under the same server
lock before resolving it. Do not blindly remove the marker.

Application rollback restores only the previous container image. Schema
changes must be backward compatible; use expand/contract migrations and
review destructive changes manually. Take a verified database backup before
risky changes. A failed migration can leave partial schema changes; inspect
before retrying. No automatic database restore or downgrade is performed.

For manual recovery use the recorded previous.env or candidate.env with
docker compose --env-file FILE -f compose.production.yaml up -d --no-deps
--wait COMPONENT, verify readiness and reconcile images.env atomically
before clearing pending. Do not prune retained release images indiscriminately.
The bootstrap script seeds reference data on first installation.
