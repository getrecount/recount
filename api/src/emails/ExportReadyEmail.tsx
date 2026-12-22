import { Heading, Text, Button } from 'react-email';

import Layout from './Layout';
import * as s from './styles';

type Props = {
  audience: 'team' | 'portal';
  // The saved view's name, or "Your export".
  title: string;
  subject: string;
  period: string;
  teamName: string;
  rows: number;
  // Absent from older queued emails.
  traces?: number;
  reportUrl: string;
  // Team emails only: client emails carry the team's name.
  logoUrl?: string;
};

export function exportReadySubject({ title }: Pick<Props, 'title'>): string {
  return `${title} is ready to download`;
}

// Never attaches the CSV: the link opens it where access is checked.
export default function ExportReadyEmail({
  audience,
  title,
  subject,
  period,
  teamName,
  rows,
  traces,
  reportUrl,
  logoUrl
}: Props) {
  const count = (n: number, noun: string) =>
    `${n.toLocaleString('en')} ${n === 1 ? noun : `${noun}s`}`;
  const from = traces === undefined ? '' : ` from ${count(traces, 'trace')}`;
  const summary = `${count(rows, 'record')}${from}, as a CSV you can verify.`;
  return (
    <Layout
      preview={`${title} for ${period}: ${summary}`}
      logoUrl={logoUrl}
      footer={
        audience === 'team'
          ? `You exported these records from ${subject}. The export is kept for 90 days.`
          : `You exported these records from ${teamName}'s portal. The export is kept for 90 days.`
      }
    >
      <Text style={s.eyebrow}>
        {subject} · {period}
      </Text>
      <Heading style={s.h1}>{title}</Heading>
      <Text style={s.paragraph}>{summary}</Text>
      <Button style={s.button} href={reportUrl}>
        Download the export
      </Button>
    </Layout>
  );
}
