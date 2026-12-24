# Human — procedural rigged bodies for three.js

**Live demo:** https://senthilnayagam.github.io/humans/

![Characters from the motion library: talking, hip hop, fist pump, seated clapping, seated laugh and salsa](docs/humans.jpg)

*Random characters from the character factory in MakeHuman clothes, playing clips from the motion library (frames from `node tools/motion-reel.mjs --render`).*

Male, female and kids, skinned to a Mixamo-named skeleton, wearing Western casual clothes, with
cloth, ragdoll, jiggle and world physics. By default the bodies are the **MakeHuman base mesh**
(CC0) shaped by its age, gender, muscle, weight, height and ethnic-mix targets; `?body=sdf` (or
*World → body*) switches to the original bodies built entirely in code. Imported rigged GLBs run
through the same rig, animation, clothes and physics stack.

```
npm install
npm run dev        # http://localhost:5173
```
three r188 · cannon-es · lil-gui · Vite. The demo opens on a small cast in MakeHuman clothes, each doing something different (`public/scenes/welcome.json`, a shot file you can edit or replace). You can add `?who=male,girl` (plain preset line-up), `?layout=lineup`, `?body=sdf`, `?anim=procedural` or `?q=fine|normal|fast` to the URL.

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
| GNM body | `src/body/gnmbody.js`, `src/materials/gnmskin.js`, `tools/gnm/` | Google's parametric human [GNM Body 4.0](https://github.com/google/GNM) (adults), chosen with `?body=gnm` or *body model* in the panel. 124 of its identity components (skeleton, body, face) packed to 4.4 MB, driven by the usual body sliders, 14 face sliders and a person number. Its 68 OpenXR expressions become the 52 ARKit shapes. MakeHuman's mesh is laid over it once, offline, so MakeHuman hair, clothes and lashes fit it |
| Face from a photo | `src/face/photofit.js`, `src/face/photocolor.js`, `src/factory/photo.js` | Factory → *Photo*: MediaPipe finds the face's landmarks in the browser (the photo is not uploaded), and the most likely GNM face that explains them is solved for, leaving out camera, head turn and expression. The eyebrows are painted in the shape the photo shows (`src/face/browline.js`). Skin, hair and eye colours are suggested from the photo; everything can be changed, and body shape doesn't alter the face. Exports the head alone (52 ARKit shapes, four bones), the whole body, or a design file |
| Characters from a folder of pictures | `tools/characters.mjs`, `tools/characters/page.js` | `npm run characters -- <folder>`: for every picture a dressed GNM character, exported as GLB (whole body and head), a design file and five character sheets drawn from the exported file. Body, hair style and clothes are set in a `looks.json`; `--help` explains it, `--list` prints the choices. With `npm run dev`, http://localhost:5173/characters shows each model in 3D next to its source picture, at the same angle and expression, with its sheets and a likeness score out of 10 (face shape only: the face tracker compares the picture with a render of the model; 0 is no closer than an average face, 10 the best the tracker can tell; as hair in the photo disturbs it, even an exact copy gets about 5) (dev server only, never in a build; set `CHARACTERS_DIR` to show another folder) |
| Heads, hair, clothes | `src/body/mhbody.js` (`attachProxy`, `wearClothes`), `src/materials/mhskin.js` | MakeHuman CC0 assets fitted to each body the way MakeHuman does it (each vertex = 3 weighted body vertices + a scaled offset): 10 hair styles (8 more are grown, see below), 12 eyebrows, 4 eyelash sets, teeth, tongue, 8 eye colours, 18 skin textures (young / middle-aged / old × African / Asian / Caucasian × male / female, blended by the ethnic mix), and 94 clothes, shoes, hats, glasses and beards from the system and community packs, with the skin under them hidden. |
| Grown hair | `src/body/hairgrow.js`, `public/hair/` (picker pictures) | Eight styles made from the head itself, on MakeHuman and GNM bodies: swept, parted, fringe, curls, waves, straight, long fringe, updo. Ribbons of strands start at the hairline and are combed over the scalp, clear of the face and shoulders. The hairline can be read from a photo (`readHairline` in `src/face/browline.js`); if a fringe hides it, the usual one is used. 25-50 thousand triangles, against a few thousand for the MakeHuman styles. |
| Face | `src/face/` | 52 ARKit-named blendshapes built from MakeHuman's 34 expression units (split left/right and upper/lower lip where ARKit needs it), on a separate head mesh so only the face carries morph data; teeth, tongue, brows and lashes follow. Eye bones for gaze, automatic blinks, a talking cycle, 16 expression presets, and **live capture** from a webcam or video file with MediaPipe Face Landmarker (record, replay, save as JSON). |
| Factories | `src/factory/` | **Character**: a free-text description becomes a JSON spec (age, build, look, skin, hair, eyes, expression, costume) – via Claude with your API key (⚙ in the Factory panel, stored in the browser), or an offline keyword parser. **Costume**: a thumbnail picker per slot with tints. **Motion**: a description becomes a scene timeline (walk to, run, wave, dance, talk, keyframe poses, expressions, look at, camera shots) that plays on the characters; 17 built-in poses written as bone directions (`src/anim/poses.js`). All three save and load JSON. |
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
| MakeHuman skirts and dresses | `src/physics/mhcloth.js` | Each MakeHuman dress or long skirt gets a coarse cloth tube fitted to its own shape from the hips down, simulated like the procedural skirt (three-drape, or the position-based fallback). The detailed garment keeps its skinned shape and takes the tube's movement relative to a rigidly skinned copy of it, smoothed over the tube, so tiers and ruffles stay layered while the skirt swings and flares. Points are kept out of the legs' real skin radius. Seated or squatting, the garment fades back to its skinned shape. `?mhcloth=0` turns it off. |
| GLB | `src/io/glb.js` | Import: checks required bones (hips, spine, head, arms, legs) up front, falls back for optional ones (missing `HeadTop_End`, `ToeBase`, `Toe_End`, `Spine1`/`Spine2` or `Neck`), decodes normalized 8/16-bit skin weights, snaps to bind pose, normalises scale and facing, aligns T-poses to the canonical A-pose, and estimates colliders. Export: an isolated rest-pose snapshot of the body plus skinned clothes, with no runtime data in `extras`. |

## Using a realistic base mesh (MakeHuman / MPFB)
1. In Blender with MPFB, make a human and add the **Game engine** or **Mixamo** rig, then export a GLB with the skin. Clothes are optional.
2. Drop the GLB on the page. The bones are mapped automatically, then you can walk it, dress it, add cloth and ragdoll it.
Mixamo characters and other Mixamo-named GLBs work the same way.

## Rebuilding the GNM pack

Download `gnm_body.npz` and `gnm_openxr_head.npz` from [google/GNM](https://github.com/google/GNM) (about 107 MB, not kept
here), then, with numpy and Pillow installed:

```bash
python3 tools/gnm/convert.py <folder with the npz files>
python3 tools/gnm/fit_makehuman.py <folder with the npz files>
```

For the photo fit (`landmarks.json`, `landmarks.bin`), which learns from rendered GNM people how the face tracker sees them:

```bash
node tools/gnm/landmarks.mjs <work folder>
python3 tools/gnm/fit_landmarks.py <work folder>
```

GNM's components have no names, so `convert.py` works the sliders out from body measurements: each is the most likely shape
that changes one measurement. Run `fit_makehuman.py` again whenever either body pack changes.

## Known limits
- A face from a photo is a resemblance, not a copy: on rendered test people it is about 2 mm off on average (the average face: 3 mm). One photo says little about
  the profile, and marks, wrinkles and make-up are not carried over because only the shape is used. The tracker's model is downloaded from Google on first use.
- `tools/characters.mjs` does not guess body, hair style or clothes from a picture; without a `looks.json` it needs `--body`. Hair and clothes are the closest of the models there are. Long hair does not swing in the pose sheets: an exported file has no moving hair.
- GNM bodies are adults only (an age under 18 gives a small adult) and its people come mostly from North America and Europe. GNM has no skin
  texture, so its skin, brows and eyes are painted here and look plainer than MakeHuman's. What *sex* means is this project's own
  estimate from typical measurements. Its forearm and thigh twist helpers are not used. The character factory still builds MakeHuman bodies.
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

- **Hair, faces, skins and clothes:** the MakeHuman system assets and the community packs Dress 01, Pants 01, Shirts 01, Skirts 01, Shoes 01, Hats 01, Glasses 01, Bodyparts 05 and Suits 01 ([asset packs](https://static.makehumancommunity.org/assets/assetpacks.html)), all CC0; community items keep their authors' names in their file names (toigo, cortu, culturalibre, frankyaye, grinsegold, jujube, kwnet, mindfront, namuhekam, rehmanpolanski, scailman, skalldyrssuppe, spamrakuen, aethelraed, elvs, joepal, wdg).
- **Face capture:** [MediaPipe Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker) (Apache-2.0), loaded from jsDelivr and Google's model storage when you start a capture.
- **GNM body:** [GNM](https://github.com/google/GNM) by Google, Apache-2.0, converted (reduced and quantised) by
  `tools/gnm/` into `public/gnm/`, with its licence.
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

