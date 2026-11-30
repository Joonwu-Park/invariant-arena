import {init, killThreads} from 'z3-solver';
import {createEngine} from '../src/engine.js';
import {conditions, families} from '../src/problems.js';
import {bots} from '../src/synth.js';

const seeds = [41,3141592650,987654321];
const cases = families.flatMap((family,index) => seeds.map((seed,offset) => ({
  family,seed:seed + index,failure:conditions[(index + offset) % 3],
})));
const levels = Object.entries(bots);
const api = await init();
const engine = createEngine(new api.Context('benchmark'));
const rows = Object.fromEntries(levels.map(([level]) => [level,{}]));

try {
  for (const mode of ['proof','counter','repair','reverse']) for (const sample of cases) {
    const {problem,opening} = await engine.setup({...sample,mode,synthesis:'invariant'});
    for (const [level,budget] of levels) {
      if (mode === 'reverse') await engine.initializeReverse(level);
      const stats = rows[level][mode] ??= {solved:0,total:0,milliseconds:0};
      stats.total++;
      let cpu = 0;
      for (let step = 1; step <= budget.attempts && step * budget.interval < budget.seconds * 1000; step++) {
        const before = performance.now();
        const common = {seat:level,level,scope:mode,opening,mode,offset:step - 1};
        const verdict = mode === 'counter' ? await engine.botAttack({...common,text:problem.initial,kind:problem.kind}) :
          mode === 'reverse' ? await engine.botReverse(common) : await engine.botProof(common);
        cpu += performance.now() - before;
        if (step * budget.interval + cpu >= budget.seconds * 1000) break;
        if (verdict.status === 'exhausted') break;
        if (verdict.status === 'verified' || (mode === 'counter' && verdict.status === 'hit') || verdict.verdict === 'verified') {
          stats.solved++;
          stats.milliseconds += step * budget.interval + cpu;
          break;
        }
      }
    }
  }
  console.table(Object.fromEntries(levels.map(([level]) => [level,Object.fromEntries(Object.entries(rows[level]).map(([mode,s]) =>
    [mode,`${s.solved}/${s.total} · ${s.solved ? (s.milliseconds / s.solved / 1000).toFixed(1) + 's' : '–'}`]))])));
} finally {
  await killThreads(api.em);
}
