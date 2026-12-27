import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
export function importGLB(bytes, { base = '', loader = new GLTFLoader() } = {}) {
  return loader.parseAsync(bytes, base);
}
export async function exportGLB(person, { animations = [] } = {}) {
  const root = clone(person.object ?? person);
  root.updateMatrixWorld(true);
  try {
    return await new GLTFExporter().parseAsync(root, { binary: true, animations, trs: true });
  } finally {
    root.traverse((o) => o.skeleton?.dispose());
  }
}
