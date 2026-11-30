export const conditions = ['Initialization','Preservation','Sufficiency'];
export const families = ['Counter','Accumulator','Conservation','Multiple Variables','Array Traversal','Linear Search'];
export function random(seed) {
  let state = seed >>> 0;
  return (low, high) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return low + Math.floor(state / 4294967296 * (high - low + 1));
  };
}

export function generate(seed, family = 'random', failure = 'random') {
  const pick = random(seed);
  const selected = family === 'random' ? families[pick(0,families.length - 1)] : family;
  const variant = pick(0,1);
  const start = pick(-2, 3), count = pick(3, 8), step = pick(1,3);
  const end = start + count * step, base = pick(-3,5), rate = pick(1,3);
  const hideRelation = pick(0,1) === 1;
  const extras = {arrays:{}, seed, family:selected};
  let task;
  switch (selected) {
    case 'Counter':
      task = variant ? {
        title:'역방향 카운트', difficulty:'Bronze', vars:['i'], init:`i == ${end}`, guard:`i > ${start}`,
        update:{i:`if i - ${step} < ${start} then ${start} else i - ${step}`},
        post:`i == ${start}`, bounds:`i >= ${start}`, target:`i >= ${start}`,
        initBad:`i < ${end}`, preserveBad:`i >= ${end}`,
      } : {
        title:'상한선 도달', difficulty:'Bronze', vars:['i'], init:`i == ${start}`, guard:`i < ${end}`,
        update:{i:`if i + ${step} > ${end} then ${end} else i + ${step}`},
        post:`i == ${end}`, bounds:`i <= ${end}`, target:`i <= ${end}`,
        initBad:`i > ${start}`, preserveBad:`i <= ${start}`,
      };
      break;
    case 'Accumulator': {
      const guard = variant ? `i > ${start}` : `i < ${end}`;
      const expression = variant ? `(${end} - i)` : `(i - ${start})`;
      const relation = `s == ${base} + ${rate} * ${expression}`;
      const bounds = variant ? `i >= ${start}` : `i <= ${end}`;
      task = {
        title:variant ? '역방향 누적' : '선형 누적', difficulty:'Silver', vars:['i','s'],
        init:`i == ${variant ? end : start} && s == ${base}`, guard,
        update:{i:`i ${variant ? '-' : '+'} 1`,s:`s + ${rate}`},
        post:`i == ${variant ? start : end} && ${hideRelation ? `s == ${base + rate * (end - start)}` : relation}`, bounds, target:`${bounds} && ${relation}`,
        initBad:`s != ${base}`, preserveBad:`s == ${base}`,
      };
      break;
    }
    case 'Conservation': {
      const transfer = variant ? Math.min(step, count) : 1;
      const relation = `x + y == ${end + base}`;
      task = {
        title:variant ? '묶음 이동' : '자원 교환', difficulty:'Silver', vars:['x','y'],
        init:`x == ${end} && y == ${base}`, guard:`x >= ${start + transfer}`,
        update:{x:`x - ${transfer}`,y:`y + ${transfer}`},
        post:hideRelation ? relation : `x >= ${start} && ${relation}`, bounds:`x >= ${start}`, target:`x >= ${start} && ${relation}`,
        initBad:`y != ${base}`, preserveBad:`y == ${base}`,
      };
      break;
    }
    case 'Multiple Variables': {
      const delta = variant ? `j - ${rate}` : `j + ${rate}`;
      const relation = `j == ${base} ${variant ? '-' : '+'} ${rate} * (i - ${start})`;
      const bounds = `i <= ${end}`;
      task = {
        title:variant ? '엇갈리는 카운터' : '연동 카운터', difficulty:'Silver', vars:['i','j'],
        init:`i == ${start} && j == ${base}`, guard:`i < ${end}`,update:{i:'i + 1',j:delta},
        post:`i == ${end} && ${hideRelation ? `j == ${base + (variant ? -rate : rate) * (end - start)}` : relation}`, bounds,target:`${bounds} && ${relation}`,
        initBad:`j != ${base}`, preserveBad:`j == ${base}`,
      };
      break;
    }
    case 'Array Traversal': {
      const values = Array.from({length:3}, () => pick(-3,6));
      const terms = values.map((value,i) => `(if i > ${i} then a[${i}] else 0)`);
      const relation = `s == ${base} + ${terms.join(variant ? ' - ' : ' + ').replace(/^/, variant ? '0 - ' : '')}`;
      task = {
        title:variant ? '배열 차감' : '배열 누적', difficulty:'Gold', vars:['i','s'], arrays:{a:values},
        init:`i == 0 && s == ${base}`,guard:'i < 3',update:{i:'i + 1',s:`s ${variant ? '-' : '+'} a[i]`},
        post:`i == 3 && ${relation}`, bounds:'i >= 0 && i <= 3',target:`i >= 0 && i <= 3 && ${relation}`,
        initBad:`s != ${base}`,preserveBad:`s == ${base} && i == 0`,
      };
      break;
    }
    case 'Linear Search': {
      const values = Array.from({length:3}, () => pick(-2,5));
      const key = variant ? values[pick(0,2)] : 6;
      const found = values.map((v,i) => `(i > ${i} && a[${i}] == ${key})`).join(' || ');
      const relation = `(hit == 1) == (${found})`;
      task = {
        title:variant ? '배열에서 값 찾기' : '부재 확인',difficulty:'Gold',vars:['i','hit'],arrays:{a:values},
        init:'i == 0 && hit == 0',guard:'i < 3',update:{i:'i + 1',hit:`if hit == 1 || a[i] == ${key} then 1 else 0`},
        post:`i == 3 && ${relation}`, bounds:'i >= 0 && i <= 3',target:`i >= 0 && i <= 3 && ${relation}`,
        initBad:'hit == 1',preserveBad:'i == 0',
      };
      break;
    }
    default: throw Error('지원하지 않는 문제 유형입니다.');
  }
  const kind = failure === 'random' ? conditions[pick(0,2)] : failure;
  const initial = {Initialization:task.initBad,Preservation:task.preserveBad,Sufficiency:'true'}[kind];
  const {target,bounds,initBad,preserveBad,...publicTask} = task;
  return {problem:{...extras,...publicTask,initial,kind}, target};
}

export function programText(p) {
  const arrays = Object.entries(p.arrays).map(([name, values]) => `const ${name} = [${values.join(', ')}]\n`).join('');
  return `${arrays}state ${p.vars.join(', ')}: int\ninit   ${p.init}\n\nwhile ${p.guard}\n  invariant □\n{\n  ${Object.keys(p.update).join(', ')} := ${Object.values(p.update).join(', ')}\n}\n\nensures ${p.post}`;
}
