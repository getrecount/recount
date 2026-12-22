import { createContext, useContext, useMemo, useState } from 'react';

interface PageTitleSlot {
  // Null until the top bar has mounted.
  slot: HTMLElement | null;
  setSlot: (el: HTMLElement | null) => void;
}

// Undefined outside the dashboard shell, where pages keep their own title.
const PageTitleSlotContext = createContext<PageTitleSlot | undefined>(
  undefined
);

export function PageTitleSlotProvider({
  children
}: {
  children: React.ReactNode;
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const value = useMemo(() => ({ slot, setSlot }), [slot]);
  return (
    <PageTitleSlotContext.Provider value={value}>
      {children}
    </PageTitleSlotContext.Provider>
  );
}

export function usePageTitleSlot(): PageTitleSlot | undefined {
  return useContext(PageTitleSlotContext);
}
