import { isCalculationSide, isCurrency, lineUnit, storedResult } from 'calc';
import { readLineValue, type RecordGrain } from 'db';

// Every calculation key across a scope's recent runs, for the record set
// editor. One sample run would miss lines only some items have, which are the
// hardest to find.

// Input and output only when they carry calculations.
export type CatalogSpan = {
  trace: string;
  order: number;
  parentOrder: number | null;
  name: string;
  input: unknown;
  output: unknown;
};

export type CatalogExample = { trace: string; span: number };

export type CatalogInput = {
  key: string;
  label: string;
  seen: number;
  example: CatalogExample;
  value: unknown;
};

export type CatalogLine = {
  key: string;
  label: string;
  // In the calculation's currency.
  money: boolean;
  seen: number;
  example: CatalogExample;
  value: unknown;
  quantity?: unknown;
  rate?: unknown;
};

export type CatalogCalculation = {
  key: string;
  title: string | null;
  seen: number;
  example: CatalogExample;
  inputs: CatalogInput[];
  // A line only some have goes after its predecessor where it was seen.
  lines: CatalogLine[];
};

export type CatalogPlace = {
  // '$self' for an item.
  span: string;
  from: 'output' | 'input';
  seen: number;
  calculations: CatalogCalculation[];
};

export type CalculationCatalog = { traces: number; places: CatalogPlace[] };

// So a run that names a span per customer can't make it huge.
const MAX_PLACES = 100;
const MAX_CALCULATIONS = 50;
const MAX_KEYS = 300;

// A key not yet listed goes after its predecessor.
function mergeOrder(order: string[], keys: string[]) {
  let at = -1;
  for (const key of keys) {
    const found = order.indexOf(key);
    if (found >= 0) {
      at = found;
    } else if (order.length < MAX_KEYS) {
      order.splice(at + 1, 0, key);
      at += 1;
    }
  }
}

type Building = {
  key: string;
  title: string | null;
  seen: number;
  example: CatalogExample;
  inputOrder: string[];
  inputs: Map<string, CatalogInput>;
  lineOrder: string[];
  lines: Map<string, CatalogLine>;
};

const present = (value: unknown) => value !== undefined && value !== null;

// First of each key only: sources read the first, and duplicates count once.
function firstOfEachKey<T extends { key: string }>(items: T[] | undefined) {
  if (!Array.isArray(items)) {
    return [];
  }
  const keys = new Set<string>();
  return items.filter((item) => {
    if (typeof item?.key !== 'string' || keys.has(item.key)) {
      return false;
    }
    keys.add(item.key);
    return true;
  });
}

// `spans` are newest run first; each key's label, value and example come
// from the latest that had it.
export function catalogCalculations(
  spans: CatalogSpan[],
  grain: RecordGrain,
  traces: number
): CalculationCatalog {
  // An item is a span directly under a group named after the grain, as
  // extraction finds them.
  const groups = new Set<string>();
  if (grain.kind === 'child') {
    for (const s of spans) {
      if (s.name === grain.groupSpan) {
        groups.add(`${s.trace}:${s.order}`);
      }
    }
  }
  const places = new Map<
    string,
    {
      span: string;
      from: 'output' | 'input';
      seen: number;
      order: string[];
      calcs: Map<string, Building>;
    }
  >();

  for (const span of spans) {
    const readAs =
      span.parentOrder !== null &&
      groups.has(`${span.trace}:${span.parentOrder}`)
        ? '$self'
        : span.name;
    for (const from of ['output', 'input'] as const) {
      const data = span[from];
      if (!isCalculationSide(data)) {
        continue;
      }
      const id = `${from}\u0000${readAs}`;
      let place = places.get(id);
      if (!place) {
        if (places.size >= MAX_PLACES) {
          continue;
        }
        place = { span: readAs, from, seen: 0, order: [], calcs: new Map() };
        places.set(id, place);
      }
      place.seen += 1;
      const example = { trace: span.trace, span: span.order };
      // Sources read the first of each key, so only that counts.
      const keys = new Set<string>();
      const calcKeys: string[] = [];
      for (const [index, calc] of data.calculations.entries()) {
        if (typeof calc?.key !== 'string' || keys.has(calc.key)) {
          continue;
        }
        keys.add(calc.key);
        let built = place.calcs.get(calc.key);
        if (!built) {
          if (place.calcs.size >= MAX_CALCULATIONS) {
            continue;
          }
          built = {
            key: calc.key,
            title: calc.title?.trim() || null,
            seen: 0,
            example,
            inputOrder: [],
            inputs: new Map(),
            lineOrder: [],
            lines: new Map()
          };
          place.calcs.set(calc.key, built);
        }
        calcKeys.push(calc.key);
        built.seen += 1;

        const inputs = firstOfEachKey(calc.inputs);
        mergeOrder(
          built.inputOrder,
          inputs.map((i) => i.key)
        );
        for (const input of inputs) {
          const had = built.inputs.get(input.key);
          if (had) {
            had.seen += 1;
          } else if (built.inputOrder.includes(input.key)) {
            built.inputs.set(input.key, {
              key: input.key,
              label: input.label ?? input.key,
              seen: 1,
              example,
              value: input.value
            });
          }
        }

        const lines = firstOfEachKey(calc.lines);
        mergeOrder(
          built.lineOrder,
          lines.map((l) => l.key)
        );
        const outcomes = new Map(
          firstOfEachKey(storedResult(data, index).lines).map((l) => [l.key, l])
        );
        for (const line of lines) {
          const outcome = outcomes.get(line.key);
          if (!outcome) {
            continue;
          }
          let had = built.lines.get(line.key);
          if (had) {
            had.seen += 1;
          } else if (built.lineOrder.includes(line.key)) {
            had = {
              key: line.key,
              label: line.label ?? line.key,
              money: isCurrency(lineUnit(line, calc)),
              seen: 1,
              example,
              value: readLineValue(line, outcome, 'value')
            };
            built.lines.set(line.key, had);
          } else {
            continue;
          }
          if (!present(had.quantity)) {
            had.quantity = readLineValue(line, outcome, 'quantity');
          }
          if (!present(had.rate)) {
            had.rate = readLineValue(line, outcome, 'rate');
          }
        }
      }
      mergeOrder(place.order, calcKeys);
    }
  }

  return {
    traces,
    places: [...places.values()].map((place) => ({
      span: place.span,
      from: place.from,
      seen: place.seen,
      calculations: place.order.flatMap((key) => {
        const c = place.calcs.get(key);
        return c
          ? [
              {
                key: c.key,
                title: c.title,
                seen: c.seen,
                example: c.example,
                inputs: c.inputOrder.flatMap((k) => c.inputs.get(k) ?? []),
                lines: c.lineOrder.flatMap((k) => c.lines.get(k) ?? [])
              }
            ]
          : [];
      })
    }))
  };
}
