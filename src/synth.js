import {evaluate, format, literal, node, size, subtrees, variable} from './logic.js';
import {conditions, random} from './problems.js';
import {checkCounterexample, readState, witness} from './verifier.js';

// These budgets are independent from the player's rank and apply equally across problem seeds.
export const bots = {
  Bronze:   {grammar:0, maxSize:3, candidates:32,   attempts:8,  interval:5500, radius:6,   states:24,   seconds:35, feedback:false, dedup:false, strategy:'scan'},
  Silver:   {grammar:1, maxSize:14,candidates:100,  attempts:12, interval:4500, radius:12,  states:110,  seconds:42, feedback:false, dedup:false, strategy:'scan'},
  Gold:     {grammar:2, maxSize:52,candidates:210,  attempts:15, interval:3450, radius:18,  states:380,  seconds:50, feedback:false, dedup:true,  strategy:'scan'},
  Platinum: {grammar:3, maxSize:70,candidates:360,  attempts:20, interval:2750, radius:25,  states:800,  seconds:55, feedback:true,  dedup:true,  strategy:'boundary'},
  Diamond:  {grammar:3, maxSize:85,candidates:520,  attempts:25, interval:2150, radius:40,  states:1400, seconds:58, feedback:true,  dedup:true,  strategy:'eliminate'},
  Master:   {grammar:4, maxSize:110,candidates:780, attempts:32, interval:1600, radius:62,  states:2800, seconds:60, feedback:true,  dedup:true,  strategy:'eliminate'},
};
export const reverseBudget = {...bots.Master,candidates:240, grammar:4};

const conjunction = xs => xs.reduce((a,b) => node('&&',a,b));
const atoms = expr => expr.op === '&&' ? expr.args.flatMap(atoms) : [expr];
const comparator = new Set(['==','!=','<','<=','>','>=']);

function seedExpressions(problem) {
  const {vars, arrays} = problem.p;
  const publicTrees = [problem.init, problem.guard, problem.post, ...Object.values(problem.next)];
  const constants = new Set(['0','1','-1']);
  for (const tree of publicTrees.flatMap(expr => [...subtrees(expr)])) {
    if (tree.op === 'lit' && typeof tree.args[0] === 'bigint') constants.add(String(tree.args[0]));
    if (tree.op === 'neg' && tree.args[0].op === 'lit') constants.add(format(tree));
  }
  const leaves = [...vars.map(variable), ...[...constants].map(x => literal(BigInt(x)))];
  const guard = problem.guard;
  const directions = new Set(['<','<=','>','>=']);
  let boundary;
  if (directions.has(guard.op)) {
    const [left, right] = guard.args;
    const ascending = guard.op.startsWith('<');
    const shift = guard.op.length === 2;
    const bound = shift ? node(ascending ? '+' : '-',right,literal(1n)) : right;
    boundary = node(ascending ? '<=' : '>=',left,bound);
  }
  const initialBoundary = atoms(problem.init).find(x => x.op === '==' && x.args[0]?.args[0] === guard.args[0]?.args[0]);
  const otherBound = boundary && initialBoundary
    ? node(boundary.op === '<=' ? '>=' : '<=', ...initialBoundary.args)
    : undefined;
  const relations = atoms(problem.post).filter(x => x.op !== '==' || x.args[0].op !== 'var' || !['lit','neg'].includes(x.args[1].op));
  const goalBounds = atoms(problem.post).filter(x => ['<=','>='].includes(x.op));
  relations.push(...affineRelations(problem));
  return {vars, arrays, leaves, relations, bounds:[boundary,otherBound,...goalBounds].filter(Boolean), publicAtoms:[...atoms(problem.init),...atoms(problem.post),problem.guard]};
}

function affineRelations(problem) {
  const values = new Map();
  const arrayNames = Object.keys(problem.p.arrays);
  const constant = tree => [...subtrees(tree)].every(part => !['var','read'].includes(part.op));
  for (const atom of atoms(problem.init)) {
    if (atom.op === '==' && atom.args[0].op === 'var' && constant(atom.args[1])) {
      values.set(atom.args[0].args[0],atom.args[1]);
    }
  }
  function delta(name) {
    const update = problem.next[name];
    if (!update || !['+','-'].includes(update.op)) return 0n;
    if (update.args[0].op !== 'var' || update.args[0].args[0] !== name || !constant(update.args[1])) return 0n;
    const value = evaluate(update.args[1],{});
    return update.op === '+' ? value : -value;
  }
  const clock = problem.guard.args[0];
  if (arrayNames.length || clock?.op !== 'var' || !values.has(clock.args[0])) return [];
  const clockName = clock.args[0];
  const step = delta(clockName);
  if (!step) return [];
  const elapsed = node('-',clock,values.get(clockName));
  return problem.p.vars.filter(name => name !== clockName && values.has(name) && delta(name) && delta(name) % step === 0n)
    .map(name => node('==',variable(name),node('+',values.get(name),node('*',literal(delta(name) / step),elapsed))));
}

export function invariantCandidates(problem,budget = reverseBudget) {
  const {vars,leaves,relations,bounds,publicAtoms} = seedExpressions(problem);
  const pool = [];
  const seen = new Set();
  function add(tree) {
    if (pool.length >= budget.candidates || size(tree) > budget.maxSize) return;
    const key = format(tree);
    if (budget.dedup && seen.has(key)) return;
    seen.add(key);
    pool.push(tree);
  }
  add(literal(true));
  add(literal(false));
  // The vocabulary is derived entirely from visible program fragments.
  for (const bound of bounds) add(bound);
  for (const relation of relations) add(relation);
  for (const atom of publicAtoms) add(atom);
  if (budget.grammar >= 2) {
    for (const bound of bounds) for (const relation of relations) add(conjunction([bound,relation]));
    if (bounds.length >= 2) {
      add(conjunction(bounds.slice(0,2)));
      for (const relation of relations) add(conjunction([...bounds.slice(0,2),relation]));
    }
    if (relations.length && bounds.length) add(conjunction([...bounds,...relations]));
  }
  const terms = [...leaves];
  if (budget.grammar >= 1) {
    for (const a of vars.map(variable)) for (const b of leaves) for (const op of ['+','-','*']) {
      terms.push(node(op,a,b));
    }
  }
  const operators = budget.grammar >= 3 ? [...comparator] : ['==','<=','>='];
  // Size buckets keep smaller ASTs ahead of larger expressions within the generated grammar.
  const compoundStart = pool.length;
  for (let max = 3; max <= Math.min(budget.maxSize, 7) && pool.length < budget.candidates; max += 2) {
    for (const a of vars.map(variable)) for (const b of terms) {
      if (size(a) + size(b) + 1 !== max || format(a) === format(b)) continue;
      for (const op of operators) add(node(op,a,b));
    }
    if (max === 7 && budget.grammar >= 3) {
      const termsToCombine = pool.slice(0,Math.min(compoundStart + 12,pool.length));
      for (const a of termsToCombine) for (const b of termsToCombine) {
        if (format(a) >= format(b)) continue;
        add(node('&&',a,b));
        if (budget.grammar >= 4) add(node('||',a,b));
      }
    }
  }
  return pool;
}

export function functionCandidates(problem) {
  const [name] = problem.vars;
  const x = variable(name);
  const one = literal(1n), zero = literal(0n), minusOne = literal(-1n);
  const terms = [zero,x,one,minusOne,node('neg',x),node('+',x,one),node('-',x,one),node('*',x,x)];
  const guards = ['>=','>','<=','<','=='].map(op => node(op,x,zero));
  const compound = guards.flatMap(guard => terms.flatMap(yes => terms.filter(no => yes !== no).map(no => node('ite',guard,yes,no))));
  return [...terms,...compound].sort((a,b) => size(a) - size(b));
}

export function eliminates(problem, candidate, evidence) {
  if (problem.p.synthesis === 'function') {
    const state = readState(problem.p,evidence.state);
    return evaluate(candidate,state) !== evaluate(problem.expected,state);
  }
  return witness(problem,candidate,evidence.kind,readState(problem.p,evidence.state));
}

export function createProofSearch(problem, level, useFeedback = false) {
  const budget = {...bots[level], feedback:useFeedback || bots[level].feedback};
  return {pool:invariantCandidates(problem,budget), cursor:0, evidence:[], seen:new Set(), budget};
}

export function nextProof(search, problem) {
  while (search.cursor < search.pool.length) {
    const candidate = search.pool[search.cursor++];
    if (search.budget.feedback && search.evidence.some(point => eliminates(problem,candidate,point))) continue;
    const key = format(candidate);
    if (search.budget.dedup && search.seen.has(key)) continue;
    search.seen.add(key);
    return candidate;
  }
}

export function findWitness(problem,candidate,budget,kindFilter,pool = [],offset = 0) {
  const start = performance.now();
  const {p} = problem;
  const constants = p.synthesis === 'function' ? [0,1,-1] : seedExpressions(problem).leaves
    .filter(t => t.op === 'lit').map(t => Number(t.args[0])).filter(Number.isSafeInteger);
  const limit = budget.radius;
  const edges = constants.flatMap(n => [n,n+1,n-1]).filter(n => Math.abs(n) <= limit);
  const numeric = [0, ...Array.from({length:limit},(_,i) => [i+1,-i-1]).flat()];
  const domain = [...new Set(budget.strategy === 'scan' ? numeric : [...edges,...numeric])];
  const rng = random(p.seed + offset);
  const kinds = p.synthesis === 'function' ? ['Specification'] : kindFilter ? [kindFilter] : conditions;
  let best, bestScore = -1;
  const width = domain.length;
  const product = width ** p.vars.length;
  for (let i = 0; i < Math.min(product,budget.states) && performance.now() - start < 110; i++) {
    const index = offset * budget.states + i;
    const state = Object.fromEntries(p.vars.map((name,pos) => {
      const randomIndex = i > 32 && budget.strategy === 'eliminate';
      const digit = Math.floor(index / width ** pos) % width;
      return [name,String(domain[randomIndex ? rng(0,width - 1) : digit])];
    }));
    for (const kind of kinds) {
      const evidence = {kind,state};
      if (!eliminates(problem,candidate,evidence)) continue;
      if (budget.strategy !== 'eliminate' || !pool.length) return evidence;
      const score = pool.filter(expr => eliminates(problem,expr,evidence)).length;
      if (score > bestScore) { best = evidence; bestScore = score; }
      if (score === pool.length) return best;
    }
  }
  return best;
}

export function submitWitness(problem,candidate,input) {
  if (problem.p.synthesis !== 'function') return checkCounterexample(problem,candidate,input);
  return eliminates(problem,candidate,input) ? {status:'hit',...input} : {status:'miss'};
}
