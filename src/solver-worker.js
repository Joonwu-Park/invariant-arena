import {init} from 'z3-solver/build/browser.js';
import {createEngine} from './engine.js';

importScripts('./z3-built.js');
globalThis.global = globalThis;
async function load() {
  const response = await fetch('./z3-wasm.bin');
  if (!response.ok || !response.body) throw Error('Z3 WASM 파일을 불러올 수 없습니다.');
  const wasmBinary = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const fileUrl = file => new URL(file,self.location.href).href;
  const api = await init({wasmBinary,locateFile:fileUrl,mainScriptUrlOrBlob:fileUrl('z3-built.js')});
  return createEngine(new api.Context('arena'));
}
const engine = load();
engine.catch(() => {});

let queue = Promise.resolve();
self.onmessage = ({data:{id, action, args}}) => {
  queue = queue.then(async () => {
    try {
      const api = await engine;
      const result = await api[action](...args);
      self.postMessage({id,result});
    } catch (error) {
      self.postMessage({id,error:String(error.message ?? error)});
    }
  });
};
