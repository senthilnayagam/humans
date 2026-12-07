# Human — procedural rigged bodies for three.js

**Live demo:** https://senthilnayagam.github.io/humans/

![screenshot](screenshot.png)

Male, female and kids, built in code with no model files. Each one is skinned to a
Mixamo-named skeleton and wears Western casual clothes, with cloth, ragdoll,
jiggle and world physics. Imported rigged GLBs run through the same rig,
animation, clothes and physics stack.

```
npm install
npm run dev        # http://localhost:5173
```
three r181 · cannon-es · lil-gui · Vite. You can add `?who=male,girl`, `?layout=lineup` or `?q=fine|normal|fast` to the URL.

## Controls
- **Click**: throw a ball. A hard hit sends a character into ragdoll, and it gets up after about 4 s.
- **Shift+click**: select a character. **R**: ragdoll the selection. **G**: get up.
- **Drag a .glb onto the page** (or use *Import rigged GLB* in the panel) to import a body.
- The GUI has three panels:
  - **Body**: age 3–70, sex, height (or derived from age), fat, muscle, breast, hips, shoulders, belly, skin tone, hair.
  - **Outfit**: tops (tee, long sleeve, tank, sweatshirt, crop), bottoms (jeans, chinos, shorts, leggings, skirt, dress), shoes (sneakers, high-tops), colours and stripes.
  - **Action**: idle, walk, jog, run, wave, ragdoll, get up, export GLB.

## How it works
| Part | File | Notes |
|---|---|---|
| Proportions | `src/body/params.js` | Model of age and sex (heads-tall curve, limb ratios, girths). Indian skin-tone ramp. |
| Skeleton | `src/body/skeleton.js` | Mixamo bone names in an A-pose with identity rest rotations. Adds spring bones for breasts, belly and glutes. |
| Body surface | `src/body/bodyPrims.js`, `sdf.js` | About 150 SDF primitives (ellipsoids and round cones), each owned by a bone. They blend with a symmetric log-sum-exp smooth union, which is order-independent. |
| Mesher | `src/body/mesher.js` | Sparse 8³-block *manifold* surface nets (one vertex per surface patch per cell, with face ambiguities resolved by the asymptotic decider), shared block-face samples, dilation and Newton projection. The body is a closed 2-manifold: no open edges, and no edge shared by more than two faces. `node tools/topo-fuzz.mjs` checks random bodies. Skin weights come from a softmax over primitive distances, diffused over the mesh. Runs in a worker pool. |
| Rig | `src/rig/rig.js` | Poses are rest-relative rotations in character space, so they drive both the procedural rig and arbitrary GLB rigs. Handles Mixamo, UE/MPFB game-engine, MakeHuman and VRM names. |
| Animation | `src/anim/locomotion.js` | Procedural idle, walk and run with heel-strike/toe-off foot roll, plus two-bone leg IK so the feet stay planted. |
| Garments | `src/clothes/garments.js` | A region field clips the body mesh along a clean hem. The shell is offset, relaxed so it bridges hollows, given a hem rim, and skinned with the body weights. Covered body faces are hidden. |
| Fabric | `src/clothes/fabric.js` | Procedural denim, jersey, fleece, canvas and hair textures, triplanar in bind space. |
| Cloth | `src/physics/cloth.js` | PBD skirts, dress skirts, long hair and ponytail. Pins are CPU-skinned. Collides with body capsules, the ground, boxes and balls. Has wind. |
| Ragdoll | `src/physics/ragdoll.js` | cannon-es sphere-chain capsules. Joints use cone-twist limits, with an added hinge on knees and elbows. It starts from the current pose and velocities and blends back to animation. |
| World | `src/physics/world.js` | Ground, crates, steps, a ramp, balls, and kinematic body proxies so balls hit characters while they animate. |
| Springs | `src/physics/springs.js` | VRM-style jiggle, simulated in world space. |
| GLB | `src/io/glb.js` | Import: checks required bones (hips, spine, head, arms, legs) up front, falls back for optional ones (missing `HeadTop_End`, `ToeBase`, `Toe_End`, `Spine1`/`Spine2` or `Neck`), decodes normalized 8/16-bit skin weights, snaps to bind pose, normalises scale and facing, aligns T-poses to the canonical A-pose, and estimates colliders. Export: an isolated rest-pose snapshot of the body plus skinned clothes, with no runtime data in `extras`. |

## Using a realistic base mesh (MakeHuman / MPFB)
1. In Blender with MPFB, make a human and add the **Game engine** or **Mixamo** rig, then export a GLB with the skin. Clothes are optional.
2. Drop the GLB on the page. The bones are mapped automatically, then you can walk it, dress it, add cloth and ragdoll it.
Mixamo characters and other Mixamo-named GLBs work the same way.

## Known limits
- Procedural faces are stylised, because the 4.5–7.5 mm voxels are coarse for lips and eyelids. Use a GLB for close-up realism.
- The body is about 150–200k triangles per adult at *normal* quality. *fast* gives about 80k.
- Cloth has no self-collision. Exported GLBs leave out the simulated cloth and hair.
- On imported GLBs, body faces under clothes aren't hidden, so very tight garments can poke through.
