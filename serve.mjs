import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve, extname, sep} from 'node:path';

const root = resolve('dist');
const mime = {'.png':'image/png','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.html':'text/html','.txt':'text/plain'};
const port = Number(process.env.PORT || 4173);
createServer(async (request,response) => {
  try {
    const {pathname} = new URL(request.url,'http://localhost');
    const file = resolve(root,`.${decodeURIComponent(pathname === '/' ? '/index.html' : pathname)}`);
    if (!file.startsWith(root + sep)) throw Error('outside root');
    const bytes = await readFile(file);
    response.writeHead(200, {
      'Content-Type':mime[extname(file)] ?? 'application/octet-stream',
      'Cross-Origin-Opener-Policy':'same-origin',
      'Cross-Origin-Embedder-Policy':'require-corp',
      'Cross-Origin-Resource-Policy':'same-origin',
      'Cache-Control':'no-cache',
    });
    response.end(bytes);
  } catch {
    response.writeHead(404);
    response.end('Not found');
  }
}).listen(port,'0.0.0.0',() => console.log(`Invariant Arena · http://localhost:${port}`));
