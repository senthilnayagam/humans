// cannon-es world: ground, obstacles, throwable balls, character proxies.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
// fixed-seed noise so every load draws the same texture
let _rs = 777; const _rnd = () => ((_rs = (_rs * 1664525 + 1013904223) >>> 0) / 4294967296);

export const G = { GROUND: 1, WORLD: 2, BALL: 4, RAG: 8, PROXY: 16 };

export class PhysicsWorld {
  constructor(scene) {
    this.scene = scene;
    const w = this.world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.81, 0) });
    w.broadphase = new CANNON.SAPBroadphase(w);
    w.allowSleep = true;
    w.solver.iterations = 14;
    w.defaultContactMaterial.friction = 0.5;
    w.defaultContactMaterial.restitution = 0.15;
    const ground = new CANNON.Body({ mass: 0, collisionFilterGroup: G.GROUND, collisionFilterMask: G.BALL | G.RAG });
    ground.addShape(new CANNON.Plane());
    ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    w.addBody(ground);
    this.boxes = []; this.balls = [];
    this.clothWorld = { boxes: [], spheres: [], wind: new THREE.Vector3(1.5, 0, 0.5) };
    this.acc = 0;
    this.onStep = [];
  }

  addBox(pos, size, { rotY = 0, rotX = 0, color = '#8a7a66', name = 'Box' } = {}) {
    const half = new CANNON.Vec3(size[0] / 2, size[1] / 2, size[2] / 2);
    const body = new CANNON.Body({ mass: 0, collisionFilterGroup: G.WORLD, collisionFilterMask: G.BALL | G.RAG });
    body.addShape(new CANNON.Box(half));
    body.position.set(...pos);
    body.quaternion.setFromEuler(rotX, rotY, 0);
    this.world.addBody(body);
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(0,0,0,${_rnd() * 0.08})`; g.fillRect(_rnd() * 128, _rnd() * 128, 6, 2); }
    g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 4; g.strokeRect(2, 2, 124, 124);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 }));
    mesh.position.set(...pos); mesh.quaternion.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
    mesh.castShadow = mesh.receiveShadow = true; mesh.name = name;
    this.scene.add(mesh);
    const q = mesh.quaternion.clone();
    this.clothWorld.boxes.push({ center: mesh.position.clone(), half: new THREE.Vector3(...size).multiplyScalar(0.5), quat: q, qinv: q.clone().invert() });
    this.boxes.push({ body, mesh });
  }

  throwBall(from, dir, speed = 14, r = 0.11) {
    const body = new CANNON.Body({ mass: 2.2, collisionFilterGroup: G.BALL, collisionFilterMask: G.GROUND | G.WORLD | G.BALL | G.RAG | G.PROXY, linearDamping: 0.05, angularDamping: 0.2 });
    body.addShape(new CANNON.Sphere(r));
    body.position.set(from.x, from.y, from.z);
    body.velocity.set(dir.x * speed, dir.y * speed, dir.z * speed);
    body.isBall = true;
    this.world.addBody(body);
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(Math.random(), 0.65, 0.5), roughness: 0.35 }));
    mesh.castShadow = true; this.scene.add(mesh);
    const ball = { body, mesh, r, sphere: { center: mesh.position, r }, age: 0 };
    this.balls.push(ball);
    this.clothWorld.spheres.push(ball.sphere);
    if (this.balls.length > 25) this.removeBall(this.balls[0]);
    return ball;
  }

  removeBall(b) {
    this.world.removeBody(b.body); this.scene.remove(b.mesh); b.mesh.geometry.dispose();
    this.balls.splice(this.balls.indexOf(b), 1);
    this.clothWorld.spheres.splice(this.clothWorld.spheres.indexOf(b.sphere), 1);
  }

  // fixed 60 Hz step; callbacks run before each substep
  step(dt) {
    this.acc += Math.min(dt, 0.1);
    const h = 1 / 60;
    let n = 0;
    while (this.acc >= h && n < 4) {
      for (const f of this.onStep) f(h);
      this.world.step(h);
      this.acc -= h; n++;
    }
    for (const b of this.balls) { b.mesh.position.copy(b.body.position); b.mesh.quaternion.copy(b.body.quaternion); }
    return n;
  }
}

// Capsule as a chain of spheres (cannon has no capsule shape).
export function addCapsule(body, a, b, r, nSph) {
  const L = a.distanceTo(b);
  const n = nSph || Math.max(2, Math.ceil(L / (r * 1.1)) + 1);
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const p = a.clone().lerp(b, t);
    body.addShape(new CANNON.Sphere(r), new CANNON.Vec3(p.x, p.y, p.z));
  }
}

// Kinematic proxies so thrown balls bounce off animated characters; a hard hit
// triggers that character's ragdoll.
export class ProxySet {
  constructor(pw, ch, onHit) {
    this.pw = pw; this.ch = ch; this.bodies = [];
    for (const c of ch.colliders) {
      const body = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, collisionFilterGroup: G.PROXY, collisionFilterMask: G.BALL });
      const L = c.a.distanceTo(c.b);
      addCapsule(body, new THREE.Vector3(0, -L / 2, 0), new THREE.Vector3(0, L / 2, 0), c.r);
      body.addEventListener('collide', (e) => {
        if (!e.body.isBall) return;
        const v = e.contact.getImpactVelocityAlongNormal();
        if (Math.abs(v) > 3.5) onHit(ch, e.body, c.bone);
      });
      pw.world.addBody(body);
      this.bodies.push({ body, c, prev: new THREE.Vector3() });
    }
  }
  sync(h) {
    const up = new THREE.Vector3(0, 1, 0), d = new THREE.Vector3(), q = new THREE.Quaternion(), mid = new THREE.Vector3();
    for (const p of this.bodies) {
      mid.copy(p.c.a).add(p.c.b).multiplyScalar(0.5);
      d.copy(p.c.b).sub(p.c.a).normalize();
      q.setFromUnitVectors(up, d);
      if (!p.init) { p.prev.copy(mid); p.init = true; }
      // start the step where it was; the solver's integration carries it to `mid`
      p.body.position.set(p.prev.x, p.prev.y, p.prev.z);
      p.body.velocity.set((mid.x - p.prev.x) / h, (mid.y - p.prev.y) / h, (mid.z - p.prev.z) / h);
      p.prev.copy(mid);
      p.body.quaternion.set(q.x, q.y, q.z, q.w);
    }
  }
  setEnabled(on) { for (const p of this.bodies) p.body.collisionFilterMask = on ? G.BALL : 0; }
  dispose() { for (const p of this.bodies) this.pw.world.removeBody(p.body); }
}
