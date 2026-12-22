import { useState } from 'react';
import {
  Download,
  File,
  FileSpreadsheet,
  FileText,
  type LucideIcon
} from 'lucide-react';

import Button from '@/components/Button';
import ErrorMessage from '@/components/ErrorMessage';
import { SectionHeader } from '@/components/PageHeader';
import {
  fileLabel,
  formatBytes,
  orderFiles,
  type IssuedRecords
} from '@/utils/recordFormat';
import type { IssuedFile } from '@/types/report';

const DESCRIPTIONS: Record<IssuedFile['kind'], string> = {
  csv: 'Every record, one per row, to open in Excel or Google Sheets.',
  manifest:
    'A list of every trace behind the report, so anyone can check none were changed.',
  traces: 'The full data of every trace behind the report.'
};

type Row = {
  id: string;
  label: string;
  description: string;
  meta: string | null;
  icon: LucideIcon;
  available: boolean;
  download: () => Promise<string>;
};

export default function IssuedFiles({
  pdf,
  files,
  records,
  download
}: {
  // Omitted for exports, or before it's generated.
  pdf?: { available: boolean; download: () => Promise<string> };
  files: IssuedFile[];
  records?: IssuedRecords;
  download: (fileId: string) => Promise<string>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rows: Row[] = [
    ...(pdf
      ? [
          {
            id: 'pdf',
            label: 'Report (PDF)',
            description: 'The report itself, to read, print or share.',
            meta: null,
            icon: FileText,
            ...pdf
          }
        ]
      : []),
    ...orderFiles(files, records).map((file) => ({
      id: file.id,
      label: fileLabel(file, records),
      description: DESCRIPTIONS[file.kind],
      meta: [
        file.rows !== null &&
          `${file.rows.toLocaleString('en')} ${file.kind === 'csv' ? 'records' : 'traces'}`,
        formatBytes(file.bytes)
      ]
        .filter(Boolean)
        .join(' · '),
      icon: file.kind === 'csv' ? FileSpreadsheet : File,
      available: file.available,
      download: () => download(file.id)
    }))
  ];
  if (rows.length === 0) {
    return null;
  }
  async function open(row: Row) {
    setBusy(row.id);
    setError(null);
    try {
      window.location.assign(await row.download());
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Couldn't download the file"
      );
    } finally {
      setBusy(null);
    }
  }
  return (
    <section className="space-y-3">
      <SectionHeader title="Files" />
      {error && <ErrorMessage message={error} variant="banner" />}
      <div className="card divide-y divide-border">
        {rows.map((row) => {
          const Icon = row.icon;
          return (
            <div key={row.id} className="flex items-center gap-3 px-4 py-3">
              <Icon size={16} className="shrink-0 text-text-muted" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-text-primary">
                  {row.label}
                  {row.meta && (
                    <span className="ml-2 text-xs font-normal text-text-muted">
                      {row.meta}
                    </span>
                  )}
                </p>
                <p className="text-xs text-text-muted">{row.description}</p>
              </div>
              {row.available ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => open(row)}
                  loading={busy === row.id}
                  disabled={busy !== null}
                  aria-label={`Download ${row.label}`}
                >
                  {busy !== row.id && <Download size={13} />}
                  Download
                </Button>
              ) : (
                <span className="text-xs text-text-muted">Expired</span>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
