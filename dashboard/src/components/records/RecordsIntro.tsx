import { Plus } from 'lucide-react';

import Button from '@/components/Button';
import EmptyState from '@/components/EmptyState';

const STEPS = [
  {
    title: 'Choose the workflow',
    text: 'A record set reads one workflow’s traces, optionally in one environment.'
  },
  {
    title: 'Click the values to keep',
    text: 'Open a recent trace and click any value in it: an ID, a status, a total. Each one becomes a column.'
  },
  {
    title: 'Use the records',
    text: 'Every trace from then on adds a row. Search and export them here, share them in portals, and add them to reports.'
  }
];

// Shown until the project has a record set.
export default function RecordsIntro({
  onCreate
}: {
  // Omitted for members, who can't create one.
  onCreate?: () => void;
}) {
  return (
    <EmptyState
      status="No record sets yet"
      title="Keep a record of every trace"
      description="Traces expire. Records keep the values that matter from each one as a row in a table, for as long as you choose, so you can find, export and prove what happened months later."
      action={
        onCreate ? (
          <Button onClick={onCreate}>
            <Plus size={14} />
            Create a record set
          </Button>
        ) : (
          <p className="text-sm text-text-muted">
            Ask an owner or admin of the team to create a record set.
          </p>
        )
      }
    >
      <ol className="grid gap-5 sm:grid-cols-3">
        {STEPS.map((step, i) => (
          <li
            key={step.title}
            className="border-t border-dashed border-text-primary/10 pt-3"
          >
            <p className="font-mono text-[11px] text-text-muted">
              Step {i + 1}
            </p>
            <p className="mt-1.5 text-sm font-medium text-text-primary">
              {step.title}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-text-secondary">
              {step.text}
            </p>
          </li>
        ))}
      </ol>
    </EmptyState>
  );
}
