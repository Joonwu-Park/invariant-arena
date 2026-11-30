import {build} from 'esbuild';
import {cp, mkdir, rm} from 'node:fs/promises';
import {createReadStream,createWriteStream} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {createGzip} from 'node:zlib';

const pkg = 'node_modules/z3-solver';
await rm('dist',{recursive:true,force:true});
await mkdir('dist');
await cp('public','dist',{recursive:true});
await Promise.all([
  build({entryPoints:{app:'src/app.js',solver:'src/solver-worker.js'},outdir:'dist',bundle:true,format:'iife',platform:'browser',target:'es2022',minify:true}),
  cp(`${pkg}/build/z3-built.js`,'dist/z3-built.js'),
  cp(`${pkg}/LICENSE.txt`,'dist/Z3-LICENSE.txt'),
  pipeline(createReadStream(`${pkg}/build/z3-built.wasm`),createGzip({level:9}),createWriteStream('dist/z3-wasm.bin')),
]);
