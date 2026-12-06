import { buildBodyData } from './build.js';

self.onmessage = (e) => {
  const { id, params, voxel } = e.data;
  try {
    const d = buildBodyData(params, voxel);
    self.postMessage({ id, data: d }, [d.position.buffer, d.normal.buffer, d.index.buffer, d.skinIndex.buffer, d.skinWeight.buffer]);
  } catch (err) {
    self.postMessage({ id, error: String(err && err.stack || err) });
  }
};
