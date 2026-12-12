# Convert MakeHuman/MPFB assets (CC0) into public/mh/body.bin + body.json for the
# realistic body generator (src/body/mhbody.js).
#
#   python3 tools/mh/convert.py <mpfb2 checkout> <makehuman checkout's makehuman/data/eyes> <out dir>
#
# Morph targets: the macro targets (ethnic x gender x age, universal gender x age x muscle x
# weight, height, breast cup/firmness) are stacked and compressed with an SVD. Shape =
# base + sum_k (targetWeights . C)_k * basis_k. Each basis vector is scaled by its largest
# coefficient over random bodies and quantised to 0.1 mm, then stored as two byte planes and
# gzipped (about 1.6 MB). Error against the exact blend: under 0.6 mm.
import gzip, glob, json, os, re, sys, random
import numpy as np

MPFB, EYES, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
SYS = sys.argv[4] if len(sys.argv) > 4 else None  # MakeHuman system assets pack (CC0), unzipped
D = os.path.join(MPFB, 'src/mpfb/data/')
sys.path.insert(0, os.path.dirname(__file__))
from macro import weights  # noqa: E402

# ---------------------------------------------------------------- base mesh
V, VT, faces, groups = [], [], [], {}
g = None
for line in open(D + '3dobjs/base.obj'):
    p = line.split()
    if not p: continue
    if p[0] == 'v': V.append([float(x) for x in p[1:4]])
    elif p[0] == 'vt': VT.append([float(x) for x in p[1:3]])
    elif p[0] == 'g': g = p[1]
    elif p[0] == 'f':
        f = [(int(t.split('/')[0]) - 1, int(t.split('/')[1]) - 1) for t in p[1:]]
        faces.append((g, f))
        s = groups.setdefault(g, set())
        for vi, _ in f: s.add(vi)
V = np.array(V, np.float64)
print('base verts', len(V), 'y range (dm)', V[:, 1].min(), V[:, 1].max())
NBODY = 13380

# ---------------------------------------------------------------- rig
rig = json.load(open(D + 'rigs/standard/rig.mixamo.json'))['bones']
extra = []  # helper vertices the rig or the eyes need, appended after the body vertices
def need(vs):
    out = []
    for v in vs:
        if v < NBODY: out.append(v)
        else:
            if v not in extra: extra.append(v)
            out.append(NBODY + extra.index(v))
    return out
bones = []
for name, b in rig.items():
    ends = {}
    for e in ('head', 'tail'):
        d = b[e]
        vs = d['vertex_indices'] if d['strategy'] == 'MEAN' else sorted(groups[d['cube_name']])
        ends[e] = need(vs)
    bones.append({'name': name.replace('mixamorig:', ''), 'parent': (b['parent'] or '').replace('mixamorig:', '') or None,
                  'head': ends['head'], 'tail': ends['tail']})
# parents before children
order, seen = [], set()
while len(order) < len(bones):
    for b in bones:
        if b['name'] not in seen and (b['parent'] is None or b['parent'] in seen):
            order.append(b); seen.add(b['name'])
bones = order

# ---------------------------------------------------------------- eyes (each eye vertex is a base helper vertex)
eye_map = [int(l) for l in open(EYES + '/low-poly.mhclo').read().split('verts 0')[1].split()]
EV, EVT, EF = [], [], []
for line in open(EYES + '/low-poly.obj'):
    p = line.split()
    if not p: continue
    if p[0] == 'v': EV.append(1)
    elif p[0] == 'vt': EVT.append([float(x) for x in p[1:3]])
    elif p[0] == 'f': EF.append([(int(t.split('/')[0]) - 1, int(t.split('/')[1]) - 1) for t in p[1:]])
eye_src = need(eye_map)

# ---------------------------------------------------------------- proxies (hair, brows, lashes, teeth, tongue)
# MakeHuman .mhclo: each proxy vertex = sum of 3 weighted base vertices + an offset scaled by the
# distance between two reference vertices per axis. The refs are kept (and morphed) like the body.
ASSETS = []
if SYS:
    def parse_mhclo(path):
        refs, scale, zdepth, on, dl, dels = [], {}, 50, False, False, []
        for l in open(path):
            p = l.split()
            if not p or p[0].startswith('#'): continue
            if p[0] == 'verts': on = True; continue
            if on and re.match(r'^-?\d', p[0]):
                if len(p) >= 9: refs.append(([int(x) for x in p[:3]], [float(x) for x in p[3:6]], [float(x) for x in p[6:9]]))
                else: refs.append(([int(p[0])] * 3, [1.0, 0, 0], [0.0, 0, 0]))
                continue
            if p[0] in ('delete_verts', 'weights', 'offsets'): on = False
            if p[0] == 'delete_verts': dl = True; continue
            if dl and re.match(r'^\d', p[0]):
                j = 0
                while j < len(p):
                    if j + 2 < len(p) and p[j + 1] == '-': dels.extend(range(int(p[j]), int(p[j + 2]) + 1)); j += 3
                    else: dels.append(int(p[j])); j += 1
                continue
            if p[0] != 'delete_verts': dl = False
            if p[0] in ('x_scale', 'y_scale', 'z_scale'): scale[p[0][0]] = (int(p[1]), int(p[2]), float(p[3]))
            if p[0] == 'z_depth': zdepth = int(p[1])
        return refs, scale, zdepth, [d for d in dels if d < NBODY]
    def parse_obj(path):
        v, vt, f = 0, [], []
        for l in open(path):
            p = l.split()
            if not p: continue
            if p[0] == 'v': v += 1
            elif p[0] == 'vt': vt.append([float(x) for x in p[1:3]])
            elif p[0] == 'f': f.append([(int(t.split('/')[0]) - 1, int(t.split('/')[1]) - 1 if '/' in t and t.split('/')[1] else 0) for t in p[1:]])
        return v, vt, f
    CATS = [('hair', ['afro01', 'bob01', 'bob02', 'braid01', 'long01', 'ponytail01', 'short01', 'short02', 'short03', 'short04']),
            ('eyebrows', ['eyebrow%03d' % i for i in range(1, 13)]), ('eyelashes', ['eyelashes01', 'eyelashes02', 'eyelashes03', 'eyelashes04']),
            ('teeth', ['teeth_base']), ('tongue', ['tongue01'])]
    jobs = [(cat, nm, os.path.join(SYS, cat, nm), None) for cat, names in CATS for nm in names]
    CLOTHES = json.load(open(os.path.join(os.path.dirname(__file__), 'clothes.json')))
    for nm, c in CLOTHES.items():
        for root in (os.path.join(SYS, 'clothes'), os.path.join(SYS, '..', 'mhpacks', 'x', 'clothes'), '/tmp/mhpacks/x/clothes'):
            if os.path.isdir(os.path.join(root, nm)): jobs.append(('clothes', nm, os.path.join(root, nm), c)); break
    for cat, nm, d, cinfo in jobs:
            mh = glob.glob(d + '/*.mhclo')[0]
            refs, scale, zdepth, dels = parse_mhclo(mh)
            nv, vt, f = parse_obj(glob.glob(d + '/*.obj')[0])
            assert nv == len(refs), (nm, nv, len(refs))
            tex = [t for t in glob.glob(d + '/*.png') if 'normal' not in t and 'bump' not in t and '_ao' not in t]
            mm = glob.glob(d + '/*.mhmat')
            if mm:
                for l in open(mm[0]):
                    if l.startswith('diffuseTexture'):
                        f_ = os.path.join(d, os.path.basename(l.split(None, 1)[1].strip()))
                        if os.path.exists(f_): tex = [f_]
            ASSETS.append({'dir': d, 'cat': cat, 'name': nm, 'slot': cinfo['slot'] if cinfo else cat, 'label': cinfo['label'] if cinfo else nm, 'dels': dels, 'refs': [(need(r), w, o) for r, w, o in refs],
                           'scale': {k: (need([a])[0], need([b])[0], den) for k, (a, b, den) in scale.items()},
                           'zdepth': zdepth, 'vt': vt, 'f': f, 'tex': tex[0] if tex else None})
    print('proxies', len(ASSETS))

FACE_GROUPS = {g_: need(sorted(groups[g_])) for g_ in ('joint-mouth', 'joint-l-eye', 'joint-r-eye', 'joint-jaw')}
keep = list(range(NBODY)) + extra
NK = len(keep)
print('kept verts', NK, '(helpers', len(extra), ')')

# ---------------------------------------------------------------- render mesh (body faces, split at UV seams)
def render_mesh(face_list, src_of):
    key2i, src, uv, idx = {}, [], [], []
    for f in face_list:
        ids = []
        for vi, ti in f:
            k = (vi, ti)
            if k not in key2i:
                key2i[k] = len(src); src.append(src_of(vi)); uv.append(VT_[ti])
            ids.append(key2i[k])
        for i in range(1, len(ids) - 1): idx += [ids[0], ids[i], ids[i + 1]]
    return np.array(src, np.uint16), np.array(uv, np.float32), np.array(idx, np.uint32)
VT_ = VT
body_src, body_uv, body_idx = render_mesh([f for g_, f in faces if g_ == 'body'], lambda v: v)
VT_ = EVT
eye_src_r, eye_uv, eye_idx = render_mesh(EF, lambda v: eye_src[v])
print('body render verts', len(body_src), 'tris', len(body_idx) // 3, '| eye verts', len(eye_src_r), 'tris', len(eye_idx) // 3)

# ---------------------------------------------------------------- skin weights (top 4 per kept vertex)
W = json.load(open(D + 'rigs/standard/weights.mixamo.json'))['weights']
bone_index = {b['name']: i for i, b in enumerate(bones)}
per = [[] for _ in range(len(V))]
for bname, lst in W.items():
    bi = bone_index[bname.replace('mixamorig:', '')]
    for vi, w in lst: per[vi].append((w, bi))
head_i = bone_index['Head']
si = np.zeros((NK, 4), np.uint8); sw = np.zeros((NK, 4), np.float32)
for k, vi in enumerate(keep):
    l = sorted(per[vi], reverse=True)[:4] or [(1.0, head_i)]
    t = sum(w for w, _ in l)
    for j, (w, b) in enumerate(l): si[k, j] = b; sw[k, j] = w / t
sw8 = np.round(sw * 255).astype(np.uint8)

# ---------------------------------------------------------------- targets -> SVD basis
files = sorted(glob.glob(D + 'targets/macrodetails/*.gz') + glob.glob(D + 'targets/macrodetails/height/*.gz')
               + [f for f in glob.glob(D + 'targets/breast/*.gz') if re.search('cup|firmness', f)])
kidx = {v: k for k, v in enumerate(keep)}
names, M = [], []
for f in files:
    v = np.zeros((NK, 3), np.float32); n = 0
    for l in gzip.open(f, 'rt'):
        p = l.split()
        if len(p) == 4 and int(p[0]) in kidx:
            v[kidx[int(p[0])]] = [float(x) * 0.1 for x in p[1:]]; n += 1
    if n: names.append(os.path.basename(f).replace('.target.gz', '')); M.append(v.ravel())
M = np.array(M)
print('targets', M.shape)
K = 96
U, S_, Vt = np.linalg.svd(M, full_matrices=False)
B = Vt[:K]; C = M @ B.T  # target -> coefficients
random.seed(1); rows = []
for _ in range(400):
    r = np.random.dirichlet([1, 1, 1]); race = dict(zip(['african', 'asian', 'caucasian'], r))
    w = weights(random.random(), random.uniform(0.0, 1.0), random.random(), random.random(), random.random(), random.random(), random.random(), race)
    rows.append([w.get(n, 0) for n in names])
mc = np.abs(np.array(rows) @ C).max(0) * 1.25 + 1e-9
STEP = 0.0001
Q = np.round(B * mc[:, None] / STEP).astype(np.int32)
assert Q.min() >= -32768 and Q.max() <= 32767, (Q.min(), Q.max())
Q16 = Q.astype(np.int16)
planes = Q16.view(np.uint8).reshape(-1, 2).T.copy()
basis_bytes = planes.tobytes()
coef = (C / mc[None, :] * 1.0).astype(np.float32)  # weight . coef -> integer-unit multipliers for Q*STEP

# ---------------------------------------------------------------- write
os.makedirs(OUT, exist_ok=True)
base = (V[keep] * 0.1).astype(np.float32)
sections, off, blob = {}, 0, bytearray()
def add(name, arr):
    global off
    b = arr.tobytes()
    pad = (-len(blob)) % 4; blob.extend(b'\0' * pad)
    sections[name] = {'offset': len(blob), 'bytes': len(b), 'type': str(arr.dtype), 'shape': list(arr.shape)}
    blob.extend(b)
add('base', base)
add('coef', coef)
add('basis', np.frombuffer(basis_bytes, np.uint8))
add('skinIndex', si); add('skinWeight', sw8)
bq = [f for g_, f in faces if g_ == 'body']
add('quadV', np.array([[v for v, _ in f] for f in bq], np.uint16))
add('quadT', np.array([[t for _, t in f] for f in bq], np.uint16))
add('vt', np.array(VT, np.float32))
# nipples (MPFB aureolae mask at each body vertex's UV, grown by one ring): garments are built over
# a copy of the body with these flattened, so clothes don't show them
from PIL import Image as _Im
_au = np.array(_Im.open(D + 'textures/mpfb_aureolae.jpg').convert('L'), np.float32) / 255
_AR = _au.shape[0]
nip = np.zeros(NK, np.uint8)
for g_, f in faces:
    if g_ != 'body': continue
    for v, t in f:
        u_, w_ = VT[t]
        if _au[min(_AR - 1, int((1 - w_) * _AR)), min(_AR - 1, int(u_ * _AR))] > 0.25: nip[v] = 1
grow = nip.copy()
for g_, f in faces:
    if g_ == 'body' and any(nip[v] for v, _ in f):
        for v, _ in f: grow[v] = 1
nip = grow
print('nipple verts', int(nip.sum()))
add('nipple', nip)
add('eyeSrc', eye_src_r); add('eyeUV', eye_uv); add('eyeIndex', eye_idx)
open(os.path.join(OUT, 'body.bin'), 'wb').write(gzip.compress(bytes(blob), 9))
meta = {'source': 'MakeHuman base mesh hm08, targets, mixamo rig/weights (MPFB2) and low-poly eyes; CC0 1.0',
        'nBody': NBODY, 'nKept': NK, 'K': K, 'step': STEP, 'targets': names, 'bones': bones, 'sections': sections}
json.dump(meta, open(os.path.join(OUT, 'body.json'), 'w'), separators=(',', ':'))
print('wrote', os.path.getsize(os.path.join(OUT, 'body.bin')) / 1e6, 'MB bin,', os.path.getsize(os.path.join(OUT, 'body.json')) / 1e3, 'kB json')

# ---------------------------------------------------------------- skin mask atlas (1024 RGBA png)
# R lips, G eyebrows (painted from the eyebrow-target vertices), B finger/toe nails. No alpha:
# canvases premultiply it, which would wipe the other channels.
from PIL import Image, ImageDraw, ImageFilter
TEX = D + 'textures/'
R = 1024
def mask(name): return Image.open(TEX + 'mpfb_' + name + '.jpg').convert('L').resize((R, R), Image.LANCZOS)
nails = Image.fromarray(np.maximum(np.array(mask('fingernails')), np.array(mask('toenails'))))
# brows: a soft arch above each eye (eye centre from the eye helper vertices), per vertex,
# rasterised into UV space with barycentric interpolation
def eye_centre(side):
    vs = [v for v in groups['helper-%s-eye' % side]]
    return V[vs].mean(0)
inten = np.zeros(len(V))
for side in ('l', 'r'):
    ex, ey, ez = eye_centre(side)
    sgn = 1 if ex > 0 else -1
    for vi in range(NBODY):
        x, y, z = V[vi]
        if z < ez - 0.25 or (x - ex) * sgn < -0.30 or (x - ex) * sgn > 0.36: continue
        t = (x - ex) * sgn  # inner (-) .. outer (+), dm
        yc = ey + 0.30 + 0.05 * (1 - (t / 0.33) ** 2) - (0.03 if t > 0.2 else 0)
        half = 0.055 if t < 0 else 0.055 - 0.03 * (t / 0.36)
        dist = abs(y - yc)
        val = max(0.0, 1 - max(0.0, dist - half * 0.5) / (half * 0.8))
        fade = min(1.0, (0.36 - t) / 0.08, (t + 0.30) / 0.08)
        inten[vi] = max(inten[vi], val * fade)
brow_v = {v for v in range(NBODY) if inten[v] > 0}
barr = np.zeros((R, R), np.float32)
for g_, f in faces:
    if g_ != 'body' or not any(inten[v] > 0 for v, _ in f): continue
    for tri_ in ((0, 1, 2), (0, 2, 3)):
        pts = np.array([[VT[f[k][1]][0] * R, (1 - VT[f[k][1]][1]) * R] for k in tri_])
        vals = np.array([inten[f[k][0]] for k in tri_])
        x0, y0 = np.floor(pts.min(0)).astype(int); x1, y1 = np.ceil(pts.max(0)).astype(int)
        xs, ys = np.meshgrid(np.arange(max(0, x0), min(R, x1 + 1)) + 0.5, np.arange(max(0, y0), min(R, y1 + 1)) + 0.5)
        (ax, ay), (bx, by), (cx, cy) = pts
        den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(den) < 1e-9: continue
        l1 = ((by - cy) * (xs - cx) + (cx - bx) * (ys - cy)) / den
        l2 = ((cy - ay) * (xs - cx) + (ax - cx) * (ys - cy)) / den
        l3 = 1 - l1 - l2
        inside = (l1 >= -0.01) & (l2 >= -0.01) & (l3 >= -0.01)
        v = l1 * vals[0] + l2 * vals[1] + l3 * vals[2]
        sub = barr[max(0, y0):min(R, y1 + 1), max(0, x0):min(R, x1 + 1)]
        sub[inside] = np.maximum(sub[inside], v[inside])
brow = Image.fromarray((np.clip(barr, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2))
print('brow verts', len(brow_v))
atlas = Image.merge('RGB', (mask('lips'), brow, nails))
atlas.save(os.path.join(OUT, 'skin_masks.png'), optimize=True)
print('skin_masks.png', os.path.getsize(os.path.join(OUT, 'skin_masks.png')) / 1e3, 'kB')

# ---------------------------------------------------------------- proxy files: public/mh/assets/<cat>-<name>.bin (+ texture)
if SYS:
    adir = os.path.join(OUT, 'assets'); os.makedirs(adir, exist_ok=True)
    manifest = []
    for a in ASSETS:
        # render vertices split at UV seams
        key, src, uvs, idx = {}, [], [], []
        for face in a['f']:
            ids = []
            for vi, ti in face:
                k = (vi, ti)
                if k not in key: key[k] = len(src); src.append(vi); uvs.append(a['vt'][ti] if a['vt'] else [0, 0])
                ids.append(key[k])
            for i in range(1, len(ids) - 1): idx += [ids[0], ids[i], ids[i + 1]]
        # compact: weights f32, offsets i16 (2e-5 m), uv i16 (/16384), index u16 when it fits
        R = np.array([r for r, w, o in a['refs']], np.uint16)
        Wt = np.array([w for r, w, o in a['refs']], np.float32)  # float: fits can extrapolate (weights < 0 or > 1)
        Of = np.array([o for r, w, o in a['refs']], np.float64) * 0.1  # dm -> m
        assert np.abs(Of).max() < 0.65, (a['name'], np.abs(Of).max())
        Of = np.round(Of / 2e-5).astype(np.int16)
        UV = np.array(uvs, np.float64); assert np.abs(UV).max() < 1.99, (a['name'], np.abs(UV).max())
        UV = np.round(UV * 16384).astype(np.int16)
        I = np.array(idx, np.uint16 if len(src) < 65536 else np.uint32)
        parts = [R.tobytes(), Wt.tobytes(), Of.tobytes(), np.array(src, np.uint16).tobytes(), UV.tobytes(), I.tobytes(), np.array(a['dels'], np.uint16).tobytes()]
        blob = b''.join(x + b'\0' * ((-len(x)) % 4) for x in parts)
        fn = '%s-%s' % (a['cat'], a['name'])
        open(os.path.join(adir, fn + '.bin'), 'wb').write(gzip.compress(blob, 9))
        texfile = None
        if a['tex']:
            im = Image.open(a['tex']).convert('RGBA')
            size = {'hair': 1024, 'teeth': 512, 'tongue': 256, 'clothes': 512}.get(a['cat'], 256)
            im = im.resize((size, size), Image.LANCZOS)
            if a['cat'] in ('hair', 'eyebrows', 'eyelashes'):
                # grey strands + alpha: the app tints them with the chosen hair colour
                L = im.convert('L'); arr = np.array(L, np.float32); m = arr[np.array(im)[:, :, 3] > 30].mean() if (np.array(im)[:, :, 3] > 30).any() else 128
                L = Image.fromarray(np.clip(arr * (150 / max(m, 1)), 0, 255).astype(np.uint8))
                im = Image.merge('LA', (L, im.split()[3]))
                texfile = fn + '.webp'; im.convert('RGBA').save(os.path.join(adir, texfile), quality=86, method=6)  # grey + alpha
            elif (np.array(im)[:, :, 3] < 250).mean() > 0.02 and a['cat'] == 'clothes':
                texfile = fn + '.webp'; im.save(os.path.join(adir, texfile), quality=84, method=6)  # lace, sheer fabric
            else:
                texfile = fn + '.jpg'; im.convert('RGB').save(os.path.join(adir, texfile), quality=86)
        thumb = None
        th = glob.glob(os.path.join(a.get('dir', ''), '*.thumb')) if a.get('dir') else []
        if th and a['cat'] in ('clothes', 'hair'):
            try:
                thumb = fn + '-thumb.jpg'; Image.open(th[0]).convert('RGB').resize((96, 96), Image.LANCZOS).save(os.path.join(adir, thumb), quality=80)
            except Exception: thumb = None
        manifest.append({'thumb': thumb, 'cat': a['cat'], 'name': a['name'], 'slot': a['slot'], 'label': a['label'], 'nd': len(a['dels']), 'file': fn + '.bin', 'tex': texfile, 'zdepth': a['zdepth'],
                         'nv': len(a['refs']), 'nr': len(src), 'ni': len(idx), 'i32': len(src) >= 65536,
                         'scale': {k: list(v) for k, v in a['scale'].items()}})
    # eye colours
    for col in ('brown', 'brownlight', 'green', 'blue', 'grey', 'deepblue', 'bluegreen', 'lightblue'):
        Image.open(os.path.join(SYS, 'eyes/materials/%s_eye.png' % col)).convert('RGB').resize((512, 512), Image.LANCZOS).save(os.path.join(adir, 'eye-%s.jpg' % col), quality=88)
    # skins: young / middleage / old x african / asian / caucasian x male / female
    for d in sorted(glob.glob(os.path.join(SYS, 'skins/*'))):
        nm = os.path.basename(d)
        if not re.match(r'^(young|middleage|old)_(african|asian|caucasian)_(male|female)$', nm): continue
        pngs = [f for f in glob.glob(d + '/*.png') if 'diffuse' in f.lower() or 'texture' in f.lower()] or glob.glob(d + '/*.png')
        Image.open(sorted(pngs)[0]).convert('RGB').resize((1024, 1024), Image.LANCZOS).save(os.path.join(adir, 'skin-%s.jpg' % nm), quality=85)
    meta['assets'] = manifest
    json.dump(meta, open(os.path.join(OUT, 'body.json'), 'w'), separators=(',', ':'))
    tot = sum(os.path.getsize(os.path.join(adir, f)) for f in os.listdir(adir))
    print('assets', len(manifest), 'files', len(os.listdir(adir)), '%.1f MB' % (tot / 1e6))

# ---------------------------------------------------------------- face: MakeHuman expression units (CC0) -> face.bin
# 34 units x 3 ethnic versions, sparse over the kept vertices: uint16 index + int16 xyz at 0.02 mm.
# The app blends the ethnic versions, then combines units into ARKit-style shapes (src/face/face.js).
FSTEP = 0.00002
units = sorted({os.path.basename(f).replace('.target.gz', '') for f in glob.glob(D + 'targets/expression/units/caucasian/*.gz')})
fparts, fmeta, foff = [], [], 0
for race in ('african', 'asian', 'caucasian'):
    for u_ in units:
        rows = []
        for l in gzip.open(D + 'targets/expression/units/%s/%s.target.gz' % (race, u_), 'rt'):
            p_ = l.split()
            if len(p_) == 4 and int(p_[0]) in kidx: rows.append((kidx[int(p_[0])], *[float(x) * 0.1 for x in p_[1:]]))
        a_ = np.array(rows, np.float64)
        ix = a_[:, 0].astype(np.uint16); dq = np.round(a_[:, 1:] / FSTEP)
        assert np.abs(dq).max() < 32767, (u_, np.abs(dq).max())
        b_ = ix.tobytes() + (b'\0\0' if len(ix) % 2 else b'') + dq.astype(np.int16).tobytes()
        fmeta.append({'race': race, 'unit': u_, 'n': len(ix), 'offset': foff}); fparts.append(b_); foff += len(b_)
        pad = (-foff) % 4; fparts.append(b'\0' * pad); foff += pad
open(os.path.join(OUT, 'face.bin'), 'wb').write(gzip.compress(b''.join(fparts), 9))
meta['face'] = {'step': FSTEP, 'units': units, 'targets': fmeta, 'groups': FACE_GROUPS}
json.dump(meta, open(os.path.join(OUT, 'body.json'), 'w'), separators=(',', ':'))
print('face.bin', os.path.getsize(os.path.join(OUT, 'face.bin')) / 1e6, 'MB,', len(fmeta), 'targets')
