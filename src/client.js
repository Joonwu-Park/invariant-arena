let worker;
let serial = 0;
const pending = new Map();
function reset(reason) {
  worker?.terminate();
  worker = undefined;
  for (const {reject,timer} of pending.values()) {
    clearTimeout(timer);
    reject(Error(reason));
  }
  pending.clear();
}
export const cancelEngine = () => reset('세션이 종료되었습니다.');

export function call(action,...args) {
  if (!worker) {
    worker = new Worker(new URL('solver.js',document.baseURI));
    worker.onmessage = ({data:{id,result,error}}) => {
      const task = pending.get(id);
      if (!task) return;
      clearTimeout(task.timer);
      pending.delete(id);
      error ? task.reject(Error(error)) : task.resolve(result);
    };
    worker.onerror = event => reset(event.message && event.message !== 'Uncaught [object Event]' ? event.message : 'Z3 워커를 실행할 수 없습니다. 사이트를 새로고침해 주세요.');
  }
  return new Promise((resolve,reject) => {
    const id = ++serial;
    const timer = setTimeout(() => reset('검증 엔진의 응답 시간이 초과되었습니다. 새 매치를 시작해 주세요.'),30000);
    pending.set(id,{resolve,reject,timer});
    worker.postMessage({id,action,args});
  });
}

export async function enableEngine() {
  if (typeof SharedArrayBuffer !== 'undefined' && crossOriginIsolated) return;
  if (!navigator.serviceWorker || window.top !== window) {
    throw Error('Z3를 실행할 수 있도록 사이트를 새 탭에서 열어 주세요.');
  }
  const key = 'invariant-arena-isolation';
  if (!sessionStorage.getItem(key)) {
    const registration = await navigator.serviceWorker.register('./isolation.js');
    await navigator.serviceWorker.ready;
    sessionStorage.setItem(key,'1');
    if (!navigator.serviceWorker.controller) {
      await Promise.race([new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true})),
        new Promise(resolve => setTimeout(resolve,3000))]);
    }
    if (registration.active) location.reload();
    await new Promise(() => {});
  }
  throw Error('이 브라우저에서는 격리된 Z3 실행 환경을 열 수 없습니다. 최신 Chromium에서 새 탭으로 열어 주세요.');
}
