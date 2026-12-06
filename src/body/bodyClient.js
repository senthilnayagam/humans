// Main-thread client for a small pool of body workers.
const pool = [];
let nextId = 1, rr = 0;
const pending = new Map();
const N = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));

function getWorker() {
  if (pool.length < N) {
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    w.onmessage = (e) => {
      const p = pending.get(e.data.id); pending.delete(e.data.id);
      if (!p) return;
      if (e.data.error) p.reject(new Error(e.data.error)); else p.resolve(e.data.data);
    };
    pool.push(w);
    return w;
  }
  return pool[rr++ % pool.length];
}

export function buildBody(params, voxel = 0.005) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, params: { ...params }, voxel });
  });
}
