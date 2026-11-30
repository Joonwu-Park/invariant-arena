import {call,cancelEngine,enableEngine} from './client.js';
import {conditions,families,programText} from './problems.js';
import {Match,modes,timings} from './match.js';
import {checkpoint} from './sessions.js';
import {conditionText,preservationTriple} from './notebook.js';
import {bots} from './synth.js';
import {leaderboard,loadRecords,recordMatch,updateMatchRecord,saveRecords,tierFor,tiers} from './rank.js';

const root = document.querySelector('#app');
const data = loadRecords();
const playLevels = {Gold:'쉬움',Platinum:'보통',Master:'어려움'};
const levels = Object.keys(playLevels);
const conditionNames = {Initialization:'초기화',Preservation:'유지',Sufficiency:'종료 후 충분성',Specification:'전체 명세'};
const playNames = {solo:'혼자놀기 · 무제한',timed:'혼자놀기 · 시간제한',bot:'봇 1대1',local:'로컬 2인'};
const modeKeys = ['proof','counter','reverse'];
const practiceDescriptions = {
  proof:['불변식 만들기 연습','루프를 읽고 불변식을 작성하세요. 세 조건과 각 반례를 보면서 후보를 개선할 수 있어요.'],
  counter:['반례 찾기 연습','주어진 불변식이 깨뜨리는 조건을 골라 상태를 찾으세요. 한 문제에 반례 하나면 충분해요.'],
  reverse:['반례로 불변식 합성 과정 살펴보기','반례를 제출하면 게임이 지금까지의 반례를 반영해 다음 불변식을 고릅니다. 무엇이 탈락했는지 비교해 보세요.'],
};
const prefs = {mode:'proof',play:'solo',level:'Platinum',count:'5',minutes:'3',family:'random',failure:'random',synthesis:'invariant',
  name:data.name,guest:'Player 2',seed:'',...timings};
let view = 'lobby', rankPlay = 'bot', rankMode = '', helpMode = 'proof', activeSeat = 0;
let match, launching = false, launchError = '', engineError = '', engineReady = false, finishRecord;
let profileNotice = '', selectedSession;
let nextProblemPending = false;
let sessionSaveFailed = false;
const sidebarKey = 'invariant-arena-sidebar-collapsed';
let sidebarCollapsed = false;
try { sidebarCollapsed = localStorage.getItem(sidebarKey) === 'true'; } catch {}

const e = value => String(value ?? '').replace(/[&<>"']/g,letter => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[letter]));
const opt = (value,label,current) => `<option value="${e(value)}"${value === current ? ' selected' : ''}>${e(label)}</option>`;
const timer = seconds => `${String(Math.floor(seconds / 60)).padStart(2,'0')}:${String(seconds % 60).padStart(2,'0')}`;
const practiceTime = () => Math.floor((performance.now() - match.started) / 1000);
const remaining = () => Math.max(0,Math.ceil((match.phase.end - performance.now()) / 1000));
const badge = (name,small=false) => {
  const color = tiers.find(([tier]) => tier === name)?.[2] ?? '#b9f679';
  return `<span class="badge${small ? ' mini' : ''}" style="--tier:${color}"><span aria-hidden="true">◆</span> ${e(name)}</span>`;
};
const aggregate = () => ['bot','local'].flatMap(play => leaderboard(data,play)).filter(player => player.name === data.name);
const totalTrophies = () => aggregate().reduce((total,p) => total + p.trophies,0);
const stateText = state => Object.entries(state ?? {}).map(([name,value]) => `${name} = ${value}`).join(' · ');
const condition = kind => conditionNames[kind] ? `${kind} · ${conditionNames[kind]}` : kind;

function highlight(text) {
  const tokens = /(\b(?:state|int|const|init|while|invariant|ensures|if|then|else|true|false|spec)\b|\b\d+\b|==>|&&|\|\||:=|==|!=|<=|>=|[<>=+*\-!]|□)/g;
  return String(text).split(tokens).map((part,index) => {
    if (index % 2 === 0) return e(part);
    const cls = /^\d/.test(part) ? 'number' : /^[a-z]/.test(part) ? 'keyword' : part === '□' ? 'blank' : 'operator';
    return `<span class="${cls}">${e(part)}</span>`;
  }).join('');
}

function sidebar() {
  const rows = [['lobby','▦','아레나'],['ranking','♜','랭킹'],['history','◷','히스토리'],['profile','◈','프로필'],['guide','⌘','플레이 가이드']];
  if (match && (!match.result || match.continuing)) rows.splice(1,0,['match','⊙','진행 중인 매치']);
  const [tier] = tierFor(totalTrophies());
  return `<aside class="sidebar">
    <div class="sidebar-top"><button class="brand" data-view="lobby" aria-label="Invariant Arena 홈"><span class="brandmark">[ I ]</span><span>INVARIANT<strong>ARENA</strong></span></button>
      <button id="sidebar-toggle" class="quiet sidebar-toggle" data-action="toggle-sidebar" aria-controls="main-navigation" aria-expanded="${!sidebarCollapsed}"
        aria-label="${sidebarCollapsed ? '사이드바 펼치기' : '사이드바 접기'}" title="${sidebarCollapsed ? '사이드바 펼치기' : '사이드바 접기'}">${sidebarCollapsed ? '»' : '«'}</button>
    </div>
    <nav id="main-navigation" aria-label="주 메뉴">${rows.map(([page,icon,label]) => `<button data-view="${page}" aria-label="${label}" title="${label}" ${view === page ? 'aria-current="page"' : ''}><span aria-hidden="true">${icon}</span><span class="nav-label">${label}</span></button>`).join('')}</nav>
    <div class="sidebar-foot"><span class="course">KAIST CS424</span><span>Program Reasoning</span></div>
    <button class="side-player" data-view="profile" aria-label="프로필"><span class="avatar">${e(data.name.slice(0,1).toUpperCase())}</span><span><b>${e(data.name)}</b><small>${tier} · ${totalTrophies()} 트로피</small></span></button>
  </aside>`;
}

function pageBar(title,extra = '') {
  return `<header class="pagebar"><span>${title}</span><div>${extra || `<span class="status ${engineReady ? 'ready' : ''}"><i></i>${engineReady ? 'Z3 WASM 준비' : '검증 엔진'}</span>`}</div></header>`;
}

function lobby() {
  const mode = modes[prefs.mode];
  return `${pageBar('아레나')}
    <section class="hero">
      <div class="hero-copy"><p class="eyebrow">KAIST CS424 &nbsp;/&nbsp; PROGRAM REASONING</p><h1>Invariant<br><em>Arena</em></h1>
      <p class="hero-description">불변식을 증명하고, 반례로 상대의 증명을 깨세요.</p>
      <div class="hero-meta"><span><i></i>Z3 실시간 검증</span><span>3개 아레나</span></div></div>
      <div class="hero-art" aria-hidden="true"><div class="diagram"><i></i><i></i><i></i><b>⟦ I ⟧</b></div><span class="axis x"></span><span class="axis y"></span></div>
    </section>
    <div class="lobby-grid">
      <section class="mode-zone"><div class="section-title"><h2>게임 모드</h2><button data-view="guide" class="quiet">규칙 보기</button></div>
      <div class="mode-grid">${modeKeys.map(key => {
        const item = modes[key];
        return `<button class="mode-card ${item.accent}${prefs.mode === key ? ' selected' : ''}" data-mode="${key}" aria-pressed="${prefs.mode === key}">
          <span class="mode-mark" aria-hidden="true">${item.mark}</span>
          <span class="mode-label">${practiceDescriptions[key][0]}</span><strong>${item.name}</strong><span class="mode-description">${practiceDescriptions[key][1]}</span></button>`;
      }).join('')}</div>
      <section class="panel in-development"><header><h2>구현 중</h2></header>
        <div>${['repair','break'].map(key => `<article><strong>${modes[key].name}</strong><small>${modes[key].label}</small></article>`).join('')}</div>
      </section></section>
      <section class="setup panel"><div class="section-title"><h2>매치 설정</h2></div>
        <div class="setup-body">
        <label>플레이 방식<select data-pref="play">${['solo','timed','bot'].map(value => opt(value,playNames[value],prefs.play)).join('')}</select></label>
        ${prefs.play === 'bot' ? `<label>봇 난이도<select data-pref="level">${levels.map(level => opt(level,playLevels[level],prefs.level)).join('')}</select></label>` : ''}
        ${prefs.play === 'timed' ? `<label>제한 시간<select data-pref="minutes">${['1','3','5'].map(minutes => opt(minutes,minutes + '분',prefs.minutes)).join('')}</select></label>` : ''}
        ${prefs.mode === 'counter' ? `<label>문제 수<select data-pref="count">${Array.from({length:10},(_,i) => opt(String(i + 1),`${i + 1}문제`,prefs.count)).join('')}${prefs.play !== 'bot' ? opt('unlimited','무제한',prefs.count) : ''}</select></label>` : ''}
        <details${prefs.advanced ? ' open' : ''}><summary>고급 설정</summary>
          <label>문제 유형<select data-pref="family">${opt('random','무작위',prefs.family)}${families.map(family => opt(family,family,prefs.family)).join('')}</select></label>
          <label>랜덤 시드<input data-pref="seed" inputmode="numeric" value="${e(prefs.seed)}" placeholder="자동 생성" maxlength="10"></label>
        </details>
        ${engineError || launchError ? `<p class="error" role="alert">${e(launchError || engineError)}</p>` : ''}
        ${engineError && window.top !== window ? '<a class="quiet" href="./" target="_blank" rel="noopener">새 탭에서 열기</a>' : ''}
        <button class="primary start" data-action="start"${launching || !engineReady ? ' disabled' : ''}>${launching ? 'Z3로 문제 확인 중…' : '매치 시작'}</button>
        <p class="mode-choice">${e(mode.name)}</p>
        </div></section>
    </div>`;
}

function exprBlock(text, className = '') {
  return `<pre class="expression ${className}"><code>${highlight(text)}</code></pre>`;
}

function evidenceBlock(report,problem,candidate,showFailure = true) {
  if (!report?.state) return '';
  return `<div class="evidence"><strong>${e(condition(report.kind) ?? '반례')}</strong><dl class="${report.after ? 'state-pair' : ''}">
    <div><dt>${report.after ? '반복문 본문 실행 전' : '반례 상태'}</dt><dd>${e(stateText(report.state))}</dd></div>
    ${report.after ? `<div><dt>실행 후</dt><dd>${e(stateText(report.after))}</dd></div>` : ''}
    </dl>
    ${problem && showFailure ? `<p class="broken-expression">${report.kind === 'Sufficiency' ? '사후조건이 거짓' :
      report.kind === 'Preservation' ? '실행 후 불변식이 거짓' : '초기 상태에서 불변식이 거짓'}
      <code>${e(report.kind === 'Sufficiency' ? problem.post : candidate)}</code></p>` : ''}
    </div>`;
}

const vcFormulas = {Initialization:'Init ⟹ I',Preservation:'I ∧ Guard ⟹ I′',Sufficiency:'I ∧ ¬Guard ⟹ Post'};

function feedback(player) {
  const report = player.feedback;
  if (!report) return '';
  const status = report.status;
  if (status === 'verified') return '<div class="callout success">Z3 검증 통과</div>';
  if (status === 'refuted') {
    const bars = conditions.map(kind => `<li class="${report.kind === kind ? 'fail' : report.passed?.includes(kind) ? 'pass' : ''}"><span>${kind}</span><code>${vcFormulas[kind]}</code></li>`).join('');
    return `<div class="callout failed" role="status"><strong>${e(condition(report.kind))} 실패</strong><ul class="vc-list">${bars}</ul>
      ${match.mode === 'break' ? '' : evidenceBlock(report)}</div>`;
  }
  if (status === 'miss') return `<div class="callout failed" role="status">${e(report.reason ?? '이 상태는 선택한 검증 조건의 반례가 아닙니다.')}${evidenceBlock(report)}</div>`;
  if (status === 'hit') return `<div class="callout success" role="status">유효한 반례${report.removed ? ` · 후보 ${report.removed}개 제거` : ''}${evidenceBlock(report)}</div>`;
  if (status === 'exhausted') return '<div class="callout failed" role="status">문법의 후보가 소진되었습니다.</div>';
  return `<div class="callout failed" role="status">${status === 'error' ? '입력 또는 실행 오류' : '검증 판정 보류'}${report.reason ? ` · ${e(report.reason)}` : ''}</div>`;
}

function editor(player) {
  return `<label for="editor" class="terminal-label">불변식 입력</label><div class="editor">
    <span class="editor-gutter" aria-hidden="true">❯</span>
    <div class="editor-inner"><pre id="editor-color" aria-hidden="true">${highlight(player.draft)}\n</pre><textarea id="editor" rows="1" maxlength="4000" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="예: i >= 0 && i <= 10">${e(player.draft)}</textarea></div></div>`;
}

function attackForm(player) {
  const kind = match.mode === 'counter' || match.phase.type === 'opening' ? match.problem.kind : player.kind;
  const locked = match.mode === 'counter' || match.phase.type === 'opening';
  return `${match.problem.synthesis === 'function' ? '' : locked ? `<div class="condition-tag"><span>${condition(kind)}</span><code>${vcFormulas[kind]}</code></div>` :
    `<label>검증 조건<select id="condition">${conditions.map(c => opt(c,condition(c),kind)).join('')}</select></label><p class="formula"><code>${vcFormulas[kind]}</code></p>`}
    ${stateInputs(player,match.problem)}`;
}

function stateInputs(player,problem) {
  return `<div class="state-fields">${problem.vars.map(name => `<label for="value-${name}"><code>${name}</code><input id="value-${name}" data-var="${name}" inputmode="text" autocomplete="off" spellcheck="false" maxlength="81" placeholder="정수값" value="${e(player.values[name])}"></label>`).join('')}</div>`;
}

function resultPanel() {
  const {winners,reason,elapsed} = match.result;
  const rows = finishRecord?.record.players ?? [];
  const title = match.result.timedOut ? '제한 시간 종료' : winners.length !== 1 ? '무승부' : match.options.play !== 'bot' ? '풀이 완료' :
    match.options.play === 'bot' ? winners[0] === 0 ? '승리' : '패배' : `${match.seats[winners[0]].name} 승리`;
  return `<section class="panel result ${winners.includes(0) ? 'won' : ''}">
    <div class="result-symbol" aria-hidden="true">${winners.length === 1 && !match.seats[winners[0]].bot ? '✦' : '◇'}</div>
    <h2>${e(title)}</h2><p>${e(reason)} · ${timer(Math.floor(elapsed / 1000))}</p>
    ${rows.filter(row => row.delta).map(row => `<p class="trophy-change">${rows.length > 1 ? e(row.name) + ' · ' : ''}${row.delta > 0 ? '+' : ''}${row.delta} 트로피</p>`).join('')}
    ${rows.filter(row => row.promoted).map(row => `<p class="promotion">${rows.length > 1 ? e(row.name) + ' · ' : ''}티어 승급 ${badge(tierFor(row.trophies)[0])}</p>`).join('')}
    ${finishRecord && !finishRecord.saved ? '<p class="error">브라우저 저장 공간이 부족해 이번 기록을 저장하지 못했습니다.</p>' : ''}
    ${match.options.play === 'bot' ? `<details class="bot-review" data-disclosure="${match.options.id}-bot-review"><summary>봇 풀이 보기</summary>
      ${match.entries.filter(entry => match.seats[entry.seat].bot).map((entry,index) =>
        sessionEntry(entry,match.deck[entry.index],`${match.options.id}-bot-${index}`)).join('') || '<p class="empty">봇의 제출 기록이 없습니다.</p>'}
    </details>` : ''}
    ${match.continuing ? '<p class="practice-status">이어 풀기 · 시간 제한 없이 계속 제출할 수 있어요.</p>' : ''}
    <div class="result-actions"><button class="primary" data-action="rematch">새 문제로 재경기</button><button class="secondary" data-view="history">히스토리</button></div>
  </section>`;
}

function notebookCandidate(player, problem) {
  if (match.mode === 'counter') return problem.initial;
  if (match.mode === 'reverse') return player.reverse.candidate;
  return ['proof','repair'].includes(match.mode) ? player.draft : match.current;
}

function programLine(line, candidate, functionTask) {
  if (!functionTask && line.includes('invariant □')) {
    return `  <span class="keyword">invariant</span> <span id="live-invariant">${highlight(candidate.trim() || '□')}</span>`;
  }
  return highlight(line);
}

const statusText = {verified:'✓ 만족',refuted:'✕ 불만족',unknown:'확인 불가',error:'확인 불가'};

function conditionFormula(problem,candidate,kind,formulas) {
  if (kind !== 'Preservation') return `<pre class="condition-formula"><code>${highlight(formulas[kind])}</code></pre>`;
  const triple = preservationTriple(problem,candidate);
  return `<div class="hoare" aria-label="Hoare triple">
    <div><span>실행 전</span><code>{ ${highlight(triple.before)} }</code></div>
    <div><span>루프 본문</span><code>${highlight(triple.body)}</code></div>
    <div><span>실행 후</span><code>{ ${highlight(triple.after)} }</code></div>
  </div>`;
}

function evidenceDisclosure(report,problem,candidate,key,summary = '반례 보기') {
  return `<details class="counterexample-details" data-disclosure="${e(key)}"><summary>${summary}</summary>
    ${evidenceBlock(report,problem,candidate)}</details>`;
}

function conditionCards(problem,candidate,{key,checks = [],notes = [],controls,step,pending = false} = {}) {
  const functionTask = problem.synthesis === 'function';
  const kinds = functionTask ? ['Specification'] : conditions;
  const formulas = functionTask ? {Specification:`f(x) = ${candidate}  ⟹  f(x) = ${problem.spec}`} : conditionText(problem,candidate);
  return kinds.map(kind => {
    const check = checks.find(item => item.kind === kind);
    const status = statusText[check?.status] ?? (pending ? '검증 중' : '미검사');
    const proofs = notes.filter(note => note.kind === kind);
    return `<article class="notebook-condition ${check?.status ?? ''}">
      <div class="condition-heading"><h3>${condition(kind)}</h3><span class="check-status" data-status-for="${kind}">${status}</span>${controls?.(kind) ?? ''}</div>
      <div class="condition-body"${controls ? ` data-pane-scroll="${e(key)}-${kind}" tabindex="0" role="region" aria-label="${condition(kind)} 내용"` : ''}>
      ${conditionFormula(problem,candidate,kind,formulas)}
      ${check?.reason ? `<small class="check-reason">${e(check.reason)}</small>` : ''}
      ${check?.state && !proofs.some(note => stateText(note.state) === stateText(check.state)) ?
        evidenceDisclosure(check,problem,candidate,`${key}-${kind}-current`) : ''}
      ${proofs.map(note => step(note,`${key}-${kind}-${stateText(note.state)}`)).join('')}
      </div>
    </article>`;
  }).join('');
}

function notebook(player, problem, candidate, index, action) {
  const isProof = match.mode === 'proof';
  const report = player.feedback?.submitted === candidate ? player.feedback : null;
  const notes = player.notes[index] ?? [];
  const proofChecks = report?.checks ?? (report?.status === 'error' ? conditions.map(kind => ({kind,status:'error'})) : []);
  const checks = isProof ? proofChecks : match.mode === 'reverse' ? player.reverse.checks :
    notes.map(note => ({kind:note.kind,status:'refuted'}));
  const key = `${match.options.id}-${player.seat}-${index}`;
  return `<section class="panel notebook" aria-label="검증 조건 노트">
    <header><h2>검증 조건 노트</h2><span>${notes.length}개 반례</span></header>
    ${conditionCards(problem,candidate,{key,checks,notes,pending:isProof && player.pending?.candidate === candidate,
      step:(note,noteKey) => {
        const latest = note.attempts.at(-1);
        const current = Boolean(report?.checks?.some(check => check.kind === note.kind && check.state && stateText(check.state) === stateText(note.state)));
        return `<div class="notebook-evidence">
          ${note.attempts.map(attempt => `<div class="note-attempt">${isProof ? `제출 ${attempt.number}` : match.mode === 'reverse' ? `단계 ${attempt.number}` : '채택된 반례'}
            <code>${e(attempt.candidate)}</code>
            ${attempt.removed !== undefined ? ` · ${attempt.removed}개 제거 · ${attempt.before - attempt.removed}개 남음` : ''}
            ${attempt.next ? `<span class="next-candidate">다음 후보 <code>${e(attempt.next)}</code></span>` : ''}
          </div>`).join('')}
          ${isProof && report?.checks && !note.stillFails ? '<small>현재 후보에서 해소됨</small>' : ''}
          ${evidenceDisclosure(note,problem,latest.candidate,noteKey,isProof && !current ? '이전 반례 보기' : '반례 보기')}
        </div>`;
      },
      controls:kind => {
        if (!['reverse','attack'].includes(action)) return '';
        const expanded = player.activeCondition === kind;
        return `<button id="choose-${kind}" class="quiet evidence-input" data-condition="${kind}" aria-controls="match-terminal" aria-pressed="${expanded}">
          ${expanded ? '입력 중' : '반례 입력'}</button>`;
      }})}
  </section>`;
}

function matchTerminal(player,problem,action,legacy) {
  const submit = label => `<button class="primary" data-action="submit"${player.pending ? ' disabled' : ''}>${player.pending ? '판정 중…' : label}</button>`;
  const report = player.feedback;
  const error = report?.status === 'error' || report?.status === 'unknown';
  const stale = action === 'proof' && report?.submitted !== player.draft;
  if (action === 'proof') return `<section id="match-terminal" class="panel match-terminal" aria-label="증명 제출">
    <div class="terminal-row">${editor(player)}<kbd>Enter</kbd>${submit('검증하기')}</div>
    ${error && !stale ? feedback(player) : ''}
  </section>`;
  if (!action) return '';
  const target = player.activeCondition;
  const ready = legacy || target || problem.synthesis === 'function';
  const showFeedback = legacy || report?.kind === target && ['miss','error','unknown','exhausted'].includes(report?.status);
  return `<section id="match-terminal" class="panel match-terminal" aria-label="반례 입력 터미널">
    <div class="terminal-row"><span class="terminal-label">반례 입력</span>
    ${ready ? `${legacy ? attackForm(player) : `<span class="terminal-target">${e(condition(target ?? 'Specification'))}</span>${stateInputs(player,problem)}`}${submit('반례 제출')}` :
      '<span class="terminal-hint">오른쪽에서 검증 조건을 선택하세요.</span>'}</div>
    ${showFeedback ? feedback(player) : ''}
  </section>`;
}

function matchPage() {
  if (!match) return lobby();
  const {mode} = match;
  const m = modes[mode];
  const player = match.seats[activeSeat] ?? match.seats[0];
  const currentIndex = mode === 'counter' ? Math.min(player.solved,match.deck.length - 1) : 0;
  const index = player.viewed ?? currentIndex;
  const p = match.deck[index];
  const action = index === currentIndex ? match.action(player.seat) : null;
  const useNotebook = mode !== 'break';
  const candidate = notebookCandidate(player,p);
  const showOtherAnswers = !useNotebook;
  const functionTask = p.synthesis === 'function';
  const code = functionTask ? `state x: int\nspec f(x) == (${p.spec})` : programText(p);
  const hasCandidate = ['break','reverse'].includes(mode);
  const timed = Number.isFinite(match.phase.end) && !match.result;
  const clockTitle = match.result ? match.continuing ? '이어 풀기 · 경과 시간' : '소요 시간' : timed ? '남은 시간' : '경과 시간';
  const canEndPractice = mode === 'counter' && match.options.play === 'solo' &&
    match.options.count === 'unlimited' && player.solved > 0 && !player.pending && !match.result;
  const clockValue = match.result && !match.continuing ? Math.floor(match.result.elapsed / 1000) : timed ? remaining() : practiceTime();
  return `${pageBar(m.name,`${canEndPractice ? '<button class="quiet" data-action="end-practice">연습 종료</button> ' : ''}
    <button class="quiet" data-view="lobby">아레나</button>`)}
    <div class="match-head"><div><p class="eyebrow">${m.label} &nbsp;/&nbsp; ${playNames[match.options.play]}</p><h1>${e(p.title)}</h1>
      <div class="metadata"><span>${e(p.family)}</span>${badge(p.difficulty,true)}<button class="quiet seed" data-action="copy-seed" title="시드 복사">SEED ${p.seed}</button></div></div>
      <div class="timer-block"><span>${clockTitle}</span><strong id="clock">${timer(clockValue)}</strong></div></div>
    ${mode === 'counter' ? `<nav class="round-tabs" aria-label="문제 노트">${match.deck.map((_,i) =>
      `<button class="quiet" data-problem="${i}" aria-pressed="${i === index}"${i > currentIndex ? ' disabled' : ''}>${i + 1}번${i < player.solved ? ' ✓' : ''}</button>`).join('')}</nav>` : ''}
    <div class="match-grid${useNotebook ? '' : ' match-grid-single'}">
    <section class="panel program"><header><h2>${functionTask ? '합성 명세' : '프로그램과 명세'}</h2><span>읽기 전용</span></header>
      <div class="program-pane" data-pane-scroll="${match.options.id}-program-${index}" tabindex="0" role="region" aria-label="프로그램과 명세 내용">
      ${match.result ? resultPanel() : ''}
      <pre data-pane-scroll="${match.options.id}-code-${index}"><code>${code.split('\n').map((line,index) => `<span class="code-line"><span aria-hidden="true" class="line-no">${index + 1}</span>${programLine(line,candidate,functionTask)}</span>`).join('')}</code></pre>
    ${sessionSaveFailed ? '<p class="error" role="alert">이 브라우저에 히스토리를 저장하지 못했습니다.</p>' : ''}
    ${match.options.play === 'bot' && match.result && player.completed && !match.result.winners.includes(player.seat) ? '<p class="solved-practice" role="status">이어 풀기 완료 · 풀이 기록에 저장했습니다.</p>' : ''}
    ${mode === 'counter' && player.awaitingNext ? `<div class="next-problem"><span>문제 해결</span><button class="primary" data-action="next-problem"${nextProblemPending ? ' disabled' : ''}>다음 문제</button>
      ${launchError ? `<p class="error" role="alert">${e(launchError)}</p>` : ''}</div>` : ''}
    ${hasCandidate ? `<section class="panel candidate"><header><h2>${mode === 'reverse' ? '합성기의 현재 후보' : mode === 'repair' ? '초기 후보' : '공개된 후보'}</h2>
      ${player.reverse ? `<span>${player.reverse.remaining}개 후보 · 반례 ${player.reverse.used}개</span>` : ''}</header>
      ${exprBlock(candidate)}
      ${player.reverse?.examples?.length ? `<details class="grammar"><summary>남은 후보 예시</summary>${player.reverse.examples.map(example => exprBlock(example)).join('')}</details>` : ''}
      ${mode === 'reverse' ? `<details class="grammar"><summary>합성 문법</summary><p>${functionTask ? 'x, 0, ±1, -x, x ± 1, x × x와 x를 0과 비교하는 조건식' : '공개된 변수·상수·명세 조각, 산술·비교, 논리 결합. 최대 240개 후보를 평가합니다.'}</p></details>` : ''}</section>` : ''}
    <section class="panel history"><header><h2>매치 기록</h2><span>${match.history.length}개 이벤트</span></header><ol>
      ${match.history.map(item => `<li><time>${timer(Math.floor(item.at / 1000))}</time><div><strong>${item.seat !== undefined ? `${e(match.seats[item.seat]?.name)} · ` : ''}${e(item.label)}</strong>${useNotebook && item.seat !== undefined && item.seat !== player.seat && !showOtherAnswers ? '' :
        `${item.candidate !== undefined ? `<code>${e(item.candidate)}</code>` : ''}${item.evidence && !useNotebook ? evidenceBlock(item.evidence) : ''}`}</div></li>`).join('')}
    </ol></section>
    <section class="panel seats"><header><h2>플레이어</h2></header>
      ${match.seats.map(seat => {
        const status = seat.pending ? '판정 중' : match.result ? seat.completed ? '완료' : seat.bot ? '종료' : '이어 푸는 중' : !match.allowed(seat.seat) ? '대기' :
          seat.bot && match.bot.steps >= bots[match.options.level].attempts ? '탐색 종료' : seat.bot ? '탐색 중' : '플레이 중';
        return `<button data-seat="${seat.seat}"${seat.bot ? ' disabled' : ''} class="seat${activeSeat === seat.seat ? ' active' : ''}"${!seat.bot ? ` aria-pressed="${activeSeat === seat.seat}"` : ''}>
          <span class="avatar">${seat.bot ? 'B' : e(seat.name.slice(0,1).toUpperCase())}</span><span><strong>${e(seat.name)}</strong><small>${mode === 'counter' ? `${seat.solved}${match.options.count === 'unlimited' ? '' : '/' + match.deck.length} 문제 해결` : `${seat.attempts}회 검증 · ${seat.attacks}개 반례`}</small></span><em>${status}</em></button>`;
      }).join('')}</section>
    </div></section>
    ${useNotebook ? notebook(player,p,candidate,index,action) : ''}
    </div>
    ${matchTerminal(player,p,action,!useNotebook)}`;
}

function ranking() {
  const entries = leaderboard(data,rankPlay,rankMode || undefined);
  return `${pageBar('랭킹')}<section class="plain-head"><p class="eyebrow">LEADERBOARD</p><h1>아레나 랭킹</h1><p>이 브라우저에 저장된 플레이어 기록입니다.</p></section>
    <section class="panel scores"><header><h2>트로피 순위</h2><label class="inline"><span>모드</span><select id="rank-mode">${opt('','전체 게임',rankMode)}${modeKeys.map(key => opt(key,modes[key].name,rankMode)).join('')}</select></label></header>
    <div class="tabs">${['bot','local'].map(play => `<button class="${rankPlay === play ? 'active' : ''}" data-rank-play="${play}">${playNames[play]}</button>`).join('')}</div>
    <div class="table-scroll"><table><thead><tr><th>순위</th><th>플레이어</th><th>티어</th><th>트로피</th><th>승–패–무</th><th>승률</th><th>연승</th><th>해결</th></tr></thead><tbody>
    ${entries.map((p,i) => `<tr><td>${i + 1}</td><td><strong>${e(p.name)}</strong></td><td>${badge(tierFor(p.trophies)[0],true)}</td><td>${p.trophies}</td>
      <td>${p.win}–${p.loss}–${p.draw}</td><td>${Math.round(100 * p.win / (p.win + p.loss + p.draw))}%</td><td>${p.streak} (최고 ${p.best})</td><td>${p.solved}</td></tr>`).join('')}
    </tbody></table>${entries.length ? '' : '<p class="empty">완료된 매치가 여기에 표시됩니다.</p>'}</div></section>
    <section class="panel tier-panel"><header><h2>티어 기준</h2></header><ul>${tiers.map(([name,points]) => `<li>${badge(name,true)}<strong>${points.toLocaleString('ko-KR')}</strong></li>`).join('')}</ul></section>`;
}

function profile() {
  const games = data.records.filter(record => record.players.some(player => player.name === data.name));
  const stats = aggregate();
  const gamesWon = stats.reduce((n,row) => n + row.win,0);
  const gamesLost = stats.reduce((n,row) => n + row.loss,0);
  const draws = stats.reduce((n,row) => n + row.draw,0);
  const rate = gamesWon + gamesLost + draws ? Math.round(100 * gamesWon / (gamesWon + gamesLost + draws)) : 0;
  return `${pageBar('프로필 및 기록')}<section class="plain-head"><p class="eyebrow">PLAYER PROFILE</p><h1>${e(data.name)}</h1><p>이 브라우저의 프로필과 매치 기록</p></section>
    <section class="panel profile"><header><h2>플레이어 정보</h2>${badge(tierFor(totalTrophies())[0])}</header><div class="profile-body">
    <form id="profile-form"><label>플레이어 이름<input name="name" value="${e(data.name)}" maxlength="24" required></label><button class="primary">저장</button></form>${profileNotice ? `<p role="status">${e(profileNotice)}</p>` : ''}
    <div class="stats">${[['트로피',totalTrophies()],['경쟁 전적',`${gamesWon}–${gamesLost}–${draws}`],['경쟁 승률',rate + '%'],['최고 연승',Math.max(0,...stats.map(row => row.best))]].map(([label,v]) => `<div><span>${label}</span><strong>${v}</strong></div>`).join('')}</div></div></section>
    <section class="panel history"><header><h2>문제 해결 기록</h2><button class="quiet" data-action="export">JSON 내보내기</button></header>
    ${games.length ? `<ol>${games.map(record => {
      const row = record.players.find(person => person.name === data.name);
      return `<li><time>${new Date(record.timestamp).toLocaleDateString('ko-KR')}</time><div><strong>${e(record.title)} · ${modes[record.mode].name}</strong><small>${playNames[record.play]} · ${({win:'승리',loss:'패배',draw:'무승부'})[row.outcome]} · ${timer(Math.floor(record.elapsed/1000))}</small><code>SEED ${record.seed} · ${row.attempts}회 검증 · ${row.attacks}개 반례${row.problemsSolved !== undefined ? ` · ${row.problemsSolved}${record.count === 'unlimited' ? '' : '/' + (record.count ?? 5)} 해결` : ''}</code>${row.solved ? `<small>문제 해결 완료 · ${timer(Math.floor(row.solveElapsed / 1000))}</small>` : ''}</div></li>`;
    }).join('')}</ol>` : '<p class="empty">게임을 완료하면 풀이 기록이 표시됩니다.</p>'}</section>`;
}

function guide() {
  return `${pageBar('플레이 가이드')}<section class="plain-head"><p class="eyebrow">FIELD GUIDE</p><h1>플레이 가이드</h1><p>프로그램 검증의 세 조건으로 겨루는 방법</p></section>
    <section class="panel guide"><header><h2>게임별 규칙</h2></header><div class="tabs">${modeKeys.map(key => `<button data-help="${key}" class="${key === helpMode ? 'active' : ''}">${modes[key].name}</button>`).join('')}</div>
    <div class="guide-body"><h3>${modes[helpMode].label}</h3><p>${modes[helpMode].how}</p>
    ${helpMode === 'break' ? '<p>기본 작성 60초, 반례 탐색 30초, 최대 5라운드입니다. 고급 설정에서 변경할 수 있습니다.</p>' : ''}
    ${helpMode === 'reverse' ? '<p>채택된 반례는 누적됩니다. 같은 시각에 증명되면 채택된 반례가 적은 쪽이 이깁니다.</p>' : ''}</div></section>
    <section class="panel guide"><header><h2>검증 조건과 식 문법</h2></header><div class="guide-body">
    <dl class="definitions"><div><dt>Initialization <code>Init ⟹ I</code></dt><dd>초기 상태에서 후보 불변식이 성립합니다.</dd></div>
    <div><dt>Preservation <code>{ I ∧ Guard } Body { I }</code></dt><dd>불변식과 반복 조건을 만족하면 한 번 실행한 후에도 불변식이 성립합니다.</dd></div>
    <div><dt>Sufficiency <code>I ∧ ¬Guard ⟹ Post</code></dt><dd>불변식이 성립하고 루프가 끝나는 상태에서 사후조건이 성립합니다.</dd></div></dl>
    <p>반례는 위 함의를 거짓으로 만드는 상태입니다. 특히 유지·충분성 반례는 초기 상태에서 도달할 필요가 없습니다. 반례가 검증 조건을 깨더라도 실행 중 프로그램 버그가 있다는 결론은 따로 확인해야 합니다.</p>
    <p>정수, 공개 변수, <code>+ - *</code>, <code>== != &lt; &lt;= &gt; &gt;=</code>, <code>! &amp;&amp; || ==&gt;</code>, 괄호, <code>if ... then ... else ...</code>를 지원합니다. 배열은 읽기 전용이며 범위 밖 읽기는 0입니다. 대입은 동시에 진행됩니다.</p>
    <p>이 언어는 Dafny 스타일의 정수 루프 DSL입니다. 세 조건은 부분 정확성을 판정합니다. 종료성, 배열 범위 안전성, 전체 Dafny 구문은 검증 대상에서 제외됩니다.</p>
    </div></section>`;
}

function sessionEntry(entry, problem, key) {
  const {response = {},candidate,input,action} = entry;
  const outcome = ({verified:'만족',refuted:'불만족',hit:'반례 인정',miss:'반례 아님',unknown:'확인 불가',error:'입력 오류'})[response.status] ?? '판정 전 종료';
  const kind = input?.kind ?? response.kind ?? 'Specification';
  return `<details class="history-attempt" data-disclosure="${key}">
    <summary>${timer(Math.floor(Math.max(0,entry.elapsed) / 1000))} · ${e(action === 'proof' ? candidate || '빈 후보' : condition(kind))} · ${outcome}</summary>
    ${action === 'proof' ? `<pre class="session-code"><code>${highlight(programText(problem).replace('invariant □',() => 'invariant ' + (candidate || '□')))}</code></pre>${conditionCards(problem,candidate,{key,checks:response.checks})}` : `
      <p>당시 후보 <code>${e(candidate)}</code></p>
      ${conditionFormula(problem,candidate,kind,kind === 'Specification' ? {Specification:problem.spec} : conditionText(problem,candidate))}
      ${response.status === 'hit' && response.state ? evidenceDisclosure(response,problem,candidate,`${key}-hit`) :
        `<p>제출한 값 <code>${e(stateText(response.state ?? input?.state))}</code></p>`}
      ${response.removed !== undefined ? `<p>${response.removed}개 제거 · ${response.remaining}개 남음 · 다음 후보 <code>${e(response.candidate)}</code></p>` : ''}
    `}
    ${response.reason ? `<p>${e(response.reason)}</p>` : ''}
  </details>`;
}

function historyPage() {
  const sessions = data.sessions ?? [];
  if (selectedSession) {
    const session = sessions.find(item => item.id === selectedSession);
    if (session) {
      return `${pageBar('세션 상세', '<button class="quiet" data-action="history-list">목록으로</button>')}
        <div class="plain-head"><h1>${e(modes[session.mode]?.name)}</h1>
          <p>${e(playNames[session.play])} · ${e(session.outcome)} · ${timer(Math.floor(session.duration / 1000))} · ${e(session.reason)}</p></div>
        ${session.deck.map((problem,index) => {
          const entries = session.entries.map((entry,position) => ({entry,position})).filter(({entry}) => entry.index === index);
          if (!entries.length && index > 0) return '';
          const candidate = session.mode === 'counter' ? problem.initial : session.initialReverse?.[0]?.candidate ?? '';
          return `<section class="panel session-problem"><header><h2>${index + 1}번 · ${e(problem.title)}</h2></header>
            <pre class="session-code"><code>${highlight(programText(problem).replace('invariant □',() => candidate ? 'invariant ' + candidate : 'invariant □'))}</code></pre>
            ${session.players.map((player,seat) => {
              const own = entries.filter(({entry}) => entry.seat === seat);
              const initial = session.initialReverse?.[seat];
              const final = player.final;
              return `<div class="session-player"><h3>${e(player.name)}</h3>
                ${initial ? `<details class="history-attempt"><summary>초기 후보 <code>${e(initial.candidate)}</code></summary>
                  ${conditionCards(problem,initial.candidate,{key:`${session.id}-start-${seat}`,checks:initial.checks})}</details>` : ''}
                ${own.map(({entry,position}) => sessionEntry(entry,problem,`${session.id}-${position}`)).join('') || '<p class="empty">제출 기록이 없습니다.</p>'}
                ${final ? `<details class="history-attempt"><summary>최종 불변식 <code>${e(final)}</code></summary>
                  ${conditionCards(problem,final,{key:`${session.id}-final-${seat}`,checks:conditions.map(kind => ({kind,status:'verified'}))})}</details>` : ''}
              </div>`;
            }).join('')}</section>`;
        }).join('')}`;
    }
  }
  return `${pageBar('히스토리')}<div class="plain-head"><h1>플레이 히스토리</h1></div>
    <section class="panel"><div class="table-scroll"><table><thead><tr><th>날짜</th><th>아레나</th><th>플레이 방식</th><th>결과</th><th>소요 시간</th><th>상세</th></tr></thead><tbody>
    ${sessions.map(session => `<tr><td>${new Date(session.date).toLocaleString('ko-KR')}</td><td>${e(modes[session.mode]?.name)}</td>
      <td>${e(playNames[session.play])}${session.play === 'bot' ? ` · ${e(playLevels[session.level])}` : ''}${session.limit ? ` · ${session.limit / 60}분` : ''}</td>
      <td>${e(session.outcome)}${session.mode === 'counter' ? ` · ${session.players[0].solved}${session.count === 'unlimited' ? '문제' : '/' + e(session.count)} 해결` : ''}${session.play === 'timed' ? `<small class="session-reason">${e(session.reason)}</small>` : ''}</td>
      <td>${timer(Math.floor(session.duration / 1000))}</td>
      <td><button class="quiet" data-session="${e(session.id)}" aria-label="${e(session.title)} 기록 보기">기록 보기</button></td></tr>`).join('')}
    </tbody></table></div>${sessions.length ? '' : '<p class="empty">저장된 세션이 없습니다.</p>'}</section>`;
}

function readPaneState(container) {
  return {
    open:new Set([...container.querySelectorAll('details[open][data-disclosure]')].map(item => item.dataset.disclosure)),
    scroll:new Map([...container.querySelectorAll('[data-pane-scroll]')].map(item => [item.dataset.paneScroll,[item.scrollLeft,item.scrollTop]])),
  };
}

function restorePaneState(container,state) {
  for (const details of container.querySelectorAll('details[data-disclosure]')) {
    if (state.open.has(details.dataset.disclosure)) details.open = true;
  }
  for (const item of container.querySelectorAll('[data-pane-scroll]')) {
    const position = state.scroll.get(item.dataset.paneScroll);
    if (position) item.scrollTo(...position);
  }
}

function render() {
  const before = document.activeElement;
  const focus = before?.id ? {id:before.id,start:before.selectionStart,end:before.selectionEnd,scroll:before.scrollTop} : null;
  const paneState = readPaneState(root);
  const content = ({lobby,match:matchPage,ranking,profile,guide,history:historyPage})[view]();
  root.innerHTML = `<div class="shell${sidebarCollapsed ? ' sidebar-collapsed' : ''}${view === 'match' && match ? ' is-match' : ''}">${sidebar()}<main id="main" class="main"><div class="frame">${content}</div></main></div>`;
  restorePaneState(root,paneState);
  if (focus) {
    const replacement = document.getElementById(focus.id);
    replacement?.focus({preventScroll:true});
    if (focus.start !== null && focus.start !== undefined) replacement?.setSelectionRange(focus.start,focus.end);
    if (replacement) replacement.scrollTop = focus.scroll;
    syncEditor();
  }
}

function go(page) {
  if (view === 'match' && page !== 'match') stopSession();
  if (page === 'history') selectedSession = undefined;
  view = page;
  render();
  window.scrollTo({top:0,behavior:'instant'});
}

function syncEditor() {
  const editor = document.querySelector('#editor');
  const color = document.querySelector('#editor-color');
  if (!editor || !color) return;
  color.innerHTML = highlight(editor.value) + '\n';
  color.scrollTop = editor.scrollTop;
  color.scrollLeft = editor.scrollLeft;
}

function syncNotebook(player) {
  if (!['proof','repair'].includes(match.mode)) return;
  const line = document.querySelector('#live-invariant');
  if (line) line.innerHTML = highlight(player.draft.trim() || '□');
  const section = document.querySelector('.notebook');
  if (!section) return;
  const updated = document.createElement('template');
  updated.innerHTML = notebook(player,match.problem,player.draft,0,'proof');
  const state = readPaneState(section);
  const replacement = updated.content.firstElementChild;
  section.replaceWith(replacement);
  restorePaneState(replacement,state);
}

async function start(useFreshSeed = false) {
  if (launching || !engineReady) return;
  const seedText = useFreshSeed ? '' : String(prefs.seed).trim();
  if (seedText && (!/^\d{1,10}$/.test(seedText) || Number(seedText) > 4294967295)) {
    launchError = '시드는 0부터 4294967295 사이 정수로 입력하세요.';
    go('lobby');
    return;
  }
  const options = {...prefs,id:crypto.randomUUID(),date:Date.now(),manualNext:true,
    seed:seedText ? Number(seedText) : crypto.getRandomValues(new Uint32Array(1))[0],
    timing:{...timings,race:prefs.play === 'timed' ? Number(prefs.minutes) * 60 : Infinity},
    players:[{name:data.name}],levelIndex:levels.indexOf(prefs.level)};
  if (prefs.play === 'bot') options.players.push({name:`봇 · ${playLevels[options.level]}`,bot:true});
  launching = true;
  launchError = '';
  stopSession();
  go('lobby');
  try {
    const setup = await call('setup',options);
    const reverse = options.mode === 'reverse' ? await Promise.all(options.players.map((_,seat) => call('initializeReverse',seat))) : [];
    match = new Match(options,setup,reverse);
    activeSeat = 0;
    finishRecord = undefined;
    sessionSaveFailed = false;
    go('match');
  } catch (error) {
    launchError = error.message;
  } finally {
    launching = false;
    if (view === 'lobby') render();
  }
}

function stopSession() {
  if (!match) return;
  checkpoint(data,match);
  match = undefined;
  nextProblemPending = false;
  cancelEngine();
}

async function nextProblem() {
  const current = match;
  const player = current?.seats[activeSeat];
  if (!player?.awaitingNext || nextProblemPending || current.result && !current.continuing) return;
  nextProblemPending = true;
  launchError = '';
  render();
  try {
    const problem = player.solved === current.deck.length ? await call('counterProblem',player.solved) : undefined;
    if (match !== current) return;
    if (current.tick() || current.result && !current.continuing) { updateMatch(); return; }
    if (problem) current.deck.push(problem);
    player.awaitingNext = false;
    player.viewed = undefined;
    updateMatch();
  } catch (error) {
    if (match === current) launchError = error.message;
  } finally {
    if (match === current) {
      nextProblemPending = false;
      if (view === 'match') render();
    }
  }
}

function updateMatch() {
  const newResult = Boolean(match.result && !finishRecord);
  if (match.result) {
    if (!finishRecord) {
      finishRecord = recordMatch(match,data);
      if (!match.continuing) cancelEngine();
    }
    else finishRecord.saved = updateMatchRecord(match,data,finishRecord.record);
  }
  sessionSaveFailed = !checkpoint(data,match);
  if (view === 'match') {
    render();
    if (newResult) root.querySelector('.program-pane')?.scrollTo(0,0);
  }
}

function selectTurn() {
  if (match.options.play === 'local' && match.phase.active !== undefined) activeSeat = match.phase.active;
}

async function humanSubmit() {
  if (!match) return;
  const current = match;
  const seat = current.seats[activeSeat];
  const action = current.action(activeSeat);
  const problem = current.problemFor(activeSeat);
  const index = Math.min(seat.solved,current.deck.length - 1);
  if (!action || seat.bot || (seat.viewed ?? index) !== index) return;
  if (action !== 'proof' && current.mode !== 'break' && problem.synthesis !== 'function' && !seat.activeCondition) return;
  const currentToken = current.token;
  const request = current.begin(activeSeat,action,'human');
  if (!request) {
    if (currentToken !== current.token || current.result) { selectTurn(); updateMatch(); }
    return;
  }
  const input = {kind:current.problem.synthesis === 'function' ? 'Specification' : seat.kind,state:{...seat.values}};
  if (action !== 'proof') request.input = input;
  current.logSubmission(request,action === 'proof' ? request.candidate :
    action === 'reverse' ? seat.reverse.candidate : problem.initial);
  sessionSaveFailed = !checkpoint(data,current);
  render();
  let response;
  try {
    if (action === 'proof') response = await call('verify',request.candidate,current.mode === 'break' ? [] : (seat.notes[0] ?? []).map(({kind,state}) => ({kind,state})));
    else if (action === 'reverse') response = await call('reverseStep',request.seat,input);
    else response = await call('attack',{text:current.mode === 'counter' ? problem.initial : current.current,input,index:request.index});
  } catch (error) {
    response = {status:'error',reason:error.message};
  }
  if (current !== match) return;
  const token = current.token;
  current.accept(request,response);
  if (token !== current.token) selectTurn();
  updateMatch();
  if (current.mode === 'counter' && current.options.play === 'timed' && seat.awaitingNext && !current.result) void nextProblem();
}

async function botStep() {
  const current = match;
  const {bot,phase,options} = current;
  const seat = current.seats.find(player => player.bot);
  if (!seat || bot.busy || current.result || !current.allowed(seat.seat)) return;
  const budget = bots[options.level];
  const now = performance.now();
  if (now < bot.next || bot.steps >= budget.attempts || now - (current.mode === 'counter' ? seat.problemStarted : phase.started) >= budget.seconds * 1000) return;
  const action = current.action(seat.seat);
  const request = current.begin(seat.seat,action,'bot');
  if (!request) return;
  bot.busy = true;
  bot.steps += 1;
  bot.next = now + budget.interval;
  updateMatch();
  const config = {seat:seat.seat,level:options.level,offset:bot.offset++,scope:current.token,opening:seat.evidence,mode:current.mode};
  let response;
  try {
    if (action === 'proof') response = await call('botProof',config);
    else if (action === 'reverse') response = await call('botReverse',config);
    else response = await call('botAttack',{...config,
      text:current.mode === 'counter' ? current.problemFor(seat.seat).initial : current.current,
      kind:phase.type === 'opening' ? current.problem.kind : undefined,index:request.index});
  } catch (error) {
    response = {status:'error',reason:error.message};
  }
  bot.busy = false;
  if (match !== current) return;
  const token = current.token;
  current.accept(request,response);
  if (token !== current.token) selectTurn();
  updateMatch();
}

root.addEventListener('click',event => {
  const target = event.target.closest('button');
  if (!target) return;
  const {view:page,mode,seat,action,rankPlay:rankingPlay,help,condition:kind,problem} = target.dataset;
  if (action === 'toggle-sidebar') {
    sidebarCollapsed = !sidebarCollapsed;
    try { localStorage.setItem(sidebarKey,String(sidebarCollapsed)); } catch {}
    render();
  }
  else if (page) go(page);
  else if (target.dataset.session) { selectedSession = target.dataset.session; render(); window.scrollTo(0,0); }
  else if (action === 'history-list') { selectedSession = undefined; render(); }
  else if (action === 'next-problem') void nextProblem();
  else if (action === 'end-practice') {
    match.markComplete({seat:0,at:match.clock()},0);
    match.finish([0],'연습을 마쳤습니다.');
    updateMatch();
  }
  else if (mode) { prefs.mode = mode; launchError = ''; render(); }
  else if (seat !== undefined) { activeSeat = Number(seat); render(); }
  else if (kind) {
    const player = match.seats[activeSeat];
    player.activeCondition = kind;
    player.kind = kind;
    render();
    root.querySelector('.match-terminal input')?.focus({preventScroll:true});
  }
  else if (problem !== undefined) { match.seats[activeSeat].viewed = Number(problem); render(); }
  else if (rankingPlay) { rankPlay = rankingPlay; render(); }
  else if (help) { helpMode = help; render(); }
  else if (action === 'start') void start();
  else if (action === 'rematch') { Object.assign(prefs,match.options,match.options.timing); void start(true); }
  else if (action === 'submit') void humanSubmit();
  else if (action === 'copy-seed') {
    navigator.clipboard?.writeText(String(match.deck[match.seats[activeSeat].viewed ?? Math.min(match.seats[activeSeat].solved,match.deck.length - 1)].seed)).then(() => { target.textContent = '시드 복사됨'; }).catch(() => {});
  } else if (action === 'export') {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data.records,null,2)],{type:'application/json'}));
    const link = Object.assign(document.createElement('a'),{href:url,download:'invariant-arena-records.json'});
    link.click();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  }
});
root.addEventListener('input',({target}) => {
  if (target.dataset.pref && target.tagName !== 'SELECT') prefs[target.dataset.pref] = target.value;
  const seat = match?.seats[activeSeat];
  if (!seat) return;
  if (target.id === 'editor') { seat.draft = target.value; syncEditor(); syncNotebook(seat); }
  if (target.dataset.var) seat.values[target.dataset.var] = target.value;
});
root.addEventListener('change',({target}) => {
  if (target.dataset.pref && target.tagName === 'SELECT') {
    prefs.advanced = Boolean(root.querySelector('.setup details')?.open);
    prefs[target.dataset.pref] = target.value;
    if (prefs.play === 'bot' && prefs.count === 'unlimited') prefs.count = '5';
    launchError = '';
    render();
  } else if (target.id === 'rank-mode') { rankMode = target.value; render(); }
  else if (target.id === 'condition') { match.seats[activeSeat].kind = target.value; render(); }
});
root.addEventListener('scroll',({target}) => { if (target.id === 'editor') syncEditor(); },true);
root.addEventListener('keydown',event => {
  if (view !== 'match' || event.key !== 'Enter' || event.isComposing) return;
  const terminalField = event.target.matches('#editor, .match-terminal input[data-var]');
  if (event.ctrlKey || event.metaKey || terminalField && !event.shiftKey) {
    event.preventDefault();
    void humanSubmit();
  }
});
root.addEventListener('submit',event => {
  if (event.target.id !== 'profile-form') return;
  event.preventDefault();
  const name = new FormData(event.target).get('name').trim().slice(0,24);
  if (!name) return;
  if (match && (!match.result || match.continuing)) { profileNotice = '진행 중인 매치가 끝나면 이름을 변경할 수 있습니다.'; render(); return; }
  const previous = data.name;
  const exists = data.records.some(record => record.players.some(person => person.name === name && person.name !== previous));
  if (exists) { profileNotice = '이 이름은 다른 로컬 플레이어가 사용 중입니다.'; render(); return; }
  data.name = name;
  for (const record of data.records) {
    for (const player of record.players) if (player.name === previous) player.name = name;
    record.winners = record.winners.map(winner => winner === previous ? name : winner);
  }
  prefs.name = name;
  profileNotice = saveRecords(data) ? '프로필이 저장되었습니다.' : '브라우저에 저장할 수 없습니다.';
  render();
});

setInterval(() => {
  if (!match || (match.result && !match.continuing)) return;
  if (match.tick()) { selectTurn(); updateMatch(); }
  const clock = document.querySelector('#clock');
  if (clock) {
    const countdown = !match.result && Number.isFinite(match.phase.end);
    const seconds = countdown ? remaining() : practiceTime();
    clock.textContent = timer(seconds);
    clock.classList.toggle('urgent',countdown && seconds <= 10);
  }
  void botStep();
},200);

window.addEventListener('pagehide',() => { if (match) checkpoint(data,match); });

render();
enableEngine().then(() => { engineReady = true; render(); }).catch(error => { engineError = error.message; render(); });
