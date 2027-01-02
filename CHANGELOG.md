# Changelog

Changes to Recount: the API, dashboard, database and report generator. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and Recount follows [Semantic Versioning](https://semver.org/). The SDKs have their own changelogs, in [recount-node](https://github.com/getrecount/recount-node) and [recount-python](https://github.com/getrecount/recount-python).

## Unreleased

## 1.1.0 - 2027-01-02

### Added

- Issues: errors and warnings from traces are grouped on a project's new Issues page, where your team can resolve, mute or comment on them. Issues start from traces received after you upgrade. See [docs/alerts.md](docs/alerts.md).
- Alert emails: rules in project settings choose who is emailed about which issues. Nobody is emailed until you add one. If you self-host, this needs [email set up](docs/self-hosting.md#email).
- Span alerts take an optional `key`, so an alert stays one issue when its label varies.
- Calculations take an optional `alertKey`, which says what their alerts are about, such as a supplier, so each is an issue of its own.

### Fixed

- Opening a link into another of your teams switches the sidebar to that team.
- The API answers malformed JSON with a 400 rather than a 500.
- The trace page no longer scrolls out of view when a step has a long table with yes/no columns. The same is fixed for a record's trace.
- The welcome page, shown before you have a team, no longer scrolls when it fits the window.

### Security

- When a request body is too large, the API no longer logs the URL's query string or invitation token.
- When a request body is malformed JSON, the API no longer logs the body.
- Error reports to Sentry no longer include the request body. This only affects you if you set `SENTRY_DSN`; reports already sent keep theirs.
- New lookup signing keys are RSA 3072 rather than 2048. If you self-host, existing keys keep working, but we recommend replacing yours: generate a new `LOOKUP_SIGNING_PRIVATE_KEY` with the command in `.env.example`, then run `docker compose -f docker-compose.prod.yml up -d` again (a plain restart keeps the old key).

## 1.0.0 - 2026-12-23

The first public release.
