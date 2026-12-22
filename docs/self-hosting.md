# Self-hosting

`docker-compose.prod.yml` runs everything Recount needs, without AWS:

| Service     | What it does                                                          |
| ----------- | --------------------------------------------------------------------- |
| `postgres`  | The database, which also holds the ingest queue                       |
| `seaweedfs` | S3-compatible storage for reports, exports, archived traces and logos |
| `s3-init`   | Creates the storage bucket, then exits                                |
| `migrate`   | Migrates the database, then exits                                     |
| `api`       | The API, on port 8080                                                 |
| `worker`    | Stores incoming traces and runs scheduled jobs                        |
| `dashboard` | The dashboard and portals, on port 8081                               |
| `mailpit`   | Catches email until you set up a mail server                          |

To run more workers, add `--scale worker=N`.

Recount can also use AWS services such as S3 and SQS. See
[platform](../platform/README.md) for the options.

## Running it

```sh
cp .env.example .env   # fill in the Required section
docker compose -f docker-compose.prod.yml up -d --build
```

Open the dashboard at `DASHBOARD_URL` and sign up. Until you set up email,
sign-in codes arrive in Mailpit at http://localhost:8025.

To show your own company name and support links, use a [plugin](plugins.md).

## Domains and TLS

Put a reverse proxy with TLS, such as Caddy, Traefik or nginx, in front of the
API, the dashboard and object storage:

1. Choose a `PORTAL_ROOT_DOMAIN`, and use subdomains of it for all three, such as
   `app.`, `api.` and `cdn.`. The dashboard and API need this to share session
   cookies.
2. Set `DASHBOARD_URL`, `API_URL` and `S3_PUBLIC_ENDPOINT` to their `https://`
   addresses.
3. For portals, which are at `<team>.PORTAL_ROOT_DOMAIN`, point a wildcard DNS
   record at the proxy, with a wildcard certificate, and send those hosts to the
   dashboard.
4. Have the proxy send `Strict-Transport-Security`.
5. Rebuild the dashboard, which has the addresses built in:

   ```sh
   docker compose -f docker-compose.prod.yml up -d --build dashboard
   ```

Only the proxy should be able to reach the API's port. The API trusts its
`X-Forwarded-For`, so anyone else who can reach the port could avoid the rate
limits. If the proxy is on the same machine, set `API_PORT=127.0.0.1:8080`.

Teams can't take common names such as `app` or `api` as their slug. If you use
other subdomains, add them to `RESERVED_TEAM_SLUGS`.

## Email

Set `SMTP_URL` to your mail server and `MAIL_FROM_ADDRESS` to an address it sends
from, then empty `COMPOSE_PROFILES` to stop running Mailpit.

## Redis

Redis is optional. Set `REDIS_URL` to use it as a cache.

## Backups

Everything is in the `postgres` and `seaweedfs` volumes. Back up the database with
`pg_dump` and the storage with an S3 tool, such as `aws s3 sync --endpoint-url`.

## Upgrading

Read [CHANGELOG.md](../CHANGELOG.md) for anything to do first, and
[back up](#backups). Then check out the new version's tag and rebuild:

```sh
git fetch --tags
git checkout v1.2.3   # the version to run
docker compose -f docker-compose.prod.yml up -d --build
```

This migrates the database before the new version starts. Migrations can't be
undone, so to go back to an older version, restore the backup too.

To see which version you're running, use `git describe --tags`.
