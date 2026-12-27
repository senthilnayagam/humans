import * as CANNON from 'cannon-es';
export const G = { GROUND: 1, WORLD: 2, BALL: 4, RAG: 8, PROXY: 16 };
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
