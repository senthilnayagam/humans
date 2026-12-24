#!/usr/bin/env python3
# How MediaPipe's landmarks answer to a GNM face -> public/gnm/landmarks.bin (src/face/photofit.js)
#   node tools/gnm/landmarks.mjs <work dir>  &&  python3 tools/gnm/fit_landmarks.py <work dir> [out dir]
# For every landmark: where the tracker sees it on the average face and how far it moves per GNM
# component (ridge regression that starts from the real mesh), then the main patterns of what is
# left over, which the photo fit may use up freely, and the size of the remaining noise.
import gzip, json, os, sys
import numpy as np

work = sys.argv[1]; out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), '../../public/gnm')
RIDGE, PATTERNS, USED = 30, 40, 468                       # the last ten landmarks are the irises
b = json.load(open(work + '/model.json')); D = json.load(open(work + '/faces.json'))
mean = np.array(b['mean']).reshape(-1, 3) * 1000; n = len(mean)
B = np.array(b['B']).reshape(-1, n, 3) * 1000; S = np.array(b['S']).reshape(-1, n, 3) * 1000; K = len(B)

def similarity(P, Q):
    p, q = P.mean(0), Q.mean(0); U, s, V = np.linalg.svd((Q - q).T @ (P - p)); d = np.sign(np.linalg.det(U @ V))
    R = U @ np.diag([1, 1, d]) @ V; k = (s * [1, 1, d]).sum() / ((P - p) ** 2).sum(); return k, R, q - k * R @ p

R2, C, Y = [], [], []
for q in D:
    c = np.array(q['c']); e = np.array([q['smile'].get(a, 0) for a in b['arkit']]); G = mean + np.tensordot(c, B, 1)
    k, R, t = similarity(G, np.array(q['X']).reshape(n, 3) * 1000)
    z = -(k * (G @ R.T) + t)[:, 2]; px = np.array(q['pts']).reshape(n, 2) - q['size'] / 2; px[:, 1] *= -1
    seen = (px * z[:, None] / q['focal'] - t[:2]) / k       # what the tracker saw, in the camera plane at the true depth
    R2.append(R[:2]); C.append(np.r_[1, c]); Y.append(seen - (G + np.tensordot(e, S, 1)) @ R[:2].T)
R2, C, Y = map(np.array, (R2, C, Y)); N = len(D)
A = np.einsum('iab,ik->iakb', R2, C).reshape(N * 2, -1)
sol = np.linalg.solve(A.T @ A + np.diag(np.repeat(np.r_[1e-3, np.full(K, RIDGE)], 3)), A.T @ Y.transpose(0, 2, 1).reshape(-1, n))
left = (Y.transpose(0, 2, 1).reshape(-1, n) - A @ sol).reshape(N, 2, n).transpose(0, 2, 1)
sol = sol.reshape(K + 1, 3, n).transpose(0, 2, 1); mean2, B2 = mean + sol[0], B + sol[1:]
F = np.einsum('ina,iab->inb', left[:, :USED], R2); F -= F.mean(1, keepdims=True); F = F.reshape(N, -1)
U, s, V = np.linalg.svd(F, full_matrices=False); P = np.zeros((PATTERNS, n, 3)); P[:, :USED] = (V[:PATTERNS] * s[:PATTERNS, None] / np.sqrt(N)).reshape(PATTERNS, USED, 3)
rest = F - (U[:, :PATTERNS] * s[:PATTERNS]) @ V[:PATTERNS]
noise = np.full(n, 9.); noise[:USED] = np.sqrt((rest.reshape(N, USED, 3) ** 2).sum(2).mean(0) / 2) + 0.15
assert all(np.isfinite(a).all() for a in (mean2, B2, P, noise))
# int16 in thousandths of a millimetre: mean (from the mesh), components, patterns, noise
q = lambda a: np.clip(np.round(a * 1000), -32767, 32767).astype('<i2')
raw = np.concatenate([q(a).ravel() for a in (mean2 - mean, B2, P, noise)]).tobytes()
with open(os.path.join(out, 'landmarks.bin'), 'wb') as f: f.write(gzip.compress(raw, 9, mtime=0))
print(f'{N} pictures; tracker off by {np.sqrt((Y[:, :USED] ** 2).sum(2).mean()):.2f} mm, {np.sqrt((left[:, :USED] ** 2).sum(2).mean()):.2f} mm after correction; {os.path.getsize(os.path.join(out, "landmarks.bin")) / 1e3:.0f} kB')
