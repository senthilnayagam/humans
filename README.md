# Human — procedural rigged bodies for three.js

**Live demo:** https://senthilnayagam.github.io/humans/

![screenshot](screenshot.png)

Male, female and kids, skinned to a Mixamo-named skeleton, wearing Western casual clothes, with
cloth, ragdoll, jiggle and world physics. By default the bodies are the **MakeHuman base mesh**
(CC0) shaped by its age, gender, muscle, weight, height and ethnic-mix targets; `?body=sdf` (or
*World → body*) switches to the original bodies built entirely in code. Imported rigged GLBs run
through the same rig, animation, clothes and physics stack.

```
npm install
npm run dev        # http://localhost:5173
```
three r181 · cannon-es · lil-gui · Vite. You can add `?who=male,girl`, `?layout=lineup`, `?body=sdf`, `?anim=procedural` or `?q=fine|normal|fast` to the URL.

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
| Realistic body | `src/body/mhbody.js`, `src/materials/mhskin.js`, `tools/mh/convert.py` | The MakeHuman base mesh with its Mixamo rig and weights (from MPFB2, CC0). The macro targets (ethnic mix × gender × age, muscle × weight, height, breast) are packed by `convert.py` into a 96-vector SVD basis quantised to 0.1 mm (`public/mh/body.bin`, 2.3 MB; under 0.6 mm from the exact blend). The app blends them with MakeHuman's own weighting, places the joints from the shaped vertices, applies one level of Catmull-Clark (*fast* skips it) and paints lips, brows and nails into a UV texture for the chosen skin tone. Garments are built over a copy with the nipples flattened. |
| Proportions | `src/body/params.js` | Model of age and sex (heads-tall curve, limb ratios, girths). Indian skin-tone ramp. |
| Skeleton | `src/body/skeleton.js` | Mixamo bone names in an A-pose with identity rest rotations. Adds spring bones for breasts, belly and glutes. |
| Body surface | `src/body/bodyPrims.js`, `sdf.js` | About 150 SDF primitives (ellipsoids and round cones), each owned by a bone. They blend with a symmetric log-sum-exp smooth union, which is order-independent. |
| Mesher | `src/body/mesher.js` | Sparse 8³-block *manifold* surface nets (one vertex per surface patch per cell, with face ambiguities resolved by the asymptotic decider), shared block-face samples, dilation and Newton projection. The body is a closed 2-manifold: no open edges, and no edge shared by more than two faces. `node tools/topo-fuzz.mjs` checks random bodies. Skin weights come from a softmax over primitive distances, diffused over the mesh. Runs in a worker pool. |
| Rig | `src/rig/rig.js` | Poses are rest-relative rotations in character space, so they drive both the procedural rig and arbitrary GLB rigs. Handles Mixamo, UE/MPFB game-engine, MakeHuman and VRM names. |
| Animation | `src/anim/mocap.js`, `src/anim/locomotion.js` | **Motion capture** by default: Mixamo clips (idle, walk, female walk, jog, run, wave, three dances) converted by `tools/mocap/convert.mjs` into rest-relative rotations in the rig's canonical frame (`public/mocap/`, 0.75 MB), so one clip drives every body. Idle, walk, jog and run blend by speed on a shared gait phase whose rate keeps the stance foot pinned to the ground; the wave layers over the right arm; *dance* is a state of its own. *World → animation → procedural* (or `?anim=procedural`) switches to the code-driven idle/walk/run with heel-strike/toe-off foot roll and two-bone leg IK. |
| Garments | `src/clothes/garments.js` | A region field clips the body mesh along a clean hem. The shell is offset, relaxed so it bridges hollows, given a hem rim, and skinned with the body weights. Covered body faces are hidden. |
| Fabric | `src/clothes/fabric.js` | Procedural denim, jersey, fleece, canvas and hair textures, triplanar in bind space. |
| Cloth | `src/physics/drape.js`, `src/physics/cloth.js` | Skirts, dress skirts and long hair run on [three-drape](https://github.com/serdarozturk/three-drape), a WebGPU port of the learned cloth solver NeDO (see Credits). Pins follow the skin; each character's coarse, invisible body copy is the collider, with the ground, the blocks and thrown balls. Browsers without WebGPU (or `?cloth=pbd`) fall back to the position-based solver in `cloth.js`, which also runs the ponytail. |
| Ragdoll | `src/physics/ragdoll.js` | cannon-es sphere-chain capsules. Joints use cone-twist limits, with an added hinge on knees and elbows. It starts from the current pose and velocities and blends back to animation. |
| World | `src/physics/world.js` | Ground, crates, steps, a ramp, balls, and kinematic body proxies so balls hit characters while they animate. |
| Springs | `src/physics/springs.js` | VRM-style jiggle, simulated in world space. |
| GLB | `src/io/glb.js` | Import: checks required bones (hips, spine, head, arms, legs) up front, falls back for optional ones (missing `HeadTop_End`, `ToeBase`, `Toe_End`, `Spine1`/`Spine2` or `Neck`), decodes normalized 8/16-bit skin weights, snaps to bind pose, normalises scale and facing, aligns T-poses to the canonical A-pose, and estimates colliders. Export: an isolated rest-pose snapshot of the body plus skinned clothes, with no runtime data in `extras`. |

## Using a realistic base mesh (MakeHuman / MPFB)
1. In Blender with MPFB, make a human and add the **Game engine** or **Mixamo** rig, then export a GLB with the skin. Clothes are optional.
2. Drop the GLB on the page. The bones are mapped automatically, then you can walk it, dress it, add cloth and ragdoll it.
Mixamo characters and other Mixamo-named GLBs work the same way.

## Known limits
- Mocap clips play as recorded: hands can still brush a skirt on the jog, and there are no transitions such as starts, stops or turns yet.
- The realistic body is about 107k triangles (27k at *fast*); it has no hair cards, eyelashes or teeth yet, and the hair is the procedural shell.
- Procedural (`?body=sdf`) faces are stylised, because the 4.5–7.5 mm voxels are coarse for lips and eyelids. That body is about 150–200k triangles per adult at *normal* quality, 80k at *fast*.
- Cloth has no self-collision (three-drape can do it, but it roughly doubles the cost on moving garments, so it is off), and separate garments don't collide with each other. Exported GLBs leave out the simulated cloth and hair.
- three-drape needs WebGPU (recent Chrome, Edge and Safari). Its cost grows with simulated vertices: three garments are about 1 200 vertices.
- On imported GLBs, body faces under clothes aren't hidden, so very tight garments can poke through.

## Credits

- **Motion capture:** animations from [Mixamo](https://www.mixamo.com) (Adobe), used under Adobe's
  Mixamo terms in this project. `public/mocap/` holds them converted for this app only; the source
  FBX files are not in the repository, and the clips shouldn't be extracted for reuse elsewhere.

- **Realistic body:** the [MakeHuman](https://github.com/makehumancommunity/makehuman) base mesh
  (hm08), its targets and low-poly eyes, and the Mixamo rig and weights from
  [MPFB2](https://github.com/makehumancommunity/mpfb2), all released under CC0 1.0 by the
  MakeHuman project (Data Collection AB, Joel Palmius, Jonas Hauquier). Converted by
  `tools/mh/convert.py` into `public/mh/`.

- **Cloth simulation:** [three-drape](https://github.com/serdarozturk/three-drape) by Serdar Öztürk
  (Apache-2.0), vendored unmodified in `src/vendor/three-drape/` with its `LICENSE` and `NOTICE`,
  and its width-48 network `public/nedo-48.bin`.
- three-drape is derived from **NeDO, the Neural Deformable Optimizer**
  ([code](https://github.com/zhojyu/nedo), [paper](https://zhoujingyu.com/nedo.pdf)) by Jingyu
  Zhou, Chenyang Zhou, Junjie Cao, Miles Macklin and Anka He Chen (Apache-2.0). If you use this in
  research, cite their work:

  ```bibtex
  @misc{zhou2026nedo,
    author = {Zhou, Jingyu and Zhou, Chenyang and Cao, Junjie and Macklin, Miles and Chen, Anka He},
    title = {{Neural Deformable Optimizer}},
    year = {2026},
    url = {https://zhoujingyu.com/nedo.pdf},
  }
  ```
- The network weights were trained on data from HOOD, ContourCraft and VTO-Dataset, whose terms
  differ from the code's; check them before commercial use. See `NOTICE`.

