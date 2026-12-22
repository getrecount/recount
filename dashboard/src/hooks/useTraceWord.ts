import { usePageChrome } from '@/components/PageHeader';

// "run" in a portal, whose members never see the word trace.
export function useTraceWord(): {
  one: string;
  many: string;
  One: string;
  Many: string;
} {
  const one = usePageChrome() === 'portal' ? 'run' : 'trace';
  const many = `${one}s`;
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
  return { one, many, One: cap(one), Many: cap(many) };
}
