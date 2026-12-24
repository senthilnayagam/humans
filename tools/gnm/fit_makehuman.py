# Lays MakeHuman's base mesh over the GNM body so that MakeHuman hair, clothes, brows and lashes
# fit GNM characters: every MakeHuman vertex becomes a point on a GNM triangle plus an offset.
# Writes public/gnm/mhfit.bin (gzipped). Run after convert.py:
#
#   python3 tools/gnm/fit_makehuman.py <dir with gnm_body.npz> [public dir]
#
# 1. pose and scale MakeHuman's average adult to GNM's joints, 2. pull it onto the GNM surface with
# smoothed closest-point steps, 3. store where each vertex landed.
import gzip, json, os, sys
import numpy as np
SRC, PUB = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else 'public')
np.seterr(all='ignore')  # Accelerate raises false floating-point flags; results are checked below

# ---------------------------------------------------------------- the two meshes
meta = json.load(open(os.path.join(PUB, 'mh/body.json'))); raw = gzip.decompress(open(os.path.join(PUB, 'mh/body.bin'), 'rb').read())
def sec(n):
    s = meta['sections'][n]; return np.frombuffer(raw, s['type'], s['bytes'] // np.dtype(s['type']).itemsize, s['offset'])
N, NB, K = meta['nKept'], meta['nBody'], meta['K']
lohi = sec('basis').astype(np.int32); n = len(lohi) // 2; basis = (lohi[:n] | (lohi[n:] << 8)).astype(np.uint16).astype(np.int16).reshape(K, N, 3) * meta['step']
coef = sec('coef').reshape(-1, K); names = meta['targets']
wt = {}
for g in ('female', 'male'):
    for r, rv in (('caucasian', .4), ('african', .3), ('asian', .3)): wt[f'{r}-{g}-young'] = rv / 2
    wt[f'universal-{g}-young-averagemuscle-averageweight'] = 0.5
wt['female-young-averagemuscle-averageweight-averagecup-averagefirmness'] = 0.5
a = sum(coef[names.index(k)] * v for k, v in wt.items() if k in names)
M = sec('base').reshape(N, 3).astype(float) + np.einsum('k,kvc->vc', a, basis)
MQ = sec('quadV').reshape(-1, 4).astype(int); MI = sec('skinIndex').reshape(N, 4).astype(int); MW = sec('skinWeight').reshape(N, 4) / 255.0

b = np.load(os.path.join(SRC, 'gnm_body.npz'), allow_pickle=False)
T = b['template_vertex_positions'].astype(float); J = dict(zip(map(str, b['joint_names']), b['template_joint_positions'].astype(float)))
vg = {str(k): b['vertex_groups'][i] > 0.5 for i, k in enumerate(b['vertex_group_names'])}
GQ = b['quads'].astype(int); ext = vg['skin_exterior']; GQ = GQ[ext[GQ].all(1)]
s = np.ptp(T[ext, 1]) / np.ptp(M[:NB, 1]); M = (M - [0, M[:NB, 1].min(), 0]) * s

def normals(P, Q):
    nr = np.zeros_like(P); c = np.cross(P[Q[:, 2]] - P[Q[:, 0]], P[Q[:, 3]] - P[Q[:, 1]])
    for k in range(4): np.add.at(nr, Q[:, k], c)
    return nr / (np.linalg.norm(nr, axis=1, keepdims=True) + 1e-12)
GN = normals(T, GQ)

# ---------------------------------------------------------------- 1. pose to GNM's joints
part = {'Hips': 'hips', 'Spine': 'spine_1', 'Spine1': 'spine_2', 'Spine2': 'spine_3', 'Neck': 'neck', 'Head': 'head', 'Shoulder': 'shoulder', 'Arm': 'arm', 'ForeArm': 'elbow', 'Hand': 'hand', 'UpLeg': 'leg', 'Leg': 'knee', 'Foot': 'foot', 'ToeBase': 'toe_base'}
def gname(m):
    if m in part: return part[m]
    side, rest = ('left', m[4:]) if m.startswith('Left') else ('right', m[5:])
    return f'{side}_{part[rest]}' if rest in part else f'{side}_hand_{rest[4:-1].lower()}_{rest[-1]}'
bones = meta['bones']; heads = {q['name']: M[q['head']].mean(0) for q in bones}; tails = {q['name']: M[q['tail']].mean(0) for q in bones}
nxt = {'Hips': 'Spine', 'Spine': 'Spine1', 'Spine1': 'Spine2', 'Spine2': 'Neck', 'Neck': 'Head'}
for S in ('Left', 'Right'): nxt.update({S + 'Shoulder': S + 'Arm', S + 'Arm': S + 'ForeArm', S + 'ForeArm': S + 'Hand', S + 'Hand': S + 'HandMiddle1', S + 'UpLeg': S + 'Leg', S + 'Leg': S + 'Foot', S + 'Foot': S + 'ToeBase'})
def rot(u, v):
    u, v = u / np.linalg.norm(u), v / np.linalg.norm(v); c = np.cross(u, v); d = u @ v; X = np.array([[0, -c[2], c[1]], [c[2], 0, -c[0]], [-c[1], c[0], 0]]); return np.eye(3) + X + X @ X / (1 + d)
# face landmarks: where the same expressions move both faces most, and the outermost points
fm = meta['face']; grp = fm['groups']; fr = open(os.path.join(PUB, 'mh/face.bin'), 'rb').read(); fr = gzip.decompress(fr) if fr[:2] == b'\x1f\x8b' else fr
def mhmove(unit):
    d = np.zeros((N, 3))
    for t in fm['targets']:
        if t['unit'] != unit: continue
        ix = np.frombuffer(fr, '<u2', t['n'], t['offset']); d[ix] += np.frombuffer(fr, '<i2', t['n'] * 3, t['offset'] + t['n'] * 2 + (2 if t['n'] % 2 else 0)).reshape(-1, 3) / 3
    d[NB:] = 0; return np.linalg.norm(d, axis=1)
gmeta = json.load(open(os.path.join(PUB, 'gnm/body.json'))); gr = gzip.decompress(open(os.path.join(PUB, 'gnm/body.bin'), 'rb').read())
def gmove(shape):
    q = next(x for x in gmeta['shapes'] if x['name'] == shape); si, sd = gmeta['sections']['shapeIndex'], gmeta['sections']['shapeDelta']; tot = sd['bytes'] // 2
    ix = np.frombuffer(gr, '<u2', si['bytes'] // 2, si['offset'])[q['start']:q['start'] + q['n']]; by = np.frombuffer(gr, np.uint8, sd['bytes'], sd['offset']); v = (by[:tot] | (by[tot:].astype(np.uint16) << 8)).astype(np.int16).reshape(-1, 3)[q['start']:q['start'] + q['n']]
    d = np.zeros(len(T)); d[ix] = np.linalg.norm(v, axis=1); d[~vg['skin']] = 0; return d
peak = lambda P, d, f=0.85: P[d > f * d.max()].mean(0)
corner = lambda P, m, sg: P[np.where(m)[0][np.argmax(sg * P[m, 0])]]
LM, LG = [], []
bodyM = np.arange(N) < NB; hm = bodyM & (M[:, 1] > heads['Head'][1]); hg = ext & (T[:, 1] > J['head'][1] - 0.02)
def pair(a, b): LM.append(a); LG.append(b)
for S, sg in (('left', 1), ('right', -1)):
    cs = S.capitalize()
    pair(M[grp['joint-l-eye' if sg > 0 else 'joint-r-eye']].mean(0), J[S + '_eye'])
    pair(peak(M, mhmove(f'eye-{S}-closure')), peak(T, gmove('eyeBlink' + cs)))
    k = hm & (np.abs(M[:, 1] - M[grp['joint-l-eye'], 1].mean()) < 0.05); g = hg & (np.abs(T[:, 1] - J['left_eye'][1]) < 0.05); pair(corner(M, k, sg), corner(T, g, sg))     # ear
nm, ng = np.where(hm)[0][M[hm, 2].argmax()], np.where(hg)[0][T[hg, 2].argmax()]; pair(M[nm], T[ng])                                                                       # nose tip
lipsG = vg['upper_lip'] | vg['lower_lip']; front = lambda P, m, lo, hi: np.where(m & (np.abs(P[:, 0]) < 0.004) & (P[:, 1] > lo) & (P[:, 1] < hi))[0]
# lip line: between nose and chin on the midline, the front point that moves least as the mouth opens and most to either side of it
om = mhmove('mouth-open'); mid = front(M, hm & (M[:, 2] > M[nm, 2] - 0.035), M[nm, 1] - 0.075, M[nm, 1] - 0.012); mid = mid[np.argsort(-M[mid, 1])]; jump = np.argmax(np.diff(om[mid])); pair(M[mid[jump:jump + 2]].mean(0), T[lipsG & (np.abs(T[:, 0]) < 0.004) & (T[:, 2] > T[lipsG, 2].max() - 0.006)].mean(0))
chin = lambda P, m, y, z: P[(k := np.where(m & (np.abs(P[:, 0]) < 0.006) & (P[:, 2] > z - 0.035) & (P[:, 1] < y - 0.03))[0])[P[k, 2].argmax()]]
pair(chin(M, bodyM & (M[:, 1] > M[nm, 1] - 0.1), LM[-1][1], M[nm, 2]), chin(T, ext & (T[:, 1] > T[ng, 1] - 0.1), LG[-1][1], T[ng, 2]))
pair(corner(M[:, [1, 0, 2]], bodyM, 1)[[1, 0, 2]] * [0, 1, 1], corner(T[:, [1, 0, 2]], ext, 1)[[1, 0, 2]] * [0, 1, 1])                                                     # crown
LM, LG = np.stack(LM), np.stack(LG)
A = {}
for q in bones:
    m = q['name']; h0, h1 = heads[m], J[gname(m)]
    if m == 'Head':      # similarity through the face landmarks; they are matched exactly below
        c0, c1 = LM.mean(0), LG.mean(0); U, D, Vt = np.linalg.svd((LM - c0).T @ (LG - c1)); R = Vt.T @ np.diag([1, 1, np.sign(np.linalg.det(Vt.T @ U.T))]) @ U.T; k = D.sum() / ((LM - c0) ** 2).sum()
        A[m] = (R * k, c1 - R @ c0 * k); continue
    if m in nxt: e0, e1 = heads[nxt[m]], J[gname(nxt[m])]
    elif 'Hand' in m and m[-1].isdigit(): f = m[:-1] + str(int(m[-1]) + 1); e0 = heads.get(f, tails[m]); e1 = J[gname(f)]
    else: e0, e1 = tails[m], None
    if e1 is None: A[m] = (np.eye(3), h1 - h0); continue
    k = np.clip(np.linalg.norm(e1 - h1) / np.linalg.norm(e0 - h0), 0.6, 1.6); R = rot(e0 - h0, e1 - h1) * k; A[m] = (R, h1 - R @ h0)
Rs = np.stack([A[q['name']][0] for q in bones]); ts = np.stack([A[q['name']][1] for q in bones])
P = sum(MW[:, j, None] * (np.einsum('vab,vb->va', Rs[MI[:, j]], M) + ts[MI[:, j]]) for j in range(4)) / MW.sum(1, keepdims=True)
# bend the head so the landmarks meet (thin-plate style, fading below the jaw)
h = [q['name'] for q in bones].index('Head'); La = LM @ A['Head'][0].T + A['Head'][1]; ker = lambda X, Y: np.linalg.norm(X[:, None] - Y[None], axis=2)
c = np.linalg.solve(-ker(La, La) + 1e-3 * np.eye(len(La)) * -1, LG - La); hw = (MW * (MI == h)).sum(1); P += hw[:, None] * np.einsum('vl,lc->vc', -ker(P, La), c)
print('landmarks, mm apart before bending:', (1000 * np.linalg.norm(La - LG, axis=1)).round(1).tolist())
P0 = P.copy()

# ---------------------------------------------------------------- 2. onto the surface
e = np.concatenate([MQ[:, [k, (k + 1) % 4]] for k in range(4)]); e = np.unique(np.sort(e, 1), axis=0); e = np.concatenate([e, e[:, ::-1]]); deg = np.maximum(np.bincount(e[:, 0], minlength=NB), 1)
lap = lambda v: np.stack([np.bincount(e[:, 0], v[e[:, 1], c], NB) for c in range(v.shape[1])], 1) / deg[:, None]
gi = np.where(ext)[0]
CELL = 0.03
def nearest(X, Y, k=1, NX=None, NY=None, reach=1):   # grid search; normals that disagree push a candidate away
    grid = {}; key = np.floor(Y / CELL).astype(int)
    order = np.lexsort(key.T); ks = key[order]; cut = np.where(np.any(np.diff(ks, axis=0) != 0, 1))[0] + 1
    for g in np.split(order, cut): grid[tuple(key[g[0]])] = g
    kx = np.floor(X / CELL).astype(int); idx = np.full((len(X), k), -1); dist = np.full((len(X), k), np.inf)
    ox = np.lexsort(kx.T); cut = np.where(np.any(np.diff(kx[ox], axis=0) != 0, 1))[0] + 1; off = [(i, j, l) for i in range(-reach, reach + 1) for j in range(-reach, reach + 1) for l in range(-reach, reach + 1)]
    for g in np.split(ox, cut):
        c = kx[g[0]]; cand = [grid[t] for t in ((c[0] + i, c[1] + j, c[2] + l) for i, j, l in off) if t in grid]
        if not cand: continue
        cand = np.concatenate(cand); d = np.linalg.norm(X[g, None] - Y[None, cand], axis=2)
        if NX is not None: d = d + 0.02 * np.clip(0.6 - np.einsum('ac,bc->ab', NX[g], NY[cand]), 0, None)
        kk = min(k, len(cand)); o = np.argpartition(d, kk - 1, axis=1)[:, :kk]; dd = np.take_along_axis(d, o, 1); r = np.argsort(dd, 1); idx[g, :kk] = cand[np.take_along_axis(o, r, 1)]; dist[g, :kk] = np.take_along_axis(dd, r, 1)
    return idx, dist
B = P[:NB].copy(); steps = [80] * 6 + [40] * 6 + [20] * 6 + [8] * 6 + [3] * 6 + [1] * 4
for it, sm in enumerate(steps):
    nr = normals(B, MQ); i, d = nearest(B, T[gi], 1, nr, GN[gi]); i, d = i[:, 0], d[:, 0]; ok = d < (0.045 if it < 12 else 0.02)
    t = gi[np.maximum(i, 0)]; agree = np.einsum('vc,vc->v', nr, GN[t]); ok &= agree > 0.2
    v = T[t] - B; n_ = GN[t]; v = n_ * np.einsum('vc,vc->v', v, n_)[:, None]      # slide freely along the surface
    w = ok.astype(float)[:, None]; num, den = v * w, w.copy()
    for _ in range(sm): num, den = 0.5 * num + 0.5 * lap(num), 0.5 * den + 0.5 * lap(den)
    B += num / np.maximum(den, 1e-3) * np.minimum(1, den * 4)
    if it % 6 == 5 or it == len(steps) - 1: print('step %2d: on surface %.1f%%, median %.2f mm, p95 %.2f mm' % (it + 1, 100 * ok.mean(), 1000 * np.median(np.abs(np.einsum('vc,vc->v', T[t] - B, n_))[ok]), 1000 * np.percentile(np.abs(np.einsum('vc,vc->v', T[t] - B, n_))[ok], 95)))
def closest(p, a, b_, c):       # closest points on triangles, as barycentric coordinates
    ab, ac = b_ - a, c - a; ap = p - a; dot = lambda x, y: np.einsum('...c,...c->...', x, y)
    d00, d01, d11, d20, d21 = dot(ab, ab), dot(ab, ac), dot(ac, ac), dot(ap, ab), dot(ap, ac); den = np.maximum(d00 * d11 - d01 ** 2, 1e-18)
    v, w = (d11 * d20 - d01 * d21) / den, (d00 * d21 - d01 * d20) / den; best = np.stack([1 - v - w, v, w], -1); inside = (best >= 0).all(-1)
    opts = []
    for i0, i1, o, dr in ((0, 1, a, ab), (0, 2, a, ac), (1, 2, b_, c - b_)):
        t = np.clip(dot(p - o, dr) / np.maximum(dot(dr, dr), 1e-18), 0, 1); q = np.zeros(t.shape + (3,)); q[..., i0] = 1 - t; q[..., i1] = t; opts.append(q)
    tri = np.stack([a, b_, c], -2); cand = np.stack([best] + opts, 0); pt = np.einsum('ofk,fkc->ofc', cand, tri); dd = np.linalg.norm(pt - p, axis=-1); dd[0][~inside] = np.inf
    k = dd.argmin(0); r = np.arange(len(k)); return cand[k, r], dd[k, r]
def attach(X, Y, tris, cand, valid):   # nearest triangle of mesh Y around each point's candidate vertices
    of = [[] for _ in range(len(Y))]
    for f, t in enumerate(tris):
        for q in t: of[q].append(f)
    tri, bary, far = np.zeros((len(X), 3), int), np.zeros((len(X), 3)), np.zeros(len(X))
    for v in range(len(X)):
        c = cand[v][valid[v]]; assert len(c), v
        f = tris[sorted({x for q in c for x in of[q]})]; bc, d = closest(X[v], Y[f[:, 0]], Y[f[:, 1]], Y[f[:, 2]]); k = d.argmin(); tri[v], bary[v], far[v] = f[k], bc[k], d[k]
    return tri, bary, far
split = lambda Q: np.concatenate([Q[:, [0, 1, 2]], Q[:, [0, 2, 3]]])
GT, MT = split(GQ), split(MQ)
# helper vertices (what clothes are fitted to) hover over a patch of skin: they go along with it, at
# the height they have in MakeHuman's own pose (skin and helpers bend by different weights in step 1);
# those far out (skirts, long hair) follow the skin around them on average
i, d = nearest(M[NB:], M[:NB], 8, reach=4); valid = i >= 0; print('helpers without body nearby:', int((~valid.any(1)).sum())); i = np.maximum(i, 0)
w = 1 / (d + 0.004) ** 2; w[~valid] = 0; w /= np.maximum(w.sum(1, keepdims=True), 1e-12); loose = P0[NB:] + np.einsum('vk,vkc->vc', w, (B - P0[:NB])[i])
ht, hb, hd = attach(M[NB:], M[:NB], MT, i, valid); n0, n1 = normals(M[:NB], MQ), normals(B, MQ); on = lambda X: np.einsum('vk,vkc->vc', hb, X[ht])
u0, u1 = on(n0), on(n1); u0 /= np.linalg.norm(u0, axis=1, keepdims=True); u1 /= np.linalg.norm(u1, axis=1, keepdims=True)
o = M[NB:] - on(M[:NB]); up = np.einsum('vc,vc->v', o, u0)[:, None]; tight = on(B) + u1 * up + (o - u0 * up)
f = np.clip((hd - 0.02) / 0.03, 0, 1)[:, None]; P[NB:] = tight * (1 - f) + loose * f
P[:NB] = B; assert np.isfinite(P).all()

# ---------------------------------------------------------------- 3. attach to the nearest triangle
near, _ = nearest(P, T[gi], 6, np.concatenate([normals(B, MQ), np.zeros((N - NB, 3))]), GN[gi], reach=6)
tri, bary, far = attach(P, T, GT, gi[np.maximum(near, 0)], near >= 0)
at = np.einsum('vk,vkc->vc', bary, T[tri]); off = P - at
snap = np.arange(N) < NB; snap &= far < 0.004; off[snap] = 0                      # body points this close lie on the skin
print('body points on the skin %.1f%%, others up to %.0f mm; helpers up to %.0f mm' % (100 * snap[:NB].mean(), 1000 * far[:NB].max(), 1000 * far[NB:].max()))
F = at + off; L0 = np.linalg.norm(P0[e[:, 0]] - P0[e[:, 1]], axis=1); L1 = np.linalg.norm(F[e[:, 0]] - F[e[:, 1]], axis=1); r = L1 / np.maximum(L0, 1e-9)
print('edge stretch p1 %.2f, median %.2f, p99 %.2f' % tuple(np.percentile(r, [1, 50, 99])))
# and back: the MakeHuman vertex nearest to each GNM skin vertex (which skin a garment hides)
sk = np.where(vg['skin'])[0]; back = np.zeros(len(T), int); i, d = nearest(T[sk], F[:NB], 1, GN[sk] * ext[sk, None], normals(F[:NB], MQ), reach=2); back[sk] = np.maximum(i[:, 0], 0); print('back map p99 %.1f mm' % (1000 * np.percentile(d, 99)))
out = b''.join([tri.astype('<u2').tobytes(), np.round(bary[:, 1:] * 65535).astype('<u2').tobytes(), np.round(off / 5e-5).astype('<i2').tobytes(), back.astype('<u2').tobytes()])
assert np.abs(off).max() / 5e-5 < 32767
z = gzip.compress(out, 9, mtime=0); open(os.path.join(PUB, 'gnm/mhfit.bin'), 'wb').write(z); print('mhfit.bin %.0f kB' % (len(z) / 1e3))
if len(sys.argv) > 3: np.savez(sys.argv[3], F=F, P0=P0, MQ=MQ)
