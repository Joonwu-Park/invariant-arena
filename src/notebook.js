import {format, node} from './logic.js';
import {compile} from './verifier.js';

function substitute(tree, updates) {
  if (tree.op === 'var') return updates[tree.args[0]] ?? tree;
  return node(tree.op, ...tree.args.map(arg => arg?.op ? substitute(arg, updates) : arg));
}

export function conditionText(problem, candidate) {
  const shown = candidate.trim() || 'I';
  let after = 'I′';
  if (candidate.trim()) {
    try {
      const compiled = compile(problem);
      after = format(substitute(compiled.read(candidate), compiled.next));
    } catch {
      after = 'I′';
    }
  }
  return {
    Initialization: `(${problem.init}) ==> (${shown})`,
    Preservation: `(${shown}) && (${problem.guard}) ==> (${after})`,
    Sufficiency: `(${shown}) && !(${problem.guard}) ==> (${problem.post})`,
  };
}

export function addNote(player, index, candidate, evidence, extras = {}) {
  const notes = player.notes[index] ??= [];
  const duplicate = notes.find(note => note.kind === evidence.kind &&
    Object.keys(evidence.state).every(name => note.state[name] === evidence.state[name]));
  const attempt = {candidate,number:player.attempts,...extras};
  if (duplicate) {
    duplicate.attempts.push(attempt);
    duplicate.stillFails = true;
    return;
  }
  notes.push({...evidence,attempts:[attempt],stillFails:true,...extras});
}

export function preservationTriple(problem,candidate) {
  const invariant = candidate.trim() || 'I';
  const body = Object.entries(problem.update);
  return {
    before: `(${invariant}) && (${problem.guard})`,
    body: `${body.map(([name]) => name).join(', ')} := ${body.map(([,value]) => value).join(', ')}`,
    after: invariant,
  };
}
