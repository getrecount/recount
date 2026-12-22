# Plugins

Plugins add to Recount without changing its code. They can limit what teams may
do, add routes and pages, or show your company's name and support links. Without
any, every team has every feature.

## Loading plugins

The API loads the modules listed in `RECOUNT_PLUGINS` when it starts. The
dashboard builds in the ones listed in `RECOUNT_DASHBOARD_PLUGINS`. Both are
comma-separated, and each entry is a package name or a path, relative to `api/`
or `dashboard/`:

```sh
RECOUNT_PLUGINS=../plugins/example/api/index.ts
RECOUNT_DASHBOARD_PLUGINS=../plugins/example/dashboard/index.tsx
```

Use a path for a dashboard plugin with its own styles, as Tailwind doesn't scan
packages. The Dockerfiles only install Recount's packages, so an image with
plugins needs its own Dockerfile.

## API plugins

The default export is a function that takes a `PluginContext` (the database,
logger, middleware and entitlements) and returns hooks. They can:

- add routes and interval jobs
- act when a team is created, transferred or deleted, or an account is deleted
- replace the messages for a missing feature or a reached limit
- name who runs this Recount, for email footers

See `api/src/plugins/types.ts` for the full interface.

## Dashboard plugins

The default export is a `DashboardPlugin`. It can add:

- pages, account menu items and team settings sections
- a link shown where a team lacks a feature
- who runs this Recount, with support and legal links

See `dashboard/src/plugins/types.ts` for the full interface.

## Imports

Plugins can import `api/plugin`, `dashboard/plugin` and `db`. Anything else is
internal and may change. Recount never imports a plugin.

Plugins can also extend each other. One puts hooks for another in its
`extensions`, keyed by the other plugin's name, and the other reads them with
`context.plugins()` in the API or `getPlugins()` in the dashboard.

## Entitlements

A team's limits and features are a row in `team_entitlements`
(`db/src/entitlements.ts`), which plugins set with `context.entitlements.set`. A
team with no row has no limits.

## Database tables

Keep a plugin's tables in their own Postgres schema, with their own Drizzle
migrations. Run them after Recount's, since they may reference its tables.
