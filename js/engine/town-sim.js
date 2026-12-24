// v5.0 纯视觉小镇仿真：独立 PRNG，不读写 state、不调用经济、不消耗 state.rngState。
// 坐标使用 56×11 网格的逻辑像素（24px/格），与 town-canvas 共用。
export const TOWN_COLS = 56;
export const TOWN_ROWS = 11;
export const TOWN_TILE = 24;
export const TOWN_WIDTH = TOWN_COLS * TOWN_TILE;
export const TOWN_HEIGHT = TOWN_ROWS * TOWN_TILE;
const ROAD = 7.1 * TOWN_TILE;
const JOBS = {
  farmer: { node: [5.6, 4.0], carry: 'wheat' },
  water: { node: [12.0, 4.1], carry: 'water' },
  scavenger: { node: [18.0, 4.3], carry: 'scrap' },
  technician: { node: [27.2, 4.0], carry: 'parts' },
  idle: { node: [33.0, 4.4], carry: null },
  logistics: { node: [49.0, 7.2], carry: 'crate' },
};
function rngOf(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const pathTo = (x, y) => [{ x, y: ROAD }, { x: 38 * TOWN_TILE, y: ROAD }];
const home = (i) => ({ x: (21 + (i % 7) * 2.05) * TOWN_TILE, y: (3.2 + Math.floor(i / 7) * 0.7) * TOWN_TILE });
export function createTownSim(state) {
  const rng = rngOf(0x56f00d);
  const sim = { rng, time: 0, villagers: [], vehicles: [], crates: [], effects: [], nextId: 1, lastPopulation: -1, lastJobKey: '' };
  syncPopulation(sim, state);
  return sim;
}
function makeVillager(sim, role, index) {
  const r = sim.rng;
  const d = JOBS[role] || JOBS.idle;
  const p = home(index);
  const startX = 4.3 * TOWN_TILE + r() * 34 * TOWN_TILE;
  const v = { id: `v${sim.nextId++}`, role, x: startX, y: ROAD + (r() - .5) * 6, state: 'walk', carry: null,
    path: [{ x: startX, y: ROAD }], dir: 1, animT: r() * 6, wait: r() * 2, shade: index % 5, tool: role };
  // 初始错峰：纯视觉演出，确保打开页面即有工作/搬运/散步的不同生态。
  if (index % 4 === 0) { v.state = 'work'; v.x = d.node[0] * TOWN_TILE; v.y = d.node[1] * TOWN_TILE; v.path = []; v.wait = 2 + r() * 3; }
  else if (index % 4 === 1) { v.state = 'carry'; v.carry = d.carry; v.path = [{ x: v.x, y: ROAD }, { x: p.x, y: ROAD }, { x: p.x, y: p.y }]; }
  else if (index % 4 === 2) { v.state = 'rest'; v.wait = 1 + r() * 2; }
  return v;
}
function syncPopulation(sim, state) {
  const n = Math.max(1, Math.min(24, state.survivors | 0));
  const jobKey = ['farmer', 'water', 'scavenger', 'technician'].map(j => state.jobs[j] || 0).join(':');
  const populationChanged = sim.lastPopulation !== n;
  if (!populationChanged && sim.lastJobKey === jobKey) return;
  sim.lastPopulation = n;
  sim.lastJobKey = jobKey;
  const roles = Array.from({ length: n }, (_, i) => {
    let role = 'idle', cursor = 0;
    for (const j of ['farmer', 'water', 'scavenger', 'technician']) {
      if (i < cursor + (state.jobs[j] || 0)) { role = j; break; }
      cursor += state.jobs[j] || 0;
    }
    return role;
  });
  if (populationChanged) sim.villagers = Array.from({ length: n }, (_, i) => makeVillager(sim, roles[i], i));
  while (sim.vehicles.length < 2) sim.vehicles.push({ id: `truck${sim.vehicles.length + 1}`, x: 5 * TOWN_TILE + sim.rng() * 34 * TOWN_TILE, y: ROAD + 12, dir: sim.vehicles.length ? -1 : 1, speed: 15 + sim.rng() * 7, animT: sim.rng() * 5 });
  while (sim.villagers.length > n) sim.villagers.pop();
  sim.villagers.forEach((v, i) => { if (v.role !== roles[i]) { v.role = roles[i]; v.carry = null; goWork(sim, v); } });
}
function goWork(sim, v) {
  const d = JOBS[v.role] || JOBS.idle;
  const spread = v.role === 'idle' ? 2.5 : .7;
  const target = { x: d.node[0] * TOWN_TILE + (sim.rng() - .5) * spread * TOWN_TILE, y: d.node[1] * TOWN_TILE };
  v.path = [{ x: target.x, y: ROAD }, target]; v.state = 'walk'; v.wait = 0;
}
function goHome(sim, v, i) {
  const p = home(i);
  v.path = [{ x: v.x, y: ROAD }, { x: p.x, y: ROAD }, { x: p.x, y: p.y }];
  v.state = v.carry ? 'carry' : 'walk'; v.wait = 0;
}
export function tickTownSim(sim, dt, state) {
  if (!sim || !(dt > 0)) return sim;
  dt = Math.min(dt, 2); sim.time += dt; syncPopulation(sim, state);
  sim.villagers.forEach((v, i) => {
    v.animT += dt * (v.state === 'rest' ? 2 : 7);
    if (v.state === 'work') { v.wait -= dt; if (v.wait <= 0) { v.carry = JOBS[v.role]?.carry || null; goHome(sim, v, i); } return; }
    if (v.state === 'rest') { v.wait -= dt; if (v.wait <= 0) goWork(sim, v); return; }
    const to = v.path[0];
    if (!to) { v.carry = null; v.state = 'rest'; v.wait = 1.5 + sim.rng() * 3; return; }
    const dx = to.x - v.x, dy = to.y - v.y, dist = Math.hypot(dx, dy);
    if (Math.abs(dx) > .2) v.dir = dx > 0 ? 1 : -1;
    const step = dt * (v.state === 'carry' ? 21 : 25);
    if (dist <= step) { v.x = to.x; v.y = to.y; v.path.shift(); }
    else { v.x += dx / dist * step; v.y += dy / dist * step; }
    if (!v.path.length) {
      if (v.state === 'carry') { v.carry = null; v.state = 'rest'; v.wait = .8 + sim.rng() * 2; }
      else { v.state = 'work'; v.wait = 2.5 + sim.rng() * 4; }
    }
  });
  for (const t of sim.vehicles) { t.x += dt * t.speed * t.dir; t.animT += dt * 8; if (t.x > 41 * TOWN_TILE) t.dir = -1; if (t.x < 3 * TOWN_TILE) t.dir = 1; }
  sim.effects = sim.effects.filter(e => (e.life -= dt) > 0);
  return sim;
}
export function getTownSimDebug(sim) {
  return { count: sim?.villagers.length || 0, time: sim?.time || 0,
    villagers: (sim?.villagers || []).map(v => ({ id: v.id, role: v.role, x: v.x, y: v.y, state: v.state, carry: v.carry, dir: v.dir })),
    vehicles: sim?.vehicles.map(v => ({ x: v.x, y: v.y, dir: v.dir })) || [] };
}
