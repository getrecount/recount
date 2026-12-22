// In UTC, as EventBridge's schedules are.
export type Schedule =
  // Timed from the start of the last run.
  | { every: number }
  | { hourlyAt: { minute: number } }
  | { dailyAt: { hour: number; minute: number } };

export function nextRunAt(schedule: Schedule, after: Date): Date {
  if ('every' in schedule) {
    return new Date(after.getTime() + schedule.every);
  }
  const next = new Date(after);
  next.setUTCSeconds(0, 0);
  if ('hourlyAt' in schedule) {
    next.setUTCMinutes(schedule.hourlyAt.minute);
    if (next <= after) {
      next.setUTCHours(next.getUTCHours() + 1);
    }
    return next;
  }
  next.setUTCHours(schedule.dailyAt.hour, schedule.dailyAt.minute);
  if (next <= after) {
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return next;
}
