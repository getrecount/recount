// Separate so generate.ts and records.ts needn't import each other.

// Some of a scheduled report's days aren't rolled up yet; retried with backoff.
export class ReportNotReady extends Error {}

// Can't succeed however often it's tried: the report is failed at once.
export class ReportCannotGenerate extends Error {}
