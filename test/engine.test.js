import {after, test} from 'node:test';
import assert from 'node:assert/strict';
import {init,killThreads} from 'z3-solver';
import {generate,families,conditions} from '../src/problems.js';
import {parse,format,evaluate} from '../src/logic.js';
import {compile,createVerifier,checkCounterexample} from '../src/verifier.js';
import {createEngine} from '../src/engine.js';
import {Match,timings} from '../src/match.js';
import {conditionText} from '../src/notebook.js';
import {recordMatch,updateMatchRecord} from '../src/rank.js';

const api = await init();
const context = new api.Context('tests');
const verify = createVerifier(context);
after(() => killThreads(api.em));

test('Every family is solvable and each advertised VC has an independently checked model',async () => {
  for (const family of families) for (const [index,kind] of conditions.entries()) {
    for (const seed of [index * 10000473 + 4, 3141592650 + index]) {
      const {problem,target} = generate(seed,family,kind);
      assert.deepEqual(generate(seed,family,kind),{problem,target});
      const compiled = compile(problem);
      assert.equal((await verify(compiled,compiled.read(target))).status,'verified',family);
      const model = await verify(compiled,compiled.read(problem.initial),kind);
      assert.equal(model.status,'refuted',family + ' ' + kind);
      assert.equal(checkCounterexample(compiled,compiled.read(problem.initial),model).status,'hit');
    }
  }
});

test('Alternative invariants are accepted, and syntax and state types are checked',async () => {
  const {problem,target} = generate(1,'Counter','Sufficiency');
  const compiled = compile(problem);
  assert.equal((await verify(compiled,compiled.read(`true && (${target})`))).status,'verified');
  assert.throws(() => compiled.read('i && 1'));
  assert.throws(() => compiled.read('assert false'));
  assert.throws(() => checkCounterexample(compiled,compiled.read('true'),{kind:'Sufficiency',state:{i:'1e3'}}));
  const nested = parse('if (3 <= i ==> true) then i + (i + 2) else -i',['i'],[],'int');
  assert.equal(evaluate(parse(format(nested),['i'],[],'int'),{i:'3'}),8n);
});

test('Reverse CEGIS actual elimination closes with a solver-verified candidate for both synthesis kinds',async () => {
  for (const synthesis of ['invariant','function']) {
    const engine = createEngine(context);
    await engine.setup({mode:'reverse',seed:41,family:'Accumulator',failure:'Sufficiency',synthesis});
    let result = await engine.initializeReverse(0);
    assert.equal(result.verdict,'refuted');
    for (let i = 0; i < 40 && result.verdict !== 'verified'; i++) {
      const next = await engine.botReverse({seat:0,level:'Master',offset:i});
      if (next.status === 'searching') continue;
      assert.equal(next.status,'hit');
      assert.equal(next.remaining + next.removed,result.remaining);
      result = next;
    }
    assert.equal(result.verdict,'verified');
  }
});

const players = [{name:'A'},{name:'B'}];
const dummy = {problem:{kind:'Preservation',initial:'i == 0'}};
test('Break the Proof opening, failed challenge, theft and successful proof',() => {
  let now = 0;
  const match = new Match({mode:'break',players,timing:timings},dummy,[],() => now);
  const hit = {status:'hit',kind:'Preservation',state:{i:'0'}};
  match.accept(match.begin(1,'attack','human'),hit);
  assert.equal(match.owner,1);
  assert.equal(match.allowed(0),false);
  now += 60000;
  match.tick();
  assert.equal(match.phase.active,0);
  now += 30000;
  match.tick();
  assert.equal(match.owner,1);
  now += 60000;
  match.tick();
  match.accept(match.begin(0,'attack','human'),hit);
  assert.equal(match.owner,0);
  match.accept(match.begin(0,'proof','human'),{status:'verified'});
  assert.deepEqual(match.result.winners,[0]);
});
test('Reverse same-time completions favor fewer counterexamples',() => {
  const match = new Match({mode:'reverse',players,timing:timings},dummy,[{},{}],() => 200);
  const a = match.begin(0,'reverse','human');
  const b = match.begin(1,'reverse','human');
  match.accept(a,{status:'hit',verdict:'verified',used:3});
  assert.equal(match.result,null);
  match.accept(b,{status:'hit',verdict:'verified',used:2});
  assert.deepEqual(match.result.winners,[1]);
});

test('Proof checks each condition and replays earlier counterexamples against the new draft',async () => {
  const engine = createEngine(context);
  const {problem} = await engine.setup({mode:'proof',seed:41,family:'Counter',failure:'Sufficiency'});
  const report = await engine.verify('i < 11');
  assert.deepEqual(report.checks.map(check => check.status),['verified','refuted','verified']);
  assert.deepEqual(report.checks[1].after,{i:'11'});
  assert.equal(conditionText(problem,'i < 11').Preservation.includes('if'),true);
  const passed = await engine.verify('i <= 11',[report.checks[1]]);
  assert.equal(passed.status,'verified');
  assert.deepEqual(passed.stillFails,[false]);
});

test('Counterexample race gives both seats the same five solvable problems and lets the loser finish',async () => {
  const engine = createEngine(context);
  const options = {mode:'counter',seed:41,family:'Counter',failure:'Sufficiency',players:[players[0],{...players[1],bot:true}],timing:timings,play:'bot',levelIndex:0};
  const setup = await engine.setup(options);
  assert.equal(setup.deck.length,5);
  assert.equal(new Set(setup.deck.map(problem => problem.seed)).size,5);
  let now = 0;
  const match = new Match(options,setup,[],() => ++now);
  const solve = async seat => {
    const request = match.begin(seat,'attack',seat === 0 ? 'human' : 'bot');
    const problem = match.problemFor(seat);
    const compiled = compile(problem);
    const evidence = await verify(compiled,compiled.read(problem.initial),problem.kind);
    const report = await engine.attack({text:problem.initial,index:request.index,input:evidence});
    assert.equal(report.status,'hit');
    assert.equal(match.accept(request,report),true);
  };
  await solve(0);
  assert.equal(match.problemFor(0),setup.deck[1]);
  assert.equal(match.problemFor(1),setup.deck[0]);
  for (let i=0;i<5;i++) await solve(1);
  const data = {records:[]};
  const {record} = recordMatch(match,data);
  assert.equal(record.players[0].outcome,'loss');
  assert.equal(match.continuing,true);
  for (let i=1;i<5;i++) await solve(0);
  updateMatchRecord(match,data,record);
  assert.equal(match.continuing,false);
  assert.equal(data.records.length,1);
  assert.equal(record.players[0].outcome,'loss');
  assert.equal(record.players[0].problemsSolved,5);
  assert.deepEqual(match.seats[0].notes.map(notes => notes.length),[1,1,1,1,1]);
});

test('The deadline fixes the loss and a later successful proof cannot award trophies',() => {
  let now = 0;
  const match = new Match({mode:'proof',players,timing:timings,play:'local'},dummy,[],() => now);
  now = timings.race * 1000;
  match.tick();
  const data = {records:[]};
  const {record} = recordMatch(match,data);
  assert.equal(record.players[0].outcome,'loss');
  now += 2000;
  const proof = match.begin(0,'proof','human');
  assert.equal(match.accept(proof,{status:'verified'}),true);
  updateMatchRecord(match,data,record);
  assert.equal(record.players[0].solved,1);
  assert.equal(record.players[0].delta,0);
  assert.equal(record.players[0].solveElapsed,now);
  assert.equal(data.records.length,1);
});

test('Counterexample sessions support a fixed count, lazy unlimited problems, and local feedback',async () => {
  const engine = createEngine(context);
  const options = {mode:'counter',seed:41,family:'Counter',failure:'Sufficiency'};
  const fixed = await engine.setup({...options,count:'1'});
  assert.equal(fixed.deck.length,1);
  const miss = await engine.attack({text:fixed.problem.initial,input:{kind:'Sufficiency',state:{i:'3'}}});
  assert.equal(miss.status,'miss');
  assert.match(miss.reason,/종료 상태/);
  const unlimited = await engine.setup({...options,count:'unlimited'});
  assert.equal(unlimited.deck.length,1);
  const next = await engine.counterProblem(1);
  assert.notEqual(next.seed,unlimited.problem.seed);
  const candidate = compile(next);
  const witness = await verify(candidate,candidate.read(next.initial),next.kind);
  assert.equal((await engine.attack({text:next.initial,index:1,input:witness})).status,'hit');
});

test('Reverse candidate statuses are public without models and progress remains seat-local',async () => {
  const engine = createEngine(context);
  await engine.setup({mode:'reverse',seed:41,family:'Counter',failure:'Sufficiency'});
  const first = await engine.initializeReverse(0);
  const opponent = await engine.initializeReverse(1);
  assert.deepEqual(first,opponent);
  assert.equal(first.checks.length,3);
  assert(first.checks.every(check => Object.keys(check).length === 2));
  const point = {kind:'Sufficiency',state:{i:'12'}};
  const updated = await engine.reverseStep(0,point);
  assert.equal(updated.status,'hit');
  assert.equal(updated.previous,first.candidate);
  assert.equal(updated.remaining + updated.removed,first.remaining);
  const other = await engine.reverseStep(1,point);
  assert.equal(other.previous,first.candidate);
  assert.equal(other.candidate,updated.candidate);
  const second = await engine.reverseStep(0,{kind:'Initialization',state:{i:'3'}});
  assert.equal(second.verdict,'verified');
  assert.equal(second.used,2);
});

test('Timed practice seals pending submissions at its deadline', () => {
  let now = 0;
  const match = new Match({mode:'proof',players:[players[0]],timing:{...timings,race:60},play:'timed'},dummy,[],() => now);
  now = 59999;
  const request = match.begin(0,'proof','human');
  now = 60000;
  assert.equal(match.accept(request,{status:'verified'}),false);
  assert.equal(match.result.timedOut,true);
  assert.equal(match.continuing,false);
  assert.equal(match.begin(0,'proof','human'),null);
});
