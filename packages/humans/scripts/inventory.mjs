import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('../../../', import.meta.url)));
const groups = {
  'public/mocap': 'Mixamo converted, project only per NOTICE',
  'mocap/': 'Mixamo originals, restricted',
  'public/mh': 'MakeHuman and MPFB, CC0 per NOTICE, verify per pack',
  'public/gnm':
    'Google GNM derivatives, Apache 2.0 per NOTICE, preserve license and changes, verify added maps',
  'public/nedo': 'NeDO checkpoint, training sources unresolved',
  'src/vendor': 'three-drape and NeDO, Apache 2.0, preserve vendor notices',
  'public/hair': 'Style thumbnails, origin unverified',
  'public/scenes': 'App welcome scene, check linked content',
  'Soundstage-docs': 'Separate reference project, rights unverified',
  renders: 'Rendered output, review likeness and source rights',
  'Claude outputs': 'Reference media and FBX, rights unverified',
  patches: 'Historical patch, may embed restricted data',
  'mocap-clips': 'Restricted motion patch',
  docs: 'Project illustration, rights unverified',
};
const assets = [];
function scan(dir) {
  for (const entry of fs.readdirSync(dir || '.', { withFileTypes: true })) {
    const file = dir ? dir + '/' + entry.name : entry.name;
    if (
      entry.name.startsWith('.') ||
      ['dist', 'node_modules', 'packages'].includes(entry.name) ||
      entry.isSymbolicLink()
    )
      continue;
    if (entry.isDirectory()) {
      scan(file);
      continue;
    }
    record(file);
  }
}
const local = process.argv.includes('--local');
function read(file) {
  return local
    ? fs.readFileSync(file)
    : execFileSync('git', ['show', ':' + file], { maxBuffer: 64 * 1024 * 1024 });
}
function record(file) {
  const group = Object.keys(groups).find((g) => file.startsWith(g));
  if (!group && !/\.(json|jpg|png|bin|glb|fbx|wasm|mp4|webp|svg|hdr|patch)$/i.test(file)) return;
  const bytes = read(file);
  assets.push({
    file,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    origin: group || 'Project configuration or fixture',
  });
}
if (local) {
  scan('');
} else {
  // Read the index so private working-tree paths and edits stay out of Git.
  const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0');
  for (const file of tracked) {
    if (!file || file.startsWith('packages/') || file.split('/').some((part) => part.startsWith('.')))
      continue;
    record(file);
  }
}
const lockEntries = (file) =>
  Object.entries(JSON.parse(read(file)).packages)
    .slice(1)
    .map(([path, p]) => ({ path, version: p.version, license: p.license || 'verify', dev: !!p.dev }));
fs.writeFileSync(
  local ? 'packages/humans/inventory.local.json' : 'packages/humans/inventory.json',
  JSON.stringify(
    {
      policy:
        'All listed files excluded. No bundled dependencies. Hidden identity data excluded from scan. dist duplicates build inputs.',
      groups,
      assets,
      dependencies: lockEntries('package-lock.json'),
      packageTools: lockEntries('packages/humans/package-lock.json'),
    },
    null,
    2,
  ) + '\n',
);
console.log(assets.length, lockEntries('package-lock.json').length);
