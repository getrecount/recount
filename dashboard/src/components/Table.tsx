import { usePageChrome } from './PageHeader';

export type Column<T> = {
  key: string;
  header: string;
  render: (row: T) => React.ReactNode;
  align?: 'right';
  // Only as wide as its content.
  shrink?: boolean;
};

export default function Table<T>({
  columns,
  rows,
  rowKey,
  onRowClick
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
}) {
  const portal = usePageChrome() === 'portal';
  return (
    <div
      className={
        portal
          ? 'overflow-x-auto border-t border-border'
          : 'card overflow-x-auto'
      }
    >
      <table className="w-full">
        <thead>
          <tr className="border-b border-border">
            {columns.map((col) => (
              <th
                key={col.key}
                className={`${col.align === 'right' ? 'text-right' : 'text-left'} ${col.shrink ? 'w-px' : ''} ${
                  portal
                    ? 'px-3 py-2.5 label-mono text-text-muted'
                    : 'px-4 py-3 label-mono text-text-muted'
                }`}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              onClick={() => onRowClick?.(row)}
              className={`border-b border-border ${portal ? 'hover:bg-text-primary/[0.03]' : 'last:border-0 hover:bg-text-primary/[0.025]'} ${onRowClick ? 'cursor-pointer' : ''}`}
            >
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={`text-sm text-text-primary ${col.align === 'right' ? 'text-right' : ''} ${col.shrink ? 'w-px' : ''} ${portal ? 'px-3 py-3.5' : 'px-4 py-3'}`}
                >
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
