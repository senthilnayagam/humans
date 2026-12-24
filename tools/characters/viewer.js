// The page at /characters (npm run dev): the models and sheets made by tools/characters.mjs.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { ARKIT, EXPRESSIONS } from '../../src/face/arkit.js';

const $ = (id) => document.getElementById(id), esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), cap = (s) => s[0].toUpperCase() + s.slice(1);
const S = { all: [], now: null, part: 'body', model: null, faces: [], want: {}, token: 0 };

// ---------------------------------------------------------------- 3D, lit like the sheets
const canvas = $('view'), renderer = new THREE.WebGLRenderer({ canvas, antialias: true }), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(24, 1, 0.02, 60), controls = new OrbitControls(camera, canvas);
renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.toneMapping = THREE.NeutralToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
scene.background = new THREE.Color('#dfe3e6'); scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.42;
const sun = new THREE.DirectionalLight('#fff1de', 1.8); sun.position.set(-1.8, 4.2, 4.6); sun.target.position.set(0, 0.9, 0); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02; Object.assign(sun.shadow.camera, { left: -1.6, right: 1.6, top: 1.6, bottom: -1.6, far: 15 });
const floor = new THREE.Mesh(new THREE.CircleGeometry(4, 48), new THREE.ShadowMaterial({ opacity: 0.2 })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
const rim = new THREE.DirectionalLight('#bfd4ff', 0.9); rim.position.set(-5, 4, -6); scene.add(sun, sun.target, rim, new THREE.HemisphereLight('#dfe8f5', '#6b5a48', 0.4), floor);
controls.enableDamping = true; controls.minDistance = 0.25; controls.maxDistance = 12; controls.autoRotateSpeed = 1.6;
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const fit = () => { const { clientWidth: w, clientHeight: h } = canvas.parentElement; if (!w || !h) return; frame(); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
new ResizeObserver(fit).observe(canvas.parentElement);
renderer.setAnimationLoop(() => {
  controls.update();
  for (const f of S.faces) f.names.forEach((n, i) => { const v = f.mesh.morphTargetInfluences; v[i] += ((S.want[n] || 0) - v[i]) * 0.2; });
  const w = S.want, g = (k) => w[k] || 0; if (S.eyeBones) for (const [b, L, R] of S.eyeBones) { b.rotation.y += ((g('eyeLookOut' + L) - g('eyeLookIn' + L)) * R * 0.5 - b.rotation.y) * 0.2; b.rotation.x += ((g('eyeLookDown' + L) - g('eyeLookUp' + L)) * 0.4 - b.rotation.x) * 0.2; }
  renderer.render(scene, camera);
});

// the picture, framed on the face (or whole), so that it lines up with the model beside it
function frame() {
  const im = $('photo').querySelector('img'), c = S.now?.c, L = c?.likeness, w = $('photo').clientWidth, h = $('photo').clientHeight; if (!w || !im.naturalWidth) return;
  const ar = im.naturalWidth / im.naturalHeight, close = L && ['photo', 'close'].includes(S.angle);
  let W, x, y; if (close) { const [fx, fy, fw, fh] = L.face, tall = h * 0.5, H = tall / fh; W = H * ar; x = w / 2 - (fx + fw / 2) * W; y = h * 0.56 - (fy + fh / 2) * H; } else { W = Math.min(w, h * ar); x = (w - W) / 2; y = (h - W / ar) / 2; }
  Object.assign(im.style, { width: W + 'px', left: x + 'px', top: y + 'px', transformOrigin: close ? `${(L.face[0] + L.face[2] / 2) * 100}% ${(L.face[1] + L.face[3] / 2) * 100}%` : '', transform: close ? `rotate(${L.roll}rad)` : '' }); // level the head
}
$('photo').querySelector('img').onload = frame;
function look(kind) {
  if (kind === 'photo' && !S.now?.c.likeness) kind = 'close';
  S.angle = kind; for (const b of $('angle').children) b.setAttribute('aria-pressed', b.dataset.v === kind); frame(); if (!S.box) return; camera.fov = 24; camera.updateProjectionMatrix(); const { min, max } = S.box, h = max.y - min.y, head = S.part === 'face', close = kind === 'close';
  const tall = close ? 0.42 : h * (head ? 1.25 : 1.18), y = close ? max.y - 0.14 : min.y + h * 0.5, wide = close || head ? 0 : (max.x - min.x) * 1.1;
  const t = Math.tan(camera.fov * Math.PI / 360), d = Math.max(tall / 2 / t, wide / 2 / t / camera.aspect);
  if (kind === 'photo') { // the camera the score was measured from; the face as large as in the picture
    const { camera: [yaw, pitch, far], at: [ax, ay, tall] } = S.now.c.likeness, e = S.eyes, D = Math.max(far, 0.5);
    camera.fov = 2 * Math.atan(tall / 0.5 / 2 / D) * 180 / Math.PI; camera.updateProjectionMatrix(); // the face fills half the height, as in the picture
    const c = new THREE.Vector3(e.x, e.y - 0.035, e.z), from = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)), side = new THREE.Vector3(0, 1, 0).cross(from).normalize(), up = from.clone().cross(side);
    c.addScaledVector(side, ax).addScaledVector(up, ay - tall / 0.5 * -0.06); controls.target.copy(c); camera.position.copy(c).addScaledVector(from, D); controls.update(); return;
  }
  controls.target.set(0, y, 0); camera.position.set(0, y + d * 0.04, kind === 'back' ? -d : d); controls.update();
}
function drop() {
  if (S.model) { scene.remove(S.model); S.model.traverse((o) => { o.geometry?.dispose(); o.skeleton?.dispose(); for (const m of [o.material].flat()) if (m) { for (const v of Object.values(m)) if (v?.isTexture) v.dispose(); m.dispose(); } }); }
  S.model = null; S.faces = []; S.eyeBones = null; S.box = null;
}
async function show() {
  const { c, n } = S.now, token = ++S.token, file = c.files.find((f) => (S.part === 'face' ? /_face\.glb$/ : /^(?!.*_face\.glb$).*\.glb$/).test(f));
  for (const b of $('part').children) b.setAttribute('aria-pressed', b.dataset.v === S.part);
  drop(); $('say').textContent = 'Loading…'; if (!file) { $('say').textContent = 'There is no such file for this character.'; return; }
  try {
    const { scene: root } = await loader.loadAsync(url('file', n, c.id, file)); if (token !== S.token) return;
    root.updateMatrixWorld(true); const box = new THREE.Box3().setFromObject(root, true), mid = box.getCenter(new THREE.Vector3()); root.position.x -= mid.x; root.position.y -= box.min.y; if (S.part !== 'face') root.position.z -= mid.z;
    root.updateMatrixWorld(true); S.box = new THREE.Box3().setFromObject(root, true);
    root.traverse((o) => { if (!o.isMesh) return; o.frustumCulled = false; o.castShadow = o.receiveShadow = true; if (o.morphTargetInfluences?.length) { const names = [...ARKIT]; for (const [k, i] of Object.entries(o.morphTargetDictionary || {})) if (!/^\d+$/.test(k)) names[i] = k; S.faces.push({ mesh: o, names: names.slice(0, o.morphTargetInfluences.length) }); } });
    floor.visible = S.part !== 'face'; S.model = root; scene.add(root); const eyes = ['LeftEye', 'RightEye'].map((n) => root.getObjectByName(n)).filter(Boolean); S.eyes = eyes.reduce((a, b) => a.add(b.getWorldPosition(new THREE.Vector3()).divideScalar(eyes.length)), new THREE.Vector3()); S.eyeBones = eyes.map((b) => [b, b.name.replace('Eye', ''), b.name === 'LeftEye' ? 1 : -1]); if (!eyes.length) S.eyes.set(0, S.box.max.y - 0.12, 0.08); $('say').textContent = 'Drag to turn, scroll to zoom'; look(S.angle || 'photo');
  } catch (e) { if (token === S.token) { console.error(e); $('say').textContent = 'This model could not be loaded: ' + e.message; } }
}

// ---------------------------------------------------------------- list, sheets, files
const url = (kind, n, ...p) => `/characters/${kind}/${n}/` + p.flatMap((x) => x.split('/')).map(encodeURIComponent).join('/');
const picture = (src, label) => { const f = document.createElement('figure'); f.innerHTML = `<button aria-label="Enlarge: ${esc(label)}"><img loading="lazy" alt="${esc(label)}" src="${src}"></button><figcaption>${esc(label)}</figcaption>`; f.firstChild.onclick = () => { const i = $('zoom').querySelector('img'); i.src = src; i.alt = label; $('zoom').classList.remove('big'); $('zoom').showModal(); }; return f; };
function pick(entry) {
  S.now = entry; const { c, n } = entry; $('name').textContent = c.title; document.title = c.title + ' · Characters'; history.replaceState(null, '', '#' + encodeURIComponent(n + '/' + c.id));
  document.querySelectorAll('#list button').forEach((b) => b.setAttribute('aria-current', b.dataset.k === n + '/' + c.id));
  $('files').innerHTML = c.files.map((f) => `<a download href="${url('file', n, c.id, f)}">${esc(f)}</a>`).join('');
  $('sheets').replaceChildren(...c.sheets.map((s) => picture(url('file', n, c.id, `sheets/${s}.png`), cap(s)))); $('sheets').parentElement.scrollTop = 0;
  const L = c.likeness, im = $('photo').querySelector('img'); $('main').classList.toggle('pair', c.source && $('pair').checked); $('pair').disabled = !c.source;
  if (c.source) { im.src = url('source', n, c.id); im.alt = 'Source picture of ' + c.title; } else im.removeAttribute('src');
  $('score').innerHTML = L ? `<b>${L.score.toFixed(1)} <small>/ 10</small></b><span>Face shape likeness, measured. 0 is an average face. Hair in the photo blurs the measurement: even an exact copy often gets only about 5.</span>` : '<span>No likeness score. Run the tool again with --redraw to add one.</span>';
  expression(); show();
}
function expression() {
  const v = $('expr').value, L = S.now?.c.likeness; S.want = v === 'photo' ? L?.expression || {} : EXPRESSIONS[v];
}
function list() {
  const q = $('find').value.trim().toLowerCase(), groups = S.folders.map((f, n) => ({ f, l: S.all.filter((e) => e.n === n && e.c.title.toLowerCase().includes(q)) })).filter((g) => g.l.length);
  $('list').innerHTML = groups.map(({ f, l }) => `${S.folders.length > 1 ? `<h2>${esc(f.name)}</h2>` : ''}${l.map(({ c, n }) => `<button data-k="${esc(n + '/' + c.id)}" aria-current="${S.now?.c === c}"><i style="${c.sheets.includes('overview') ? `background-image:url('${url('file', n, c.id, 'sheets/overview.png').replace(/'/g, '%27')}');background-position:54% 44%` : ''}"></i>${esc(c.title)}${c.likeness ? `<em title="likeness out of 10">${c.likeness.score.toFixed(1)}</em>` : ''}</button>`).join('')}`).join('') || '<h2>No match</h2>';
  $('list').querySelectorAll('button').forEach((b) => { b.onclick = () => pick(S.all.find((e) => e.n + '/' + e.c.id === b.dataset.k)); });
}
$('expr').innerHTML = '<option value="photo">As in picture</option>' + Object.keys(EXPRESSIONS).map((e) => `<option value="${e}">${cap(e)}</option>`).join('');
$('expr').onchange = expression; $('pair').onchange = () => { $('main').classList.toggle('pair', !!S.now?.c.source && $('pair').checked); }; $('spin').onchange = (e) => { controls.autoRotate = e.target.checked; }; $('find').oninput = list;
for (const b of $('part').children) b.onclick = () => { S.part = b.dataset.v; if (S.now) show(); };
for (const b of $('angle').children) b.onclick = () => look(b.dataset.v);
$('zoom').onclick = (e) => { if (e.target.tagName === 'IMG') $('zoom').classList.toggle('big'); else $('zoom').close(); };
window.__viewer = { S, camera };

try {
  const r = await fetch('/characters/list.json'); if (!r.ok) throw new Error('list: ' + r.status); S.folders = await r.json(); S.all = S.folders.flatMap((f, n) => f.characters.map((c) => ({ c, n })));
  if (!S.all.length) { $('list').innerHTML = ''; $('say').textContent = 'No characters yet. Make some with: npm run characters -- <folder of pictures>'; }
  else { list(); let k = ''; try { k = decodeURIComponent(location.hash.slice(1)); } catch { /* bad link */ } pick(S.all.find((e) => e.n + '/' + e.c.id === k) || S.all[0]); }
} catch (e) { $('say').textContent = 'The characters could not be listed: ' + e.message; }
fit();
