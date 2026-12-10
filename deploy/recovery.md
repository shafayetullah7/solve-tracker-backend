# Release recovery

Use the installed dispatcher for ordinary releases. Bootstrap and release
run as `deploy` and take the same lock at
`/home/deploy/applications/solve-tracker/.deploy.lock`.

Each transaction records previous.env, candidate.env and component under
releases/. A pending marker blocks subsequent releases if migration fails,
rollback fails, or the process is interrupted. Inspect the recorded directory,
database migration status, Compose processes and logs before resolving it.
Keep the stopped rootful containers and volumes available until backups and
application functionality on rootless Docker have been verified.

For manual recovery, log in as `deploy`, enter the application directory,
and hold the lock for the entire inspection and repair:

```bash
cd /home/deploy/applications/solve-tracker
exec 9>>.deploy.lock
flock -w 600 9
docker --context rootless info --format '{{range .SecurityOptions}}{{println .}}{{end}}'
```

Proceed only with the verified rootless daemon. Use the recorded previous.env
or candidate.env with
`docker --context rootless compose --env-file FILE -f compose.production.yaml up -d --no-deps --wait COMPONENT`.
Verify readiness and reconcile images.env atomically before clearing pending.
Close the recovery shell to release the lock.

Application rollback restores the previous container image. Schema changes
must be backward compatible. Review destructive changes manually and take a
verified database backup before risky changes. A failed migration can leave
partial schema changes. Inspect the database before retrying. Database
restore or downgrade is a separate operation.

For a fresh installation, use bootstrap.env and the bootstrap script as
described in [INSTALLATION.md](INSTALLATION.md). Bootstrap seeds reference
data and creates images.env after successful verification.
