import {conditions} from './problems.js';
import {parse, evaluate, encode} from './logic.js';

export function compile(p) {
  const read = (value, sort) => parse(value, p.vars, Object.keys(p.arrays), sort);
  return {
    p, read, init:read(p.init), guard:read(p.guard), post:read(p.post),
    next:Object.fromEntries(Object.entries(p.update).map(([name,value]) => [name,read(value,'int')])),
  };
}

export function transition(problem, state) {
  return Object.fromEntries(Object.entries(problem.next).map(([name,expr]) => [name,evaluate(expr,state,problem.p.arrays)]));
}

export function witness(problem, candidate, kind, state) {
  const check = (expr, env = state) => evaluate(expr,env,problem.p.arrays);
  switch (kind) {
    case 'Initialization': return check(problem.init) && !check(candidate);
    case 'Preservation': return check(candidate) && check(problem.guard) && !check(candidate,transition(problem,state));
    case 'Sufficiency': return check(candidate) && !check(problem.guard) && !check(problem.post);
    default: throw Error('검증 조건을 선택하세요.');
  }
}

export function readState(p, values) {
  return Object.fromEntries(p.vars.map(name => {
    const value = String(values[name] ?? '').trim();
    if (!/^-?\d{1,80}$/.test(value)) throw Error(`${name}에 정수를 입력하세요 (최대 80자리).`);
    return [name,BigInt(value)];
  }));
}

export const stringifyState = state => Object.fromEntries(Object.entries(state).map(([name,value]) => [name,String(value)]));

export function checkCounterexample(problem, candidate, input) {
  const state = readState(problem.p, input.state);
  const check = (expr, env = state) => evaluate(expr,env,problem.p.arrays);
  const after = input.kind === 'Preservation' ? transition(problem,state) : undefined;
  const kind = input.kind;
  const valid = witness(problem,candidate,kind,state);
  let reason;
  if (!valid) {
    if (kind === 'Initialization') {
      reason = !check(problem.init) ? '루프 진입 조건이 거짓입니다.' : '초기 상태에서 불변식이 참입니다.';
    } else if (!check(candidate)) reason = '입력 상태에서 불변식이 거짓입니다.';
    else if (kind === 'Preservation') {
      reason = !check(problem.guard) ? '입력 상태에서 루프 가드가 거짓입니다.' : '본문 실행 뒤에도 불변식이 참입니다.';
    } else {
      reason = check(problem.guard) ? '루프 가드가 참이어서 종료 상태가 아닙니다.' : '종료 상태에서 사후조건이 참입니다.';
    }
  }
  return {status:valid ? 'hit' : 'miss',kind,state:stringifyState(state),
    after:after ? stringifyState(after) : undefined,reason};
}

export function createVerifier(z) {
  return async function verify(problem,candidate,kindFilter,all = false) {
    const {p} = problem;
    const state = Object.fromEntries(p.vars.map(name => [name,z.Int.const(name)]));
    const before = expr => encode(z,expr,state,p.arrays);
    const next = Object.fromEntries(Object.entries(problem.next).map(([name,expr]) => [name,before(expr)]));
    const invariant = before(candidate);
    const queries = [
      () => z.And(before(problem.init),z.Not(invariant)),
      () => z.And(invariant,before(problem.guard),z.Not(encode(z,candidate,next,p.arrays))),
      () => z.And(invariant,z.Not(before(problem.guard)),z.Not(before(problem.post))),
    ];
    const solver = new z.Solver();
    const passed = [];
    const checks = [];
    try {
      solver.set('timeout', 500);
      for (const [index,kind] of conditions.entries()) {
        if (kindFilter && kind !== kindFilter) continue;
        solver.reset();
        solver.add(queries[index]());
        const result = await solver.check();
        let check;
        if (result === 'unknown') check = {status:'unknown',kind,reason:solver.reasonUnknown()};
        else if (result === 'sat') {
          const model = solver.model();
          const data = Object.fromEntries(p.vars.map(name => [name,String(model.eval(state[name],true).value())]));
          model.release();
          check = {status:'refuted',kind,state:data,
            after:kind === 'Preservation' ? stringifyState(transition(problem,data)) : undefined};
        } else {
          check = {status:'verified',kind};
          passed.push(kind);
        }
        if (!all && check.status !== 'verified') return {...check,passed};
        checks.push(check);
      }
      const failure = checks.find(check => check.status === 'refuted') ?? checks.find(check => check.status === 'unknown');
      return {...(failure ?? {status:'verified'}),passed,checks};
    } finally {
      solver.release();
    }
  };
}

export function createFunctionVerifier(z) {
  return async function verifyFunction(problem, candidate) {
    const names = problem.vars;
    const state = Object.fromEntries(names.map(name => [name,z.Int.const(name)]));
    const solver = new z.Solver();
    try {
      solver.set('timeout',500);
      const expected = parse(problem.spec,names,[],'int');
      solver.add(z.Not(encode(z,candidate,state).eq(encode(z,expected,state))));
      const result = await solver.check();
      if (result === 'unknown') return {status:'unknown',reason:solver.reasonUnknown()};
      if (result === 'unsat') return {status:'verified'};
      const model = solver.model();
      const data = Object.fromEntries(names.map(name => [name,String(model.eval(state[name],true).value())]));
      model.release();
      return {status:'refuted',state:data};
    } finally {
      solver.release();
    }
  };
}
