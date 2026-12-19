// Salvage Hour game server: serves the game files and runs online raids of up to 30 players (bots fill the empty places) over WebSockets.
// Start it with `npm start`, then open http://localhost:2567 (friends on your network use your PC's IP).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const PORT = +process.env.PORT || 2567, MAX = 30, TICK_MS = 50, RAID_S = 480, LOBBY_S = 60, EXTRA_S = 30, MIN_REAL = 10;
const ROOT = normalize(join(fileURLToPath(import.meta.url), '..', '..'));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.ktx2': 'application/octet-stream', '.glb': 'model/gltf-binary', '.txt': 'text/plain' };

// Must match WEAPONS and HEALS in main.js: the server re-checks every hit and heal against them.
const WEAPONS = { pistol: [24, 0.25, 1], cannon: [46, 0.5, 1], smg: [12, 0.075, 1], viper: [14, 0.065, 1], ar: [20, 0.11, 1], vanguard: [25, 0.105, 1], pump: [10, 0.9, 10], tactical: [8, 0.42, 9], sniper: [95, 1.2, 1], heavy: [135, 1.8, 1] }; // damage, seconds per shot, pellets
const HEALS = { bandage: [15, 0, 75], medkit: [100, 0, 100], cell: [0, 25, 50], canister: [0, 50, 100], stim: [25, 25, 100] }; // hp, shield, cap
const maxHit = (w, t) => Math.ceil(WEAPONS[w][0] * (1 + 0.07 * t) * 1.75) * WEAPONS[w][2];

const http = createServer(async (req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/') path = '/index.html';
  const file = normalize(join(ROOT, path));
  if (!file.startsWith(ROOT + sep) || /[\\/]\./.test(path) || file.includes(`${sep}server${sep}`)) { res.writeHead(404).end('not found'); return; }
  try { const body = await readFile(file); res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' }).end(body); }
  catch { res.writeHead(404).end('not found'); }
});

const rooms = new Set();
let nextId = 1;
const send = (ws, m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
const all = (room, m, except) => { const s = JSON.stringify(m); for (const p of room.players.values()) if (p !== except && p.ws.readyState === 1) p.ws.send(s); };

function openRoom() { // fullest waiting lobby first, and a lobby on its extra 30 s before any other
  const open = [...rooms].filter(r => r.phase === 'lobby' && r.players.size < MAX).sort((a, b) => (b.extended - a.extended) || (b.players.size - a.players.size));
  if (open.length) return open[0];
  const r = { phase: 'lobby', players: new Map(), host: 0, taken: new Set(), spillId: 0, countdown: Date.now() + LOBBY_S * 1000, endsAt: 0, extended: 0, bots: 0, botsAlive: 0 };
  r.timer = setTimeout(() => lobbyTimeUp(r), LOBBY_S * 1000);
  rooms.add(r); return r;
}
function lobbyTimeUp(r) {
  if (r.phase !== 'lobby' || !r.players.size) return;
  if (r.players.size < MIN_REAL && !r.extended) { r.extended = 1; r.countdown = Date.now() + EXTRA_S * 1000; r.timer = setTimeout(() => start(r), EXTRA_S * 1000); lobbyInfo(r); return; }
  start(r);
}
function lobbyInfo(r) { all(r, { t: 'lobby', host: r.host, players: [...r.players.values()].map(p => ({ id: p.id, name: p.name })), startsIn: r.countdown ? Math.max(0, Math.ceil((r.countdown - Date.now()) / 1000)) : 0 }); }
function start(r) {
  if (r.phase !== 'lobby') return;
  clearTimeout(r.timer);
  r.phase = 'raid'; r.endsAt = Date.now() + RAID_S * 1000; r.bots = r.botsAlive = MAX - r.players.size;
  const msg = { t: 'start', host: r.host, bots: r.bots, seed: (Math.random() * 2 ** 31) | 0, ang: Math.random() * Math.PI * 2, off: (Math.random() - 0.5) * 160, exfil: Math.floor(Math.random() * 5) };
  for (const p of r.players.values()) Object.assign(p, { hp: 100, sh: 0, alive: true, out: false, st: 0, lastShot: 0 });
  all(r, msg);
}
function checkEnd(r) {
  if (r.phase !== 'raid') return;
  const left = [...r.players.values()].filter(p => p.alive && !p.out);
  if ((left.length <= 1 && !r.botsAlive && (r.players.size > 1 || r.bots > 0)) || left.length === 0 || Date.now() > r.endsAt) {
    r.phase = 'over'; all(r, { t: 'end', winner: left.length === 1 ? left[0].id : 0 });
    setTimeout(() => { for (const p of r.players.values()) p.ws.close(); rooms.delete(r); }, 3000);
  }
}

function hurt(v, dmg, from, byName, ignoreShield) {
  const r = [...rooms].find(x => x.players.get(v?.id) === v);
  if (!r || r.phase !== 'raid' || !v.alive || v.out || dmg <= 0) return;
  const a = ignoreShield ? 0 : Math.min(v.sh, dmg); v.sh -= a; v.hp -= dmg - a;
  all(r, { t: 'dmg', target: v.id, from, dmg, hp: Math.max(0, v.hp), sh: v.sh });
  if (v.hp <= 0) { v.alive = false; all(r, { t: 'kill', target: v.id, by: from, byName }); checkEnd(r); }
}
const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 16 * 1024 });
wss.on('connection', ws => {
  const room = openRoom(), me = { id: nextId++, ws, name: 'Player', x: 0, y: 0, z: 0, yaw: 0, pitch: 0, st: 0, w: 'pistol', wt: 0, hp: 100, sh: 0, alive: true, out: false, lastShot: 0 };
  room.players.set(me.id, me);
  if (!room.host) room.host = me.id;
  send(ws, { t: 'welcome', id: me.id });
  if (room.players.size >= MAX) start(room);
  lobbyInfo(room);

  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (typeof m !== 'object' || !m) return;
    const num = v => Number.isFinite(v) ? v : 0;
    switch (m.t) {
      case 'hello': me.name = String(m.name || 'Player').replace(/[^\w .-]/g, '').slice(0, 16) || 'Player'; lobbyInfo(room); break;
      case 'start': if (me.id === room.host) start(room); break;
      case 'chat': { const now = Date.now(); if (now - (me.chatT || 0) < 700) break; me.chatT = now; const text = String(m.text || '').slice(0, 120).trim(); if (text) all(room, { t: 'chat', from: me.name, text, to: 'all' }); break; } // rate-limited; online is solo for now, so team chat stays local
      case 'state': // shortcut: movement is trusted from the client; validate speed server-side before public matches
        if (room.phase !== 'raid' || !me.alive) break;
        me.x = num(m.x); me.y = num(m.y); me.z = num(m.z); me.yaw = num(m.yaw); me.pitch = num(m.pitch); me.st = num(m.st) | 0;
        if (WEAPONS[m.w]) { me.w = m.w; me.wt = Math.min(4, Math.max(0, num(m.wt) | 0)); }
        break;
      case 'fx': if (room.phase === 'raid' && me.alive) all(room, { t: 'fx', id: me.id, a: m.a, b: m.b, w: me.w }, me); break;
      case 'hit': {
        const v = room.players.get(m.target), now = Date.now(), w = me.w;
        if (room.phase !== 'raid' || !v || v === me || !me.alive || !v.alive || v.out) break;
        if (Math.hypot(v.x - me.x, v.z - me.z) > 320) break;
        if (now - me.lastShot < WEAPONS[w][1] * 1000 * 0.7 && WEAPONS[w][2] === 1) break; // fire-rate check (pellets arrive together)
        me.lastShot = now;
        let dmg = Math.min(Math.max(0, num(m.dmg)), maxHit(w, me.wt));
        const a = Math.min(v.sh, dmg); v.sh -= a; v.hp -= dmg - a;
        all(room, { t: 'dmg', target: v.id, from: me.id, dmg, hp: Math.max(0, v.hp), sh: v.sh, head: !!m.head });
        if (v.hp <= 0) { v.alive = false; all(room, { t: 'kill', target: v.id, by: me.id }); checkEnd(room); }
        break;
      }
      case 'heal': { // shortcut: trusts that the client owns the item it used
        const h = HEALS[m.id]; if (!h || !me.alive) break;
        if (h[0]) me.hp = Math.max(me.hp, Math.min(h[2], me.hp + h[0]));
        if (h[1]) me.sh = Math.max(me.sh, Math.min(h[2], me.sh + h[1]));
        send(ws, { t: 'vitals', hp: me.hp, sh: me.sh });
        break;
      }
      case 'loot': { // first come, first served; the host also claims for its bots
        const bot = me.id === room.host && Number.isInteger(m.bot) ? m.bot : undefined;
        if (typeof m.id !== 'string' || room.taken.has(m.id)) { send(ws, { t: 'denied', id: m.id, bot }); break; }
        room.taken.add(m.id); all(room, { t: 'looted', id: m.id, by: me.id, bot });
        break;
      }
      // bots run on the host's client. shortcut: the host is trusted for bot movement and damage; move bots server-side for public play
      case 'bots': if (me.id === room.host && Array.isArray(m.b) && room.phase === 'raid') { room.botsAlive = num(m.alive); all(room, { t: 'bots', b: m.b }, me); } break;
      case 'bhit': { const h = room.players.get(room.host); if (h && h !== me && me.alive) send(h.ws, { t: 'bhit', i: m.i, dmg: Math.min(num(m.dmg), maxHit(me.w, me.wt)), head: !!m.head, by: me.id }); break; }
      case 'bkill': if (me.id === room.host) all(room, { t: 'bkill', i: m.i, by: String(m.by).slice(0, 20) }, me); break;
      case 'bdmg': if (me.id === room.host) hurt(room.players.get(m.target), num(m.dmg), 0, String(m.by).slice(0, 20)); break;
      case 'zone': hurt(me, Math.min(num(m.dmg), 10), -1, 'The zone', true); break; // shortcut: clients report their own zone damage
        break;
      case 'spill': if (Array.isArray(m.items) && m.items.length <= 12) all(room, { t: 'spill', at: { x: num(m.at?.x), y: num(m.at?.y), z: num(m.at?.z) }, items: m.items.map(it => ({ id: `s${++room.spillId}`, item: it })) }); break;
      case 'extract': if (me.alive) { me.out = true; all(room, { t: 'left', id: me.id, why: 'extracted' }); checkEnd(room); } break;
    }
  });
  ws.on('close', () => {
    room.players.delete(me.id);
    if (room.host === me.id) { room.host = room.players.keys().next().value || 0; if (room.phase === 'raid') room.botsAlive = 0; } // shortcut: the bots leave with their host
    if (room.phase === 'lobby') lobbyInfo(room); else { all(room, { t: 'left', id: me.id, why: 'disconnected' }); checkEnd(room); }
    if (!room.players.size) rooms.delete(room);
  });
});

setInterval(() => { // 20 Hz snapshots
  for (const r of rooms) {
    if (r.phase !== 'raid') continue;
    checkEnd(r);
    const p = [...r.players.values()].map(q => [q.id, +q.x.toFixed(2), +q.y.toFixed(2), +q.z.toFixed(2), +q.yaw.toFixed(3), +q.pitch.toFixed(3), q.alive ? (q.out ? 5 : q.st) : 4, q.w, q.wt, q.hp, q.sh, q.name]);
    all(r, { t: 'snap', p });
  }
}, TICK_MS);

http.listen(PORT, () => console.log(`Salvage Hour on http://localhost:${PORT}`));
