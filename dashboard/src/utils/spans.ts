import type { Span } from '@/types/trace';

export function buildSpanTree(spans: Span[]): {
  topLevel: Span[];
  childrenMap: Map<number, Span[]>;
} {
  const sorted = [...spans].sort((a, b) => a.order - b.order);
  const topLevel = sorted.filter((s) => s.parentOrder == null);
  const childrenMap = new Map<number, Span[]>();
  sorted
    .filter((s) => s.parentOrder != null)
    .forEach((s) => {
      const key = s.parentOrder!;
      if (!childrenMap.has(key)) {
        childrenMap.set(key, []);
      }
      childrenMap.get(key)!.push(s);
    });
  return { topLevel, childrenMap };
}
