import { Monitor, Moon, Sun } from 'lucide-react';

import { useTheme } from '@/contexts/ThemeContext';

export default function ThemeToggle({
  className = ''
}: {
  className?: string;
}) {
  const { theme, themePreference, cycleThemePreference } = useTheme();
  return (
    <button
      onClick={cycleThemePreference}
      title={
        themePreference === 'system'
          ? `Using system theme (${theme}) - click to switch`
          : `Using ${theme} theme - click to switch`
      }
      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-control text-text-muted transition-colors hover:bg-bg-elevated hover:text-text-primary ${className}`}
    >
      {themePreference === 'system' ? (
        <Monitor size={15} />
      ) : theme === 'dark' ? (
        <Moon size={15} />
      ) : (
        <Sun size={15} />
      )}
    </button>
  );
}
