// A fallback page name from the path; usePageName overrides it.
const PORTAL_SECTIONS: Record<
  string,
  { list: string; detail: (rest: string[]) => string }
> = {
  traces: {
    list: 'Traces',
    detail: ([first]) =>
      first === 'compare'
        ? 'Compare runs'
        : first === 'group'
          ? 'Trace group'
          : 'Trace'
  },
  summaries: { list: 'Summaries', detail: () => 'Summaries' },
  records: { list: 'Records', detail: () => 'Record' },
  reports: { list: 'Reports', detail: () => 'Report' }
};

export function portalPageLabel(pathname: string): string | null {
  // /<portal>/<project>/<section>/...: the slugs could be anything,
  // including a section's name.
  const [, , name, ...rest] = pathname.split('/').filter(Boolean);
  const section = name ? PORTAL_SECTIONS[name] : undefined;
  if (!section) {
    return null;
  }
  return rest.length === 0 ? section.list : section.detail(rest);
}
