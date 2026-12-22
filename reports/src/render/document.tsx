// Renders a report snapshot as an A4 PDF.
//
// @react-pdf/renderer is ESM-only and resolves assets via import.meta.url,
// which breaks when bundled into CommonJS, so it's loaded with a real dynamic
// import(). The report Lambda ships it as an installed package and reads the
// fonts from disk.

// The api compiles this file too, so the declaration comes with it.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="../types/qrcode.d.ts" />
import path from 'node:path';
import React from 'react';
import QRCode from 'qrcode';

import {
  changeLabel,
  labelFor,
  type AffectedRun,
  type BlockResult,
  type QueryResult,
  type ReportSnapshot,
  type SeriesValue
} from '../engine/compute';
import { formatValue, isRate } from '../engine/format';
import { formatRange } from '../engine/periods';
import type { RecordsResult } from '../engine/records';
import {
  APPENDIX_LIMIT,
  CHANGES_LIMIT,
  attentionTag,
  describeCoverage,
  formatRecordValue,
  changeTag,
  describePrevious,
  describeTile,
  formatDay,
  formatShortDate,
  formatShortTimestamp,
  formatTimestamp,
  groupColumnTitle,
  isPartialBucket,
  isShown,
  parseText,
  shortHash,
  reportCode,
  shortId,
  type ReportMeta
} from './layout';

type ReactPdf = typeof import('@react-pdf/renderer');
type TextStyle = import('@react-pdf/renderer').Styles[string];

// The Lambda bundle is flat, so it points at its copy of fonts/ here.
const FONTS_DIR =
  process.env.REPORT_FONTS_DIR ??
  path.join(import.meta.dirname, '..', '..', 'fonts');

// Longer than a prose word, shorter than a table column.
const LONG_TOKEN = 20;

let loaded: Promise<ReactPdf> | null = null;

function loadReactPdf(): Promise<ReactPdf> {
  loaded ??= import('@react-pdf/renderer').then((pdf) => {
    const font = (file: string) => path.join(FONTS_DIR, file);
    pdf.Font.register({
      family: 'Plex Sans',
      fonts: [
        { src: font('IBMPlexSans-Regular.ttf'), fontWeight: 400 },
        { src: font('IBMPlexSans-Medium.ttf'), fontWeight: 500 },
        { src: font('IBMPlexSans-SemiBold.ttf'), fontWeight: 600 }
      ]
    });
    pdf.Font.register({
      family: 'Plex Mono',
      src: font('IBMPlexMono-Regular.ttf')
    });
    pdf.Font.register({
      family: 'Newsreader',
      src: font('Newsreader16pt-Medium.ttf')
    });
    // Break only between words: hyphenated names and IDs mislead. Tokens too
    // long for any column may break anywhere, with a hyphen.
    pdf.Font.registerHyphenationCallback((word) =>
      word.length > LONG_TOKEN ? [...word] : [word]
    );
    return pdf;
  });
  return loaded;
}

export type RenderInput = { snapshot: ReportSnapshot; meta: ReportMeta };

export async function renderReportPdf(input: RenderInput): Promise<Buffer> {
  const pdf = await loadReactPdf();
  return pdf.renderToBuffer(buildDocument(pdf, input));
}

const INK = '#16181d';
const MUTED = '#4a505c';
const RULE = '#d5d9e0';
const FAINT = '#e6e8ec';
const PANEL = '#f4f5f7';
// Body text inherits this.
const BODY_SIZE = 9;
const DEFAULT_ACCENT = '#2b4c7e';
// Tables up to this many rows are kept on one page.
const SHORT_TABLE_ROWS = 12;

const TONES = {
  critical: { background: '#fdeee6', color: '#9a3412' },
  warn: { background: '#fdf3e1', color: '#8a4b08' },
  info: { background: '#e8eef7', color: '#1c3357' },
  neutral: { background: PANEL, color: MUTED }
};

// One rectangle per run of dark modules, not per module, to keep footers
// light to render.
export function qrRuns(text: string): {
  size: number;
  runs: { row: number; column: number; length: number }[];
} {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const runs: { row: number; column: number; length: number }[] = [];
  for (let row = 0; row < modules.size; row++) {
    let start = -1;
    for (let column = 0; column <= modules.size; column++) {
      const dark = column < modules.size && Boolean(modules.get(row, column));
      if (dark && start < 0) {
        start = column;
      } else if (!dark && start >= 0) {
        runs.push({ row, column: start, length: column - start });
        start = -1;
      }
    }
  }
  return { size: modules.size, runs };
}

function niceMax(max: number): number {
  if (max <= 0) {
    return 1;
  }
  const power = 10 ** Math.floor(Math.log10(max));
  const step = [1, 2, 5, 10].find((s) => s * power >= max)!;
  return step * power;
}

function buildDocument(pdf: ReactPdf, { snapshot, meta }: RenderInput) {
  const {
    Document,
    Page,
    View,
    Text: PdfText,
    Image,
    Svg,
    Rect,
    Polyline
  } = pdf;
  const accent = meta.branding.accent ?? DEFAULT_ACCENT;
  const workflowName = (raw: string) =>
    labelFor(snapshot.labels, 'workflow', raw);
  const reasonName = (raw: string) => labelFor(snapshot.labels, 'reason', raw);
  const code = reportCode(meta.reportId, snapshot.period.start);
  const generated = formatTimestamp(meta.generatedAt, meta.timezone);
  const keptUntil =
    meta.keptUntil &&
    formatRange({ start: meta.keptUntil, end: meta.keptUntil });
  const isRecord = snapshot.blocks.some(
    (b) => b.type === 'exceptions' && !!b.affected && b.affected.length > 0
  );

  const s = pdf.StyleSheet.create({
    page: {
      paddingTop: 40,
      paddingBottom: 70,
      paddingHorizontal: 42,
      fontFamily: 'Plex Sans',
      fontSize: BODY_SIZE,
      color: INK
    },
    footer: {
      position: 'absolute',
      left: 42,
      right: 42,
      bottom: 26,
      paddingTop: 7,
      borderTopWidth: 0.75,
      borderTopColor: RULE,
      fontSize: 7.5,
      color: MUTED
    },
    footerRow: { flexDirection: 'row', justifyContent: 'space-between' },
    mono: { fontFamily: 'Plex Mono' },
    runningHead: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingBottom: 7,
      marginBottom: 16,
      borderBottomWidth: 1.5,
      borderBottomColor: accent,
      fontSize: 7.5,
      color: MUTED
    },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingBottom: 10,
      borderBottomWidth: 1.5,
      borderBottomColor: accent
    },
    logo: { height: 24, maxWidth: 140, objectFit: 'contain' },
    brandName: { fontSize: 10, fontWeight: 600 },
    kicker: {
      fontSize: 7.5,
      fontWeight: 600,
      letterSpacing: 0.6,
      textTransform: 'uppercase',
      color: MUTED
    },
    title: {
      fontFamily: 'Newsreader',
      fontSize: 28,
      lineHeight: 1.15,
      marginTop: 16
    },
    subtitle: { fontSize: 10.5, color: MUTED, marginTop: 4 },
    summary: { fontSize: 11.5, lineHeight: 1.45, marginTop: 10 },
    section: { marginTop: 14 },
    h2: { fontSize: 12, fontWeight: 600, marginBottom: 4 },
    muted: { color: MUTED },
    small: { fontSize: 7.5 },
    panel: {
      borderWidth: 0.75,
      borderColor: RULE,
      borderRadius: 6,
      paddingHorizontal: 14,
      paddingVertical: 10
    },
    attentionRow: {
      flexDirection: 'row',
      paddingVertical: 7,
      borderTopWidth: 0.75,
      borderTopColor: FAINT
    },
    tag: {
      fontSize: 7.5,
      fontWeight: 600,
      paddingHorizontal: 5,
      paddingVertical: 2,
      borderRadius: 3
    },
    tagCell: { width: 92, alignItems: 'flex-start' },
    kpiRow: { flexDirection: 'row', marginTop: 12 },
    kpi: { flex: 1, paddingTop: 7, borderTopWidth: 1.5, marginRight: 9 },
    kpiValue: {
      fontFamily: 'Newsreader',
      fontSize: 22,
      lineHeight: 1.1,
      marginVertical: 2
    },
    table: { width: '100%' },
    th: {
      flexDirection: 'row',
      borderBottomWidth: 1,
      borderBottomColor: INK,
      paddingBottom: 4,
      fontSize: 7.5,
      fontWeight: 600,
      color: MUTED
    },
    tr: {
      flexDirection: 'row',
      paddingVertical: 3,
      borderBottomWidth: 0.5,
      borderBottomColor: FAINT
    },
    groupCell: { flex: 2.4, paddingRight: 6 },
    numCell: { flex: 1, textAlign: 'right', paddingLeft: 6 },
    textCell: { flex: 1.6, paddingRight: 6 },
    record: {
      marginTop: 12,
      borderWidth: 1,
      borderColor: INK,
      borderRadius: 6,
      paddingHorizontal: 14,
      paddingVertical: 10
    },
    recordRow: { flexDirection: 'row' },
    recordCell: { flex: 1, paddingRight: 10 },
    about: {
      marginTop: 16,
      backgroundColor: PANEL,
      borderRadius: 6,
      paddingHorizontal: 14,
      paddingVertical: 9
    },
    aboutRow: { flexDirection: 'row', marginTop: 1 },
    aboutLabel: { width: 110, color: MUTED }
  });

  // Line height is set here, not on the page: react-pdf drops render-prop text
  // that inherits a line height (so the footer and running head use PdfText
  // without one), and resolves it against the Text's own font size or an 18pt
  // default, so every Text states its size.
  const Text = ({
    style,
    children
  }: {
    style?: TextStyle | TextStyle[];
    children?: React.ReactNode;
  }) => {
    const merged: TextStyle = Object.assign({}, ...[style ?? {}].flat());
    return (
      <PdfText style={[{ fontSize: BODY_SIZE, lineHeight: 1.4 }, merged]}>
        {children}
      </PdfText>
    );
  };

  const tone = (key: keyof typeof TONES) => TONES[key];

  const Tag = ({ text, kind }: { text: string; kind: keyof typeof TONES }) => (
    <Text
      style={[
        s.tag,
        { backgroundColor: tone(kind).background, color: tone(kind).color }
      ]}
    >
      {text}
    </Text>
  );

  const statusColor = (value: SeriesValue) =>
    value.status === 'critical'
      ? tone('critical').color
      : value.status === 'warn'
        ? tone('warn').color
        : INK;

  const cover = (block: BlockResult & { type: 'cover' }) => (
    <View key={block.id}>
      <View style={s.header}>
        {meta.branding.logo ? (
          <Image src={meta.branding.logo} style={s.logo} />
        ) : (
          <Text style={s.brandName}>{meta.branding.name}</Text>
        )}
        <Text style={s.kicker}>{block.title}</Text>
      </View>
      <Text style={s.title}>{meta.subject}</Text>
      <Text style={s.subtitle}>
        {snapshot.period.label} · times in {meta.timezone}
        {meta.final ? '' : ` · provisional, with data up to ${generated}`}
      </Text>
      {block.subtitle ? (
        <Text style={[s.subtitle, { marginTop: 2 }]}>{block.subtitle}</Text>
      ) : null}
      {isRecord ? record : null}
    </View>
  );

  // A report with an appendix may need to be produced as a record, so its ID
  // and fingerprint go on the cover too.
  const record = (
    <View style={s.record} wrap={false}>
      <View style={s.recordRow}>
        {[
          { label: 'Report ID', value: code, mono: true },
          { label: 'Generated', value: generated },
          { label: 'Kept until', value: keptUntil ?? 'Kept indefinitely' }
        ].map(({ label, value, mono }) => (
          <View key={label} style={s.recordCell}>
            <Text style={[s.small, s.muted]}>{label}</Text>
            <Text style={[{ fontSize: 10 }, mono ? s.mono : {}]}>{value}</Text>
          </View>
        ))}
      </View>
      <View
        style={{
          marginTop: 7,
          paddingTop: 7,
          borderTopWidth: 0.75,
          borderTopColor: FAINT
        }}
      >
        <Text style={[s.small, s.muted]}>Snapshot fingerprint (SHA-256)</Text>
        <Text style={[s.mono, { fontSize: 8 }]}>{meta.snapshotHash}</Text>
        <Text style={[s.small, s.muted]}>
          To check this PDF hasn’t been changed, drop it at {meta.verifyUrl}.
        </Text>
      </View>
    </View>
  );

  const needsAttention = (block: BlockResult & { type: 'needs_attention' }) => (
    <View key={block.id} style={[s.section, s.panel]} wrap={false}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
        <Text style={[s.h2, { marginBottom: 4 }]}>Needs attention</Text>
        <Text style={[s.muted, { marginLeft: 8 }]}>
          {block.items.length === 0
            ? ''
            : block.items.length === 1
              ? '1 item'
              : `${block.items.length} items`}
        </Text>
      </View>
      {block.items.length === 0 ? (
        <Text style={s.muted}>Nothing needs attention this period.</Text>
      ) : (
        block.items.map((item, i) => (
          <View key={i} style={s.attentionRow}>
            <View style={s.tagCell}>
              <Tag
                text={attentionTag(item)}
                kind={
                  item.severity === 'critical'
                    ? 'critical'
                    : item.severity === 'warn'
                      ? 'warn'
                      : 'info'
                }
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: 600 }}>{item.title}</Text>
              {item.detail ? <Text style={s.muted}>{item.detail}</Text> : null}
            </View>
          </View>
        ))
      )}
    </View>
  );

  const kpis = (block: BlockResult & { type: 'kpis' }) => (
    <View key={block.id} style={s.section} wrap={false}>
      {block.title ? <Text style={s.h2}>{block.title}</Text> : null}
      <View style={[s.kpiRow, block.title ? { marginTop: 0 } : {}]}>
        {block.tiles.map((tile, i) => (
          <View
            key={i}
            style={[
              s.kpi,
              {
                borderTopColor: tile.status === 'ok' ? INK : statusColor(tile),
                marginRight: i === block.tiles.length - 1 ? 0 : 9
              }
            ]}
          >
            <Text style={[s.small, s.muted, { fontWeight: 500 }]}>
              {tile.label}
            </Text>
            <Text style={[s.kpiValue, { color: statusColor(tile) }]}>
              {formatValue(tile.aggregate, tile.value)}
            </Text>
            <Text
              style={[
                s.small,
                { color: tile.status === 'ok' ? MUTED : statusColor(tile) }
              ]}
            >
              {describeTile(tile, snapshot.hasPrevious)}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );

  const chart = (block: BlockResult & { type: 'chart' }) => {
    const result = block.result;
    if (!result.grouped || result.rows.length === 0) {
      return null;
    }
    // Bars on the left axis, the rate line on the right.
    const axisWidth = 30;
    const axisGap = 5;
    const height = 110;
    const barIndex = result.columns.findIndex((c) => !isRate(c.aggregate));
    const lineIndex = result.columns.findIndex((c) => isRate(c.aggregate));
    const valueAt = (row: (typeof result.rows)[number], index: number) => {
      const v = row.values[index]?.value;
      return typeof v === 'number' ? v : 0;
    };
    const width =
      511 -
      (barIndex >= 0 ? axisWidth + axisGap : 0) -
      (lineIndex >= 0 ? axisWidth + axisGap : 0);
    // At least 2, so a count's half-way tick is a whole number.
    const barMax = Math.max(
      2,
      niceMax(Math.max(0, ...result.rows.map((r) => valueAt(r, barIndex))))
    );
    const lineMax = niceMax(
      Math.max(0, ...result.rows.map((r) => valueAt(r, lineIndex)))
    );
    const step = width / result.rows.length;
    const partial = result.rows.map((r) =>
      isPartialBucket(r.key, result.groupBy, snapshot.period)
    );
    const labelAt = (i: number) => {
      const key = result.rows[i].key;
      return typeof result.groupBy === 'object' &&
        result.groupBy.time === 'month'
        ? formatRange({ start: key, end: key }).split(' ').slice(1).join(' ')
        : formatShortDate(key);
    };
    const labelIndexes = [
      ...new Set([
        0,
        Math.floor((result.rows.length - 1) / 2),
        result.rows.length - 1
      ])
    ];
    const linePoints = (index: number, max: number) =>
      result.rows
        .map(
          (row, i) =>
            `${(i * step + step / 2).toFixed(1)},${(height - (valueAt(row, index) / max) * (height - 2) - 1).toFixed(1)}`
        )
        .join(' ');
    const axisLabel = (index: number, fraction: number) =>
      index === barIndex
        ? formatValue(result.columns[index].aggregate, barMax * fraction)
        : formatValue(result.columns[index].aggregate, lineMax * fraction);

    const axis = (index: number, align: 'left' | 'right', color: string) => (
      <View
        style={{
          width: axisWidth,
          height,
          marginLeft: align === 'left' ? axisGap : 0,
          marginRight: align === 'right' ? axisGap : 0,
          justifyContent: 'space-between'
        }}
      >
        {[1, 0.5, 0].map((f) => (
          <PdfText
            key={f}
            style={{
              fontSize: 7,
              textAlign: align,
              color,
              marginTop: f === 1 ? -3 : 0,
              marginBottom: f === 0 ? -3 : 0
            }}
          >
            {axisLabel(index, f)}
          </PdfText>
        ))}
      </View>
    );

    return (
      <View key={block.id} style={s.section} wrap={false}>
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'baseline'
          }}
        >
          <Text style={s.h2}>{block.title}</Text>
          <View style={{ flexDirection: 'row' }}>
            {barIndex >= 0 ? (
              <Text style={[s.small, s.muted]}>
                {block.kind === 'bar' ? '■' : '—'}{' '}
                {result.columns[barIndex].label}
              </Text>
            ) : null}
            {lineIndex >= 0 ? (
              <Text
                style={[
                  s.small,
                  { color: tone('critical').color, marginLeft: 10 }
                ]}
              >
                — {result.columns[lineIndex].label}
              </Text>
            ) : null}
          </View>
        </View>
        <View style={{ flexDirection: 'row' }}>
          {barIndex >= 0 ? axis(barIndex, 'right', MUTED) : null}
          <View style={{ width }}>
            <Svg
              width={width}
              height={height}
              viewBox={`0 0 ${width} ${height}`}
            >
              <Rect x={0} y={0} width={width} height={0.5} fill={FAINT} />
              <Rect
                x={0}
                y={height / 2}
                width={width}
                height={0.5}
                fill={FAINT}
              />
              <Rect
                x={0}
                y={height - 0.75}
                width={width}
                height={0.75}
                fill={INK}
              />
              {barIndex >= 0 && block.kind === 'line' ? (
                <Polyline
                  points={linePoints(barIndex, barMax)}
                  stroke={accent}
                  strokeWidth={1.5}
                  fill="none"
                />
              ) : null}
              {barIndex >= 0 && block.kind === 'bar'
                ? result.rows.map((row, i) => {
                    const h = (valueAt(row, barIndex) / barMax) * (height - 1);
                    return (
                      <Rect
                        key={row.key}
                        x={i * step + step * 0.15}
                        y={height - 0.75 - h}
                        width={step * 0.7}
                        height={h}
                        fill={accent}
                        fillOpacity={partial[i] ? 0.25 : 0.55}
                      />
                    );
                  })
                : null}
              {lineIndex >= 0 ? (
                <Polyline
                  points={linePoints(lineIndex, lineMax)}
                  stroke={tone('critical').color}
                  strokeWidth={1.5}
                  fill="none"
                />
              ) : null}
            </Svg>
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                marginTop: 3
              }}
            >
              {labelIndexes.map((i) => (
                <Text key={i} style={[s.small, s.muted]}>
                  {labelAt(i)}
                </Text>
              ))}
            </View>
          </View>
          {lineIndex >= 0
            ? axis(lineIndex, 'left', tone('critical').color)
            : null}
        </View>
        {block.kind === 'bar' && partial.some(Boolean) ? (
          <Text style={[s.small, s.muted, { marginTop: 3 }]}>
            Lighter bars cover only part of the period.
          </Text>
        ) : null}
      </View>
    );
  };

  // Dense tables drop the year unless the period spans two.
  const withYear =
    snapshot.period.start.slice(0, 4) !== snapshot.period.end.slice(0, 4);
  const cellValue = (
    aggregate: SeriesValue['aggregate'],
    value: SeriesValue['value']
  ) =>
    typeof value === 'string'
      ? formatShortDate(value, withYear)
      : formatValue(aggregate, value);

  const table = (
    id: string,
    title: string,
    result: Extract<QueryResult, { grouped: true }>
  ) => (
    // Short tables move to the next page whole; long ones break, keeping their
    // title with some rows.
    <View
      key={id}
      style={s.section}
      wrap={result.rows.length > SHORT_TABLE_ROWS}
    >
      <View minPresenceAhead={60}>
        <Text style={s.h2}>{title}</Text>
      </View>
      <View style={s.table}>
        <View style={s.th} fixed>
          <Text style={s.groupCell}>{groupColumnTitle(result.groupBy)}</Text>
          {result.columns.map((c, i) => (
            <Text key={i} style={s.numCell}>
              {c.label}
            </Text>
          ))}
        </View>
        {result.rows.map((row) => (
          <View key={row.key} style={s.tr} wrap={false}>
            <Text style={s.groupCell}>{row.label}</Text>
            {row.values.map((value, i) => (
              <View key={i} style={s.numCell}>
                <Text
                  style={{
                    color: statusColor(value),
                    fontWeight: value.status === 'ok' ? 400 : 600
                  }}
                >
                  {cellValue(value.aggregate, value.value)}
                </Text>
                {value.previous !== undefined && value.previous !== null ? (
                  <Text style={[s.small, s.muted]}>
                    {typeof value.previous === 'string'
                      ? `from ${cellValue(value.aggregate, value.previous)}`
                      : describePrevious(value)}
                  </Text>
                ) : null}
              </View>
            ))}
          </View>
        ))}
        {result.more ? (
          <Text style={[s.small, s.muted, { marginTop: 4 }]}>
            …and {result.more.groups} more (
            {formatValue('count', result.more.runs)} runs
            {result.more.share === null
              ? ''
              : `, ${formatValue('error_rate', result.more.share)} of all runs`}
            )
          </Text>
        ) : null}
      </View>
    </View>
  );

  const exceptions = (block: BlockResult & { type: 'exceptions' }) => {
    const title =
      block.title ??
      (block.status === 'error' ? 'Failures by cause' : 'Warnings by cause');
    const dateOf = (iso: string) => formatDay(iso, meta.timezone, withYear);
    return (
      <View key={block.id} style={s.section}>
        <Text style={s.h2}>{title}</Text>
        {block.causes.length === 0 ? (
          <Text style={s.muted}>
            {block.status === 'error'
              ? 'No runs failed this period.'
              : 'No runs raised warnings this period.'}
          </Text>
        ) : (
          <View style={s.table}>
            <View style={s.th} fixed>
              <Text style={{ flex: 2.4, paddingRight: 6 }}>Cause</Text>
              <Text style={s.textCell}>Workflow</Text>
              <Text style={{ flex: 0.6, textAlign: 'right', paddingRight: 8 }}>
                Runs
              </Text>
              <Text style={s.textCell}>First – last seen</Text>
              <Text style={s.textCell}>Example runs</Text>
            </View>
            {block.causes.map((cause) => (
              <View key={cause.reason} style={s.tr} wrap={false}>
                <View style={{ flex: 2.4, paddingRight: 6 }}>
                  <Text style={{ fontWeight: cause.isNew ? 600 : 400 }}>
                    {reasonName(cause.reason)}
                  </Text>
                  {cause.isNew ? (
                    <View style={{ flexDirection: 'row', marginTop: 2 }}>
                      <Tag text="New" kind="info" />
                    </View>
                  ) : null}
                </View>
                <Text style={s.textCell}>
                  {cause.workflows.map(workflowName).join(', ')}
                </Text>
                <Text
                  style={{ flex: 0.6, textAlign: 'right', paddingRight: 8 }}
                >
                  {formatValue('count', cause.runs)}
                </Text>
                <Text style={s.textCell}>
                  {dateOf(cause.firstSeen) === dateOf(cause.lastSeen)
                    ? dateOf(cause.firstSeen)
                    : `${dateOf(cause.firstSeen)} – ${dateOf(cause.lastSeen)}`}
                </Text>
                <Text style={[s.textCell, s.mono, s.small, s.muted]}>
                  {cause.examples.map(shortId).join(', ')}
                </Text>
              </View>
            ))}
            {block.more ? (
              <Text style={[s.small, s.muted, { marginTop: 4 }]}>
                …and {block.more.causes} more causes (
                {formatValue('count', block.more.runs)} runs)
              </Text>
            ) : null}
          </View>
        )}
        {block.affected && block.affected.length > 0 ? (
          <Text style={[s.small, s.muted, { marginTop: 5 }]}>
            Every affected run is listed in the appendix.
          </Text>
        ) : null}
      </View>
    );
  };

  const changes = (block: BlockResult & { type: 'changes' }) => {
    const shown = block.items.slice(0, CHANGES_LIMIT);
    const rest = block.items.length - shown.length;
    return (
      <View key={block.id} style={s.section}>
        <Text style={s.h2}>{block.title ?? 'What changed'}</Text>
        {!snapshot.hasPrevious ? (
          <Text style={s.muted}>
            There’s no earlier period to compare with yet.
          </Text>
        ) : block.items.length === 0 ? (
          <Text style={s.muted}>
            Nothing changed since the previous period: the same workflows ran in
            the same environments, with the same kinds of error.
          </Text>
        ) : (
          shown.map((item, i) => (
            <View key={i} style={s.attentionRow} wrap={false}>
              <View style={s.tagCell}>
                <Tag
                  text={changeTag(item)}
                  kind={
                    item.change === 'gone' && item.kind === 'workflow'
                      ? 'critical'
                      : item.kind === 'error_reason' && item.change === 'new'
                        ? 'info'
                        : 'neutral'
                  }
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: 600 }}>
                  {changeLabel(snapshot.labels, item)}
                </Text>
                <Text style={s.muted}>{item.detail}</Text>
              </View>
            </View>
          ))
        )}
        {rest > 0 ? (
          <Text style={[s.small, s.muted, { marginTop: 4 }]}>
            …and {rest} more {rest === 1 ? 'change' : 'changes'}.
          </Text>
        ) : null}
      </View>
    );
  };

  const text = (block: BlockResult & { type: 'text' }) => (
    <View key={block.id} style={s.section}>
      {parseText(block.markdown).map((part, i) =>
        part.type === 'paragraph' ? (
          <Text key={i} style={[s.muted, { marginBottom: 4 }]}>
            {part.text}
          </Text>
        ) : (
          <View key={i} style={{ marginBottom: 4 }}>
            {part.items.map((item, j) => (
              <Text key={j} style={s.muted}>
                • {item}
              </Text>
            ))}
          </View>
        )
      )}
    </View>
  );

  const recordsItem = (r: RecordsResult) => (
    <View key={r.id} style={{ marginBottom: 8 }} wrap={false}>
      <Text style={{ fontWeight: 600, marginBottom: 2 }}>{r.title}</Text>
      <Text style={s.muted}>
        {r.total > 0
          ? `${formatValue('count', r.total)} ${r.total === 1 ? 'record' : 'records'} from ${formatValue('count', r.traces)} ${r.traces === 1 ? 'run' : 'runs'}.`
          : 'No records match this period.'}
        {r.live ? ' Provisional: some days’ data was still coming in.' : ''}
      </Text>
      {r.total > 0 && r.totals.length > 0 && (
        <View style={[s.table, { marginTop: 2 }]}>
          {r.totals.map((t) => (
            <View key={t.field} style={s.tr}>
              <Text style={{ flex: 1 }}>Total {t.label.toLowerCase()}</Text>
              <Text style={{ flex: 1, textAlign: 'right' }}>
                {formatRecordValue(t.value, t.type, meta.timezone)}
              </Text>
            </View>
          ))}
        </View>
      )}
      <Text style={[s.small, s.muted, { marginTop: 2 }]}>
        {r.recordSet.name} · CSV fingerprint{' '}
        <Text style={[s.mono, s.small]}>{shortHash(r.file.sha256)}</Text>
      </Text>
    </View>
  );

  // The heading stays with the first.
  const records = (list: RecordsResult[]) => (
    <View key="section:records" style={s.section}>
      <View wrap={false}>
        <Text style={[s.h2, { marginBottom: 6 }]}>Records</Text>
        {recordsItem(list[0])}
      </View>
      {list.slice(1).map(recordsItem)}
    </View>
  );

  const methodology = (block: BlockResult & { type: 'methodology' }) => (
    <View key={block.id} style={s.section}>
      <Text style={s.h2}>{block.title ?? 'How these records are made'}</Text>
      {block.sets.map((set) => (
        <View key={set.id} style={{ marginBottom: 8 }}>
          <Text style={{ fontWeight: 600, marginBottom: 2 }}>{set.name}</Text>
          <Text style={s.muted}>
            {set.record} {set.scope}{' '}
            {set.versions.length > 1
              ? `Extracted with definition versions ${set.versions.join(', ')}.`
              : set.versions.length === 1
                ? `Extracted with definition version ${set.versions[0]}.`
                : ''}
          </Text>
          {(['input', 'output'] as const).map((group) => {
            const fields = set.fields.filter((f) => f.group === group);
            return fields.length === 0 ? null : (
              <View key={group} style={[s.table, { marginTop: 5 }]}>
                <View style={s.th}>
                  <Text style={{ flex: 1.2, paddingRight: 6 }}>
                    {group === 'input' ? 'Inputs' : 'Outputs'}
                  </Text>
                  <Text style={{ flex: 2.2, paddingRight: 6 }}>
                    What it means
                  </Text>
                  <Text style={{ flex: 1.8, paddingRight: 6 }}>
                    Where it comes from
                  </Text>
                </View>
                {fields.map((f) => (
                  <View key={f.key} style={s.tr} wrap={false}>
                    <Text
                      style={{ flex: 1.2, paddingRight: 6, fontWeight: 600 }}
                    >
                      {f.label}
                    </Text>
                    <Text style={{ flex: 2.2, paddingRight: 6 }}>
                      {f.description || '—'}
                    </Text>
                    <Text style={[{ flex: 1.8, paddingRight: 6 }, s.muted]}>
                      {f.source}
                    </Text>
                  </View>
                ))}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );

  // One line per field so the panel can break: unbreakable content taller than
  // a page doesn't lay out.
  const dataIntegrity = (block: BlockResult & { type: 'data_integrity' }) => {
    // Two fields can share a label.
    const line = (label: string, value: string, key = label) => (
      <View key={key} style={s.aboutRow} wrap={false}>
        <Text style={[s.aboutLabel, { width: 220 }]}>{label}</Text>
        <Text style={{ flex: 1 }}>{value}</Text>
      </View>
    );
    const count = (n: number) => formatValue('count', n);
    return (
      <View key={block.id} style={[s.section, s.panel]}>
        <View minPresenceAhead={60}>
          <Text style={s.h2}>{block.title ?? 'Data integrity'}</Text>
        </View>
        {block.sets.map((set) => (
          <View key={set.id} style={{ marginBottom: 6 }}>
            <View minPresenceAhead={40}>
              <Text style={{ fontWeight: 600, marginBottom: 2 }}>
                {set.name}
              </Text>
            </View>
            {line(
              'Records',
              `${count(set.records)} from ${count(set.traces)} runs`
            )}
            {line('With missing or unreadable values', count(set.withProblems))}
            {line('That raised errors or warnings', count(set.withAlerts))}
            {set.coverage.map((c) =>
              line(
                `${c.label} supplied`,
                describeCoverage(c.supplied, set.records),
                `field:${c.field}`
              )
            )}
            {set.recordsFrom
              ? line(
                  'Records start',
                  `${formatRecordValue(set.recordsFrom, 'date', meta.timezone)}: none exist for earlier days of the period.`
                )
              : null}
          </View>
        ))}
        {line('Days with data still coming in', count(block.daysStillChanging))}
        {block.daysUpdatedLate !== null &&
          line(
            'Days updated after runs arrived late',
            count(block.daysUpdatedLate)
          )}
        {block.ingestFailures !== null &&
          line('Runs received but not saved', count(block.ingestFailures))}
        {line('Runs not yet archived', count(block.notArchived))}
      </View>
    );
  };

  const block = (b: BlockResult) => {
    if (!isShown(b)) {
      return null;
    }
    switch (b.type) {
      case 'cover':
        return cover(b);
      case 'summary':
        return (
          <Text key={b.id} style={s.summary}>
            {b.text}
          </Text>
        );
      case 'needs_attention':
        return needsAttention(b);
      case 'kpis':
        return kpis(b);
      case 'chart':
        return chart(b);
      case 'table':
        return b.result.grouped ? table(b.id, b.title, b.result) : null;
      case 'exceptions':
        return exceptions(b);
      case 'changes':
        return changes(b);
      case 'text':
        return text(b);
      case 'methodology':
        return methodology(b);
      case 'data_integrity':
        return dataIntegrity(b);
    }
  };

  const about = (
    <View style={s.about} wrap={false}>
      <Text style={[s.h2, { fontSize: 10.5 }]}>About this report</Text>
      {[
        {
          label: 'Covers',
          value: `${snapshot.period.label}, ${meta.timezone}.${meta.final ? '' : ` Provisional: some days’ data was still coming in, so a later report may show different figures. Includes data up to ${generated}.`}`
        },
        {
          label: 'Compared with',
          value: !snapshot.hasPrevious
            ? `Nothing: there's no complete data for ${snapshot.previousPeriod.label}.`
            : meta.comparedWith
              ? `Figures as sent in report ${reportCode(meta.comparedWith.reportId, snapshot.previousPeriod.start)} (${snapshot.previousPeriod.label}).`
              : meta.templateChangedOn
                ? `${snapshot.previousPeriod.label}, recalculated because this report’s template changed on ${formatRange({ start: meta.templateChangedOn, end: meta.templateChangedOn })}.`
                : `${snapshot.previousPeriod.label}, calculated when this report was made.`
        },
        { label: 'Scope', value: meta.scope },
        ...(isRecord
          ? []
          : [
              {
                label: 'Kept until',
                value: keptUntil
                  ? `${keptUntil}. The report stays available until then, even once the run details behind it are deleted.`
                  : 'Kept indefinitely.'
              },
              {
                label: 'Check it’s genuine',
                value: `Drop this PDF at ${meta.verifyUrl}.`
              },
              { label: 'Fingerprint', value: meta.snapshotHash, mono: true }
            ])
      ].map(({ label, value, mono }) => (
        <View key={label} style={s.aboutRow}>
          <Text style={s.aboutLabel}>{label}</Text>
          <Text style={[{ flex: 1 }, mono ? [s.mono, s.small] : {}].flat()}>
            {value}
          </Text>
        </View>
      ))}
    </View>
  );

  const qr = qrRuns(`https://${meta.verifyUrl}`);
  const footer = (
    <View style={[s.footer, { flexDirection: 'row' }]} fixed>
      <Svg
        width={30}
        height={30}
        viewBox={`0 0 ${qr.size} ${qr.size}`}
        style={{ marginRight: 8 }}
      >
        {qr.runs.map((r, i) => (
          <Rect
            key={i}
            x={r.column}
            y={r.row}
            width={r.length}
            height={1}
            fill={INK}
          />
        ))}
      </Svg>
      <View style={{ flex: 1 }}>
        <View style={s.footerRow}>
          <PdfText>
            Report <PdfText style={s.mono}>{code}</PdfText> · generated{' '}
            {generated}
            {meta.final ? '' : ' · provisional'}
          </PdfText>
          <PdfText
            render={({ pageNumber, totalPages }) =>
              `Page ${pageNumber} of ${totalPages}`
            }
          />
        </View>
        <PdfText>
          Fingerprint{' '}
          <PdfText style={s.mono}>{shortHash(meta.snapshotHash)}</PdfText> ·
          verify this PDF at {meta.verifyUrl}
        </PdfText>
      </View>
    </View>
  );

  const runningHead = (
    <View
      fixed
      render={({ pageNumber }) =>
        pageNumber > 1 ? (
          <View style={s.runningHead}>
            <PdfText style={{ fontWeight: 600, color: INK }}>
              {meta.subject} · {meta.title} · {snapshot.period.label}
            </PdfText>
          </View>
        ) : null
      }
    />
  );

  // The records section goes before the first block that describes it, or last.
  const body = snapshot.blocks.map((b) => (
    <React.Fragment key={`block:${b.id}`}>{block(b)}</React.Fragment>
  ));
  if (snapshot.records && snapshot.records.length > 0) {
    const at = snapshot.blocks.findIndex(
      (b) => b.type === 'methodology' || b.type === 'data_integrity'
    );
    body.splice(at === -1 ? body.length : at, 0, records(snapshot.records));
  }

  const hasCover = snapshot.blocks.some((b) => b.type === 'cover');
  const appendices = snapshot.blocks.filter(
    (b): b is BlockResult & { type: 'exceptions'; affected: AffectedRun[] } =>
      b.type === 'exceptions' && !!b.affected && b.affected.length > 0
  );

  return (
    <Document
      title={`${meta.subject} – ${meta.title} – ${snapshot.period.label}`}
      author={meta.branding.name}
      creator="Recount"
      producer="Recount"
    >
      <Page size="A4" style={s.page}>
        {runningHead}
        {hasCover
          ? null
          : cover({ id: 'cover', type: 'cover', title: meta.title })}
        {body}
        {about}
        {footer}
      </Page>
      {appendices.map((b) => {
        const shown = b.affected.slice(0, APPENDIX_LIMIT);
        return (
          <Page key={b.id} size="A4" style={s.page}>
            {runningHead}
            <Text style={s.h2}>
              Appendix: every{' '}
              {b.status === 'error' ? 'failed run' : 'run with warnings'}
            </Text>
            <Text style={[s.muted, { marginBottom: 8 }]}>
              {formatValue('count', b.affected.length)}{' '}
              {b.affected.length === 1 ? 'run' : 'runs'}, oldest first.
              {b.affected.length > APPENDIX_LIMIT
                ? ` Showing the first ${formatValue('count', APPENDIX_LIMIT)}; the full list is kept with this report.`
                : ''}
            </Text>
            <View style={s.th} fixed>
              <Text style={{ width: 78 }}>When</Text>
              <Text style={{ width: 62 }}>Run ID</Text>
              <Text style={{ flex: 1, paddingRight: 6 }}>Workflow</Text>
              <Text style={{ flex: 1.4 }}>Cause</Text>
            </View>
            {shown.map((run) => (
              <View
                key={run.trace}
                style={[s.tr, { paddingVertical: 2.5 }]}
                wrap={false}
              >
                <Text style={{ width: 78 }}>
                  {formatShortTimestamp(run.dateCreated, meta.timezone)}
                </Text>
                <Text style={[s.mono, { width: 62 }]}>
                  {shortId(run.trace)}
                </Text>
                <Text style={{ flex: 1, paddingRight: 6 }}>
                  {workflowName(run.name)}
                </Text>
                <Text style={{ flex: 1.4 }}>
                  {run.reasons.map(reasonName).join('; ')}
                </Text>
              </View>
            ))}
            {footer}
          </Page>
        );
      })}
    </Document>
  );
}
