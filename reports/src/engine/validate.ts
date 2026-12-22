// Rules a template definition must follow beyond its types.

import {
  type Block,
  type ReportRecords,
  type TemplateDefinition
} from './definition';
import { isRate } from './format';

// At most two series: one count or duration on the left axis and one rate
// line on the right. More would need a scale per unit.
function chartProblem(block: Extract<Block, { type: 'chart' }>): string | null {
  const { series, groupBy } = block.query;
  const name = `Chart "${block.title}"`;
  if (!groupBy) {
    return `${name} needs a grouping: by day, week, month, workflow or environment.`;
  }
  if (series.length === 0 || series.length > 2) {
    return `${name} needs one or two series.`;
  }
  const rates = series.filter((s) => isRate(s.aggregate)).length;
  if (rates > 1 || series.length - rates > 1) {
    return `${name} can show one count or duration and one rate, not two of either.`;
  }
  return null;
}

// Records' fields are checked against their record sets by the API, which has
// the sets.
function recordsProblem(records: ReportRecords): string | null {
  if (records.view.columns.length === 0) {
    return `Records "${records.title}" needs at least one column.`;
  }
  return null;
}

// Empty when valid.
export function definitionProblems(definition: TemplateDefinition): string[] {
  const records = definition.records ?? [];
  const hasRecords = records.length > 0;
  const problems = definition.blocks.flatMap((block) => {
    let problem: string | null = null;
    if (block.type === 'chart') {
      problem = chartProblem(block);
    } else if (
      (block.type === 'methodology' || block.type === 'data_integrity') &&
      !hasRecords
    ) {
      problem = `The ${block.type === 'methodology' ? 'methodology' : 'data integrity'} block describes the report's records, so it needs some.`;
    }
    return problem ? [problem] : [];
  });
  for (const r of records) {
    const problem = recordsProblem(r);
    if (problem) {
      problems.push(problem);
    }
  }
  const ids = definition.blocks.map((b) => b.id);
  if (new Set(ids).size !== ids.length) {
    problems.push('Every block needs its own ID.');
  }
  const recordIds = records.map((r) => r.id);
  if (new Set(recordIds).size !== recordIds.length) {
    problems.push('Every set of records needs its own ID.');
  }
  if (definition.includeTraces && !hasRecords) {
    problems.push('Including traces needs records to say which traces.');
  }
  return problems;
}

export function recordSetsOf(definition: TemplateDefinition): string[] {
  return [...new Set((definition.records ?? []).map((r) => r.view.recordSet))];
}
