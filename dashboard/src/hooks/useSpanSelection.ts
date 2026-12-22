import { useEffect, useRef, useState, startTransition } from 'react';
import { buildSpanTree } from '@/utils/spans';
import type { Span, TraceDetail } from '@/types/trace';

export function deriveSpanState(
  selectedId: string | null,
  sortedSpans: Span[]
): { selectedSpan: Span | null; parentGroupOfSelected: Span | null } {
  const selectedSpan = selectedId
    ? (sortedSpans.find((s) => s.id === selectedId) ?? null)
    : null;

  // The group directly holding the selected span, at whatever depth.
  const parentGroupOfSelected =
    selectedSpan &&
    selectedSpan.type !== 'group' &&
    selectedSpan.parentOrder != null
      ? (sortedSpans.find(
          (s) => s.type === 'group' && s.order === selectedSpan.parentOrder
        ) ?? null)
      : null;

  return { selectedSpan, parentGroupOfSelected };
}

export function useSpanSelection(trace: TraceDetail | null) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedId2, setSelectedId2] = useState<string | null>(null);

  useEffect(() => {
    if (!trace || selectedId !== null) {
      return;
    }
    const hash = window.location.hash;
    if (hash) {
      const hashId = hash.slice('#span-'.length);
      const found = trace.spans.find(
        (s) => s.id === hashId && s.type !== 'message'
      );
      if (found) {
        startTransition(() => setSelectedId(found.id));
        setTimeout(() => {
          document
            .getElementById(`span-${found.id}`)
            ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }, 200);
        return;
      }
    }
    const sorted = [...trace.spans].sort((a, b) => a.order - b.order);
    const first = sorted.find(
      (s) => s.type !== 'group' && s.type !== 'message'
    );
    if (first) {
      startTransition(() => setSelectedId(first.id));
    }
  }, [trace, selectedId]);

  const prevSelectedIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedId || selectedId === prevSelectedIdRef.current) {
      return;
    }
    prevSelectedIdRef.current = selectedId;
    const id = selectedId;
    setTimeout(() => {
      document
        .getElementById(`group-child-${id}`)
        ?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }, 50);
  }, [selectedId]);

  const { topLevel, childrenMap } = trace
    ? buildSpanTree(trace.spans)
    : { topLevel: [], childrenMap: new Map<number, Span[]>() };

  const sortedSpans = trace
    ? [...trace.spans].sort((a, b) => a.order - b.order)
    : [];

  const { selectedSpan, parentGroupOfSelected } = deriveSpanState(
    selectedId,
    sortedSpans
  );

  const {
    selectedSpan: selectedSpan2,
    parentGroupOfSelected: parentGroupOfSelected2
  } = deriveSpanState(selectedId2, sortedSpans);

  const lastTopLevel = topLevel[topLevel.length - 1] ?? null;
  const isLastSpan = (span: Span) =>
    !!lastTopLevel && span.id === lastTopLevel.id;

  return {
    selectedId,
    setSelectedId,
    selectedId2,
    setSelectedId2,
    topLevel,
    childrenMap,
    selectedSpan,
    parentGroupOfSelected,
    selectedSpan2,
    parentGroupOfSelected2,
    isLastSpan
  };
}
