import {execFileSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
const [pkg]=JSON.parse(execFileSync('npm',['pack','--json'],{encoding:'utf8'}))
for(const {path} of pkg.files)assert.match(path,/^(NOTICE|README\.md|package\.json|src\/[\w/]+\.(js|d\.ts))$/)
const cwd=mkdtempSync(join(tmpdir(),'humans-pack-'))
try{
 writeFileSync(join(cwd,'package.json'),'{"private":true,"type":"module"}')
 execFileSync('npm',['install','--no-audit','--no-fund','--ignore-scripts',resolve(pkg.filename),'three@0.188.0'],{cwd,stdio:'inherit'})
 execFileSync(process.execPath,['--input-type=module','-e',`
  import assert from 'node:assert/strict'
  import {createCharacterSystem} from '@muonium/humans'
  import {Scene} from 'three'
  for(const sub of ['glb','clips','cloth','animation','procedural'])await import('@muonium/humans/'+sub)
  const sys=createCharacterSystem()
  const p=await sys.createHuman({seed:42,quality:'high',height:1.75})
  const c=await sys.createCrowd({count:50})
  const scene=new Scene();scene.add(p.object,c.object)
  p.walkTo([0,0,10])
  assert.equal(sys.update(.1),51)
  assert.ok(p.object.position.z>0)
  sys.dispose()
  assert.equal(scene.children.length,0)
 `],{cwd,stdio:'inherit'})
 console.log(pkg.filename,pkg.files.length,'files',pkg.size,'bytes',pkg.integrity)
}finally{rmSync(cwd,{recursive:true,force:true})}
