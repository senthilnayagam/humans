import { build } from 'esbuild';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
const license = fs.readFileSync(
  resolve(dirname(createRequire(import.meta.url).resolve('three')), '../LICENSE'),
  'utf8',
);
const scenes = {
  portrait: 'Procedural human',
  gait: 'Walk and run',
  passenger: 'Seated passenger',
  driver: 'Moving cab',
  platform: 'Platform waiting area',
  crowd: '50 pedestrians',
  dense: '200 lightweight pedestrians',
  tracking: 'Head tracking',
  webgpu: 'WebGPU portrait',
  offline: 'Offline character',
};
fs.mkdirSync('dist', { recursive: true });
for (const [id, title] of Object.entries(scenes)) {
  const gpu = id === 'webgpu';
  const result = await build({
    stdin: {
      contents: `
 import { start } from './examples/stage.js'
 import { ${gpu ? 'WebGPURenderer' : 'WebGLRenderer'} as Renderer } from 'three${gpu ? '/webgpu' : ''}'
 ;(async()=>{const renderer=new Renderer({antialias:true});await renderer.init?.();await start(renderer,'${id}')})()
 `,
      resolveDir: process.cwd(),
    },
    bundle: true,
    minify: true,
    write: false,
    format: 'iife',
    legalComments: 'inline',
  });
  const code = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  fs.writeFileSync(
    'dist/' + id + '.html',
    `<!doctype html><html lang="en"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
 <style>body{margin:0;font:15px system-ui;color:#163043}header{position:absolute;left:24px;top:22px;pointer-events:none}b,small{display:block}b{font-size:24px;letter-spacing:-.04em}small{margin-top:5px}canvas{display:block}</style>
 <body><!-- ${license} --><header>MUONIUM &nbsp; / &nbsp; HUMANS<b>${title}</b><small>Drag to orbit · Scroll to zoom</small></header><script>${code}</script></body></html>`,
  );
}
