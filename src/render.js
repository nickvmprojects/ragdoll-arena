// Canvas renderer (no WebGL, no libraries): perspective-projected capsules drawn back to front,
// with ground grid and soft shadows. Works the same on phones and in headless test browsers.
import { v3, vsub, vadd, vscale, vdot, vcross, vnorm, vlen, qrot } from './math.js';
import { partSeverity } from './anatomy.js';

// Damage tint: each body part blends from the fighter's colour toward its worst wound's colour
// (same scale as the body tab: yellow bruised, orange torn/cut, red broken, grey missing).
const SEV_TINT = [null, ['#e8d050', 0.45], ['#f07020', 0.65], ['#ff2a1a', 0.85], ['#6a6a6a', 0.9]];
function mix(h1, h2, t) {
  const a = parseInt(h1.slice(1), 16), b = parseInt(h2.slice(1), 16);
  const c = (sh) => Math.round(((a >> sh) & 255) * (1 - t) + ((b >> sh) & 255) * t);
  return '#' + ((1 << 24) | (c(16) << 16) | (c(8) << 8) | c(0)).toString(16).slice(1);
}
export const RENDER = { damageTint: true, armour: true };
// v0.10 armour look: the outermost armour layer of each part draws as a band down the middle of the limb (the fighter's
// own colour stays at the edges, so sides still read). Padding is worn in livery colours: no band. Cut or dented
// armour darkens. Cached per fighter (armour sets never change, only layer states).
const ARMOUR_LOOK = { plate: ['#b4bac4', 0.66, 1.1], mail: ['#7d848e', 0.7, 1.0], leather: ['#6e4a2c', 0.7, 0.95] };
function armourOf(f, k) {
  const c = (f._arm ??= {});
  if (k in c) return c[k];
  const p = f.health && f.health.parts[k], l = p && p.layers[0];
  return (c[k] = l && l.armor && ARMOUR_LOOK[l.mat] ? { l, look: ARMOUR_LOOK[l.mat] } : null);
}

export class Camera {
  constructor() {
    this.target = v3(0, 0.9, 0);
    this.yaw = 0.6; this.pitch = 0.32; this.dist = 6.5; this.fov = 0.9;
  }
  basis() {
    const cp = Math.cos(this.pitch);
    const eye = vadd(this.target, v3(Math.sin(this.yaw) * cp * this.dist, Math.sin(this.pitch) * this.dist, Math.cos(this.yaw) * cp * this.dist));
    const fwd = vnorm(vsub(this.target, eye));
    const right = vnorm(vcross(fwd, v3(0, 1, 0)));
    const up = vcross(right, fwd);
    return { eye, fwd, right, up };
  }
}

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
let lit_k = 1;
function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  r = Math.max(0, Math.min(255, r * k)); g = Math.max(0, Math.min(255, g * k)); b = Math.max(0, Math.min(255, b * k));
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cam = new Camera();
    this.showDebug = false;
  }
  // draw world into a sub-rectangle (x, y, w, h) of the canvas
  draw(arena, rect, opts = {}) {
    const ctx = this.ctx;
    const { x: rx, y: ry, w, h } = rect || { x: 0, y: 0, w: this.canvas.width, h: this.canvas.height };
    const cam = this.cam;
    const { eye, fwd, right, up } = cam.basis();
    const f = (h / 2) / Math.tan(cam.fov / 2);
    const proj = (p) => {
      const d = vsub(p, eye);
      const z = vdot(d, fwd);
      if (z < 0.05) return null;
      return { x: rx + w / 2 + vdot(d, right) * f / z, y: ry + h / 2 - vdot(d, up) * f / z, z, s: f / z };
    };
    ctx.save();
    ctx.beginPath(); ctx.rect(rx, ry, w, h); ctx.clip();
    // sky / floor gradient
    const g = ctx.createLinearGradient(0, ry, 0, ry + h);
    g.addColorStop(0, '#1d1b22'); g.addColorStop(1, '#2c2620');
    ctx.fillStyle = g; ctx.fillRect(rx, ry, w, h);
    // ground grid (v0.15 terrain: the land itself, below)
    const T = arena.world.terrain;
    ctx.strokeStyle = 'rgba(200,180,150,0.12)'; ctx.lineWidth = 1;
    const c = cam.target;
    for (let i = -8; i <= 8 && !T; i++) {
      for (const [a, b] of [[v3(Math.round(c.x) + i, 0, c.z - 8), v3(Math.round(c.x) + i, 0, c.z + 8)], [v3(c.x - 8, 0, Math.round(c.z) + i), v3(c.x + 8, 0, Math.round(c.z) + i)]]) {
        // clip segment to the camera's near plane by subdividing
        const N = 16; let prev = null;
        ctx.beginPath();
        for (let k = 0; k <= N; k++) {
          const p = proj(vadd(a, vscale(vsub(b, a), k / N)));
          if (p && prev) ctx.lineTo(p.x, p.y); else if (p) ctx.moveTo(p.x, p.y);
          prev = p;
        }
        ctx.stroke();
      }
    }
    if (this.underlay && !rect && !T) this.underlay(ctx, proj); // v0.10 blood on the ground (page effects)
    // collect drawables
    const items = [];
    for (const fighter of arena.fighters) {
      for (const [k, b] of Object.entries(fighter.body.parts)) {
        if (b.hidden) continue; // (v0.12 a creature's man has no legs of his own)
        let color = fighter.color;
        // v0.12 a creature's animal body in its coat (mixed with the team colour so sides stay readable)
        if (b.mount && fighter.creature && /^#[0-9a-f]{6}$/i.test(color)) color = mix(color, fighter.creature.look.coat, fighter.creature.look.mix);
        const hp = RENDER.damageTint && fighter.health && fighter.health.parts[k];
        // v0.11 body types: the head in the race's skin (half way to the team colour, so sides stay readable)
        if (k === 'head' && fighter.race && fighter.race.look.skin && /^#[0-9a-f]{6}$/i.test(color)) color = mix(color, fighter.race.look.skin, 0.6);
        if (hp && /^#[0-9a-f]{6}$/i.test(color)) { const t = SEV_TINT[partSeverity(hp)]; if (t) color = mix(color, t[0], t[1]); }
        items.push({ b, color, f: fighter, k });
      }
    }
    for (const b of arena.world.bodies) if (b.userData.weapon || b.userData.shield) items.push({ b, color: b.userData.color || '#aaa' });
    // v0.9c crossbow bolts in flight, stuck in bodies and boards, and lying on the ground
    if (arena.bolts) for (const [p, q, ar] of arena.bolts.drawList()) { const seg = [p, q, ar ? 0.005 : 0.007]; items.push({ b: { pos: vscale(vadd(p, q), 0.5), userData: {}, segment: () => seg }, color: ar ? '#e0d2a8' : '#d8ccaa' }); }
    // v0.11 obstacles: boxes drawn face by face (only the faces turned to the camera), sorted with everything else
    for (const o of arena.world.obstacles || []) items.push({ b: { pos: o.pos, userData: {}, segment: () => [o.pos, o.pos, 0] }, obstacle: o });
    // v0.15 terrain: the land as lit quads sorted with everything else, so a hill hides what is behind it. A quad
    // counts as far as its farthest corner (+ a margin): what stands on it is drawn after it. Shadows and blood go
    // on the ground as items just in front of the quad they lie on.
    if (T) {
      const near = [];
      this.terrainItems(T, cam, proj, eye, fwd, near);
      for (const q of near) items.push(q);
      for (const it of items.slice()) {
        if (it.obstacle || it.quad) continue;
        const [p, q, r] = it.b.segment();
        for (let k = 0; k <= 2; k += it.f ? 1 : 2) { const pt = vadd(p, vscale(vsub(q, p), k / 2)), g = T.h(pt.x, pt.z); items.push({ shadow: true, at: v3(pt.x, g, pt.z), r: r * (1 + Math.max(0, pt.y - g) * 0.15), b: { pos: v3(pt.x, g + 0.25, pt.z) } }); }
      }
      if (this.decalList && !rect) for (const d of this.decalList()) items.push({ decal: d, b: { pos: v3(d.x, (d.y ?? 0) + 0.25, d.z) } });
    }
    // shadows
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    for (const o of T ? [] : arena.world.obstacles || []) {
      const h = o.he, pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => proj(o.world(v3(x * h.x + 0.12, -h.y + 0.005, z * h.z + 0.08))));
      if (pts.every(Boolean)) { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); ctx.fill(); }
    }
    for (const it of items) {
      if (it.obstacle || T) continue;
      const [p, q, r] = it.b.segment();
      for (let k = 0; k <= 2; k++) {
        const pt = vadd(p, vscale(vsub(q, p), k / 2));
        const sp = proj(v3(pt.x, 0, pt.z));
        if (!sp) continue;
        const rr = r * sp.s * (1 + Math.max(0, pt.y) * 0.15);
        ctx.beginPath(); ctx.ellipse(sp.x, sp.y, rr, rr * 0.45, 0, 0, Math.PI * 2); ctx.fill();
      }
    }
    this.picks = rect ? null : [];
    // sort by depth of centre (far first)
    for (const it of items) { if (it.quad) continue; const d = vsub(it.b.pos, eye); it.depth = vdot(d, fwd); }
    items.sort((a, b) => b.depth - a.depth);
    const light = vnorm(v3(0.4, 1, 0.3));
    for (const it of items) {
      if (it.quad) { const P = it.pts; ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.lineTo(P[1].x, P[1].y); ctx.lineTo(P[2].x, P[2].y); ctx.lineTo(P[3].x, P[3].y); ctx.closePath(); ctx.fillStyle = it.fill; ctx.fill(); ctx.strokeStyle = it.edge; ctx.lineWidth = 1; ctx.stroke(); continue; }
      if (it.shadow) { const sp = proj(it.at); if (sp) { const rr = it.r * sp.s; ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.beginPath(); ctx.ellipse(sp.x, sp.y, rr, rr * 0.45, 0, 0, Math.PI * 2); ctx.fill(); } continue; }
      if (it.decal) { const d = it.decal, sp = proj(v3(d.x, d.y ?? 0, d.z)); if (sp) { const rr = d.r * sp.s; ctx.fillStyle = 'rgba(80,8,12,0.45)'; ctx.beginPath(); ctx.ellipse(sp.x, sp.y, rr, rr * 0.45, 0, 0, 7); ctx.fill(); } continue; }
      if (it.obstacle) { this.drawBox(it.obstacle, proj, eye, light); continue; }
      // v0.9a a shield: its outline as a filled board with a rim (and a boss), lit by how its face meets the light
      if (it.b.userData.outline) {
        const b = it.b, pts = b.userData.outline.map((l) => proj(b.worldPoint(l)));
        if (pts.some((x) => !x)) continue;
        const nrm = qrot(b.q, v3(0, 0, 1)), lit = 0.6 + 0.45 * Math.abs(vdot(nrm, light));
        const split = b.userData.owner && b.userData.owner.shield ? b.userData.owner.shield.split ?? 0 : 0;
        ctx.beginPath(); pts.forEach((x, i) => (i ? ctx.lineTo(x.x, x.y) : ctx.moveTo(x.x, x.y))); ctx.closePath();
        ctx.fillStyle = shade(it.color, lit * (1 - 0.12 * split)); ctx.fill();
        ctx.lineWidth = Math.max(1.5, 0.025 * (pts[0].s ?? 60)); ctx.strokeStyle = b.userData.rim || '#333'; ctx.stroke();
        if (split) { // cracks
          ctx.strokeStyle = 'rgba(20,12,6,0.8)'; ctx.lineWidth = 1.2;
          for (let c = 0; c < split; c++) { const a0 = proj(b.worldPoint(v3(-0.05 + 0.08 * c, 0.3 * (c % 2 ? -1 : 1) * (b.shape.he.y / 0.4), 0))), a1 = proj(b.worldPoint(v3(0.04 * c, 0, 0))); if (a0 && a1) { ctx.beginPath(); ctx.moveTo(a0.x, a0.y); ctx.lineTo(a1.x, a1.y); ctx.stroke(); } }
        }
        if (b.userData.boss) { const c = proj(b.worldPoint(v3(0, 0, 0.01))), e = proj(b.worldPoint(v3(b.userData.boss, 0, 0.01))); if (c && e) { const rr = Math.hypot(e.x - c.x, e.y - c.y) * 0.9 + 1.5; ctx.beginPath(); ctx.arc(c.x, c.y, rr, 0, 7); ctx.fillStyle = shade('#b8bcc4', lit); ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 1; ctx.stroke(); } }
        continue;
      }
      const [p, q, r] = it.b.segment();
      const a = proj(p), bq = proj(q);
      if (!a || !bq) continue;
      const axis = vnorm(vsub(q, p));
      // cheap lighting: how much the capsule's side faces the light
      const side = vlen(axis) > 0 ? Math.sqrt(Math.max(0, 1 - vdot(axis, light) ** 2)) : 1;
      const k = 0.55 + 0.55 * side;
      const rad = Math.max(1, r * (a.s + bq.s) / 2);
      const injured = it.b.userData.wound || 0;
      ctx.lineCap = 'round';
      // v0.11 special gear: glowing armour (blue-white) and empowered weapons (amber), brighter the more charge is left
      const gl = it.f ? (it.f.aura && it.f.aura.charge > 0 ? it.f.aura.charge : 0) : it.b.userData.weapon && it.b.userData.owner && it.b.userData.owner.weapon && it.b.userData.owner.weapon.charge > 0 ? it.b.userData.owner.weapon.charge : 0;
      if (gl > 0) {
        const pulse = 0.85 + 0.15 * Math.sin((arena.time ?? 0) * 6 + (it.depth || 0));
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = it.f ? `rgba(110,200,255,${(0.12 + 0.3 * gl) * pulse})` : `rgba(255,170,60,${(0.15 + 0.4 * gl) * pulse})`;
        ctx.lineWidth = rad * 2 + Math.max(3, rad * (it.f ? 0.8 : 2.4)) * (0.5 + gl);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(bq.x + 0.01, bq.y); ctx.stroke();
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = rad * 2 + 2;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(bq.x + 0.01, bq.y); ctx.stroke();
      ctx.strokeStyle = shade(it.color, k * (1 - injured * 0.4)); ctx.lineWidth = rad * 2;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(bq.x + 0.01, bq.y); ctx.stroke();
      // highlight
      ctx.strokeStyle = 'rgba(255,255,255,0.13)'; ctx.lineWidth = rad * 0.7;
      ctx.beginPath(); ctx.moveTo(a.x - rad * 0.3, a.y - rad * 0.3); ctx.lineTo(bq.x - rad * 0.3 + 0.01, bq.y - rad * 0.3); ctx.stroke();
      if (it.f && it.k === 'head' && it.f.race && it.f.race.name !== 'human') this.raceLook(it, proj, rad);
      if (it.f) {
        // armour band (v0.10) and the screen spot of each part for picking a fighter by click
        if (this.picks) this.picks.push({ f: it.f, x: (a.x + bq.x) / 2, y: (a.y + bq.y) / 2, r: rad + Math.hypot(a.x - bq.x, a.y - bq.y) / 2, z: it.depth });
        const ar = RENDER.armour && it.k && armourOf(it.f, it.k);
        if (ar && rad > 1.2) {
          const worn = ar.l.state === 'ok' ? 1 : 0.7;
          ctx.strokeStyle = shade(ar.look[0], k * ar.look[2] * worn * (1 - injured * 0.4)); ctx.lineWidth = rad * 2 * ar.look[1];
          if (it.k === 'head') { // a helmet: a cap over the top of the head
            ctx.fillStyle = ctx.strokeStyle; ctx.beginPath(); ctx.arc(a.x, a.y, rad * 1.05, Math.PI * 1.02, Math.PI * 1.98); ctx.closePath(); ctx.fill();
            ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.beginPath(); ctx.arc(a.x - rad * 0.25, a.y - rad * 0.55, rad * 0.22, 0, 7); ctx.fill();
            continue;
          }
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(bq.x + 0.01, bq.y); ctx.stroke();
          if (ar.l.mat === 'plate') { ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = rad * 0.35; ctx.beginPath(); ctx.moveTo(a.x - rad * 0.25, a.y - rad * 0.25); ctx.lineTo(bq.x - rad * 0.25 + 0.01, bq.y - rad * 0.25); ctx.stroke(); }
        }
      }
    }
    // force arrows: contact forces between fighters, coloured by who applied them. The length
    // grows with the logarithm of the force (30 N to 30 kN all fit on screen); big ones are labelled.
    if (this.showForces && arena.forces) {
      ctx.lineCap = 'round';
      for (const fo of arena.forces.values()) {
        const age = arena.time - fo.t, alpha = Math.max(0, 1 - age / 0.4);
        if (alpha <= 0) continue;
        const L = 0.15 + 0.18 * Math.log10(Math.max(1, fo.F / 30));
        const a = proj(fo.p), b = proj(vadd(fo.p, vscale(fo.dir, L)));
        if (!a || !b) continue;
        const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
        const lw = Math.max(1.5, Math.min(5, 1 + Math.log10(fo.F / 30)));
        const hd = Math.max(6, lw * 3);
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = lw + 2;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        ctx.strokeStyle = fo.color; ctx.fillStyle = fo.color; ctx.lineWidth = lw;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x - ux * hd * 0.6, b.y - uy * hd * 0.6); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - ux * hd - uy * hd * 0.5, b.y - uy * hd + ux * hd * 0.5); ctx.lineTo(b.x - ux * hd + uy * hd * 0.5, b.y - uy * hd - ux * hd * 0.5); ctx.closePath(); ctx.fill();
        if (fo.F >= 1000) { ctx.font = '11px monospace'; ctx.fillText((fo.F / 1000).toFixed(1) + ' kN', b.x + 4, b.y - 4); }
      }
      ctx.globalAlpha = 1;
      // legend: who pushes in which colour
      ctx.font = '11px monospace'; let ly = ry + h - 8;
      if (arena.fighters.length <= 4) for (const fi of [...arena.fighters].reverse()) { ctx.fillStyle = fi.forceColor || fi.color; ctx.fillText('→ ' + fi.name + "'s force", rx + 6, ly); ly -= 14; }
    }
    // v0.8 groups: each fighter's name over his head (his force colour; dim once he is out), sides in the corner
    if (arena.fighters.length > 2 && arena.fighters.some((f) => f.team != null)) {
      ctx.font = '10px monospace'; ctx.textAlign = 'center';
      // (past 12 fighters the names bury the fight: none then)
      if (arena.fighters.length <= 12) for (const fi of arena.fighters) {
        const hp = fi.body.parts.head.pos, s = proj(v3(hp.x, hp.y + 0.28, hp.z)); if (!s) continue;
        ctx.globalAlpha = fi.out ? 0.35 : 1; ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillText(fi.name, s.x + 1, s.y + 1);
        ctx.fillStyle = fi.forceColor || fi.color; ctx.fillText(fi.name, s.x, s.y);
      }
      ctx.globalAlpha = 1; ctx.textAlign = 'left'; ctx.font = '11px monospace';
      let ly = ry + h - 8;
      const K = Math.max(...arena.fighters.map((f) => f.team ?? 0)) + 1;
      for (let t = K - 1; t >= 0; t--) {
        const fs = arena.fighters.filter((f) => f.team === t), up = fs.filter((f) => !f.out).length;
        ctx.fillStyle = fs[0] ? fs[0].color : '#aaa'; ctx.fillText(`${arena.teamName ? arena.teamName(t) : 'side ' + t}: ${up} of ${fs.length} standing`, rx + 6, ly); ly -= 14;
      }
    }
    // debug overlay: capture point (red), support centre (green), goal (blue)
    if (this.showDebug || opts.debug) {
      for (const fi of arena.fighters) {
        const d = fi.ctrl.debug;
        const dot = (p, col) => { if (!p) return; const s = proj(v3(p.x, 0.01, p.z)); if (!s) return; ctx.fillStyle = col; ctx.beginPath(); ctx.arc(s.x, s.y, 4, 0, 7); ctx.fill(); };
        dot(d.cp, '#ff4040'); dot(d.support, '#40ff60'); dot(fi.ctrl.goal, '#4080ff'); dot(d.pelvisDes, '#ffff40');
      }
    }
    // v0.10 render-only overlays from the page (impact effects, the selected fighter's marker)
    if (this.overlay && !rect) this.overlay(ctx, proj);
    if (opts.label) {
      ctx.fillStyle = '#e8dcc0'; ctx.font = `${Math.max(10, h * 0.05) | 0}px monospace`;
      ctx.fillText(opts.label, rx + 6, ry + Math.max(12, h * 0.06));
    }
    ctx.restore();
  }
  // v0.11 an obstacle box: each face turned to the camera, lit by how it meets the light; wood shows planks, stone courses
  // v0.15 the terrain round the camera's target: quads of the height map (coarser when zoomed out), each lit by its
  // slope, coloured by its ground kind (and a little by its height), stony grounds speckled
  terrainItems(T, cam, proj, eye, fwd, out) {
    const Rr = Math.min(T.E - 1, Math.max(9, cam.dist * 1.7 + 5)), cs = Math.max(0.5, Math.ceil(2 * Rr / 64 * 2) / 2), c = cam.target; // (at most ~64 x 64 quads)
    const x0 = Math.floor((c.x - Rr) / cs) * cs, z0 = Math.floor((c.z - Rr) / cs) * cs, n = Math.ceil(2 * Rr / cs);
    const L = vnorm(v3(0.4, 1, 0.3)), span = Math.max(0.5, T.hi - T.lo);
    if (this._tc !== T) { this._tc = T; this._tcc = new Map(); } // (colour caches belong to one terrain)
    let cc = this._tcc.get(cs); if (!cc) this._tcc.set(cs, cc = new Map());
    const P = (x, z) => { const y = T.h(x, z), p = v3(x, y, z), s = proj(p); if (!s) return null; s.d = vdot(vsub(p, eye), fwd); s.y3 = y; return s; };
    let prev = null;
    for (let j = 0; j <= n; j++) {
      const z = z0 + j * cs, cur = [];
      for (let i = 0; i <= n; i++) cur.push(P(x0 + i * cs, z));
      if (prev) for (let i = 0; i < n; i++) {
        const a = prev[i], b = prev[i + 1], d = cur[i + 1], e = cur[i];
        if (!a || !b || !d || !e) continue;
        const x = x0 + (i + 0.5) * cs, zc = z - cs / 2;
        // v0.16 a cell's colour never changes: cached per cell size and cell (it was ~40% of a rugged frame's drawing)
        const ck = Math.round(x / cs) * 65536 + Math.round(zc / cs), hit = cc.get(ck);
        if (hit) { out.push({ quad: true, pts: [a, b, d, e], depth: Math.max(a.d, b.d, d.d, e.d) + 0.6, fill: hit.fill, edge: hit.edge, b: null }); continue; }
        const dx = (b.y3 + d.y3 - a.y3 - e.y3) / (2 * cs), dz = (e.y3 + d.y3 - a.y3 - b.y3) / (2 * cs);
        const nn = vnorm(v3(-dx, 1, -dz)), lit = 0.5 + 0.6 * Math.max(0, vdot(nn, L));
        const g = T.ground(x, zc), hk = ((a.y3 + d.y3) / 2 - T.lo) / span;
        const steep = Math.hypot(dx, dz);
        const soil = mix('#3f3a29', '#65634a', clamp01(hk));
        // (the ground kind blended from the middle and the corners: patch edges soften, big zoomed-out quads don't flicker)
        let base = g.color ? mix(soil, g.color, 0.4) : soil;
        for (const [ox, oz] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) { const gc = T.ground(x + ox * cs, zc + oz * cs); base = mix(base, gc.color ? mix(soil, gc.color, 0.75) : soil, 0.15); }
        if (g.color) base = mix(base, g.color, 0.25);
        const rock = steep > 0.8 ? clamp01((steep - 0.8) / 0.5) : 0;
        if (rock) base = mix(base, '#6a6258', rock); // (banks and ledge faces: bare earth and rock)
        if (g.key === 'rubble' || g.key === 'scree') { const hsh = Math.sin(x * 12.9898 + zc * 78.233) * 43758.5453; lit_k = 0.93 + 0.14 * (hsh - Math.floor(hsh)); } else lit_k = 1;
        const look = { fill: shade(base, lit * lit_k * (1 - 0.25 * rock)), edge: rock > 0.5 ? 'rgba(15,10,6,0.35)' : 'rgba(200,180,150,0.09)' }; cc.set(ck, look);
        out.push({ quad: true, pts: [a, b, d, e], depth: Math.max(a.d, b.d, d.d, e.d) + 0.6, fill: look.fill, edge: look.edge, b: null });
      }
      prev = cur;
    }
  }
  drawBox(o, proj, eye, light) {
    const ctx = this.ctx, h = o.he, base = o.def && o.def.color || '#777';
    const C = (x, y, z) => o.world(v3(x * h.x, y * h.y, z * h.z));
    const faces = [[v3(1, 0, 0), [[1, -1, -1], [1, -1, 1], [1, 1, 1], [1, 1, -1]]], [v3(-1, 0, 0), [[-1, -1, 1], [-1, -1, -1], [-1, 1, -1], [-1, 1, 1]]],
      [v3(0, 1, 0), [[-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]]], [v3(0, 0, 1), [[1, -1, 1], [-1, -1, 1], [-1, 1, 1], [1, 1, 1]]], [v3(0, 0, -1), [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1]]]];
    for (const [nl, cs] of faces) {
      const n = qrot(o.q, nl), c = o.world(v3(nl.x * h.x, nl.y * h.y, nl.z * h.z));
      if (vdot(n, vsub(eye, c)) <= 0) continue;
      const pts = cs.map(([x, y, z]) => proj(C(x, y, z))); if (pts.some((p) => !p)) continue;
      const lit = 0.55 + 0.45 * Math.max(0, vdot(n, light));
      ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath();
      ctx.fillStyle = shade(base, lit); ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 1; ctx.stroke();
      if (nl.y === 0) { // planks (wood, vertical) or stone courses (horizontal)
        ctx.strokeStyle = o.mat === 'wood' ? 'rgba(40,24,10,0.35)' : 'rgba(30,28,26,0.3)'; ctx.beginPath();
        const N = o.mat === 'wood' ? Math.max(2, Math.round((Math.abs(nl.x) ? h.z : h.x) * 2 / 0.22)) : Math.max(2, Math.round(h.y * 2 / 0.3));
        for (let k = 1; k < N; k++) {
          const u = -1 + (2 * k) / N, [a0, a1, a2, a3] = cs;
          const L = (A, B, t) => A.map((v, i) => v + (B[i] - v) * t);
          const P = o.mat === 'wood' ? [L(a0, a1, (u + 1) / 2), L(a3, a2, (u + 1) / 2)] : [L(a0, a3, (u + 1) / 2), L(a1, a2, (u + 1) / 2)];
          const p0 = proj(C(...P[0])), p1 = proj(C(...P[1])); if (p0 && p1) { ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); }
        }
        ctx.stroke();
      }
    }
  }
  // v0.11 race marks on the head: a dwarf's beard, an elf's or goblin's pointed ears, an orc's tusks
  raceLook(it, proj, rad) {
    const ctx = this.ctx, b = it.b, L = it.f.race.look, hs = it.f.body.hs ?? 1, r = b.shape.r;
    const W = (x, y, z) => proj(b.worldPoint(v3(x, y, z)));
    if (L.beard) {
      const pts = [W(0.075 * hs, -0.03, 0.06), W(0, -r * 1.9, r * 0.75), W(-0.075 * hs, -0.03, 0.06), W(0, -0.02, r * 0.95)];
      if (pts.every(Boolean)) { ctx.fillStyle = L.beard; ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); ctx.fill(); }
    }
    if (L.ears) for (const sx of [1, -1]) {
      const a = W(sx * r * 0.85, 0.01, -0.01), t = W(sx * r * 2.1, r * 0.9, -0.05);
      if (a && t) { ctx.strokeStyle = shade(L.skin || '#e0c8a8', 0.9); ctx.lineWidth = Math.max(1.2, rad * 0.35); ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(t.x, t.y); ctx.stroke(); }
    }
    if (L.tusks) for (const sx of [1, -1]) {
      const a = W(sx * r * 0.45, -r * 0.55, r * 0.85), t = W(sx * r * 0.5, -r * 0.05, r * 1.15);
      if (a && t) { ctx.strokeStyle = '#efe6c8'; ctx.lineWidth = Math.max(1, rad * 0.22); ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(t.x, t.y); ctx.stroke(); }
    }
  }
  // keep the camera on the action
  follow(arena, dt) {
    const alive = arena.fighters;
    if (!alive.length) return;
    let c = v3(), n = 0;
    for (const f of alive) { c = vadd(c, f.body.parts.pelvis.pos); n++; }
    c = vscale(c, 1 / n); c.y = 0.9;
    const T = arena.world.terrain, gy = (p) => (T ? T.h(p.x, p.z) : 0); // (v0.15 over the ground there)
    c.y += gy(c);
    let spread = 0;
    for (const f of alive) spread = Math.max(spread, vlen(vsub(v3(f.body.parts.pelvis.pos.x, 0.9, f.body.parts.pelvis.pos.z), c)));
    // v0.10 zoom (view only: the simulation never reads the camera) and following one fighter
    if (this.followF && !this.followF.removed) { const p = this.followF.body.parts.pelvis.pos; c = v3(p.x, 0.9 + gy(p), p.z); spread = 1.5; }
    const k = Math.min(1, dt * 2);
    this.cam.target = vadd(this.cam.target, vscale(vsub(c, this.cam.target), k));
    const wantDist = Math.max(4.5, spread * 2.4 + 3) * (this.zoom ?? 1);
    this.cam.dist += (wantDist - this.cam.dist) * k;
  }
}
