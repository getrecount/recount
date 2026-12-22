// Rows come from results stored at ingest; nothing is evaluated in the
// browser.

import {
  drawCalculation,
  storedResult,
  toTableSection,
  type CalculationSide
} from 'calc';

export type CalculationTable = {
  columns: string[];
  sections: ReturnType<typeof toTableSection>[];
};

// One section per calculation; calculations with the same columns share a
// table. Portals only see failed checks for lines that opted into alerts.
export function calculationTables(
  side: CalculationSide,
  options: { portal: boolean; locale?: string }
): CalculationTable[] {
  const tables: CalculationTable[] = [];
  side.calculations.forEach((calc, i) => {
    const drawn = drawCalculation(calc, storedResult(side, i), {
      locale: options.locale,
      showChecks: options.portal ? 'opted_in' : true
    });
    const section = toTableSection(drawn);
    const last = tables.at(-1);
    if (
      last &&
      JSON.stringify(last.columns) === JSON.stringify(drawn.columns)
    ) {
      last.sections.push(section);
    } else {
      tables.push({ columns: drawn.columns, sections: [section] });
    }
  });
  return tables;
}

// Non-failing problems, such as a {key} placeholder that names nothing.
export function calculationProblems(side: CalculationSide): string[] {
  return side.calculations.flatMap((calc, i) => {
    const result = storedResult(side, i);
    const title = calc.title ?? calc.key;
    const labels = new Map(calc.lines.map((l) => [l.key, l.label ?? l.key]));
    return [
      ...result.problems.map((p) => `${title}: ${p}`),
      ...result.lines.flatMap((line) =>
        (line.problems ?? []).map(
          (p) => `${title}, ${labels.get(line.key) ?? line.key}: ${p}`
        )
      )
    ];
  });
}
