# Issues and alerts

An issue is the same alert recurring. Each has a status people change, and alert
rules decide who is emailed about it.

## What makes an issue

When a trace is stored, each `warn` or `error` alert on its spans is matched to an
issue by project, environment, workflow (trace name), level and the alert's `key`
(`api/src/services/issueRecorder.ts`). Without a `key`, its label is used, or the
span's name if it has no label. Several spans with the same alert count as one run.

Split alerts by whatever someone would fix, such as a supplier or an integration:

```ts
alerts: [
  {
    key: 'stock:globex',
    label: 'Stock feed is out of date: Globex',
    level: 'error'
  },
  {
    key: 'stock:initech',
    label: 'Stock feed is out of date: Initech',
    level: 'error'
  }
];
```

Resolving Globex leaves Initech open. Don't put a customer, loan or count in the
key, or in the label of an alert without one: each would be an issue of its own.

Alerts from calculations use the calculation's `key`, and its `alertKey` if it has
one. Set that when the same calculation runs for several things someone would fix
separately, such as one table per supplier, and name it in the calculation's `title`,
which is what the issue is called. Don't vary `key` for this: record sets find
calculations by it.

A workflow whose traces are being rejected at ingest gets an issue too. Sandbox
traces never do.

## Status

| Status   | When it happens again                                                  |
| -------- | ---------------------------------------------------------------------- |
| Open     | Counted                                                                |
| Resolved | Reopens, unless the run is from before it was resolved and stored late |
| Muted    | Counted, never emailed                                                 |

Anyone on the team can change it, and comment. An issue keeps its comments and every
status change (`issue_events`); people can delete only their own comments. Comments
aren't emailed.

Changing the status never touches traces, records or reports: the error still
happened. Portals don't show issues.

## Alert rules

Owners and admins set these in project settings: errors only or warnings too, which
environments and workflows, who to email, and how often:

- **When an issue starts or comes back**: it's new, it happened again after being
  resolved, or after 7 days without a run.
- **Whenever a run is affected**: for when each run needs someone to act on it.

Rules for some environments leave out traces sent without one, but still cover
rejected traces, whose environment isn't known. A project starts with no rules, and
a new rule doesn't send what happened before it.

## Sending

`api/src/services/alertDigests.ts` runs in every API task, every 30 seconds. A
project's first email goes straight away. Anything in the next 15 minutes waits and
goes together, one email per person however many rules they're on.

Emails are queued in `alert_emails` and sent, with retries, by
`api/src/services/emailOutbox.ts`, which scheduled reports share.

## Deleting

Issues outlive their traces, for up to 25 months after they were last seen. Alert
emails are kept for 30 days. Both quote labels, which can hold what a trace said, so:

- **Deleting a trace** takes it out of its issues, and deletes any only it had. Those
  also go from alert emails, queued or sent. If an issue carries on and the label came
  from the deleted trace, the issue and its emails take the label of its latest
  remaining run, or the alert's `key` if none is kept.
- **Purging an environment** does the same for all its traces received by then. Issues
  seen since carry on, with the label of a run since. An email's other environments
  are left alone.

Comments stay until the issue is deleted, so don't quote personal details in them.
Emails already delivered can't be recalled.
