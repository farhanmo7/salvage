// Downloads free CC0 textures and a sunset sky from Poly Haven into ./assets.
// Run from the project folder: node tools/fetch-assets.mjs
// Poly Haven asks API users to credit them; see https://polyhaven.com/our-api
import { mkdir, writeFile } from 'node:fs/promises';

const API = 'https://api.polyhaven.com';
const RES = process.argv[2] || '2k';           // 1k for phones, 2k for desktop
const UA = { 'User-Agent': 'salvage-hour-asset-fetch' };
// material slot in the game -> Poly Haven texture category to search
const WANT = { brick: 'brick', concrete: 'concrete', plaster: 'plaster', asphalt: 'asphalt', pavement: 'pavement', ground: 'ground', metal: 'metal', roof: 'roofing' };
const MAPS = { Diffuse: 'albedo', nor_gl: 'normal', Rough: 'rough', AO: 'ao', arm: 'arm' };

async function json(url) { const r = await fetch(url, { headers: UA }); if (!r.ok) throw new Error(`${r.status} ${url}`); return r.json(); }
async function save(url, file) { const r = await fetch(url, { headers: UA }); if (!r.ok) throw new Error(`${r.status} ${url}`); await writeFile(file, Buffer.from(await r.arrayBuffer())); }

await mkdir('assets/textures', { recursive: true });
const credits = [];
for (const [slot, cat] of Object.entries(WANT)) {
  try {
    const list = await json(`${API}/assets?t=textures&c=${cat}`);
    const [id] = Object.entries(list).sort((a, b) => b[1].download_count - a[1].download_count)[0];
    const files = await json(`${API}/files/${id}`);
    await mkdir(`assets/textures/${slot}`, { recursive: true });
    for (const [key, name] of Object.entries(MAPS)) {
      const f = files[key]?.[RES]?.jpg || files[key]?.[RES]?.png;
      if (f) { await save(f.url, `assets/textures/${slot}/${name}.${f.url.split('.').pop()}`); }
    }
    credits.push(`${slot}: ${list[id].name} (https://polyhaven.com/a/${id})`);
    console.log('ok', slot, id);
  } catch (e) { console.warn('skipped', slot, e.message); }
}
try { // sky for image-based lighting
  const list = await json(`${API}/assets?t=hdris&c=sunrise-sunset`);
  const [id] = Object.entries(list).sort((a, b) => b[1].download_count - a[1].download_count)[0];
  const files = await json(`${API}/files/${id}`);
  await mkdir('assets/hdri', { recursive: true });
  await save(files.hdri['2k'].hdr.url, 'assets/hdri/sky.hdr');
  credits.push(`sky: ${list[id].name} (https://polyhaven.com/a/${id})`);
  console.log('ok hdri', id);
} catch (e) { console.warn('skipped hdri', e.message); }
await writeFile('assets/CREDITS.txt', `All assets CC0 from Poly Haven (polyhaven.com)\n${credits.join('\n')}\n`);
console.log('done, see assets/CREDITS.txt');
