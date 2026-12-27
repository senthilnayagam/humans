import * as T from 'three';
import { createHuman, createCrowd } from '@muonium/humans';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
export async function start(renderer, id) {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(39, 1, 0.05, 150);
  const controls = new OrbitControls(camera, renderer.domElement);
  document.body.appendChild(renderer.domElement);
  const resize = () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  resize();
  onresize = resize;
  scene.background = new T.Color('#dfe8ec');
  scene.fog = new T.Fog('#dfe8ec', 25, 70);
  scene.add(new T.HemisphereLight(0xfff7ed, 0xbad0df, 1.8));
  const key = new T.DirectionalLight(0xfff3df, 2.25);
  key.position.set(4, 8, 5);
  scene.add(key);
  const rim = new T.DirectionalLight(0xe0f3ff, 1.4);
  rim.position.set(-3, 2, -4);
  scene.add(rim);
  function box(parent, color, w, h, d, x, y, z) {
    const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), new T.MeshStandardMaterial({ color }));
    parent.add(mesh);
    mesh.position.set(x, y, z);
    return mesh;
  }
  function view(x, y, z, h = 1) {
    camera.position.set(x, y, z);
    controls.target.set(0, h, 0);
    controls.update();
  }
  function seat(parent, x, z) {
    const anchor = new T.Group();
    parent.add(anchor);
    anchor.position.set(x, 0, z);
    box(anchor, 0x245364, 0.52, 0.11, 0.48, 0, 0.38, 0.085);
    box(anchor, 0x245364, 0.52, 0.75, 0.09, 0, 0.79, -0.155);
    box(anchor, 0x163043, 0.33, 0.33, 0.26, 0, 0.165, 0);
    return anchor;
  }
  function train(parent) {
    box(parent, 0xf5f7f8, 28, 2.9, 2.7, 0, 1.4, -5);
    box(parent, 0x214878, 28, 0.29, 2.73, 0, 0.42, -5);
    for (let i = -6; i <= 6; i++) {
      box(parent, 0x193549, 1.74, 1, 0.055, i * 2, 1.65, -3.63);
      box(parent, 0x65859b, 1.61, 0.87, 0.06, i * 2, 1.65, -3.62);
    }
  }
  box(scene, 0xabbabe, 120, 0.1, 120, 0, id === 'driver' ? -0.38 : -0.06, 0);
  const cart = new T.Group();
  scene.add(cart);
  let actor,
    passenger,
    elapsed = 0,
    move = () => {};
  const begin = performance.now();
  if (['platform', 'crowd', 'dense'].includes(id)) {
    const dense = id === 'dense',
      platform = id === 'platform';
    actor = await createCrowd({
      count: dense ? 200 : platform ? 18 : 50,
      quality: dense ? 'lightweight' : 'adaptive',
      behaviour: platform ? 'waiting' : 'walking',
      limits: { boneUpdates: dense ? 50 : 30 },
      spacing: 1.25,
    });
    if (platform) {
      train(cart);
      box(scene, 0xfebd32, 36, 0.013, 0.25, 0, 0, -2.72);
      for (let i = -10; i <= 10; i++) box(scene, 0xf6f3e9, 0.62, 0.013, 0.065, i, 0, -2.36);
      const passing = new T.Object3D();
      passing.position.set(0, 1.55, -3.5);
      cart.add(passing);
      actor.people.forEach((p, i) => {
        p.object.rotation.y = Math.PI;
        p.object.position.x += ((i % 3) - 1) * 0.19;
        p.object.position.z += 0.2 * Math.sin(i * 29);
      });
      actor.react(passing, 'neutral');
      move = (t) => (cart.position.x = 6 * Math.sin(t * 0.3));
      view(5, 3.2, 7);
    } else {
      view(dense ? 14 : 9, dense ? 14 : 8, dense ? 23 : 14);
      let direction = 1;
      actor.goTo([0, 0, 2]);
      move = (t) => {
        const sign = Math.cos(t * 0.6) > 0 ? 1 : -1;
        if (sign !== direction) {
          direction = sign;
          actor.goTo([0, 0, sign * 2]);
        }
      };
    }
  } else {
    const drive = id === 'driver',
      seated = drive || id === 'passenger';
    actor = await createHuman({
      seed: 42,
      sex: 1,
      age: 35,
      height: 1.75,
      quality: id === 'portrait' ? 'cinematic' : 'high',
      portable: id === 'webgpu',
      outfit: drive ? 'uniform' : 'casual',
      shirt: drive ? '#e3eff4' : '#14626c',
    });
    view(0.85, 1.29, 2.95, 0.94);
    if (seated) {
      const anchor = seat(cart, 0, 0);
      actor.sit(anchor);
      passenger = actor;
      view(2.3, 1.4, 1.9, 0.78);
      if (drive) {
        box(cart, 0x164472, 1.6, 0.23, 2.6, 0, -0.135, 0);
        box(cart, 0xe7e9eb, 1.6, 0.5, 0.72, 0, 0.25, 0.94);
        box(cart, 0x1d3744, 1.54, 0.14, 0.55, 0, 0.58, 0.87);
        for (const x of [-0.7, 0.7])
          for (const z of [-0.89, 0.89]) box(cart, 0x164472, 0.045, 1.56, 0.045, x, 0.78, z);
        box(cart, 0x164472, 1.6, 0.08, 2.25, 0, 1.6, 0);
        for (let i = -12; i <= 12; i++) box(scene, 0xffdc70, 0.13, 0.01, 0.95, -1.35, -0.32, 2 * i);
        view(3.5, 1.9, 2.3, 0.77);
        move = (t) => {
          const z = 7 * Math.sin(t * 0.4);
          cart.position.z = z;
          cart.rotation.y = 0.22 * Math.sin(t);
          camera.position.z += z - controls.target.z;
          controls.target.z = z;
          controls.update();
        };
      }
    } else if (id === 'gait') {
      view(2, 1.85, 6);
      actor.object.position.x = -2;
      actor.walkTo([2, 0, 0]);
      move = () => {
        if (actor.state === 'idle')
          actor.object.position.x > 0 ? actor.runTo([-2, 0, 0]) : actor.walkTo([2, 0, 0]);
      };
    } else if (id === 'tracking') {
      const ball = new T.Mesh(new T.SphereGeometry(0.1), new T.MeshStandardMaterial({ color: 0xe86629 }));
      scene.add(ball);
      actor.lookAt(ball);
      view(1.5, 1.7, 4.1);
      move = (t) => ball.position.set(1.18 * Math.sin(t * 1.7), 1.55 + 0.35 * Math.cos(t * 2), 0.75);
    } else actor.express('smile');
  }
  if (!passenger) scene.add(actor.object);
  const creation = performance.now() - begin;
  let prev,
    frames = 0,
    animation = 0,
    t0;
  const info = document.querySelector('small');
  renderer.setAnimationLoop((now) => {
    const dt = prev == null ? 0 : Math.min(0.1, (now - prev) / 1000);
    prev = now;
    elapsed += dt;
    move(elapsed);
    const start = performance.now();
    actor.update(dt, camera);
    if (frames >= 12) animation += performance.now() - start;
    renderer.render(scene, camera);
    if (++frames === 12) t0 = performance.now();
    if (frames === 72) {
      const { render, memory } = renderer.info;
      window.metrics = {
        id,
        backend: renderer.backend?.isWebGPUBackend
          ? 'WebGPU'
          : renderer.backend
            ? 'WebGL fallback'
            : 'WebGL2',
        creation,
        animation: animation / 60,
        fps: 60000 / (performance.now() - t0),
        calls: render.drawCalls ?? render.calls,
        triangles: render.triangles,
        geometries: memory.geometries,
        textures: memory.textures,
        heapMB: performance.memory?.usedJSHeapSize / 1048576,
      };
      info.textContent = window.metrics.backend + '  /  ' + Math.round(window.metrics.fps) + ' FPS';
    }
  });
  window.demo = { actor, renderer, scene, camera, cart };
}
