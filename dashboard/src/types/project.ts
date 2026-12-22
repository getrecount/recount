export type Project = {
  id: string;
  slug: string;
  name: string;
  team: string;
  timezone: string;
  dateCreated: string;
  dateUpdated: string;
};

export type ProjectActivity = {
  projectId: string;
  lastTraceAt: string | null;
  // Oldest first, one entry per day ending today in the project's timezone.
  days: { date: string; count: number }[];
};
