# Changelog

Changes to Recount: the API, dashboard, database and report generator. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and Recount follows [Semantic Versioning](https://semver.org/). The SDKs have their own changelogs, in [recount-node](https://github.com/getrecount/recount-node) and [recount-python](https://github.com/getrecount/recount-python).

## Unreleased

- **Deleting a report now removes its details and hashes as well as its files**, so copies already shared no longer pass the verify page. Reports deleted before this version are removed the same way by the first daily purge after upgrading. Expired reports still verify.
- Deleting a team now deletes its reports, exports and archived traces from storage. Files left by teams deleted before this version aren't found: they're under `reports/` and `archive/`, in folders named by project ID.
- Stored files that can't be deleted along with a project, team, portal or report are retried by the daily purge.
- The dashboard and portals serve their own fonts instead of loading them from Google.

## 1.0.0

The first public release.
