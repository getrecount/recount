import { useEffect, useRef, useState } from 'react';
import { CircleCheck, CircleX, FileUp } from 'lucide-react';

import ThemeToggle from '@/components/ThemeToggle';
import { Wordmark } from '@/components/Logo';
import { verifyReportPdf } from '@/api/reports';
import { formatRange, reportCode } from '@/utils/reportFormat';
import type { VerifyResult } from '@/types/report';

// Hashed locally: the file never leaves the browser.
async function sha256Hex(file: File): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    await file.arrayBuffer()
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function formatDate(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: timezone
  }).format(new Date(iso));
}

function Result({
  fileName,
  result
}: {
  fileName: string;
  result: VerifyResult;
}) {
  if (!result.match) {
    return (
      <div className="flex gap-3 rounded-surface border border-danger/40 bg-danger/5 p-4">
        <CircleX size={20} className="mt-0.5 shrink-0 text-danger" />
        <div className="min-w-0 text-sm">
          <p className="font-medium text-text-primary">No match</p>
          <p className="mt-1 text-text-secondary">
            <span className="break-all">{fileName}</span> wasn't issued by
            Recount, or has been changed since.
          </p>
        </div>
      </div>
    );
  }
  const { report } = result;
  const what = {
    pdf: 'report PDF',
    csv: 'records CSV',
    manifest: 'trace manifest',
    traces: 'trace bundle'
  }[result.kind ?? 'pdf'];
  const rows: [string, string][] = [
    ['File', `The ${what} issued with this report`],
    ['Report', reportCode(report.id, report.periodStart)],
    [
      'Period',
      formatRange({ start: report.periodStart, end: report.periodEnd })
    ],
    ['Issued by', report.teamName],
    ['Generated', formatDate(report.dateCreated, report.timezone)]
  ];
  if (report.dateDeleted) {
    rows.push(['Deleted', formatDate(report.dateDeleted, report.timezone)]);
  } else if (report.expired && report.dateExpires) {
    rows.push(['Expired', formatDate(report.dateExpires, report.timezone)]);
  }
  return (
    <div className="flex gap-3 rounded-surface border border-success/40 bg-success/5 p-4">
      <CircleCheck size={20} className="mt-0.5 shrink-0 text-success" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium text-text-primary">Genuine</p>
        <p className="mt-1 text-text-secondary">
          This is the exact file Recount issued, unchanged.
          {report.dateDeleted
            ? ' The team that issued it has since deleted their copy.'
            : report.expired &&
              ' The team that issued it no longer keeps a copy; it reached the end of its retention period.'}
          {(result.reports?.length ?? 0) > 1 &&
            ` The same file was issued by ${result.reports.length} reports; the newest is shown.`}
        </p>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-text-muted">{label}</dt>
              <dd className="min-w-0 break-words text-text-primary">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

// Public. Reveals only the report's ID, period, issuing team and generation date.
export default function ReportVerifyPage() {
  const inputRef = useRef<HTMLInputElement>(null);
  // Outside the app's layout, so DocumentTitle doesn't reach it.
  useEffect(() => {
    document.title = 'Verify a report | Recount';
  }, []);
  const [dragging, setDragging] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState<{
    fileName: string;
    result: VerifyResult;
  } | null>(null);

  async function check(file: File | undefined) {
    if (!file) {
      return;
    }
    setChecking(true);
    setError(null);
    setChecked(null);
    try {
      const result = await verifyReportPdf(await sha256Hex(file));
      setChecked({ fileName: file.name, result });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't check the file.");
    } finally {
      setChecking(false);
      if (inputRef.current) {
        inputRef.current.value = '';
      }
    }
  }

  return (
    <div className="relative flex min-h-screen flex-col items-center bg-bg-base px-4 py-16 text-text-primary">
      <ThemeToggle className="absolute right-4 top-4" />
      <Wordmark height={28} />
      <div className="mt-10 w-full max-w-lg">
        <h1 className="text-xl font-semibold">Verify a report</h1>
        <p className="mt-2 text-sm text-text-secondary">
          Check that a Recount report, or a CSV or trace file issued with one,
          is genuine and hasn't been changed. The file is checked in your
          browser and never uploaded.
        </p>

        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void check(e.dataTransfer.files[0]);
          }}
          disabled={checking}
          className={`mt-6 flex w-full flex-col items-center gap-2 rounded-control border border-dashed px-6 py-10 text-sm transition-colors ${
            dragging
              ? 'border-border-strong bg-bg-elevated'
              : 'border-border hover:bg-bg-elevated/50'
          }`}
        >
          <FileUp size={22} className="text-text-muted" />
          <span className="text-text-primary">
            {checking
              ? 'Checking…'
              : 'Drop a report or its file here, or choose a file'}
          </span>
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf,text/csv,.csv,application/json,.json,application/gzip,.gz"
          className="hidden"
          onChange={(e) => void check(e.target.files?.[0])}
        />

        <div className="mt-6" aria-live="polite">
          {error && <p className="text-sm text-danger">{error}</p>}
          {checked && (
            <Result fileName={checked.fileName} result={checked.result} />
          )}
        </div>
      </div>
    </div>
  );
}
