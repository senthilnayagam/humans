import { buildBodyData } from '../src/body/build.js';
import { PRESETS } from '../src/body/params.js';
for (const k of Object.keys(PRESETS)) {
  const d = buildBodyData(PRESETS[k], +process.argv[2] || 0.005);
  console.log(k, 'verts', d.position.length/3, 'tris', d.index.length/3, d.timing, 'bones', d.bones.length);
}
