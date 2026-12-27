export const mathModes = ['number', 'samples', 'waveform', 'transfer'] as const;
export type MathMode = typeof mathModes[number];
export type WorkflowMath = {
  kind: 'math'; mode: MathMode; expression: string; phase: string; parameters: string; unit: string;
  // Saved legacy graphs could change a shared response before several captures.
  legacyScope?: true;
};

const functions = {
  abs: [1, Math.abs], sqrt: [1, Math.sqrt], sin: [1, Math.sin], cos: [1, Math.cos], tan: [1, Math.tan],
  asin: [1, Math.asin], acos: [1, Math.acos], atan: [1, Math.atan], atan2: [2, Math.atan2],
  log: [1, Math.log], log10: [1, Math.log10], exp: [1, Math.exp], hypot: [2, Math.hypot],
  min: [2, Math.min], max: [2, Math.max], floor: [1, Math.floor], ceil: [1, Math.ceil], round: [1, Math.round],
  pow: [2, Math.pow],
} as const;
const constants = { pi: Math.PI, e: Math.E };
const modeVariables: Record<MathMode, readonly string[]> = {
  number: ['x'], samples: ['x', 'i', 'n', 'prev'], waveform: ['x', 'ref', 'i', 'n', 't', 'dt', 'f', 'prev'], transfer: ['f'],
};
const operators = {
  '+': [1, (a: number, b: number) => a + b], '-': [1, (a: number, b: number) => a - b],
  '*': [2, (a: number, b: number) => a * b], '/': [2, (a: number, b: number) => a / b],
  '%': [2, (a: number, b: number) => a % b], '^': [3, Math.pow], '**': [3, Math.pow],
} as const;
type Variables = Record<string, number>;
type Evaluate = (variables: Variables) => number;
const decimal = String.raw`(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?`;
const tokenPattern = new RegExp(decimal + String.raw`|[a-zA-Z_][a-zA-Z_0-9]*|\*\*|[^\s]`, 'g');
const parameterPattern = new RegExp(String.raw`^([a-zA-Z_][a-zA-Z_0-9]*)\s*=\s*([+-]?` + decimal + ')$');

function parseFormula(source: string, names: Set<string>) {
  const tokens = source.match(tokenPattern) ?? [];
  if (!tokens.length || source.length > 1024 || tokens.length > 128) throw new Error('expression');
  const used = new Set<string>();
  let index = 0;
  const expect = (token: string) => {
    if (tokens[index++] !== token) throw new Error('expression');
  };
  function operand(): Evaluate {
    const token = tokens[index++];
    if (token === '+' || token === '-') {
      const read = expression(3);
      return token === '-' ? (values) => -read(values) : read;
    }
    if (token === '(') {
      const read = expression(1);
      expect(')');
      return read;
    }
    if (token && Number.isFinite(Number(token))) return () => Number(token);
    if (Object.hasOwn(functions, token)) {
      const [arity, fn] = functions[token as keyof typeof functions];
      expect('(');
      const args = [expression(1)];
      if (arity === 2) {
        expect(',');
        args.push(expression(1));
      }
      expect(')');
      return (values) => fn(args[0](values), args[1]?.(values) ?? 0);
    }
    if (Object.hasOwn(constants, token)) return () => constants[token as keyof typeof constants];
    if (!names.has(token)) throw new Error('expression');
    used.add(token);
    return (values) => values[token];
  }
  function expression(minimum: number): Evaluate {
    let read = operand();
    while (Object.hasOwn(operators, tokens[index])) {
      const [precedence, operate] = operators[tokens[index] as keyof typeof operators];
      if (precedence < minimum) break;
      index++;
      const left = read;
      const right = expression(precedence === 3 ? precedence : precedence + 1);
      read = (values) => operate(left(values), right(values));
    }
    return read;
  }
  const read = expression(1);
  if (index !== tokens.length) throw new Error('expression');
  return { read, used };
}

export function compileMath(data: WorkflowMath) {
  const variables = modeVariables[data.mode];
  if (!variables || data.parameters.length > 512) throw new Error('parameters');
  const names = new Set(variables);
  const parameters: Variables = Object.create(null);
  for (const line of data.parameters.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = line.trim().match(parameterPattern);
    if (!match) throw new Error('parameters');
    const [, name, literal] = match;
    const value = Number(literal);
    if (names.has(name) || Object.hasOwn(functions, name) || Object.hasOwn(constants, name) || !Number.isFinite(value)) throw new Error('parameters');
    names.add(name);
    parameters[name] = value;
  }
  const formula = parseFormula(data.expression, names);
  const phase = data.mode === 'transfer' ? parseFormula(data.phase, names) : undefined;
  function run(read: Evaluate, values: Variables) {
    const value = read(Object.assign(parameters, values));
    if (!Number.isFinite(value)) throw new Error('math-result');
    return value;
  }
  return {
    usesInput: formula.used.has('x'),
    evaluate: (values: Variables) => run(formula.read, values),
    complex: (frequency: number) => {
      const gain = run(formula.read, { f: frequency });
      const angle = phase ? run(phase.read, { f: frequency }) : 0;
      return { real: gain * Math.cos(angle), imaginary: gain * Math.sin(angle) };
    },
  };
}

export function mathDefaults(mode: MathMode = 'number'): WorkflowMath {
  return { kind: 'math', mode, expression: mode === 'transfer' ? '1' : 'x', phase: '0', parameters: '', unit: '' };
}

export function lowPassFormula(cutoff: number): WorkflowMath {
  const value = Number.isFinite(cutoff) && cutoff > 0 ? cutoff : '';
  return { ...mathDefaults('transfer'), expression: '1 / hypot(1, f / fc)', phase: '-atan(f / fc)', parameters: 'fc = ' + value };
}
