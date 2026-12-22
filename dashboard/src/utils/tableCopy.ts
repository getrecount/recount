// Copies selected table rows as a light, inline-styled HTML table (pastes
// cleanly into email) and as TSV. The browser's default copies dark-mode
// colours and icons that mail clients drop.
//
// Data attributes, written by DataTable's TableContent:
//   table[data-copy-table]  a table to copy, with data-copy-title for its
//                           section's title
//   td[data-copy]           the text a cell copies as (a header copies its
//                           own text)
//   th, td[data-align]      "right" for a right-aligned column
//   th, td[data-tone]       a highlight: danger, warn, success, info, muted

import type { ClipboardEvent } from 'react';

type CopiedTables = { html: string; text: string };

const FONT =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";

// Light-theme colours: emails are read on white.
const TONES: Record<string, string> = {
  danger: '#cf222e',
  warn: '#9a6700',
  success: '#1a7f37',
  info: '#0969da',
  muted: '#6e7781'
};

const TEXT = '#1f2328';
const BORDER = '#d0d7de';
const HEADER_BG = '#f6f8fa';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Covers content, not just touches an edge. Icons count, for tick-only cells.
function covers(range: Range, cell: Element): boolean {
  if (!range.intersectsNode(cell)) {
    return false;
  }
  const overlap = cell.ownerDocument.createRange();
  overlap.selectNodeContents(cell);
  if (range.compareBoundaryPoints(Range.START_TO_START, overlap) > 0) {
    overlap.setStart(range.startContainer, range.startOffset);
  }
  if (range.compareBoundaryPoints(Range.END_TO_END, overlap) < 0) {
    overlap.setEnd(range.endContainer, range.endOffset);
  }
  const content = overlap.cloneContents();
  return content.textContent !== '' || content.querySelector('svg') !== null;
}

// Not .rows: the test DOM lacks it on thead/tbody.
function rowsOf(part: HTMLTableSectionElement | undefined | null) {
  return part ? ([...part.children] as HTMLTableRowElement[]) : [];
}

function cellText(cell: HTMLTableCellElement): string {
  return cell.dataset.copy ?? cell.textContent ?? '';
}

function cellHtml(cell: HTMLTableCellElement, header: boolean): string {
  const right = cell.dataset.align === 'right';
  const styles = [
    'padding: 6px 12px',
    `border: 1px solid ${BORDER}`,
    `text-align: ${right ? 'right' : 'left'}`,
    'vertical-align: top'
  ];
  // A figure stays on one line in a narrow email.
  if (right) {
    styles.push('white-space: nowrap');
  }
  if (header) {
    styles.push(`background: ${HEADER_BG}`, 'font-weight: 600');
  }
  const tone = cell.dataset.tone && TONES[cell.dataset.tone];
  if (tone) {
    styles.push(`color: ${tone}`);
  }
  const tag = header ? 'th' : 'td';
  const span = cell.colSpan > 1 ? ` colspan="${cell.colSpan}"` : '';
  const text = escapeHtml(cellText(cell)).replace(/\n/g, '<br>');
  return `<${tag}${span} style="${styles.join('; ')}">${text}</${tag}>`;
}

// Spanning cells are padded so later cells stay under their headings.
function rowText(row: HTMLTableRowElement): string {
  return [...row.cells]
    .map(
      (cell) =>
        cellText(cell).replace(/[\t\n]+/g, ' ') +
        '\t'.repeat(Math.max(0, cell.colSpan - 1))
    )
    .join('\t');
}

// Null (browser default) when the selection leaves root or stays in one cell.
function readSelectedTables(
  root: HTMLElement,
  selection: Selection | null
): CopiedTables | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }
  const ranges = Array.from({ length: selection.rangeCount }, (_, i) =>
    selection.getRangeAt(i)
  );
  if (!ranges.every((r) => root.contains(r.commonAncestorContainer))) {
    return null;
  }
  const selected = (cell: Element) => ranges.some((r) => covers(r, cell));

  let cellsCovered = 0;
  const picked = [
    ...root.querySelectorAll<HTMLTableElement>('table[data-copy-table]')
  ].flatMap((table) => {
    const head = rowsOf(table.tHead)[0];
    cellsCovered += head ? [...head.cells].filter(selected).length : 0;
    const rows = rowsOf(table.tBodies[0]).filter((row) => {
      const covered = [...row.cells].filter(selected).length;
      cellsCovered += covered;
      return covered > 0;
    });
    return rows.length > 0 ? [{ table, head, rows }] : [];
  });
  if (cellsCovered < 2 || picked.length === 0) {
    return null;
  }

  const html: string[] = [];
  const text: string[] = [];
  for (const { table, head, rows } of picked) {
    const title = table.dataset.copyTitle;
    const lines: string[] = [];
    if (title) {
      html.push(
        `<p style="margin: 12px 0 4px; font-family: ${FONT}; font-size: 13px; font-weight: 600; color: ${TEXT}">${escapeHtml(title)}</p>`
      );
      lines.push(title);
    }
    const body = rows.map(
      (row) =>
        `<tr>${[...row.cells]
          .map((cell) => cellHtml(cell, false))
          .join('')}</tr>`
    );
    const header = head
      ? `<thead><tr>${[...head.cells]
          .map((cell) => cellHtml(cell, true))
          .join('')}</tr></thead>`
      : '';
    html.push(
      `<table style="border-collapse: collapse; margin: 0 0 12px; font-family: ${FONT}; font-size: 13px; color: ${TEXT}">${header}<tbody>${body.join('')}</tbody></table>`
    );
    if (head) {
      lines.push(rowText(head));
    }
    lines.push(...rows.map(rowText));
    text.push(lines.join('\n'));
  }
  // Declares the charset, as Chrome's copies do, so ticks and dashes survive.
  return {
    html: `<meta charset="utf-8">${html.join('')}`,
    text: text.join('\n\n')
  };
}

// Defers to an inner handler that already took the copy.
export function copySelectedTables(e: ClipboardEvent<HTMLElement>) {
  if (e.isDefaultPrevented()) {
    return;
  }
  const copied = readSelectedTables(e.currentTarget, window.getSelection());
  if (!copied) {
    return;
  }
  e.preventDefault();
  e.clipboardData.setData('text/html', copied.html);
  e.clipboardData.setData('text/plain', copied.text);
}
