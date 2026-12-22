/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { LucideIcon } from 'lucide-react';

export type SidebarItem = {
  label: string;
  icon?: LucideIcon;
  href: string;
  exact?: boolean;
};

export type SidebarGroup = {
  label?: string;
  items: SidebarItem[];
};

type SidebarNavContextType = {
  groups: SidebarGroup[];
  setGroups: (groups: SidebarGroup[]) => void;
  projectName: string | null;
  setProjectName: (name: string | null) => void;
  // For the tab title. Set with usePageName.
  pageName: string | null;
  setPageName: (name: string | null) => void;
};

const SidebarNavContext = createContext<SidebarNavContextType>({
  groups: [],
  setGroups: () => {},
  projectName: null,
  setProjectName: () => {},
  pageName: null,
  setPageName: () => {}
});

export function SidebarNavProvider({
  children
}: {
  children: React.ReactNode;
}) {
  const [groups, setGroups] = useState<SidebarGroup[]>([]);
  const [projectName, setProjectName] = useState<string | null>(null);
  const [pageName, setPageName] = useState<string | null>(null);

  const value = useMemo(
    () => ({
      groups,
      setGroups,
      projectName,
      setProjectName,
      pageName,
      setPageName
    }),
    [groups, setGroups, projectName, setProjectName, pageName, setPageName]
  );

  return (
    <SidebarNavContext.Provider value={value}>
      {children}
    </SidebarNavContext.Provider>
  );
}

export function useSidebarNav(): SidebarGroup[] {
  return useContext(SidebarNavContext).groups;
}

export function useProjectName(): string | null {
  return useContext(SidebarNavContext).projectName;
}

export function useSetProjectName(): (name: string | null) => void {
  return useContext(SidebarNavContext).setProjectName;
}

export function useCurrentPageName(): string | null {
  return useContext(SidebarNavContext).pageName;
}

// Names the page in the tab title while mounted; null until known.
export function usePageName(name: string | null): void {
  const { setPageName } = useContext(SidebarNavContext);
  useEffect(() => {
    setPageName(name);
    return () => setPageName(null);
  }, [name, setPageName]);
}

export function useSidebarNavSetter(groups: SidebarGroup[]) {
  const { setGroups } = useContext(SidebarNavContext);
  useEffect(() => {
    setGroups(groups);
    return () => setGroups([]);
  }, [groups, setGroups]);
}
