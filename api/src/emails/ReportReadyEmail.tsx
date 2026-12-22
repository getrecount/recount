import { Heading, Section, Text, Button } from 'react-email';

import Layout from './Layout';
import * as s from './styles';

const { colors } = s;

type AttentionItem = {
  severity: 'critical' | 'warn' | 'info';
  title: string;
  detail: string;
};

type Props = {
  // Portal members see just the count, not the items.
  audience: 'team' | 'portal';
  title: string;
  subject: string;
  period: string;
  teamName: string;
  attentionCount: number;
  attention: AttentionItem[];
  reportUrl: string;
  // Team emails only: client emails carry the team's name.
  logoUrl?: string;
};

const SEVERITY: Record<
  AttentionItem['severity'],
  { label: string; color: string; background: string }
> = {
  critical: {
    label: 'Critical',
    color: colors.danger,
    background: colors.dangerMuted
  },
  warn: {
    label: 'Warning',
    color: colors.warning,
    background: colors.warningMuted
  },
  info: { label: 'Info', color: colors.info, background: colors.infoMuted }
};

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export function reportReadySubject({
  title,
  period,
  attentionCount
}: Pick<Props, 'title' | 'period' | 'attentionCount'>): string {
  return attentionCount > 0
    ? `${title} for ${period}: ${attentionCount} to review`
    : `${title} for ${period}`;
}

// Never attaches the PDF: the link opens it where access is checked and logged.
export default function ReportReadyEmail({
  audience,
  title,
  subject,
  period,
  teamName,
  attentionCount,
  attention,
  reportUrl,
  logoUrl
}: Props) {
  const summary =
    attentionCount === 0
      ? 'Nothing needs attention this period.'
      : `${plural(attentionCount, 'item')} ${attentionCount === 1 ? 'needs' : 'need'} attention.`;
  const items = audience === 'team' ? attention : [];

  return (
    <Layout
      preview={`${title} for ${period}: ${summary}`}
      logoUrl={logoUrl}
      footer={
        audience === 'team'
          ? `Sent on schedule for ${subject}. Change who gets it in the template's settings.`
          : `Sent by ${teamName}. The report and its PDF are in your portal.`
      }
    >
      <Text style={s.eyebrow}>
        {subject} · {period}
      </Text>
      <Heading style={s.h1}>{title}</Heading>
      <Text style={s.paragraph}>{summary}</Text>

      {items.length > 0 && (
        <Section style={list}>
          {items.map((a, i) => {
            const severity = SEVERITY[a.severity];
            return (
              <Section key={i} style={i === 0 ? row : { ...row, ...divider }}>
                <Text style={itemTitle}>
                  <span
                    style={{
                      ...tag,
                      color: severity.color,
                      backgroundColor: severity.background
                    }}
                  >
                    {severity.label}
                  </span>
                  {a.title}
                </Text>
                <Text style={itemDetail}>{a.detail}</Text>
              </Section>
            );
          })}
        </Section>
      )}

      <Button style={s.button} href={reportUrl}>
        Open the report
      </Button>
    </Layout>
  );
}

const list: React.CSSProperties = {
  border: `1px solid ${colors.border}`,
  borderRadius: '6px',
  backgroundColor: colors.muted,
  margin: '0 0 24px'
};

const row: React.CSSProperties = { padding: '12px 16px' };

const divider: React.CSSProperties = {
  borderTop: `1px solid ${colors.border}`
};

const tag: React.CSSProperties = {
  display: 'inline-block',
  borderRadius: '4px',
  padding: '1px 6px',
  marginRight: '8px',
  fontSize: '11px',
  lineHeight: '18px',
  fontWeight: '500',
  verticalAlign: '1px'
};

const itemTitle: React.CSSProperties = {
  fontSize: '14px',
  lineHeight: '22px',
  fontWeight: '500',
  color: colors.textPrimary,
  margin: 0
};

const itemDetail: React.CSSProperties = {
  fontSize: '13px',
  lineHeight: '20px',
  color: colors.textMuted,
  margin: '2px 0 0'
};
