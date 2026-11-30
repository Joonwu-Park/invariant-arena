import {generate, random} from './problems.js';
import {compile,createVerifier,createFunctionVerifier,witness} from './verifier.js';
import {parse,format} from './logic.js';
import {bots, reverseBudget,invariantCandidates,functionCandidates,eliminates,createProofSearch,nextProof,findWitness,submitWitness} from './synth.js';

export function createEngine(z) {
  const verify = createVerifier(z);
  const verifyFunction = createFunctionVerifier(z);
  let problem, searches, reverse, deck = [];
  let generation = 0;
  let counterOptions;

  async function setup(options) {
    const request = ++generation;
    let selected, problemData;
    if (options.mode === 'reverse' && options.synthesis === 'function') {
      const rng = random(options.seed);
      const variant = rng(0,1);
      problemData = {vars:['x'],arrays:{},seed:options.seed,family:'Integer Function',difficulty:'Silver',
        title:variant ? '음의 절댓값' : '절댓값',
        spec:variant ? 'if x <= 0 then x else -x' : 'if x >= 0 then x else -x', synthesis:'function'};
      selected = {p:problemData, expected:parse(problemData.spec,problemData.vars,[],'int')};
      if (!functionCandidates(problemData).some(candidate => format(candidate) === format(selected.expected))) throw Error('함수 문법을 초기화할 수 없습니다.');
      const solvable = await verifyFunction(problemData,selected.expected);
      if (solvable.status !== 'verified') throw Error('함수 명세를 확인할 수 없습니다.');
    } else {
      for (let retry = 0; retry < 8; retry++) {
        const {problem:fresh,target} = generate((options.seed + retry) >>> 0,options.family,options.failure);
        const candidate = compile(fresh);
        const known = candidate.read(target);
        const validated = await verify(candidate,known);
        const broken = await verify(candidate,candidate.read(fresh.initial),fresh.kind);
        if (validated.status === 'verified' && broken.status === 'refuted') {
          if (options.mode === 'reverse') {
            let found = false;
            for (const tree of invariantCandidates(candidate).slice(0,40)) {
              if ((await verify(candidate,tree)).status === 'verified') { found = true; break; }
            }
            if (!found) continue;
          }
          selected = candidate;
          problemData = fresh;
          break;
        }
      }
    }
    if (!selected) throw Error('이 조건에 맞는 시드를 찾지 못했습니다. 시드를 변경해 주세요.');
    if (request !== generation) throw Error('새 매치가 요청되었습니다.');
    problem = selected;
    searches = new Map();
    reverse = new Map();
    const opening = options.mode === 'repair' || options.mode === 'break'
      ? await verify(selected,selected.read(problemData.initial),problemData.kind) : undefined;
    return {problem:problemData,opening:options.mode === 'repair' ? opening : undefined};
  }

  const check = (compiled,tree) => compiled.p.synthesis === 'function' ? verifyFunction(compiled.p,tree) : verify(compiled,tree,undefined,true);
  const describe = r => ({candidate:format(r.pool[0]),remaining:r.pool.length,verdict:r.verdict,used:r.used,
    checks:r.checks,examples:r.pool.slice(1,5).map(tree => format(tree))});
  async function initializeReverse(seat) {
    const current = problem;
    const games = reverse;
    const pool = current.p.synthesis === 'function' ? functionCandidates(current.p) : invariantCandidates(current,reverseBudget);
    const result = await check(current,pool[0]);
    const game = {pool,verdict:result.status,checks:publicChecks(result),used:0};
    games.set(seat,game);
    return describe(game);
  }

  function publicChecks(result) {
    return result.checks?.map(({kind,status}) => ({kind,status})) ??
      [{kind:'Specification',status:result.status}];
  }

  function applyWitness(compiled,tree,input) {
    if (!input || !input.state) throw Error('반례를 입력하세요.');
    return submitWitness(compiled,tree,input);
  }
  async function reverseStep(seat,input) {
    const current = problem;
    const game = reverse.get(seat);
    if (game.verdict !== 'refuted') return {status:'unknown',reason:'현재 후보의 판정이 확정되지 않았습니다.'};
    const proposal = applyWitness(current,game.pool[0],input);
    if (proposal.status !== 'hit') return proposal;
    const previous = format(game.pool[0]);
    const before = game.pool.length;
    const remaining = game.pool.filter(tree => !eliminates(current,tree,input));
    const removed = game.pool.length - remaining.length;
    if (!remaining.length) return {status:'exhausted',removed};
    const result = await check(current,remaining[0]);
    if (result.status === 'unknown') return result;
    Object.assign(game,{pool:remaining,used:game.used + 1,verdict:result.status,checks:publicChecks(result)});
    return {...proposal,...describe(game),removed,before,previous};
  }

  function problemAt(index) {
    if (!deck.length) return problem;
    const entry = deck[index ?? 0];
    if (!entry) throw Error('해당 문제를 찾을 수 없습니다.');
    return entry;
  }

  async function extendDeck(lastIndex) {
    for (let index = deck.length; index <= lastIndex; index++) {
      const seed = (counterOptions.seed + Math.imul(index,2654435761)) >>> 0;
      try {
        await setup({...counterOptions,seed});
        deck.push(problem);
      } finally {
        problem = deck[0];
      }
    }
  }

  return {
    setup: async options => {
      deck = [];
      counterOptions = undefined;
      const first = await setup(options);
      if (options.mode !== 'counter') return first;
      counterOptions = options;
      deck.push(problem);
      if (options.count !== 'unlimited') {
        const count = Number(options.count ?? 5);
        if (!Number.isInteger(count) || count < 1 || count > 10) throw Error('문제 수는 1~10개입니다.');
        await extendDeck(count - 1);
      }
      problem = deck[0];
      return {...first,deck:deck.map(item => item.p)};
    },
    counterProblem: async index => {
      if (counterOptions?.count !== 'unlimited' || index > deck.length) throw Error('다음 문제를 요청할 수 없습니다.');
      await extendDeck(index);
      return deck[index].p;
    },
    verify: (text,notes = []) => {
      const tree = problem.read(text);
      const stillFails = notes.map(note => witness(problem,tree,note.kind,note.state));
      return verify(problem,tree,undefined,true).then(result => ({...result,stillFails}));
    },
    attack: ({text,input,index}) => {
      const current = problemAt(index);
      return applyWitness(current,current.read(text),input);
    },
    initializeReverse,
    reverseStep,
    botProof: async ({seat,level,scope,opening,mode}) => {
      const current = problem;
      const key = seat + ':' + scope;
      if (!searches.has(key)) searches.set(key,createProofSearch(current,level,mode === 'repair'));
      const search = searches.get(key);
      if (opening?.state && search.cursor === 0) search.evidence.push(opening);
      const candidate = nextProof(search,current);
      if (!candidate) return {status:'exhausted'};
      const result = await verify(current,candidate,undefined,true);
      if (result.status === 'refuted') search.evidence.push(result);
      return {...result,candidate:format(candidate)};
    },
    botAttack: ({level,text,kind,offset,index}) => {
      const current = problemAt(index);
      const candidate = current.read(text);
      const point = findWitness(current,candidate,bots[level],kind,[],offset);
      return point ? applyWitness(current,candidate,point) : {status:'searching'};
    },
    botReverse: async ({seat,level,offset}) => {
      const game = reverse.get(seat);
      if (game.verdict !== 'refuted') return {status:'unknown'};
      const point = findWitness(problem,game.pool[0],bots[level],undefined,game.pool,offset);
      return point ? reverseStep(seat,point) : {status:'searching'};
    },
  };
}
