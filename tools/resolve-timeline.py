#!/usr/bin/env python3
"""DaVinci Resolve timeline for the motion reel.

  python3 tools/resolve-timeline.py [renders/motions] [--mac-root /Users/you/…/renders/motions]

Writes into <folder>/resolve/:
  motions.fcpxml        – timeline: every NN_clip.mp4 in order, a title on each (motion + faces)
  motions.srt           – the same text as subtitles (fallback: File > Import > Subtitle)
  make_project.py       – run inside Resolve (Workspace > Scripts, or the Console) to create the
                          project "Human Motions" and import the timeline with its media
"""
import json, os, sys, glob, html

args = sys.argv[1:]
mac_root = None
if '--mac-root' in args:
    i = args.index('--mac-root'); mac_root = args[i + 1]; del args[i:i + 2]
folder = os.path.abspath(args[0] if args else 'renders/motions')
media_root = mac_root or folder
out = os.path.join(folder, 'resolve'); os.makedirs(out, exist_ok=True)

GROUP = {}
for line in open(os.path.join(folder, 'index.txt'), encoding='utf8'):
    if '.mp4' in line:
        name, rest = line.split('.mp4', 1)
        GROUP[name.strip()] = rest.split('—')[0].strip()

FACE = {'smile': 'smiling', 'laugh': 'laughing', 'sad': 'sad', 'pain': 'in pain', 'angry': 'angry', 'shout': 'shouting',
        'surprised': 'surprised', 'thinking': 'thinking', 'smirk': 'smirking', 'scared': 'scared', 'sleepy': 'sleepy',
        'disgusted': 'disgusted', 'neutral': 'neutral'}

def who(c):
    u = c['user']; age = u['age']; male = u['sex'] >= 0.5
    noun = ('boy' if male else 'girl') if age < 13 else ('man' if male else 'woman')
    return f"{noun} {age}"

shots = []
for f in sorted(glob.glob(os.path.join(folder, 'shots', '*.json'))):
    s = json.load(open(f, encoding='utf8'))
    if not os.path.exists(os.path.join(folder, s['name'] + '.mp4')): continue
    label = s.get('note', s['name']).split(':', 1)[0]
    label = label.replace('_', ' ')
    label = label[0].upper() + label[1:]
    chars = s['characters']
    walking = any(c.get('path', {}).get('type') == 'circle' for c in chars)
    faces = [f"{who(c)} {FACE.get(c.get('expression') or 'neutral', c.get('expression'))}" for c in chars]
    if walking:
        line2 = 'Faces: ' + '  ·  '.join(faces)
    else:  # still shots are a row, left to right in the order they are listed
        line2 = '   '.join(f"{p}: {t}" for p, t in zip(['Left', 'Middle', 'Right'], faces))
    num = s['name'].split('_', 1)[0]
    group = GROUP.get(s['name'], '')
    shots.append({'name': s['name'], 'dur': s['render']['duration'], 'fps': s['render']['fps'],
                  'w': s['render']['width'], 'h': s['render']['height'],
                  'line1': f"{num}  {label}" + (f"   ({group})" if group else ''), 'line2': line2})

fps = shots[0]['fps']; W, H = shots[0]['w'], shots[0]['h']
fd = lambda sec: f"{round(sec * fps)}/{fps}s"
x = html.escape
L = ['<?xml version="1.0" encoding="UTF-8"?>', '<!DOCTYPE fcpxml>', '<fcpxml version="1.9">', '<resources>',
     f'<format id="r1" name="FFVideoFormat1080p{fps}" frameDuration="1/{fps}s" width="{W}" height="{H}" colorSpace="1-1-1 (Rec. 709)"/>',
     '<effect id="r2" name="Basic Title" uid=".../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti"/>']
for i, s in enumerate(shots):
    src = 'file://' + '/'.join(map(lambda p: __import__('urllib.parse').parse.quote(p), os.path.join(media_root, s['name'] + '.mp4').split('/')))
    L.append(f'<asset id="a{i}" name="{x(s["name"])}" start="0s" duration="{fd(s["dur"])}" hasVideo="1" format="r1" videoSources="1">'
             f'<media-rep kind="original-media" src="{x(src)}"/></asset>')
total = sum(s['dur'] for s in shots)
L += ['</resources>', '<library>', '<event name="Human motions">', '<project name="Human Motions">',
      f'<sequence format="r1" duration="{fd(total)}" tcStart="0s" tcFormat="NDF">', '<spine>']
t = 0.0
for i, s in enumerate(shots):
    L.append(f'<asset-clip ref="a{i}" name="{x(s["name"])}" offset="{fd(t)}" start="0s" duration="{fd(s["dur"])}" format="r1" tcFormat="NDF">')
    for j, (txt, size, y) in enumerate([(s['line1'], 64, -330), (s['line2'], 40, -420)]):
        ts = f"ts{i}_{j}"
        L.append(f'<title ref="r2" lane="{j + 1}" name="{x(txt[:40])}" offset="0s" start="0s" duration="{fd(s["dur"])}">'
                 f'<param name="Position" key="9999/999166631/999166633/1/100/101" value="0 {y}"/>'
                 f'<text><text-style ref="{ts}">{x(txt)}</text-style></text>'
                 f'<text-style-def id="{ts}"><text-style font="Helvetica" fontSize="{size}" fontFace="{"Bold" if j == 0 else "Regular"}" '
                 f'fontColor="1 1 1 1" strokeColor="0 0 0 1" strokeWidth="2" shadowColor="0 0 0 0.75" shadowOffset="4 315" alignment="center"/></text-style-def>'
                 f'</title>')
    L.append('</asset-clip>')
    t += s['dur']
L += ['</spine>', '</sequence>', '</project>', '</event>', '</library>', '</fcpxml>']
open(os.path.join(out, 'motions.fcpxml'), 'w', encoding='utf8').write('\n'.join(L) + '\n')

def tc(sec):
    ms = round(sec * 1000); return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}"
with open(os.path.join(out, 'motions.srt'), 'w', encoding='utf8') as f:
    t = 0.0
    for i, s in enumerate(shots):
        f.write(f"{i + 1}\n{tc(t)} --> {tc(t + s['dur'] - 0.04)}\n{s['line1']}\n{s['line2']}\n\n"); t += s['dur']

fcp = os.path.join(media_root, 'resolve', 'motions.fcpxml')
open(os.path.join(out, 'make_project.py'), 'w', encoding='utf8').write(f'''# Run inside DaVinci Resolve: Workspace > Console (Py3) and paste, or copy this file to
#   ~/Library/Application Support/Blackmagic Design/DaVinci Resolve/Fusion/Scripts/Utility/
# and pick it from Workspace > Scripts.
resolve = globals().get('resolve') or (app.GetResolve() if 'app' in globals() else bmd.scriptapp('Resolve'))
pm = resolve.GetProjectManager()
project = pm.CreateProject('Human Motions') or pm.LoadProject('Human Motions')
project.SetSetting('timelineResolutionWidth', '{W}'); project.SetSetting('timelineResolutionHeight', '{H}')
project.SetSetting('timelineFrameRate', '{fps}')
tl = project.GetMediaPool().ImportTimelineFromFile({fcp!r}, {{'timelineName': 'Motions', 'importSourceClips': True}})
print('timeline:', tl and tl.GetName(), '- clips:', tl and len(tl.GetItemListInTrack('video', 1)))
''')
print(f"{len(shots)} clips, {total:.0f} s -> {out}")
