# Changelog

Changes to Recount: the API, dashboard, database and report generator. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and Recount follows [Semantic Versioning](https://semver.org/). The SDKs have their own changelogs, in [recount-node](https://github.com/getrecount/recount-node) and [recount-python](https://github.com/getrecount/recount-python).

## Unreleased

### Security

- New lookup signing keys are RSA 3072 rather than 2048. If you self-host, existing keys keep working, but we recommend replacing yours: generate a new `LOOKUP_SIGNING_PRIVATE_KEY` with the command in `.env.example`, then run `docker compose -f docker-compose.prod.yml up -d` again (a plain restart keeps the old key).

## 1.0.0 - 2026-12-23

The first public release.
