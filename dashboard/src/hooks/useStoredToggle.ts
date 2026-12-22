import { useCallback, useState } from 'react';

// Persisted in localStorage; off by default.
export function useStoredToggle(key: string): [boolean, () => void] {
  const [on, setOn] = useState(() => localStorage.getItem(key) === 'true');
  // Not in a state updater, which React may call twice.
  const toggle = useCallback(() => {
    localStorage.setItem(key, String(!on));
    setOn(!on);
  }, [key, on]);
  return [on, toggle];
}
