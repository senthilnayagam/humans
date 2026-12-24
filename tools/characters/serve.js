// Dev server only (npm run dev): the viewer at /characters, and the folders tools/characters.mjs wrote.
// The tool adds each output folder to .characters.json (not in git). Nothing here goes into a build.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), list = path.resolve(here, '../../.characters.json');
const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.glb': 'model/gltf-binary', '.json': 'application/json' };
const read = (f, or) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return or; } };
const folders = () => { const l = process.env.CHARACTERS_DIR ? [path.resolve(process.env.CHARACTERS_DIR)] : read(list, []); return (Array.isArray(l) ? l : []).filter((d) => typeof d === 'string' && fs.existsSync(path.join(d, 'characters.json'))); };
export function remember(dir) { const l = read(list, []), all = [dir, ...(Array.isArray(l) ? l : []).filter((d) => d !== dir && fs.existsSync(d))]; fs.writeFileSync(list, JSON.stringify(all, null, 1) + '\n'); }

export default function characters() {
  return {
    name: 'characters-viewer', apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        let p; try { p = decodeURIComponent(req.url.split('?')[0]); } catch { return next(); }
        const no = (code, text) => { res.statusCode = code; res.end(text); };
        if (p === '/characters/') { res.statusCode = 302; res.setHeader('Location', '/characters'); return res.end(); }
        if (p === '/characters') {
          try { res.setHeader('Content-Type', 'text/html'); return res.end(await server.transformIndexHtml('/characters', fs.readFileSync(path.join(here, 'viewer.html'), 'utf8'))); } catch (e) { return next(e); }
        }
        if (!p.startsWith('/characters/')) return next();
        const dirs = folders(); res.setHeader('Cache-Control', 'no-cache');
        if (p === '/characters/list.json') {
          res.setHeader('Content-Type', 'application/json');
          return res.end(JSON.stringify(dirs.map((d) => ({ name: path.basename(path.dirname(d)) + '/' + path.basename(d), characters: Object.values(read(path.join(d, 'characters.json'), {})).map(({ source, ...c }) => ({ ...c, source: !!source && fs.existsSync(path.resolve(d, source)) })).sort((a, b) => a.id.localeCompare(b.id)) }))));
        }
        const m = /^\/characters\/(file|source)\/(\d+)\/(.+)$/.exec(p), dir = m && dirs[+m[2]]; if (!dir) return no(404, 'not found');
        let file;
        if (m[1] === 'source') { const all = read(path.join(dir, 'characters.json'), {}); if (!Object.hasOwn(all, m[3]) || !all[m[3]].source) return no(404, 'not found'); file = path.resolve(dir, all[m[3]].source); }
        else { file = path.resolve(dir, m[3]); }
        const type = TYPES[path.extname(file).toLowerCase()];
        try {
          file = fs.realpathSync(file); if (!type || !fs.statSync(file).isFile() || (m[1] === 'source' && !type.startsWith('image/'))) return no(404, 'not found');
          if (m[1] === 'file' && !file.startsWith(fs.realpathSync(dir) + path.sep)) return no(403, 'outside the folder');
        } catch { return no(404, 'not found'); }
        res.setHeader('Content-Type', type); res.setHeader('Content-Length', fs.statSync(file).size);
        fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
      });
      const print = server.printUrls; server.printUrls = () => { print(); const u = server.resolvedUrls?.local[0]; if (u) server.config.logger.info(`  ➜  Characters: ${u.replace(/\/$/, '')}/characters`); };
    },
  };
}
