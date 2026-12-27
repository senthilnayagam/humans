# @muonium/humans

**Local use only.** The [NOTICE](NOTICE) grants no public distribution license. The private npm flag guards against accidental publication. Keep tarballs and demos local.

Local ESM package for Three.js r188. The application remains the authoring and high-fidelity export environment. This runtime generates its own bodies, rigs and movement without a server, motion library, photo or external mesh.

```sh
npm install three@0.188.0 /path/to/muonium-humans-0.1.0.tgz
```

## One passenger

```js
import {createHuman, restoreHuman} from '@muonium/humans'

const person = await createHuman({
  seed: 42, age: 35, height: 1.75, outfit: 'casual', quality: 'high'
})
scene.add(person.object)
person.walkTo([10, 0, 20]).lookAt([25, 2, 50])
// In your existing animation loop
person.update(deltaSeconds, camera)
// When boarding, use an Object3D under the coach at floor level below the hips.
person.sit(seatTransform)
person.lookAt(passingTrain)
const saved = JSON.stringify(person)
person.stand()
person.dispose()
const restored = await restoreHuman(JSON.parse(saved), {seat: seatTransform})
// Dispose restored when leaving the scene.
```

Metres, +Y up, +Z forward. Advance parent transforms before updating. A seat Object3D takes ownership of the passenger transform until stand restores the previous parent and preserves world position. Use rigid transforms with unit scale. A Matrix4 places once in parent space. Passing no seat uses the current origin. Use a floor anchor with a cushion near 0.43 m for an adult. Sit and stand change poses directly. After disembarking, place the person at the door or start a path. No automatic floor projection.

Paths use the character parent's coordinates. Use runTo or followPath([[0,0,2],[3,0,2]], {run:true}). Read state for idle, walk, run or sit. lookAt accepts a world point, a moving Object3D or null. express accepts smile, blink or neutral. attach('RightHand', prop) returns a detach function. The caller retains ownership of props, scenes, seats and renderers.

## Platform and update limits

```js
import {createCharacterSystem, createCrowd} from '@muonium/humans'

const system = createCharacterSystem({poolSize: 24, limits: {
  boneUpdates: 50, animationHz: 30, faces: false,
  cloth: false, physics: false, density: 200
}})
const crowd = await system.createCrowd({
  count: 50, seed: 123, behaviour: 'waiting', quality: 'adaptive',
  spacing: 1.2, obstacles: [{center:[2,0,10],radius:0.6}]
})
scene.add(crowd.object)
crowd.react(train, 'neutral')
crowd.goTo([0,0,12])
system.update(deltaSeconds, camera)
system.dispose()
```

The standalone createCrowd has the same options. Call crowd.update or system.update once per frame. The system tracks only entities created through its factories. Dispose individual members through person.dispose or a whole crowd via crowd.dispose. System disposal also frees retained templates. The system pool bounds idle reuse of geometry, materials and textures. Actors have independent skeletons. Avoid modifying shared resources. Density is a per-crowd count ceiling. Spacing controls physical density in metres. boneUpdates limits complete rig evaluations per tick with round-robin scheduling. Movement continues between evaluations. Passing a camera caps pose frequency at 60 Hz near, 12 Hz beyond 15 m and 5 Hz beyond 35 m. Renderer matrix and skinning work can still happen every frame.

Use waiting, queue, group, walking, seated, entering or leaving. Queue creates a line along −Z. Group faces the centre. Seated accepts seats keyed by member index. Walking advances 20 m. Entering and leaving accept a destination centre and preserve grid offsets. crowd.people contains live members only. Disposing one removes it immediately and shifts array indices. Keep a direct reference for an individual path. Remaining members retain their original formation slots. Movement commands on disposed members and crowds are ignored. Walking and running carry unused travel distance through waypoints. Steering and separation are sampled per update, so use small fixed steps for repeatable avoidance. goTo(destination, true) runs. Call react on an environmental event for collective gaze and expression. Avoidance uses a spatial grid, forward steering and separation in XZ. Give obstacles in crowd-local space and keep destinations clear. Supply waypoints around walls and doors.

## Appearance and quality

characterSpec resolves a frozen seeded specification. Use integer seeds from 0 through 4294967295, age 3–80, height 0.8–2.5, and 0–1 values for sex, skin, fat, muscle, hips, breast, shoulders and belly. Choose casual, uniform or sport. Hair is short, buzz or none. Use six-digit hex for shirt, pants and hairColor. textureResolution accepts 0, 64, 128, 256 or 512. Zero selects portable shading. Use portable:true with WebGPURenderer. Node creation defaults to portable.

| Profile | Surface sampling at 1.7 m | Use |
|---|---:|---|
| cinematic | 4.5 mm | Hero SDF body, fitted clothing, procedural face and hair |
| high | 7 mm | Foreground |
| standard | 13 mm | Default skinned actor |
| lightweight | 30 mm | One surface, vertex colours, finger weights merged into hands |
| distant | 50 mm | Coarse silhouette |
| adaptive | mixed | Crowd only, first 32 lightweight and the remainder distant |

Crowds repeat 12 appearance templates with individual motion seeds. Adaptive assignment is fixed at spawn. Only animation cadence follows distance. Generation is CPU intensive and currently synchronous inside async creation. Preload off the critical rendering path. Import buildBodyData from @muonium/humans/procedural for custom worker pipelines.

## Optional imports

```js
import {importGLB, exportGLB} from '@muonium/humans/glb'
import {useClips, serializeClips, parseClips} from '@muonium/humans/clips'

const asset = await importGLB(arrayBuffer)
const clips = parseClips(serializeClips(asset.animations))
const player = useClips(person, clips)
if (clips.length) player.play(clips[0].name)
const binary = await exportGLB(person, {animations: clips})
player.dispose()
```

Use trusted GLB inputs. importGLB returns Three's loader result, including scene and animations. The caller owns loaded resources and can supply a configured loader and base URL. GLB export uses browser APIs, includes current transforms and accepts explicit clips. Shader patches and procedural motion controllers do not travel in GLB. Snapshots store specification, transform, path, expression, point target and gait clock. Reconnect external targets and seats and reinstall effects after loading.

Use compatible local bone tracks. The optional third argument to useClips accepts {adapt(clip, rig)} returning a renamed or retargeted AnimationClip. Keys override procedural output, looping one clip per player. Supply only material you are entitled to use. The animation entry exports Rig, Locomotion, solveLegIK, pose helpers and facial vocabulary. The procedural entry exposes low-level meshing, garments and materials.

```js
import {enableCloth} from '@muonium/humans/cloth'
import {enableRagdoll, G} from '@muonium/humans/ragdoll'

const cloth = enableCloth(person, scene, {type:'skirt'})
// Install cannon-es@0.20.0 and provide a Cannon World with gravity and ground.
const fall = enableRagdoll(person, world)
fall.activate()
world.step(1/60)
person.update(1/60)
fall.recover()
cloth.dispose()
fall.dispose()
```

CPU cloth adds skirt, hair or ponytail to a detailed actor in an identity world scene. It overlays existing garments. Use fixed small steps. Ragdoll requires an explicitly stepped world and compatible collision groups (G.GROUND for the ground). Cloth and procedural updates pause while fallen. Recovery switches back to the standing pose. Disable optional systems at creation via limits.

## Scope

Implemented and exercised locally are generation, two-bone leg IK, motion and seating, moving parents, basic facial morphs, shared resources, crowd steering, optional simulation, external tracks and browser GLB exchange. The main entry has TypeScript declarations. Optional entry points are JavaScript.

Partial support includes approximate smiles and blinks on detailed bodies, simple chairs, local avoidance, static queue slots, visual clothing on crowds, and portable WebGPU materials without WebGL shader detail. The cinematic preset increases mesh density. It does not reproduce the studio's photo likeness or full face rig.

Out of scope for this version are automatic rig retargeting, full expression capture, navmesh planning, automatic boarding, seated hand IK, learned drape, packaged motion or body assets, AI generation, and studio face and compact exports. The original application retains its own workflows. No simulator integration or public licensing clearance is implied.
