# Audit records

Audit records keep chosen values from a workflow's traces, one row per run or
per item within it. Clients can search, open and export them from their
[portal](portals.md) after the traces expire. Exports are hashed and can be
verified, like any [report](reports.md).

```mermaid
flowchart LR
    traces[("Traces")]
    sets["Record set<br/>scope, grain, fields"]
    records[("trace_records")]
    archive[("Trace archive<br/>S3")]
    views["View<br/>columns, filters, sort"]
    explorer["Records explorer"]
    worker["Report worker"]
    files[("CSV, manifest,<br/>traces")]

    sets --> records
    traces -- "at roll-up" --> records
    traces -- "after roll-up" --> archive
    records --> views
    views --> explorer
    views -- "export, or report" --> worker
    archive --> worker
    worker --> files
```

## Record sets

A record set defines one kind of record:

- **Scope**: the workflows and environments it reads.
- **Grain**: one record per run, or one per item under a named group span. A run
  with no items still gets a record.
- **Fields**: up to 100, each read from a built-in value, metadata, JSON in a
  span, a table cell, a calculation or a span's name.
- **Visibility**: the portals that can see each field. Changes apply to existing
  records too.
- **Retention**: from 30 days to 2 years.

Numbers, money and percentages are stored as exact decimals. A value that's
missing, ambiguous or can't be parsed is left empty, with the reason recorded.

Changing the scope, grain or where a field is read from re-extracts records from
the traces still kept. Labels, descriptions and visibility apply straight away.

## Extraction and archiving

Records are extracted during the hourly [roll-up](reports.md#rollups). The
traces behind them are then archived to S3, where they outlive trace retention.
Purge waits for a trace to be archived before deleting it.

Days that haven't been rolled up are read live. Portals, reports and exports mark
these records Provisional. The team's explorer leaves them out, and can show a
sample on request.

A portal sees a record if it can see the trace, without the fields that come from
spans it can't see.

## Views and exports

A view is a set of columns, filters and a sort order. The explorer, exports and
reports all run views through `compileView` (`db/src/views.ts`), so an export
contains what was on screen.

An export issues a CSV and a manifest with the hash of every trace it covers.
Report templates can include records in the same way, and can attach the traces
too. Each file's hash is part of the report's own, and the verify page accepts
any of them.

Exports have their own queue, so a large one doesn't hold up scheduled reports.

## Entitlement

Audit records are the `auditRecords` feature. Every team has it unless a
[plugin](plugins.md) limits it. A team that loses it keeps its existing records
until their retention ends, but no more are extracted.

## Sending data for records

Any metadata, JSON or table a project already sends can be a field. JSON spans
with typed values work best: table cells are found by their labels, so renaming
a label breaks the field, and formatted text such as `"$6,585.00"` has to be
parsed.

For one record per item, send a group span with a span for each item, and give
each one its values as JSON:

```json
{
  "orderId": "ORD-1042",
  "status": "approved",
  "total": 6585.0,
  "discount": -0.1
}
```

Percentages are signed fractions, so `-0.1` is 10% below. Values redacted at
ingest are never stored in a record.

## Limits

| Limit                       | Value                        |
| --------------------------- | ---------------------------- |
| Record sets per project     | 5                            |
| Fields per record set       | 100                          |
| Sortable and ID fields      | 5 per record set             |
| Records per report template | 10                           |
| Rows in a report's records  | 500,000                      |
| Rows in an export           | 200,000                      |
| Exports per portal          | 5 queued at once, 50 an hour |
| Exports kept                | 90 days                      |

## Code

| Area                       | Where                                                                       |
| -------------------------- | --------------------------------------------------------------------------- |
| Definitions and extraction | `db/src/records.ts`, `db/src/recordValues.ts`                               |
| Views                      | `db/src/views.ts`                                                           |
| Archive                    | `db/src/archive.ts`                                                         |
| Exports and report files   | `reports/src/generator/records.ts`, `reports/src/engine/csv.ts`             |
| API                        | `api/src/services/recordSets.ts`, `api/src/services/records.ts`             |
| Dashboard                  | `dashboard/src/components/records/`, `dashboard/src/pages/project/records/` |
