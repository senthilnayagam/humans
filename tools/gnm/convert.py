# Packs Google's GNM Body and its head expressions for the browser: public/gnm/body.json,
# body.bin (gzipped), skin_masks.png and beard_masks.png.
#
#   python3 tools/gnm/convert.py <dir with gnm_body.npz and gnm_openxr_head.npz> [out dir]
#
# The two files (~700 MB) come from https://github.com/google/GNM (Apache-2.0) and are not kept in
# this repository. Needs numpy and Pillow.
#
# What is kept: the template, the leading identity components (skeleton, body, face), the collapsed
# 64-joint skin weights, UVs, and 52 ARKit-named face shapes made from GNM's 68 OpenXR ones.
# What is left out: the small remaining components, teeth/hand/eyeball identity, the 383-component
# expression basis, and the 24 twist helper joints.
#
# GNM's components have no names, so the sliders are derived here: each one is the smallest
# (most likely) set of coefficients that changes one body measurement and holds the others.
import gzip, json, os, sys
import numpy as np
from PIL import Image

SRC, OUT = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else 'public/gnm')
K_SKEL, K_BODY, K_FACE = 24, 40, 60
STEP = 5e-5        # metres per int16 step of the identity basis (per standard deviation)
FSTEP = 2e-5       # metres per int16 step of the face shapes

b = np.load(os.path.join(SRC, 'gnm_body.npz'), allow_pickle=False)
h = np.load(os.path.join(SRC, 'gnm_openxr_head.npz'), allow_pickle=False)
names = lambda f, k: [str(s) for s in f[k]]
bg = {n: b['vertex_groups'][i] > 0.5 for i, n in enumerate(names(b, 'vertex_group_names'))}
hg = {n: h['vertex_groups'][i] > 0.5 for i, n in enumerate(names(h, 'vertex_group_names'))}
T = b['template_vertex_positions'].astype(np.float64)
TJ = b['template_joint_positions'].astype(np.float64)
JN = names(b, 'joint_names')
ident = names(b, 'identity_names')
nV, nJ = len(T), len(TJ)
quads = b['quads'].astype(np.int64)

# ---------------------------------------------------------------- identity components, one unit = 1 sigma
def span(prefix):
    ix = [i for i, s in enumerate(ident) if s.startswith(prefix + '_')]
    assert ix == list(range(ix[0], ix[-1] + 1)), prefix
    return slice(ix[0], ix[-1] + 1)
VB, JB = b['vertex_identity_basis'], b['joint_identity_basis']
M = b['skeletal_pca_mapping'].astype(np.float64)       # sample z ~ N(0,1), skeleton coefficients = z @ M
s = span('skel')
skV = np.einsum('zk,kvc->zvc', M, VB[s].astype(np.float64)); skJ = np.einsum('zk,kjc->zjc', M, JB[s].astype(np.float64))
energy = (skV ** 2).sum((1, 2)); keep = np.argsort(-energy)[:K_SKEL]
print('skeleton energy kept %.4f' % (energy[keep].sum() / energy.sum()))
skV, skJ = skV[keep], skJ[keep]
def lead(prefix, k):
    s = span(prefix); s = slice(s.start, s.start + k)
    e = (VB[span(prefix)] ** 2).sum((1, 2)); print(prefix, 'energy kept %.4f' % (e[:k].sum() / e.sum()))
    return VB[s].astype(np.float64), JB[s].astype(np.float64)
boV, boJ = lead('body', K_BODY); faV, faJ = lead('face', K_FACE)
V = np.concatenate([skV, boV, faV]); J = np.concatenate([skJ, boJ, faJ])
K = len(V); part = {'skel': [0, K_SKEL], 'body': [K_SKEL, K_BODY], 'face': [K_SKEL + K_BODY, K_FACE]}
assert np.isfinite(V).all() and np.isfinite(J).all()

# ---------------------------------------------------------------- measurements -> sliders
# A measurement is linear in the vertices: the mean over some vertices of (offset . direction), in mm.
skin = bg['skin_exterior']; W = b['skinning_weights']; dom = W.argmax(0)
jid = {n: i for i, n in enumerate(JN)}
by = lambda *n: np.isin(dom, [jid[x] for x in n])
x, y, z = T.T; ax = np.abs(x); out = np.stack([np.sign(x), 0 * x, 0 * x], 1)
unit = lambda v: np.broadcast_to(np.array(v, float), T.shape)
def rel(mask, d):          # movement of these vertices beyond that of the bones they hang on
    d = d * mask[:, None] / max(1, mask.sum())
    return np.einsum('kvc,vc->k', V, d) * 1000 - np.einsum('kjc,jc->k', J, np.einsum('jv,vc->jc', W, d)) * 1000
def girth(a, c, *j):       # radial, around the bone a -> c
    m = skin & by(*j); A, B = TJ[jid[a]], TJ[jid[c]]; ab = B - A
    t = np.einsum('vc,c->v', T - A, ab) / (ab * ab).sum(); r = T - (A + t[:, None] * ab); r /= np.linalg.norm(r, axis=1, keepdims=True) + 1e-9
    return rel(m & (t > 0.15) & (t < 0.9), r)
both = lambda f, a, c, *j: 0.5 * (f('left_' + a, 'left_' + c, *['left_' + q for q in j]) + f('right_' + a, 'right_' + c, *['right_' + q for q in j]))
trunk = skin & by('hips', 'spine_1', 'spine_2', 'spine_3', 'left_leg', 'right_leg', 'left_shoulder', 'right_shoulder')
mean = lambda m, d: np.einsum('kvc,vc->k', V, d * m[:, None] / max(1, m.sum())) * 1000
joint = lambda n, c: J[:, jid[n], c] * 1000
top = np.argmax(np.where(skin, y, -1))
body_m = {
    'upperArm': both(girth, 'arm', 'elbow', 'arm'), 'foreArm': both(girth, 'elbow', 'hand', 'elbow'),
    'thigh': both(girth, 'leg', 'knee', 'leg'), 'calf': both(girth, 'knee', 'foot', 'knee'),
    'neck': girth('neck', 'head', 'neck'),
    'waist': rel(trunk & (y > 1.02) & (y < 1.12) & (ax > 0.09), out),
    'flank': rel(trunk & (y > 0.94) & (y < 1.02) & (ax > 0.11), out),
    'hips': rel(trunk & (y > 0.82) & (y < 0.93) & (ax > 0.11), out),
    'belly': rel(trunk & (y > 0.96) & (y < 1.10) & (z > 0.06) & (ax < 0.08), unit([0, 0, 1])),
    'bust': rel(trunk & (y > 1.20) & (y < 1.30) & (z > 0.06) & (ax > 0.05) & (ax < 0.13), unit([0, 0, 1])),
    'chestW': rel(trunk & (y > 1.18) & (y < 1.30) & (ax > 0.12), out),
    'seat': rel(trunk & (y > 0.84) & (y < 0.95) & (z < -0.05) & (ax > 0.02) & (ax < 0.12), unit([0, 0, -1])),
}
size_m = {
    'stature': V[:, top, 1] * 1000,
    'shoulderJ': 0.5 * (joint('left_arm', 0) - joint('right_arm', 0)),
    'legLen': 0.5 * (joint('left_leg', 1) + joint('right_leg', 1)),
    'armLen': 0.5 * (sum(np.sign(TJ[jid[S + '_hand'], 0]) * (joint(S + '_hand', 0) - joint(S + '_arm', 0)) - (joint(S + '_hand', 1) - joint(S + '_arm', 1)) for S in ('left', 'right'))) / np.sqrt(2),
}
f = lambda n, d, extra=True: mean(bg[n] & extra, d)
sides = lambda n: bg['left_' + n] | bg['right_' + n]
eye = 0.5 * (joint('left_eye', 1) + joint('right_eye', 1)); eyez = 0.5 * (joint('left_eye', 2) + joint('right_eye', 2))
up, fwd = unit([0, 1, 0]), unit([0, 0, 1])
nose = bg['nose_region'] & skin; lipU, lipL = bg['upper_lip'] & skin, bg['lower_lip'] & skin
midlip = ax < 0.012
face_m = {   # heights and depths are measured from the eyes
    'faceWidth': mean(sides('zygomatic_region'), out),
    'jawWidth': mean(sides('parotid_region') & (y < 1.545), out),
    'jawLength': eye - mean(bg['chin_region'] & (y < 1.495), up),
    'chin': mean(bg['chin_region'] & (z > 0.125), fwd) - eyez,
    'cheeks': mean(sides('cheek_region') & (y > 1.515), out + fwd) / np.sqrt(2) - eyez / np.sqrt(2),
    'noseWidth': mean(nose & (ax > 0.014) & (y < 1.575), out),
    'noseLength': eye - mean(nose & (ax < 0.008) & (y < 1.565), up),
    'noseSize': mean(nose & (z > 0.153), fwd) - eyez,
    'mouthWidth': mean((lipU | lipL) & (ax > 0.019), out),
    'lips': mean(lipU & midlip & (y > 1.538), up) - mean(lipL & midlip & (y < 1.529), up),
    'mouthHeight': mean(lipU | lipL, up) - eye,
    'eyeSpacing': 0.5 * (joint('left_eye', 0) - joint('right_eye', 0)),
    'browHeight': mean(sides('brow_region'), up) - eye,
    'browRidge': mean(sides('brow_region') | bg['middle_brow_region'], fwd) - eyez,
    'forehead': mean(bg['forehead_region'] & (y > 1.64) & (ax < 0.04), fwd) - eyez,
}
eyes_open = mean(sides('orbital_region') & (y > 1.606) & (y < 1.612), up) - mean(sides('orbital_region') & (y > 1.594) & (y < 1.60), up)
face_m['eyeSize'] = eyes_open

def solve(meas, parts, target, limit):
    cols = np.concatenate([np.arange(part[p][0], sum(part[p])) for p in parts])
    G = np.stack([meas[k] for k in meas])[:, cols]; t = np.array([target.get(k, 0.0) for k in meas])
    scale = np.linalg.norm(G, axis=1); Gn = G / scale[:, None]; tn = t / scale       # in sigmas of each measurement
    slack = np.array([0.02 if k in target else 0.4 for k in meas])      # the others may drift a little: a jaw
    c = np.einsum('mk,m->k', Gn, np.linalg.solve(np.einsum('ak,bk->ab', Gn, Gn) + np.diag(slack), tn))   # that widens alone is no real face
    c *= min(1, limit / np.linalg.norm(c))                               # stay among plausible people
    full = np.zeros(K); full[cols] = c; got = {k: round(float((meas[k] * full).sum()), 1) for k in target}
    return full, got
controls = {}
def control(name, meas, parts, target, limit=3.0):
    c, got = solve(meas, parts, target, limit); n = np.linalg.norm(c)
    print('  %-12s |c| %.2f sigma  wanted %s got %s' % (name, n, target, got))
    controls[name] = {'c': [round(float(v), 4) for v in c], 'sigma': round(float(n), 2)}
print('sliders, at +1:')
# weight is GNM's first body component itself
c = np.zeros(K); c[K_SKEL] = 2.0 * np.sign(body_m['waist'][K_SKEL]); controls['weight'] = {'c': c.tolist(), 'sigma': 2.0}
control('muscle', body_m, ['body'], {'upperArm': 7, 'foreArm': 4, 'thigh': 5, 'calf': 4, 'neck': 5, 'chestW': 8, 'bust': 6, 'waist': -6, 'flank': -6, 'belly': -10})
control('bust', body_m, ['body'], {'bust': 22})
control('belly', body_m, ['body'], {'belly': 26, 'waist': 6})
control('hips', body_m, ['body'], {'hips': 14, 'seat': 12, 'thigh': 5})
control('stature', size_m, ['skel'], {'stature': 100, 'legLen': 56, 'armLen': 33, 'shoulderJ': 6})
control('shoulders', size_m, ['skel'], {'shoulderJ': 14})
control('legs', size_m, ['skel'], {'legLen': 40})
# typical woman minus typical man, halved (applied as +1 / -1 around GNM's mixed average)
control('femaleBody', body_m, ['body'], {'upperArm': -3, 'foreArm': -2.5, 'neck': -5, 'waist': -10, 'flank': -7, 'hips': 5, 'bust': 16, 'seat': 6, 'thigh': 3, 'chestW': -8, 'belly': -4})
control('femaleSize', size_m, ['skel'], {'shoulderJ': -9})
control('femaleFace', face_m, ['face'], {'jawWidth': -2.5, 'jawLength': -2, 'browRidge': -1.2, 'browHeight': 0.8, 'noseSize': -1, 'noseWidth': -0.8, 'lips': 0.8, 'chin': -0.8, 'faceWidth': -1})
FACE = {'faceWidth': 5, 'jawWidth': 6, 'jawLength': 6, 'chin': 5, 'cheeks': 5, 'noseWidth': 3, 'noseLength': 5, 'noseSize': 4, 'mouthWidth': 4, 'lips': 4,
        'eyeSize': 1.6, 'eyeSpacing': 2.5, 'browHeight': 3, 'browRidge': 3}
for k, mm in FACE.items(): control(k, face_m, ['face'], {k: mm}, limit=4.0)

# ---------------------------------------------------------------- expressions
# The head file has the body's head topology in another vertex order, shifted; around the neck the
# points differ, so shapes are interpolated there from the nearest skin points.
comps = ['left_eye', 'right_eye', 'upper_teeth_and_gums', 'lower_teeth_and_gums', 'tongue']
Q = h['template_vertex_positions'].astype(np.float64); E = h['expression_basis'].astype(np.float64); EN = names(h, 'expression_names')
src = np.zeros((nV, 4), np.int64); sw = np.zeros((nV, 4)); hit = np.zeros(nV, bool)
off = []
for c in comps:
    i, j = np.where(bg[c])[0], np.where(hg[c])[0]; assert len(i) == len(j), c
    src[i, 0] = j; sw[i, 0] = 1; hit[i] = True; off.append(T[i] - Q[j])
off = np.concatenate(off); assert np.abs(off - off.mean(0)).max() < 2e-4; off = off.mean(0)
# interior skin (mouth, eye sockets) must not borrow from the lips' outside, so match by region
hs = np.where(hg['skin'])[0]; bs = np.where(bg['skin'] & bg['head'])[0]; far = 0
for a in range(0, len(bs), 400):
    i = bs[a:a + 400]; d = np.sqrt(((T[i, None] - (Q[hs] + off)[None]) ** 2).sum(2)); d += 0.02 * (bg['skin_exterior'][i, None] != hg['skin_exterior'][hs][None])
    k = np.argpartition(d, 4, axis=1)[:, :4]; dk = np.take_along_axis(d, k, 1); w = 1 / (dk + 1e-6) ** 2
    exact = dk.min(1) < 2e-4; w[exact] = (dk[exact] == dk[exact].min(1, keepdims=True)); w /= w.sum(1, keepdims=True)
    src[i] = hs[k]; sw[i] = w; hit[i] = True; far += (~exact).sum()
print('expression vertices interpolated: %d of %d' % (far, hit.sum()))
def shape(terms): # {openxr name: weight} -> (V, 3)
    d = sum(E[EN.index(n)] * w for n, w in terms.items()); return np.einsum('vk,vkc->vc', sw, d[src])
LR = lambda ark, xr: {ark + 'Left': {xr + '_l': 1}, ark + 'Right': {xr + '_r': 1}}
ARK = {**LR('browDown', 'brow_lowerer'), 'browInnerUp': {'inner_brow_raiser_l': 1, 'inner_brow_raiser_r': 1}, **LR('browOuterUp', 'outer_brow_raiser'),
    'cheekPuff': {'cheek_puff_l': 1, 'cheek_puff_r': 1}, **LR('cheekSquint', 'cheek_raiser'), **LR('eyeBlink', 'eyes_closed'),
    **LR('eyeLookDown', 'eyes_look_down'), 'eyeLookInLeft': {'eyes_look_right_l': 1}, 'eyeLookInRight': {'eyes_look_left_r': 1},
    'eyeLookOutLeft': {'eyes_look_left_l': 1}, 'eyeLookOutRight': {'eyes_look_right_r': 1}, **LR('eyeLookUp', 'eyes_look_up'),
    **LR('eyeSquint', 'lid_tightener'), **LR('eyeWide', 'upper_lid_raiser'),
    'jawForward': {'jaw_thrust': 1}, 'jawLeft': {'jaw_sideways_left': 1}, 'jawRight': {'jaw_sideways_right': 1}, 'jawOpen': {'jaw_drop': 1}, 'mouthClose': {'lips_toward': 1},
    **LR('mouthDimple', 'dimpler'), **LR('mouthFrown', 'lip_corner_depressor'), 'mouthFunnel': {'lip_funneler_' + q: 1 for q in ('lb', 'lt', 'rb', 'rt')},
    'mouthLeft': {'mouth_left': 1}, 'mouthRight': {'mouth_right': 1}, **LR('mouthLowerDown', 'lower_lip_depressor'), **LR('mouthPress', 'lip_pressor'),
    'mouthPucker': {'lip_pucker_l': 1, 'lip_pucker_r': 1}, 'mouthRollLower': {'lip_suck_lb': 1, 'lip_suck_rb': 1}, 'mouthRollUpper': {'lip_suck_lt': 1, 'lip_suck_rt': 1},
    'mouthShrugLower': {'chin_raiser_b': 1}, 'mouthShrugUpper': {'chin_raiser_t': 1}, **LR('mouthSmile', 'lip_corner_puller'), **LR('mouthStretch', 'lip_stretcher'),
    **LR('mouthUpperUp', 'upper_lip_raiser'), **LR('noseSneer', 'nose_wrinkler'), 'tongueOut': {'tongue_out': 1}}
assert len(ARK) == 52

# ---------------------------------------------------------------- skin weights: strongest four, 0..255
W = b['skinning_weights']; order = np.argsort(-W, axis=0)[:4].T; w4 = np.take_along_axis(W.T, order, 1).astype(np.float64)
assert (W.sum(0) - w4.sum(1)).max() < 1e-3; w4 /= w4.sum(1, keepdims=True)
q8 = np.floor(w4 * 255).astype(int); q8[:, 0] += 255 - q8.sum(1); assert (q8.sum(1) == 255).all() and q8.min() >= 0

# ---------------------------------------------------------------- sections
sections, blob = {}, bytearray()
def add(name, arr):
    arr = np.ascontiguousarray(arr)
    while len(blob) % 4: blob.append(0)
    sections[name] = {'type': str(arr.dtype), 'offset': len(blob), 'bytes': arr.nbytes}; blob.extend(arr.tobytes())
def planes(a): a = a.astype('<i2').reshape(-1).view(np.uint8); return np.concatenate([a[0::2], a[1::2]])
add('base', T.astype('<f4')); add('joints', TJ.astype('<f4')); add('jointBasis', J.astype('<f4'))
# neighbouring vertices move alike: storing the difference from the vertex before packs much smaller
q = np.round(V / STEP); assert np.abs(q).max() < 32767
face_only = bg['head']
hv = np.where(face_only)[0]; assert (np.abs(q[K_SKEL + K_BODY:][:, ~face_only]) == 0).all(), 'face components move the body'
delta = lambda a: np.diff(a, axis=1, prepend=0).astype(np.int64)
wrap = lambda a: ((a + 32768) % 65536 - 32768)
add('basis', planes(wrap(delta(q[:K_SKEL + K_BODY])))); add('faceBasis', planes(wrap(delta(q[K_SKEL + K_BODY:][:, hv]))))
add('headVerts', hv.astype('<u2')); add('quads', quads.astype('<u2'))
add('skinIndex', order.astype(np.uint8)); add('skinWeight', q8.astype(np.uint8))
uv = b['quad_uvs']; add('quadUV', np.round(np.clip(uv, 0, 1) * 65535).astype('<u2'))
region = np.zeros(nV, np.uint8)      # 0 skin outside, 1 eye sockets, 2 eye inside, 3 eye outside, 4 teeth, 5 gums, 6 tongue, 7 mouth lining
region[bg['skin'] & ~bg['skin_exterior']] = 1; region[bg['mouth_sock']] = 7; eyes = bg['left_eye'] | bg['right_eye']
region[eyes] = 2; region[eyes & bg['eye_exteriors']] = 3
region[bg['upper_teeth_and_gums'] | bg['lower_teeth_and_gums']] = 5; region[bg['teeth'] & ~bg['skin']] = 4; region[bg['tongue']] = 6
add('region', region)
shapes = []; idxs, ds = [], []; n0 = 0
for name, terms in ARK.items():
    d = np.round(shape(terms) / FSTEP).astype(int); assert np.abs(d).max() < 32767
    i = np.where(np.abs(d).max(1) > 1)[0]; shapes.append({'name': name, 'start': n0, 'n': len(i)}); n0 += len(i); idxs.append(i); ds.append(d[i])
add('shapeIndex', np.concatenate(idxs).astype('<u2')); add('shapeDelta', planes(np.concatenate(ds)))
el = bg['left_eye'] & bg['irises']; c = TJ[jid['left_eye']]
iris = float(np.percentile(np.linalg.norm((T[el] - c)[:, :2], axis=1), 98)); eyeR = float(np.linalg.norm(T[bg['left_eye'] & bg['scleras']] - c, axis=1).mean())
meta = {'source': 'GNM Body ' + str(b['version']) + ' (Google, Apache-2.0), modified', 'nV': nV, 'K': K, 'parts': part, 'step': STEP, 'faceStep': FSTEP,
        'height': float(T[skin, 1].max() - T[:, 1].min()), 'eye': {'radius': eyeR, 'iris': iris},
        'joints': [{'name': n, 'parent': int(p)} for n, p in zip(JN, b['joint_parent_indices'])], 'shapes': shapes, 'controls': controls, 'sections': sections}

# ---------------------------------------------------------------- skin masks: R lips, G brows and lash line, B redness
R = 2048
def smooth(m, n):
    a = m.astype(float); e = np.concatenate([quads[:, [k, (k + 1) % 4]] for k in range(4)]); e = np.concatenate([e, e[:, ::-1]])
    deg = np.bincount(e[:, 0], minlength=nV)
    for _ in range(n): a = 0.5 * a + 0.5 * np.bincount(e[:, 0], a[e[:, 1]], nV) / np.maximum(deg, 1)
    return a
lip = smooth(bg['upper_lip'] | bg['lower_lip'], 1)
tipnose = np.exp(-((T - T[np.argmax(np.where(nose, z, -1))]) ** 2).sum(1) / 0.013 ** 2)
cheek = np.exp(-(((ax - 0.042) / 0.017) ** 2 + ((y - 1.566) / 0.014) ** 2 + ((z - 0.118) / 0.03) ** 2))
red = np.clip(0.75 * tipnose + 0.7 * cheek + 0.55 * smooth(bg['ears'], 2), 0, 1)
lid = smooth(bg['eye_sockets'], 1)      # the socket starts at the lid margin
attr = np.stack([x, y, z, lip, red, lid], 1); buf = np.zeros((R, R, 6)); cover = np.zeros((R, R), bool)
sq = bg['skin'][quads].all(1)
for qd, quv in zip(quads[sq], uv[sq]):
    if not face_only[qd].any(): continue
    for tri in ((0, 1, 2), (0, 2, 3)):
        p = quv[list(tri)] * [R, -R] + [0, R] - 0.5; lo = np.maximum(np.floor(p.min(0)).astype(int) - 1, 0); hi = np.minimum(np.ceil(p.max(0)).astype(int) + 2, R)
        gx, gy = np.meshgrid(np.arange(lo[0], hi[0]), np.arange(lo[1], hi[1])); e1, e2 = p[1] - p[0], p[2] - p[0]; det = e1[0] * e2[1] - e1[1] * e2[0]
        if abs(det) < 1e-9: continue
        px, py = gx - p[0, 0], gy - p[0, 1]; u = (px * e2[1] - py * e2[0]) / det; v = (e1[0] * py - e1[1] * px) / det
        k = (u > -0.02) & (v > -0.02) & (u + v < 1.02); a = attr[qd[list(tri)]]
        buf[gy[k], gx[k]] = a[0] + u[k, None] * (a[1] - a[0]) + v[k, None] * (a[2] - a[0]); cover[gy[k], gx[k]] = True
X, Y, Z, Lp, Rd, Ld = np.moveaxis(buf, 2, 0); AX = np.abs(X)
# brow: hairs along an arch above the eye, thick at the nose and tapering outwards
t = np.clip((AX - 0.013) / (0.054 - 0.013), -0.2, 1.2)
arch = np.interp(t, [-0.2, 0, 0.35, 0.65, 1, 1.2], [1.6170, 1.6175, 1.6225, 1.6245, 1.6185, 1.6150]); half = np.interp(t, [-0.2, 0, 0.3, 0.7, 1, 1.2], [0.0, 0.0030, 0.0036, 0.0027, 0.0011, 0.0])
rng = np.random.default_rng(7); lat = rng.random((512, 64))
dy = (Y - arch) / np.maximum(half, 1e-5); lean = AX * 1000 - np.interp(t, [0, 1], [0.35, 1.6]) * (Y - arch) * 1000
def noise(a, c):
    i, j = np.floor(a).astype(int), np.floor(c).astype(int); fa, fc = a - i, c - j; g = lambda i, j: lat[i % 512, j % 64]
    return (g(i, j) * (1 - fa) + g(i + 1, j) * fa) * (1 - fc) + (g(i, j + 1) * (1 - fa) + g(i + 1, j + 1) * fa) * fc
hair = noise(lean * 2.2 + 100, dy * 1.2 + 10)
brow = np.clip(1.25 - np.abs(dy) - 0.35 * hair, 0, 1) * (0.35 + 0.65 * np.clip(hair * 1.8 - 0.2, 0, 1)) * np.clip((t + 0.12) / 0.2, 0, 1) * np.clip((1.12 - t) / 0.2, 0, 1)
brow = np.where(cover & (Z > 0.09) & (AX > 0.006), np.clip(brow * 1.25, 0, 1), 0)
lash = np.clip(1 - np.abs(Ld - 0.45) / 0.35, 0, 1) * cover * (Z > 0.1) * np.where(Y > 1.6035, 0.85, 0.3)
img = np.stack([np.clip(Lp, 0, 1) * cover, np.maximum(brow, lash), Rd * cover], 2)
Image.fromarray(np.round(img * 255).astype(np.uint8)).save(os.path.join(OUT, 'skin_masks.png'), optimize=True)
# beard masks: R moustache, G chin and the link to the moustache, B cheeks and jaw; drawn as short hairs
soft = lambda a, w: np.clip(a / w + 0.5, 0, 1)
hairs = 0.45 + 0.55 * np.clip(noise(AX * 1900 + 40, Y * 260) * 1.7 - 0.25, 0, 1); off_lip = np.clip(1 - 2.2 * np.clip(Lp, 0, 1), 0, 1) * cover * (Z > 0)
top = 1.5535 - np.clip((AX - 0.012) / 0.02, 0, 1) * 0.012; mous = soft(top - Y, 0.003) * soft(Y - 1.531, 0.006) * soft(0.031 - AX, 0.006)
throat = soft(Y - (1.472 + np.clip(0.11 - Z, 0, 0.1) * 0.5), 0.012)      # where the beard ends under the jaw
chin = np.maximum(soft(0.026 - AX, 0.010) * soft(1.519 - Y, 0.005), soft(0.0055 - np.abs(AX - 0.031), 0.005) * soft(1.541 - Y, 0.008)) * throat
line = np.interp(Z, [0.02, 0.05, 0.09, 0.125], [1.590, 1.556, 1.531, 1.522])   # sideburn to the corner of the mouth
jaw = soft(line - Y, 0.012) * soft(AX - 0.024, 0.010) * throat * soft(Z - 0.018, 0.012)
beard = np.stack([mous, chin, jaw], 2) * (hairs * off_lip)[..., None]
Image.fromarray(np.round(np.clip(beard, 0, 1) * 255).astype(np.uint8)).save(os.path.join(OUT, 'beard_masks.png'), optimize=True)

raw = gzip.compress(bytes(blob), 9, mtime=0)
open(os.path.join(OUT, 'body.bin'), 'wb').write(raw); json.dump(meta, open(os.path.join(OUT, 'body.json'), 'w'), separators=(',', ':'))
for k, s in sections.items(): print('  %-11s %7.2f MB raw %7.2f MB gz' % (k, s['bytes'] / 1e6, len(gzip.compress(bytes(blob[s['offset']:s['offset'] + s['bytes']]), 6)) / 1e6))
print('body.bin %.2f MB, body.json %.0f kB, masks %.0f kB' % (len(raw) / 1e6, os.path.getsize(os.path.join(OUT, 'body.json')) / 1e3, os.path.getsize(os.path.join(OUT, 'skin_masks.png')) / 1e3))
