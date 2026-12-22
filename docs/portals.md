# Portals

A portal is a client's read-only, branded view of a project: the traces they
should see, summaries of them, and the [reports](reports.md) issued to them.
A team gives each client a portal and invites the client's people to it.

```mermaid
flowchart LR
    project[("Project<br/>traces, spans")]
    portal["Portal<br/>filter, branding, slug"]
    members["Portal members<br/>(invited by email)"]
    team["Team members<br/>(preview)"]
    address["acme.recount.example.com/client"]
    api["API<br/>/portal/acme/client/..."]

    project --> portal
    members --> address
    team --> address
    address --> api
    api -- "scoped by the portal's filter" --> project
```

## What a portal shows

- **Traces** whose metadata contains the portal's `metadataFilter` (e.g.
  `{ "customer": "acme" }`), or every trace if it has none. Traces of its
  `sharedWorkflows` show regardless of the filter, for jobs that serve every
  client.
- **Spans** with `visibility: 'portal'`, and the groups that contain them.
  SDKs before 1.0 send `public: true` instead.
- **Branding**: a title, description, logo and colours.

`db/src/spanVisibility.ts` holds these rules. Live views, reports, records and
archived traces all use them, so a report never shows a client something they
couldn't see in the portal.

A portal's slug is unique within the team and set when it's created. Renaming
the portal doesn't change it, so links keep working.

## Access

| Who                          | Sees                                    |
| ---------------------------- | --------------------------------------- |
| Portal members               | The portal                              |
| Members of the portal's team | The same, as a read-only preview        |
| Anyone else                  | A 404, whether or not the portal exists |

Portal members are invited by email. An invitation lasts 7 days. A portal can't
be deleted while it has members.

`api/src/middleware/loadProjectAccess.ts` checks every portal request.

## Addresses

| Where                    | Address                                              |
| ------------------------ | ---------------------------------------------------- |
| The team's portal domain | `acme.recount.example.com/<portal>/<project>/traces` |
| Its API                  | `api.recount.example.com/portal/acme/<portal>/...`   |
| Locally                  | `acme.localhost:5173/<portal>/<project>/traces`      |

`recount.example.com` stands for your `PORTAL_ROOT_DOMAIN`. Every team gets a
subdomain of it, which needs a wildcard DNS record and certificate (see
[Self-hosting](self-hosting.md#domains-and-tls)).

The portal app is part of the dashboard build, with its own route tree in
`dashboard/src/router.tsx`. It takes the team from the hostname and the portal
from the first path segment.

## Signing in

Portal members sign in like everyone else, with a 6-digit code sent by email.
The session cookie is set on `PORTAL_ROOT_DOMAIN`, so the dashboard and every
portal under it share a session.

- A code works for ten minutes and a few guesses, and only in the browser that
  asked for it.
- The number of codes per address is limited. A browser that has signed in
  before has its own limit, so other people's requests can't lock its owner
  out.
- From a portal's sign-in page, codes are only sent to people with access. The
  response is the same either way.

## Code

| Area                    | Where                                                                            |
| ----------------------- | -------------------------------------------------------------------------------- |
| Schema                  | `db/src/schema.ts` (`portals`, `portal_projects`, `portal_members`)              |
| What a portal can see   | `db/src/spanVisibility.ts`                                                       |
| Access                  | `api/src/middleware/loadProjectAccess.ts`                                        |
| Portals and branding    | `api/src/services/portals.ts`, `api/src/utils/branding.ts`                       |
| Members and invitations | `api/src/services/portalMembers.ts`, `api/src/services/projectInvitations.ts`    |
| Addresses               | `api/src/utils/portalUrls.ts`, `dashboard/src/config.ts`                         |
| Routes                  | `api/src/routes/portal.ts`, `dashboard/src/router.tsx`                           |
| Signing in              | `api/src/services/auth.ts`, `api/src/services/session.ts`, `dashboard/src/auth/` |
