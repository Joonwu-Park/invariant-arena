// Immutable expression trees are shared by the parser, concrete evaluator and SMT encoder.
export const node = (op, ...args) => ({op, args});
export const literal = value => node('lit', value);
export const variable = name => node('var', name);
const precedence = {'==>':1,'||':2,'&&':3,'==':4,'!=':4,'<':5,'<=':5,'>':5,'>=':5,'+':6,'-':6,'*':7};
const arithmetic = new Set(['+', '-', '*']);
const comparison = new Set(['<','<=','>','>=']);
const boolean = new Set(['&&','||','==>']);

export function parse(text, names, arrays = [], expected = 'bool') {
  if (text.length > 4000) throw Error('식은 4,000자 이하로 입력하세요.');
  const tokens = [];
  for (let pos = 0; pos < text.length;) {
    const match = /^(?:\s+|==>|&&|\|\||==|!=|<=|>=|[a-zA-Z_][a-zA-Z_0-9]*|\d+|[()+*\-!<>\[\]])/.exec(text.slice(pos));
    if (!match) throw Error(`지원하지 않는 문자 (${pos + 1}번째)`);
    if (match[0].trim()) tokens.push(match[0]);
    pos += match[0].length;
  }
  if (tokens.length > 300) throw Error('식이 너무 복잡합니다.');
  let index = 0;
  const expect = token => { if (tokens[index++] !== token) throw Error(`${token} 기호가 필요합니다.`); };
  function expression(min = 1) {
    const token = tokens[index++];
    let left;
    if (token === '(') { left = expression(); expect(')'); }
    else if (token === '!' || token === '-') left = node(token === '-' ? 'neg' : '!', expression(8));
    else if (token === 'true' || token === 'false') left = literal(token === 'true');
    else if (token && /^\d+$/.test(token)) left = literal(BigInt(token));
    else if (names.includes(token)) left = variable(token);
    else if (arrays.includes(token)) { expect('['); left = node('read', token, expression()); expect(']'); }
    else if (token === 'if') {
      const condition = expression(); expect('then');
      const yes = expression(); expect('else');
      left = node('ite', condition, yes, expression());
    } else throw Error(token ? `사용할 수 없는 기호: ${token}` : '식을 입력하세요.');
    while (precedence[tokens[index]] >= min && Object.hasOwn(precedence, tokens[index])) {
      const op = tokens[index++];
      left = node(op, left, expression(precedence[op] + Number(op !== '==>')));
    }
    return left;
  }
  const tree = expression();
  if (index !== tokens.length) throw Error(`예상하지 못한 토큰: ${tokens[index]}`);
  if (type(tree) !== expected) throw Error(expected === 'bool' ? '불리언 식이 필요합니다.' : '정수 식이 필요합니다.');
  return tree;
}

function type({op,args}) {
  if (op === 'lit') return typeof args[0] === 'boolean' ? 'bool' : 'int';
  if (op === 'var') return 'int';
  if (op === 'read') {
    if (type(args[1]) !== 'int') throw Error('배열 인덱스는 정수여야 합니다.');
    return 'int';
  }
  const sorts = args.map(type);
  if (op === 'ite' && sorts[0] === 'bool' && sorts[1] === sorts[2]) return sorts[1];
  if ((op === '==' || op === '!=') && sorts[0] === sorts[1]) return 'bool';
  if ((boolean.has(op) || op === '!') && sorts.every(sort => sort === 'bool')) return 'bool';
  if ((arithmetic.has(op) || op === 'neg' || comparison.has(op)) && sorts.every(sort => sort === 'int')) return comparison.has(op) ? 'bool' : 'int';
  throw Error(`${op} 연산자의 피연산자 타입이 맞지 않습니다.`);
}

export function format({op,args}, min = 0) {
  if (op === 'lit' || op === 'var') return String(args[0]);
  if (op === 'read') return `${args[0]}[${format(args[1])}]`;
  if (op === 'neg' || op === '!') return (op === 'neg' ? '-' : '!') + format(args[0], 8);
  if (op === 'ite') {
    const value = `if ${format(args[0])} then ${format(args[1])} else ${format(args[2])}`;
    return min ? `(${value})` : value;
  }
  const level = precedence[op];
  const value = `${format(args[0], level + Number(op === '==>'))} ${op} ${format(args[1], level + Number(op !== '==>'))}`;
  return level >= min ? value : `(${value})`;
}

export function evaluate({op,args}, state, arrays = {}) {
  if (op === 'lit') return args[0];
  if (op === 'var') return BigInt(state[args[0]]);
  if (op === 'read') return BigInt(arrays[args[0]][Number(evaluate(args[1], state, arrays))] ?? 0);
  const a = evaluate(args[0], state, arrays);
  if (op === '!') return !a;
  if (op === 'neg') return -a;
  if (op === 'ite') return evaluate(a ? args[1] : args[2], state, arrays);
  if (op === '&&') return a && evaluate(args[1], state, arrays);
  if (op === '||') return a || evaluate(args[1], state, arrays);
  if (op === '==>') return !a || evaluate(args[1], state, arrays);
  const b = evaluate(args[1], state, arrays);
  switch (op) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '==': return a === b;
    case '!=': return a !== b;
    case '<': return a < b;
    case '<=': return a <= b;
    case '>': return a > b;
    case '>=': return a >= b;
  }
  throw Error('지원하지 않는 연산');
}

export function encode(z, {op,args}, state, arrays = {}) {
  if (op === 'var') return state[args[0]];
  if (op === 'lit') return typeof args[0] === 'boolean' ? z.Bool.val(args[0]) : z.Int.val(args[0]);
  if (op === 'read') {
    const index = encode(z, args[1], state, arrays);
    return arrays[args[0]].reduceRight((read, value, i) => z.If(index.eq(i), z.Int.val(value), read), z.Int.val(0));
  }
  const [a,b,c] = args.map(arg => encode(z,arg,state,arrays));
  switch (op) {
    case 'neg': return a.neg();
    case '!': return z.Not(a);
    case '&&': return z.And(a,b);
    case '||': return z.Or(a,b);
    case '==>': return z.Implies(a,b);
    case 'ite': return z.If(a,b,c);
    case '+': return a.add(b);
    case '-': return a.sub(b);
    case '*': return a.mul(b);
    case '==': return a.eq(b);
    case '!=': return z.Not(a.eq(b));
    case '<': return a.lt(b);
    case '<=': return a.le(b);
    case '>': return a.gt(b);
    case '>=': return a.ge(b);
  }
  throw Error('지원하지 않는 연산');
}

export const size = tree => 1 + tree.args.reduce((sum,arg) => sum + (arg?.op ? size(arg) : 0), 0);
export function* subtrees(tree) {
  yield tree;
  for (const arg of tree.args) if (arg?.op) yield* subtrees(arg);
}
