// Writes a PDF for every default template, with sample data:
//   pnpm --filter reports preview-report [out-dir] [sample|empty|went quiet|first report]

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { DEFAULT_TEMPLATES } from '../src/engine/defaults';
import { renderReportPdf } from '../src/render/document';
import {
  sampleMeta,
  sampleSnapshot,
  type SampleData
} from '../src/render/fixtures';

const outDir = path.resolve(process.argv[2] ?? 'report-previews');
const data = (process.argv[3] ?? 'sample') as SampleData;

await mkdir(outDir, { recursive: true });
for (const template of DEFAULT_TEMPLATES) {
  const snapshot = sampleSnapshot(template.key, data);
  const cover = snapshot.blocks.find((b) => b.type === 'cover');
  const pdf = await renderReportPdf({
    snapshot,
    meta: sampleMeta({ title: cover?.title ?? template.name })
  });
  const file = path.join(outDir, `${template.key}.pdf`);
  await writeFile(file, pdf);
  console.log(file);
}
