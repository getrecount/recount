# Platform

Interfaces to the services Recount runs on, so it works with or without AWS. Each
is chosen by environment variables, and uses AWS when its settings are present.

| Import              | What it's for               | Options                                              |
| ------------------- | --------------------------- | ---------------------------------------------------- |
| `platform/s3`       | Object storage              | AWS S3, or an S3-compatible store at `S3_ENDPOINT`   |
| `platform/queue`    | The ingest queue            | `QUEUE=sqs` or `postgres`                            |
| `platform/jobs`     | Scheduled jobs              | `SCHEDULER=lambda` or `worker` (`api/src/worker.ts`) |
| `platform/mail`     | Email                       | `MAILER=resend`, `smtp` or `mailpit`                 |
| `platform/postgres` | Advisory locks and `LISTEN` |                                                      |

Both queues deliver at least once, and dead-letter a message after three
attempts. Only one worker runs a scheduled job at a time.

Import each by its own path, so a Lambda only bundles what it uses. This package
doesn't depend on any of Recount's others.
