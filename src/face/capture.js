// Live face capture: MediaPipe Face Landmarker (Apache-2.0, runs in the browser) reads a webcam or
// a video file and gives ARKit-named blendshape scores plus the head's rotation, which drive a
// character's FaceRig. A performance can be recorded and replayed as a face track.
import * as THREE from 'three';
import { ARKIT } from './arkit.js';

const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

// one tracker per use: 'VIDEO' follows a face from frame to frame, 'IMAGE' looks at single photos
const landmarkers = {};
export function getLandmarker(runningMode = 'VIDEO') {
  if (!landmarkers[runningMode]) {
    landmarkers[runningMode] = (async () => {
      const { FilesetResolver, FaceLandmarker } = await import('@mediapipe/tasks-vision');
      const fs = await FilesetResolver.forVisionTasks(WASM);
      return FaceLandmarker.createFromOptions(fs, {
        baseOptions: { modelAssetPath: MODEL, delegate: runningMode === 'IMAGE' ? 'CPU' : 'GPU' },
        runningMode, numFaces: runningMode === 'IMAGE' ? 2 : 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
      });
    })();
    landmarkers[runningMode].catch(() => { delete landmarkers[runningMode]; });
  }
  return landmarkers[runningMode];
}

const SWAP = (n) => (n.endsWith('Left') ? n.slice(0, -4) + 'Right' : n.endsWith('Right') ? n.slice(0, -5) + 'Left' : n);

export class FaceCapture {
  constructor() {
    this.video = null; this.preview = null; this.face = null; this.running = false;
    this.mirror = true; this.smooth = 0.5; this.headAmount = 1;
    this.w = new Float32Array(ARKIT.length); this.q = new THREE.Quaternion();
    this.recording = null; this.t0 = 0;
    this.index = new Map(ARKIT.map((n, i) => [n, i]));
    this.onStatus = () => {};
  }

  // source: 'webcam' or a File (video)
  async start(face, source = 'webcam') {
    this.stop();
    this.face = face;
    this.onStatus('loading face tracker…');
    const lm = await getLandmarker();
    const v = document.createElement('video');
    v.playsInline = true; v.muted = true; v.autoplay = true;
    if (source === 'webcam') {
      v.srcObject = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' }, audio: false });
      this.mirror = true;
    } else {
      v.src = URL.createObjectURL(source); v.loop = true;
      this.mirror = false;
    }
    await v.play();
    // small preview in the corner
    v.style.cssText = `position:fixed;left:12px;bottom:44px;width:200px;border-radius:6px;z-index:20;opacity:.9;${this.mirror ? 'transform:scaleX(-1);' : ''}`;
    document.body.appendChild(v);
    this.video = v; this.running = true; this.t0 = performance.now();
    this.onStatus(source === 'webcam' ? 'face capture: webcam' : 'face capture: ' + source.name);
    let last = -1;
    const tick = () => {
      if (!this.running) return;
      if (v.readyState >= 2 && v.currentTime !== last) {
        last = v.currentTime;
        const r = lm.detectForVideo(v, performance.now());
        if (r.faceBlendshapes?.length) this._apply(r);
      }
      requestAnimationFrame(tick);
    };
    tick();
  }

  _apply(r) {
    const k = 1 - this.smooth * 0.8;
    for (const c of r.faceBlendshapes[0].categories) {
      const name = this.mirror ? SWAP(c.categoryName) : c.categoryName;
      const i = this.index.get(name); if (i === undefined) continue;
      this.w[i] += (c.score - this.w[i]) * k;
    }
    if (r.facialTransformationMatrixes?.length) {
      const m = new THREE.Matrix4().fromArray(r.facialTransformationMatrixes[0].data);
      const q = new THREE.Quaternion().setFromRotationMatrix(m);
      if (this.mirror) { q.y = -q.y; q.z = -q.z; }
      this.q.slerp(q, k);
    }
    if (this.face) {
      this.face.capture = this.w;
      this.face.headRot = new THREE.Quaternion().slerp(this.q, this.headAmount);
    }
    if (this.recording) this.recording.push({ t: (performance.now() - this.t0) / 1000, w: Array.from(this.w, (x) => +x.toFixed(3)), q: this.q.toArray().map((x) => +x.toFixed(4)) });
  }

  record(on) {
    if (on) { this.recording = []; this.t0 = performance.now(); return null; }
    const rec = this.recording; this.recording = null;
    return rec ? { fps: rec.length / Math.max(0.001, rec[rec.length - 1]?.t || 1), names: ARKIT, frames: rec } : null;
  }

  stop() {
    this.running = false;
    if (this.video) { this.video.srcObject?.getTracks?.().forEach((t) => t.stop()); this.video.remove(); this.video = null; }
    if (this.face) { this.face.capture = null; this.face.headRot = null; }
    this.face = null;
  }
}

// Play a recorded face track on a FaceRig (loops).
export class FaceTrack {
  constructor(track) { this.track = track; this.t = 0; this.w = new Float32Array(ARKIT.length); this.q = new THREE.Quaternion(); }
  sample(dt) {
    const f = this.track.frames; if (!f.length) return;
    this.t = (this.t + dt) % f[f.length - 1].t;
    let i = 0; while (i < f.length - 1 && f[i + 1].t < this.t) i++;
    const a = f[i], b = f[Math.min(i + 1, f.length - 1)], u = b.t > a.t ? (this.t - a.t) / (b.t - a.t) : 0;
    for (let k = 0; k < this.w.length; k++) this.w[k] = a.w[k] + (b.w[k] - a.w[k]) * u;
    this.q.fromArray(a.q).slerp(new THREE.Quaternion().fromArray(b.q), u);
  }
}
