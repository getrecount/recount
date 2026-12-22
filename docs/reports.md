# Reports

A report summarises a period of traces as a PDF: how many ran, what went wrong
and what changed. Reports are generated from templates, on demand or on a
schedule, for the team or for a client's [portal](portals.md). Each one is
hashed so it can be verified, and is kept after its traces expire.

```mermaid
flowchart LR
    traces[("Traces")]
    rollups[("Daily rollups<br/>project + each portal")]
    template["Report template"]
    pending[("Pending report")]
    worker["Report worker"]
    s3[("S3<br/>snapshot + PDF")]
    api["API"]
    readers["Dashboard, portal<br/>and email links"]

    traces -- "summarise, hourly" --> rollups
    template -- "Generate, or schedule due" --> pending
    pending --> worker
    rollups --> worker
    worker --> s3
    s3 --> api
    api --> readers
```

## Rollups

The hourly summarise job (`db/src/summarise.ts`) rolls each finished day up
into `project_trace_summaries` (counts, durations and error reasons per
workflow) and `project_exception_log` (one row per run with an error or
warning). It does this once for the project and once per portal, applying the
portal's filter and span visibility.

A day is final once it's been rolled up, about an hour after it ends in the
project's timezone. It's rolled up again only if a trace for it arrives late, or
a portal is added or its filter changes.

The purge job waits for a day to be final, for up to 3 days, before deleting its
expired traces. Rollups are kept for 25 months.

## Templates

A template sets:

- the period, filters and blocks to include (`reports/src/engine/definition.ts`)
- the audience: the team, chosen portals, or every portal. Each portal gets its
  own report.
- the schedule and email recipients
- how long reports are kept, from 90 days to forever

Changing the period, filters, blocks or records saves a new version, and each
report keeps the version it was made from. Other settings aren't versioned. The
built-in templates are in `reports/src/engine/defaults.ts`.

## Generating

The `reports` table is the queue. Generate, or a due schedule, inserts a pending
row. The worker (`reports/src/generator/`) then:

1. claims the report, one at a time across all workers
2. reads its days in a single read-only transaction
3. computes a snapshot, as canonical JSON
4. renders the PDF
5. stores both in S3 with their hashes

Days that aren't rolled up yet are read from the traces, and the report is marked
Provisional. Comparisons use the figures from the previous period's report where
there is one, so they match what the reader was sent.

Temporary failures are retried after 5 and 15 minutes. Anything that can't
succeed, such as an invalid template, fails at once.

## Scheduling and email

Weekly reports are queued on Monday and monthly ones on the 1st, once every day
in the period and the one before it is final
(`reports/src/generator/schedule.ts`).

The worker may have no internet access, so it queues emails in
`report_deliveries` and the API sends them
(`api/src/services/reportDeliveries.ts`). Emails link to the report rather than
attaching it, so access is always checked.

## Portals

A portal's report is computed from that portal's own rollups and appears in its
Reports tab with its branding. Workflow and error names can be relabelled for
each portal. Changing who a template is for doesn't move reports it already made.

## Verification

- Each report has two hashes: the snapshot's, printed on the PDF, and the PDF's
  own. The public page at `/-/verify` hashes a PDF in the browser and says
  whether Recount issued it.
- Reports never change. Regenerating one makes a new report that replaces it.
- When a report expires, its files are removed but its hashes stay, so copies
  still verify.
- Deleting a report removes its files, details and hashes, so copies no longer
  verify. If any files can't be deleted then, the purge job retries them
  (`db/src/deletions.ts`).
- If late data changes a report's figures, the team sees a notice and can
  regenerate it.

## Entitlements

Every team has all of these unless a [plugin](plugins.md) limits them
(`db/src/entitlements.ts`):

| Entitlement        | Allows                                 |
| ------------------ | -------------------------------------- |
| `reports`          | Templates, reports and labels          |
| `reportScheduling` | Scheduled, emailed reports             |
| `reportRetention`  | The periods a report can be kept for   |
| `auditRecords`     | [Records](audit-records.md) in reports |

Losing one deletes nothing. Without `reports`, existing reports can't be opened
but still verify. Without `reportScheduling`, schedules pause. Without
`auditRecords`, new reports leave their records out.

## Limits

| Limit                                  | Value                          |
| -------------------------------------- | ------------------------------ |
| Templates per project                  | 25                             |
| On-demand reports per project          | 20 an hour, counted per portal |
| Traces read for days not rolled up yet | 2 million per report           |
| Attempts to generate a report          | 3                              |
| Attempts to send an email              | 5                              |

## Code

| Area                             | Where                                                                 |
| -------------------------------- | --------------------------------------------------------------------- |
| Rollups                          | `db/src/rollups.ts`, `db/src/summarise.ts`, `db/src/purge.ts`         |
| Computing a report               | `reports/src/engine/`                                                 |
| Generating, scheduling, queueing | `reports/src/generator/`                                              |
| Deleting                         | `db/src/deletions.ts`                                                 |
| PDF                              | `reports/src/render/`                                                 |
| API                              | `api/src/services/reports.ts`, `api/src/services/reportDeliveries.ts` |
| Dashboard                        | `dashboard/src/pages/project/reports/`, `dashboard/src/pages/portal/` |
