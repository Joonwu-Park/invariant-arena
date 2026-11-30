export const tiers = [
  ['Bronze',0,'#d49a6b'],['Silver',150,'#b2c4da'],['Gold',350,'#f1cc72'],['Platinum',650,'#72e8cc'],
  ['Diamond',1000,'#83adff'],['Master',1500,'#cb9aff'],['Grandmaster',2200,'#ff8ea6'],
];
const key = 'invariant-arena-v1';
export const tierFor = trophies => tiers.findLast(([,minimum]) => trophies >= minimum) ?? tiers[0];
export function loadRecords() {
  try { return JSON.parse(localStorage.getItem(key)) ?? {name:'Player 1',records:[]}; }
  catch { return {name:'Player 1',records:[]}; }
}
export function saveRecords(data) {
  try { localStorage.setItem(key,JSON.stringify(data)); return true; }
  catch { return false; }
}

export function recordMatch(match,data) {
  const {result,problem,options,mode} = match;
  const players = match.seats.filter(player => !player.bot);
  const performance = players.map(player => {
    const won = result.winners.length === 1 && result.winners[0] === player.seat;
    const draw = (!result.winners.length && !result.timedOut) || result.winners.length === 2;
    const group = data.records.flatMap(r => r.players.filter(p => p.name === player.name && r.play === options.play));
    const trophies = group.reduce((sum,p) => sum + p.delta,0);
    const total = data.records.flatMap(r => r.players).filter(p => p.name === player.name).reduce((sum,p) => sum + p.delta,0);
    const award = options.play === 'bot' ? 20 + 5 * options.levelIndex : 24;
    const delta = ['solo','timed'].includes(options.play) || draw ? 0 : won ? award : -Math.min(trophies,9) || 0;
    return {name:player.name,seat:player.seat,outcome:draw ? 'draw' : won ? 'win' : 'loss',delta,
      promoted:tierFor(total + delta)[0] !== tierFor(total)[0] && delta > 0,
      trophies:total + delta, attempts:player.attempts,failures:player.failures,successes:player.successes,attacks:player.attacks,solved:player.completed ? 1 : 0,
      problemsSolved:mode === 'counter' ? player.solved : undefined,
      solveElapsed:player.completed ? player.completed.at - match.started : undefined};
  });
  const record = {mode,play:options.play,level:options.level,seed:problem.seed,family:problem.family,title:problem.title,
    timestamp:Date.now(),count:options.count,elapsed:result.elapsed,winners:result.winners.map(seat => match.seats[seat].name),players:performance,
    log:match.history.map(item => ({...item}))};
  data.records.unshift(record);
  return {record,saved:saveRecords(data)};
}

export function updateMatchRecord(match,data,record) {
  for (const row of record.players) {
    const player = match.seats[row.seat];
    Object.assign(row,{
      attempts:player.attempts,failures:player.failures,successes:player.successes,attacks:player.attacks,
      solved:player.completed ? 1 : 0,problemsSolved:match.mode === 'counter' ? player.solved : undefined,
      solveElapsed:player.completed ? player.completed.at - match.started : undefined,
    });
  }
  record.log = match.history.map(item => ({...item}));
  return saveRecords(data);
}

export function leaderboard(data, play,mode) {
  const players = new Map();
  for (const record of data.records.slice().reverse()) {
    if (record.play !== play || (mode && record.mode !== mode)) continue;
    for (const row of record.players) {
      const player = players.get(row.name) ?? {name:row.name,trophies:0,win:0,loss:0,draw:0,streak:0,best:0,solved:0};
      player[row.outcome] += 1;
      player.trophies = Math.max(0,player.trophies + row.delta);
      player.streak = row.outcome === 'win' ? player.streak + 1 : 0;
      player.best = Math.max(player.best,player.streak);
      player.solved += row.problemsSolved ?? (row.successes + (record.mode === 'counter' && row.outcome === 'win' ? 1 : 0));
      players.set(player.name,player);
    }
  }
  return [...players.values()].sort((a,b) => b.trophies - a.trophies || b.win - a.win || a.name.localeCompare(b.name));
}
