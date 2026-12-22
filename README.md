<picture>
  <source media="(prefers-color-scheme: dark)" srcset="dashboard/public/logo.svg">
  <img src="dashboard/public/logo-light.svg" alt="Recount" height="40">
</picture>

# Recount

Recount records the steps behind each decision your software makes, including the data it fetched, the rules it applied and the model calls it made, and shows them as a timeline anyone can read. Teams share what they choose with their clients through branded portals, and send them verifiable reports.

This repository is Recount itself: the API, the dashboard and client portals, the database, and the report generator. To send traces to it, use an SDK:

- [Node.js](https://github.com/getrecount/recount-node) (`@refactorlabs/recount`)
- [Python](https://github.com/getrecount/recount-python) (`recount-sdk`)

Documentation is at [recount.refactor.gg/docs](https://recount.refactor.gg/docs).

## Self-hosting

Recount runs from one compose file, which brings its own Postgres and S3-compatible storage:

```sh
cp .env.example .env   # fill in the Required section
docker compose -f docker-compose.prod.yml up -d --build
```

Every team has every feature, with no limits. Domains, TLS, email and backups are covered in [docs/self-hosting.md](docs/self-hosting.md).

## Developing

You need Node.js 26, pnpm 10 (`npm install -g pnpm@10`) and Docker.

```sh
pnpm install
cp api/.env.example api/.env
cp db/.env.example db/.env
docker compose up -d                 # Postgres, Redis, object storage, queue, Mailpit
pnpm --filter db migrate
pnpm dev                             # the API on :8080, the dashboard on :5173
```

Sign up in the dashboard at http://localhost:5173; sign-in codes arrive in Mailpit at http://localhost:8025. Traces sent to the API are stored by the worker, so to try an SDK against it, run `pnpm --filter api dev:worker` too. To fill a project with sample traces, run `pnpm --filter api seed`.

See [CONTRIBUTING.md](CONTRIBUTING.md) for running the tests and opening a pull request.

## How it's laid out

| Folder       | What's in it                                                                   |
| ------------ | ------------------------------------------------------------------------------ |
| `api/`       | The Express API: ingest, the dashboard's and portals' routes, emails, MCP      |
| `dashboard/` | The React dashboard, which also serves teams' client portals                   |
| `db/`        | The Postgres schema, migrations (Drizzle), queries and scheduled database jobs |
| `reports/`   | Report computation, scheduling and PDF rendering                               |
| `calc/`      | The formula language for calculated fields, shared by the API and dashboard    |
| `platform/`  | Storage, queue, scheduler and mail behind interfaces, so Recount runs anywhere |
| `docs/`      | How portals, reports, audit records, plugins and self-hosting work             |

Recount can be extended with plugins, for the API and the dashboard: see [docs/plugins.md](docs/plugins.md).

## Licence

Recount is source available under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE.md) (FSL-1.1-ALv2). You can use, change and self-host it for anything except offering a product or service that competes with Recount. Two years after each version is released, it also becomes available under the Apache License 2.0.

The SDKs are MIT licensed.
