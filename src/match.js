import {conditions} from './problems.js';
import {addNote} from './notebook.js';
import {bots} from './synth.js';

export const modes = {
  proof:{name:'Proof Arena',label:'불변식 속도전',mark:'⟦ I ⟧',accent:'lime',description:'같은 프로그램, 하나의 빈칸. 올바른 불변식을 먼저 증명하세요.',how:'프로그램과 명세를 읽고 불변식 칸에 불리언 식을 제출하세요. 세 검증 조건을 모두 통과하면 승리합니다.'},
  counter:{name:'Counterexample Arena',label:'반례 속도전',mark:'¬∀',accent:'amber',description:'깨지는 검증 조건을 찾아 정수 상태를 제출하세요.',how:'세 조건 중 하나를 깨는 상태를 찾으세요. 유효한 반례 하나로 문제를 해결합니다. 같은 다섯 문제를 가장 먼저 풀면 승리합니다.'},
  repair:{name:'Proof Repair',label:'반례 유도 증명',mark:'≔',accent:'blue',description:'검증기가 보여 주는 반례를 바탕으로 후보를 개선하세요.',how:'공개된 반례에서 시작합니다. 검증에 실패할 때마다 다음 반례를 읽고, 필요에 따라 불변식을 강화하거나 약화하세요.'},
  reverse:{name:'Reverse CEGIS',label:'역할 교대 합성',mark:'λ',accent:'purple',description:'반례 하나로 더 많은 후보를 제거해 합성을 끝내세요.',how:'합성기의 현재 후보를 깨는 상태를 제출하세요. 같은 반례에 걸리는 다른 후보도 제거됩니다. Z3가 다음 후보의 전체 명세를 확인합니다.'},
  break:{name:'Break the Proof',label:'턴제 불변식 탈취전',mark:'⇆',accent:'pink',description:'먼저 반례를 찾아 선공권을 얻고, 제한 시간 안에 증명하세요.',how:'유효한 반례를 처음 제출한 플레이어가 작성권을 얻습니다. 작성 시간이 끝나면 상대가 현재 후보를 공격합니다. 상대가 실패하면 기존 보유자가 작성합니다.'},
};

export const timings = {race:150, write:60, attack:30, rounds:5};

export class Match {
  constructor(options,setup,reverse,clock = () => performance.now()) {
    this.options = options;
    this.problem = setup.problem;
    this.deck = setup.deck ?? [setup.problem];
    this.mode = options.mode;
    this.clock = clock;
    this.started = clock();
    this.now = this.started;
    this.round = 0;
    this.token = 0;
    this.result = null;
    this.history = [];
    this.entries = [];
    this.initialReverse = reverse;
    this.current = this.problem.initial;
    this.seats = options.players.map((player,seat) => ({
      ...player, seat, pending:false, feedback:setup.opening, reverse:reverse[seat],
      evidence:setup.opening, draft:options.mode === 'repair' ? this.current : '', values:{},
      kind:options.mode === 'break' ? this.problem.kind : conditions[0],
      notes:[], solved:0, problemStarted:this.started, activeCondition:null,
      attempts:0, successes:0, failures:0, attacks:0,
    }));
    this.add('매치 시작',options.mode === 'break' ? this.current : undefined);
    if (setup.opening) {
      this.add('검증기가 초기 후보를 반박했습니다.',this.current,setup.opening);
      for (const seat of this.seats) addNote(seat,0,this.current,setup.opening);
    }
    this.setPhase(this.mode === 'break' ? 'opening' : 'race',options.timing[this.mode === 'break' ? 'attack' : 'race']);
  }

  setPhase(type,seconds,active) {
    this.token += 1;
    this.phase = {type,active,started:this.clock(),end:this.clock() + seconds * 1000};
    this.bot = {next:this.phase.started + (bots[this.options.level]?.interval ?? 4000), steps:0, offset:0, busy:false};
    for (const seat of this.seats) {
      seat.pending = false;
      if (type === 'attack') seat.kind = this.problem.kind;
    }
  }

  add(label,candidate,evidence,seat) {
    this.history.unshift({at:this.clock() - this.started,label,candidate,evidence,seat});
  }

  problemFor(seat) {
    return this.deck[Math.min(this.seats[seat].solved,this.deck.length - 1)];
  }

  get continuing() {
    return Boolean(this.result && this.options.play !== 'timed' && this.seats.some(player => !player.bot && !player.completed));
  }

  allowed(seat) {
    const player = this.seats[seat];
    if (player.completed) return false;
    if (this.result) return this.options.play !== 'timed' && !player.bot;
    if (player.awaitingNext) return false;
    return this.phase.active === undefined || this.phase.active === seat;
  }

  action(seat) {
    if (!this.allowed(seat)) return null;
    if (this.mode === 'break') return this.result || this.phase.type === 'write' ? 'proof' : 'attack';
    if (this.mode === 'counter') return 'attack';
    return this.mode === 'reverse' ? 'reverse' : 'proof';
  }

  changeWriter(seat,evidence) {
    this.owner = seat;
    this.round += 1;
    const player = this.seats[seat];
    player.draft = this.current;
    player.evidence = evidence;
    if (evidence) player.feedback = evidence;
    this.setPhase('write',this.options.timing.write,seat);
    this.add(`${player.name} 작성권 획득 · 라운드 ${this.round}`);
  }

  tick() {
    this.now = this.clock();
    if (this.result || this.now < this.phase.end) return false;
    const {type,active} = this.phase;
    if (type === 'race' && this.options.play !== 'timed' && this.seats.some(seat => seat.pending)) return false;
    if (type === 'write') {
      if (this.round >= this.options.timing.rounds) this.finish([], '최대 라운드에 도달했습니다.',true);
      else {
        const opponent = this.seats.length === 1 ? active : 1 - active;
        this.setPhase('attack',this.options.timing.attack,opponent);
        this.add(`${this.seats[opponent].name} 반례 탐색 시작`,this.current);
      }
    } else if (type === 'attack') {
      this.add('반례 탐색 시간 종료');
      this.changeWriter(this.owner,this.seats[this.owner].evidence);
    } else this.finish([],type === 'opening' ? '선공 결정 시간에 유효한 반례가 제출되지 않았습니다.' : '매치 시간이 끝났습니다.',true);
    return true;
  }

  begin(seat,action,source) {
    const player = this.seats[seat];
    this.tick();
    if (this.action(seat) !== action || player.pending ||
        (!this.result && this.clock() >= this.phase.end)) return null;
    const request = {seat,action,source,token:this.token,at:Math.floor(this.clock()),candidate:player.draft,index:player.solved};
    player.pending = request;
    return request;
  }

  accept(request,response) {
    if (this.mode === 'break' || this.options.play === 'timed') this.tick();
    if (request.token !== this.token || this.seats[request.seat].pending !== request) return false;
    const {seat,action,source} = request;
    const player = this.seats[seat];
    player.pending = false;
    const candidate = response.previous ?? response.candidate ?? (action === 'proof' ? request.candidate :
      this.mode === 'counter' ? this.problemFor(seat).initial : this.current);
    const evidence = response.state ? {kind:response.kind,state:response.state,after:response.after} : undefined;
    if (source === 'bot' && ['searching','exhausted'].includes(response.status)) {
      if (response.status === 'exhausted') this.bot.steps = Infinity;
      return true;
    }
    if (!request.entry) this.logSubmission(request,candidate);
    Object.assign(request.entry,{candidate,response});
    player.feedback = action === 'proof' ? {...response,submitted:request.candidate} :
      {...response,kind:request.input?.kind ?? response.kind ?? player.kind};
    if (action === 'proof' && source === 'human' && this.mode !== 'break' && response.checks) {
      (player.notes[0] ?? []).forEach((note,index) => { note.stillFails = response.stillFails?.[index] ?? note.stillFails; });
      for (const check of response.checks) {
        if (check.status === 'refuted') addNote(player,0,candidate,check,{number:player.attempts + 1});
      }
    }
    if (source === 'bot' && action === 'proof' && response.candidate !== undefined) player.draft = candidate;
    if (action === 'proof') {
      player.attempts += 1;
      if (response.status === 'verified') {
        if (source === 'human') player.draft = request.candidate;
        player.successes += 1;
        this.add('세 검증 조건 통과',candidate,undefined,seat);
        this.markComplete(request,0);
      } else if (response.status === 'refuted') {
        player.failures += 1;
        if (this.mode === 'break') this.current = candidate;
        this.add(`${response.kind} 실패`,candidate,this.mode === 'break' ? undefined : evidence,seat);
        if (this.mode !== 'break') player.evidence = evidence;
      } else this.add('검증 판정 보류',candidate,undefined,seat);
    } else if (response.status === 'hit') {
      player.attacks += 1;
      if (action === 'reverse') {
        if (evidence) addNote(player,0,candidate,evidence,{removed:response.removed,before:response.before,number:response.used,next:response.candidate});
        player.reverse = response;
        this.add(`반례로 후보 ${response.removed}개 제거`,candidate,evidence,seat);
        if (response.verdict === 'verified') {
          player.successes += 1;
          this.markComplete(request,response.used);
        }
      } else {
        this.add(`${response.kind} 반례 채택`,candidate,evidence,seat);
        if (this.mode === 'break') this.changeWriter(seat,evidence);
        else {
          addNote(player,request.index,candidate,evidence);
          player.solved += 1;
          player.values = {};
          player.activeCondition = null;
          player.feedback = undefined;
          player.viewed = undefined;
          player.problemStarted = this.clock();
          if (player.bot) this.bot.offset = this.bot.steps = 0;
          if (this.options.count !== 'unlimited' && player.solved === this.deck.length) this.markComplete(request,0);
          else player.awaitingNext = Boolean(
            this.options.manualNext && this.options.play === 'solo' ||
            this.options.count === 'unlimited' && player.solved === this.deck.length);
        }
      }
    } else if (response.status === 'miss') {
      player.failures += 1;
      this.add('유효하지 않은 반례',action === 'reverse' ? player.reverse.candidate : candidate,request.input,seat);
    } else this.add('반례 판정 보류',undefined,undefined,seat);
    this.resolveRace();
    return true;
  }

  logSubmission(request,candidate) {
    const {seat,action,at,index,input} = request;
    const entry = {seat,action,elapsed:at - this.started,index,input,candidate};
    request.entry = entry;
    this.entries.push(entry);
  }

  markComplete(request,used) {
    const player = this.seats[request.seat];
    player.completed = {at:request.at,used};
    if (this.mode === 'break') this.finish([request.seat],'불변식이 모든 검증 조건을 통과했습니다.');
  }

  resolveRace() {
    if (this.result) return;
    const candidates = this.seats.filter(player => player.completed).sort((a,b) =>
      a.completed.at - b.completed.at || a.completed.used - b.completed.used);
    const [first,second] = candidates;
    if (!first || this.seats.some(player => player.pending && player.pending.at <= first.completed.at)) return;
    const tie = second && first.completed.at === second.completed.at && first.completed.used === second.completed.used;
    this.finish(tie ? [first.seat,second.seat] : [first.seat],tie ? '동일한 제출 시간과 반례 수입니다.' : '목표를 달성했습니다.');
  }

  finish(winners,reason,timedOut = false) {
    if (this.result) return;
    if (this.mode === 'break') this.token += 1;
    for (const player of this.seats) {
      if (player.bot || this.mode === 'break' || this.options.play === 'timed') player.pending = false;
      if (this.mode === 'break' && !player.bot && !player.draft) player.draft = this.current;
    }
    this.result = {winners,reason,timedOut,elapsed:this.clock() - this.started};
    this.add('매치 종료',undefined,undefined,winners[0]);
  }
}
