# Contributing

Bug reports, fixes and improvements are welcome. For anything large, open an issue first so we can agree on the approach.

Report security issues as described in [SECURITY.md](SECURITY.md), not in issues or pull requests.

## Setting up

Follow [Developing](README.md#developing) in the README, then:

```sh
pnpm test                    # every package's tests
pnpm --filter api test       # one package's
pnpm lint
pnpm typecheck
pnpm format
```

Tests sit beside the code they test. Those named `*.db.test.ts` use PGlite, an in-memory Postgres, so they don't need a database running.

## Making a change

- **Tests**: cover fixes and new behaviour with a test. We don't test layout or styling.
- **Database**: edit `db/src/schema.ts`, run `pnpm --filter db generate`, and commit the migration with it. Released migrations are never edited.
- **Settings**: add new environment variables to the relevant `.env.example`.
- **Comments**: explain why, not what.
- **Changelog**: add a line under `## Unreleased` in [CHANGELOG.md](CHANGELOG.md) for anything people running Recount would notice.

## Pull requests

Keep each pull request to one change. Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/), with the packages they touch as the scope:

```
fix(api): refuse an empty trace name at ingest
feat(api, dashboard): let a portal hide its span counts
```

By contributing, you agree to license your contribution under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0), and that Refactor Labs Pty Ltd may distribute it under the repository's [licence](LICENSE.md) or any other terms. You also agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
