// The formula language: arithmetic over a calculation's keys with a fixed set
// of functions, each with a spreadsheet equivalent. Nothing here evaluates.

export type BinaryOp =
  | '+'
  | '-'
  | '*'
  | '/'
  | '^'
  | '<'
  | '<='
  | '>'
  | '>='
  | '='
  | '<>'
  | 'and'
  | 'or';

export type Node =
  | { type: 'number'; value: string }
  | { type: 'ref'; key: string }
  | { type: 'string'; value: string }
  | { type: 'unary'; op: '-' | 'not'; arg: Node }
  | { type: 'binary'; op: BinaryOp; left: Node; right: Node }
  | { type: 'call'; name: FunctionName; args: Node[] };

export type FunctionName =
  | 'min'
  | 'max'
  | 'clamp'
  | 'abs'
  | 'round'
  | 'floor'
  | 'ceil'
  | 'mround'
  | 'sum'
  | 'sum_kind'
  | 'sum_tagged'
  | 'if';

// [fewest, most].
const ARITY: Record<FunctionName, [number, number]> = {
  min: [1, Infinity],
  max: [1, Infinity],
  clamp: [3, 3],
  abs: [1, 1],
  round: [2, 2],
  floor: [1, 2],
  ceil: [1, 2],
  mround: [2, 2],
  sum: [1, Infinity],
  sum_kind: [1, 1],
  sum_tagged: [1, 1],
  if: [3, 3]
};

export const FUNCTION_NAMES = Object.keys(ARITY) as FunctionName[];

export const RESERVED_WORDS: ReadonlySet<string> = new Set([
  ...FUNCTION_NAMES,
  'and',
  'or',
  'not'
]);

export const KEY_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

export function isValidKey(key: string): boolean {
  return KEY_PATTERN.test(key) && !RESERVED_WORDS.has(key);
}

export const MAX_FORMULA_LENGTH = 512;
export const MAX_DEPTH = 32;

export type FormulaErrorCode =
  'syntax' | 'too_long' | 'too_deep' | 'unknown_function' | 'arity' | 'type';

export class FormulaError extends Error {
  readonly code: FormulaErrorCode;

  constructor(code: FormulaErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

// --- Tokens ---

type Token =
  | { kind: 'number'; text: string; at: number }
  | { kind: 'ident'; text: string; at: number }
  | { kind: 'string'; text: string; at: number }
  | { kind: 'op'; text: string; at: number }
  | { kind: 'end'; at: number };

const OPERATORS = [
  '<=',
  '>=',
  '<>',
  '+',
  '-',
  '*',
  '/',
  '^',
  '(',
  ')',
  ',',
  '<',
  '>',
  '='
];

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }
    const number = /^(\d+(\.\d+)?|\.\d+)/.exec(source.slice(i));
    if (number) {
      tokens.push({ kind: 'number', text: number[0], at: i });
      i += number[0].length;
      // 1e5, 10%, 1.2.3 and 2x are mistakes, not two tokens.
      if (/[A-Za-z0-9_.%]/.test(source[i] ?? '')) {
        throw new FormulaError(
          'syntax',
          `Unexpected "${source[i]}" after the number at position ${i + 1}. Numbers are plain decimals, like 0.1 or 365.25.`
        );
      }
      continue;
    }
    const ident = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(i));
    if (ident) {
      tokens.push({ kind: 'ident', text: ident[0], at: i });
      i += ident[0].length;
      continue;
    }
    if (ch === "'") {
      const end = source.indexOf("'", i + 1);
      if (end < 0) {
        throw new FormulaError(
          'syntax',
          `Unclosed quote at position ${i + 1}.`
        );
      }
      tokens.push({ kind: 'string', text: source.slice(i + 1, end), at: i });
      i = end + 1;
      continue;
    }
    const op = OPERATORS.find((o) => source.startsWith(o, i));
    if (op) {
      tokens.push({ kind: 'op', text: op, at: i });
      i += op.length;
      continue;
    }
    throw new FormulaError(
      'syntax',
      `Unexpected "${ch}" at position ${i + 1}.`
    );
  }
  tokens.push({ kind: 'end', at: source.length });
  return tokens;
}

// --- Parser ---

class Parser {
  private i = 0;
  private depth = 0;
  private readonly tokens: Token[];

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  parse(): Node {
    const node = this.or();
    const next = this.peek();
    if (next.kind !== 'end') {
      throw this.unexpected(next);
    }
    return node;
  }

  private peek(): Token {
    return this.tokens[this.i];
  }

  private isOp(text: string): boolean {
    const t = this.peek();
    return t.kind === 'op' && t.text === text;
  }

  private isWord(text: string): boolean {
    const t = this.peek();
    return t.kind === 'ident' && t.text === text;
  }

  private expectOp(text: string): void {
    if (!this.isOp(text)) {
      throw this.unexpected(this.peek(), `"${text}"`);
    }
    this.i++;
  }

  private unexpected(t: Token, wanted?: string): FormulaError {
    const what =
      t.kind === 'end'
        ? 'the end of the formula'
        : `"${t.text}" at position ${t.at + 1}`;
    return new FormulaError(
      'syntax',
      wanted ? `Expected ${wanted} but found ${what}.` : `Unexpected ${what}.`
    );
  }

  private nest<T>(fn: () => T): T {
    if (++this.depth > MAX_DEPTH) {
      throw new FormulaError(
        'too_deep',
        `The formula nests more than ${MAX_DEPTH} levels deep.`
      );
    }
    try {
      return fn();
    } finally {
      this.depth--;
    }
  }

  private or(): Node {
    let left = this.and();
    while (this.isWord('or')) {
      this.i++;
      left = { type: 'binary', op: 'or', left, right: this.and() };
    }
    return left;
  }

  private and(): Node {
    let left = this.not();
    while (this.isWord('and')) {
      this.i++;
      left = { type: 'binary', op: 'and', left, right: this.not() };
    }
    return left;
  }

  private not(): Node {
    if (this.isWord('not')) {
      this.i++;
      return this.nest(() => ({ type: 'unary', op: 'not', arg: this.not() }));
    }
    return this.comparison();
  }

  private comparison(): Node {
    const left = this.additive();
    const t = this.peek();
    if (t.kind === 'op' && ['<', '<=', '>', '>=', '=', '<>'].includes(t.text)) {
      this.i++;
      const node: Node = {
        type: 'binary',
        op: t.text as BinaryOp,
        left,
        right: this.additive()
      };
      const after = this.peek();
      if (
        after.kind === 'op' &&
        ['<', '<=', '>', '>=', '=', '<>'].includes(after.text)
      ) {
        throw new FormulaError(
          'syntax',
          `Comparisons can't be chained (position ${after.at + 1}); join them with "and".`
        );
      }
      return node;
    }
    return left;
  }

  private additive(): Node {
    let left = this.multiplicative();
    while (this.isOp('+') || this.isOp('-')) {
      const op = (this.tokens[this.i++] as { text: '+' | '-' }).text;
      left = { type: 'binary', op, left, right: this.multiplicative() };
    }
    return left;
  }

  private multiplicative(): Node {
    let left = this.unary();
    while (this.isOp('*') || this.isOp('/')) {
      const op = (this.tokens[this.i++] as { text: '*' | '/' }).text;
      left = { type: 'binary', op, left, right: this.unary() };
    }
    return left;
  }

  private unary(): Node {
    if (this.isOp('-')) {
      this.i++;
      return this.nest(() => ({ type: 'unary', op: '-', arg: this.unary() }));
    }
    return this.power();
  }

  // ^ binds tighter than unary minus on its left (-2 ^ 2 is -4), its exponent
  // may carry its own minus (2 ^ -3), and it's right-associative.
  private power(): Node {
    const base = this.primary();
    if (this.isOp('^')) {
      this.i++;
      return this.nest(() => ({
        type: 'binary',
        op: '^',
        left: base,
        right: this.unary()
      }));
    }
    return base;
  }

  private primary(): Node {
    const t = this.peek();
    if (t.kind === 'number') {
      this.i++;
      return { type: 'number', value: t.text };
    }
    if (t.kind === 'string') {
      this.i++;
      return { type: 'string', value: t.text };
    }
    if (t.kind === 'op' && t.text === '(') {
      this.i++;
      const inner = this.nest(() => this.or());
      this.expectOp(')');
      return inner;
    }
    if (t.kind === 'ident') {
      if (t.text === 'and' || t.text === 'or' || t.text === 'not') {
        throw this.unexpected(t);
      }
      this.i++;
      if (this.isOp('(')) {
        return this.call(t);
      }
      if (RESERVED_WORDS.has(t.text)) {
        throw new FormulaError(
          'syntax',
          `"${t.text}" is a function, so it needs brackets: ${t.text}(...).`
        );
      }
      return { type: 'ref', key: t.text };
    }
    throw this.unexpected(t);
  }

  private call(name: Token & { kind: 'ident' }): Node {
    if (!Object.hasOwn(ARITY, name.text)) {
      throw new FormulaError(
        'unknown_function',
        `There's no function "${name.text}". The functions are ${FUNCTION_NAMES.join(', ')}.`
      );
    }
    const fn = name.text as FunctionName;
    this.expectOp('(');
    const args = this.nest(() => {
      const list: Node[] = [];
      if (!this.isOp(')')) {
        list.push(this.or());
        while (this.isOp(',')) {
          this.i++;
          list.push(this.or());
        }
      }
      return list;
    });
    this.expectOp(')');
    const [fewest, most] = ARITY[fn];
    if (args.length < fewest || args.length > most) {
      const wanted =
        fewest === most
          ? `${fewest}`
          : most === Infinity
            ? `at least ${fewest}`
            : `${fewest} or ${most}`;
      throw new FormulaError(
        'arity',
        `${fn}() takes ${wanted} argument${wanted === '1' ? '' : 's'}, not ${args.length}.`
      );
    }
    return { type: 'call', name: fn, args };
  }
}

// --- Types ---

type ValueType = 'number' | 'boolean' | 'text';

function typeOf(node: Node): ValueType {
  switch (node.type) {
    case 'number':
    case 'ref':
      return 'number';
    case 'string':
      return 'text';
    case 'unary':
      if (node.op === 'not') {
        expect(node.arg, 'boolean', 'not');
        return 'boolean';
      }
      expect(node.arg, 'number', 'a minus sign');
      return 'number';
    case 'binary':
      if (node.op === 'and' || node.op === 'or') {
        expect(node.left, 'boolean', `"${node.op}"`);
        expect(node.right, 'boolean', `"${node.op}"`);
        return 'boolean';
      }
      expect(node.left, 'number', `"${node.op}"`);
      expect(node.right, 'number', `"${node.op}"`);
      return ['<', '<=', '>', '>=', '=', '<>'].includes(node.op)
        ? 'boolean'
        : 'number';
    case 'call':
      if (node.name === 'sum_kind' || node.name === 'sum_tagged') {
        if (node.args[0].type !== 'string') {
          throw new FormulaError(
            'type',
            `${node.name}() takes a quoted name, like ${node.name}('${node.name === 'sum_kind' ? 'charge' : 'gst'}').`
          );
        }
        return 'number';
      }
      if (node.name === 'if') {
        expect(node.args[0], 'boolean', 'the condition of if()');
        expect(node.args[1], 'number', 'if()');
        expect(node.args[2], 'number', 'if()');
        return 'number';
      }
      for (const arg of node.args) {
        expect(arg, 'number', `${node.name}()`);
      }
      return 'number';
  }
}

function expect(node: Node, wanted: ValueType, where: string): void {
  const actual = typeOf(node);
  if (actual !== wanted) {
    const words: Record<ValueType, string> = {
      number: 'a number',
      boolean: 'a condition',
      text: 'quoted text'
    };
    throw new FormulaError(
      'type',
      `${where} needs ${words[wanted]}, not ${words[actual]}.` +
        (actual === 'boolean' ? ' Comparisons only go in if().' : '')
    );
  }
}

// Throws FormulaError, with a message meant for the formula's author.
export function parseFormula(source: string): Node {
  if (source.length > MAX_FORMULA_LENGTH) {
    throw new FormulaError(
      'too_long',
      `The formula is ${source.length} characters; the most is ${MAX_FORMULA_LENGTH}.`
    );
  }
  if (source.trim() === '') {
    throw new FormulaError('syntax', 'The formula is empty.');
  }
  const node = new Parser(tokenize(source)).parse();
  const type = typeOf(node);
  if (type !== 'number') {
    throw new FormulaError(
      'type',
      type === 'boolean'
        ? 'A formula must give a number; comparisons only go in if().'
        : 'A formula must give a number, not quoted text.'
    );
  }
  return node;
}

// --- Walking and printing ---

// In order of first use.
export function references(node: Node): string[] {
  const keys: string[] = [];
  const visit = (n: Node): void => {
    switch (n.type) {
      case 'ref':
        if (!keys.includes(n.key)) {
          keys.push(n.key);
        }
        return;
      case 'unary':
        visit(n.arg);
        return;
      case 'binary':
        visit(n.left);
        visit(n.right);
        return;
      case 'call':
        n.args.forEach(visit);
        return;
      default:
        return;
    }
  };
  visit(node);
  return keys;
}

// So what's stored and exported names every term. None gives 0.
export function expandSums(
  node: Node,
  resolve: (fn: 'sum_kind' | 'sum_tagged', name: string) => string[]
): Node {
  switch (node.type) {
    case 'unary':
      return { ...node, arg: expandSums(node.arg, resolve) };
    case 'binary':
      return {
        ...node,
        left: expandSums(node.left, resolve),
        right: expandSums(node.right, resolve)
      };
    case 'call': {
      if (node.name === 'sum_kind' || node.name === 'sum_tagged') {
        const keys = resolve(
          node.name,
          (node.args[0] as { value: string }).value
        );
        return keys.length === 0
          ? { type: 'number', value: '0' }
          : {
              type: 'call',
              name: 'sum',
              args: keys.map((key) => ({ type: 'ref', key }))
            };
      }
      return { ...node, args: node.args.map((a) => expandSums(a, resolve)) };
    }
    default:
      return node;
  }
}

function precedence(node: Node): number {
  if (node.type === 'binary') {
    switch (node.op) {
      case 'or':
        return 1;
      case 'and':
        return 2;
      case '+':
      case '-':
        return 5;
      case '*':
      case '/':
        return 6;
      case '^':
        return 8;
      default:
        return 4;
    }
  }
  if (node.type === 'unary') {
    return node.op === 'not' ? 3 : 7;
  }
  return 9;
}

// The default is canonical text; the Working column swaps in values and × ÷ −.
export type PrintStyle = {
  ref?: (key: string) => string;
  op?: (op: BinaryOp) => string;
  minus?: string;
};

// Single spaces around operators, ", " between arguments, minimal brackets.
export function printFormula(node: Node, style: PrintStyle = {}): string {
  const print = (n: Node) => printFormula(n, style);
  switch (node.type) {
    case 'number':
      return node.value;
    case 'ref':
      return style.ref ? style.ref(node.key) : node.key;
    case 'string':
      return `'${node.value}'`;
    case 'unary': {
      const inner = print(node.arg);
      const wrap = precedence(node.arg) < precedence(node);
      return node.op === 'not'
        ? `not ${wrap ? `(${inner})` : inner}`
        : `${style.minus ?? '-'}${wrap ? `(${inner})` : inner}`;
    }
    case 'binary': {
      const p = precedence(node);
      const rightAssoc = node.op === '^';
      const left = print(node.left);
      const right = print(node.right);
      const wrapLeft =
        precedence(node.left) < p ||
        (rightAssoc && precedence(node.left) === p);
      const wrapRight =
        precedence(node.right) < p ||
        (!rightAssoc && precedence(node.right) === p);
      const op = style.op ? style.op(node.op) : node.op;
      return `${wrapLeft ? `(${left})` : left} ${op} ${wrapRight ? `(${right})` : right}`;
    }
    case 'call':
      return `${node.name}(${node.args.map(print).join(', ')})`;
  }
}
