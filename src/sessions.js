import {saveRecords} from './rank.js';

export function checkpoint(data, match) {
  if (!match.result && !match.entries.some(entry => !match.seats[entry.seat].bot)) return true;
  const {result,options,problem} = match;
  const session = {
    id:options.id, date:options.date, mode:match.mode, play:options.play, level:options.level,
    title:problem.title, count:options.count, limit:options.play === 'timed' ? options.timing.race : undefined,
    duration:result?.elapsed ?? match.clock() - match.started,
    reason:result?.reason ?? '완료 전에 세션을 나갔습니다.',
    outcome:!result ? '중단' : result.timedOut ? '시간 종료' : options.play !== 'bot' ? '완료' :
      result.winners.length !== 1 ? '무승부' : result.winners.includes(0) ? '승리' : '패배',
    deck:match.deck, players:match.seats.map(({name,bot,solved,completed,reverse}) =>
      ({name,bot,solved,completed,final:reverse?.verdict === 'verified' ? reverse.candidate : undefined})),
    initialReverse:match.initialReverse,
    entries:match.entries,
  };
  const sessions = data.sessions ??= [];
  const index = sessions.findIndex(item => item.id === session.id);
  if (index < 0) sessions.unshift(session);
  else sessions[index] = session;
  return saveRecords(data);
}
