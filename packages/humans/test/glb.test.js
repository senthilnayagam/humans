import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
test('offline browser GLB round trip preserves skeleton, face and supplied animation', async () => {
  const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch());
  try {
    const page = await browser.newPage({ offline: true });
    const result = await build({
      stdin: {
        resolveDir: process.cwd(),
        contents: `
 import {createHuman} from '@muonium/humans'
 import {exportGLB,importGLB} from '@muonium/humans/glb'
 import {AnimationClip,QuaternionKeyframeTrack} from 'three'
 window.check=async()=>{
  const p=await createHuman({seed:42})
  const clip=new AnimationClip('head',1,[new QuaternionKeyframeTrack('Head.quaternion',[0,1],[0,0,0,1,0,.6,0,.8])])
  const bytes=await exportGLB(p,{animations:[clip]})
  p.dispose()
  const {scene,animations}=await importGLB(bytes)
  const mesh=scene.getObjectByName('Body')
  return [new DataView(bytes).getUint32(0,true),mesh.isSkinnedMesh,mesh.skeleton.bones.some(b=>b.name==='Hips'),mesh.morphTargetInfluences.length,animations[0].name,scene.getObjectByName('Garment_tee').isSkinnedMesh]
 }
 `,
      },
      bundle: true,
      write: false,
    });
    await page.addScriptTag({ content: result.outputFiles[0].text });
    assert.deepEqual(await page.evaluate(() => window.check()), [0x46546c67, true, true, 2, 'head', true]);
  } finally {
    await browser.close();
  }
});
