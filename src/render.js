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
    // ground grid
    ctx.strokeStyle = 'rgba(200,180,150,0.12)'; ctx.lineWidth = 1;
    const c = cam.target;
    for (let i = -8; i <= 8; i++) {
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
    if (this.underlay && !rect) this.underlay(ctx, proj); // v0.10 blood on the ground (page effects)
    // collect drawables
    const items = [];
    for (const fighter of arena.fighters) {
      for (const [k, b] of Object.entries(fighter.body.parts)) {
        let color = fighter.color;
        const hp = RENDER.damageTint && fighter.health && fighter.health.parts[k];
        if (hp && /^#[0-9a-f]{6}$/i.test(color)) { const t = SEV_TINT[partSeverity(hp)]; if (t) color = mix(color, t[0], t[1]); }
        items.push({ b, color, f: fighter, k });
      }
    }
    for (const b of arena.world.bodies) if (b.userData.weapon || b.userData.shield) items.push({ b, color: b.userData.color || '#aaa' });
    // v0.9c crossbow bolts in flight, stuck in bodies and boards, and lying on the ground
    if (arena.bolts) for (const [p, q] of arena.bolts.drawList()) { const seg = [p, q, 0.007]; items.push({ b: { pos: vscale(vadd(p, q), 0.5), userData: {}, segment: () => seg }, color: '#d8ccaa' }); }
    // shadows
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    for (const it of items) {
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
    for (const it of items) { const d = vsub(it.b.pos, eye); it.depth = vdot(d, fwd); }
    items.sort((a, b) => b.depth - a.depth);
    const light = vnorm(v3(0.4, 1, 0.3));
    for (const it of items) {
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
      ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = rad * 2 + 2;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(bq.x + 0.01, bq.y); ctx.stroke();
      ctx.strokeStyle = shade(it.color, k * (1 - injured * 0.4)); ctx.lineWidth = rad * 2;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(bq.x + 0.01, bq.y); ctx.stroke();
      // highlight
      ctx.strokeStyle = 'rgba(255,255,255,0.13)'; ctx.lineWidth = rad * 0.7;
      ctx.beginPath(); ctx.moveTo(a.x - rad * 0.3, a.y - rad * 0.3); ctx.lineTo(bq.x - rad * 0.3 + 0.01, bq.y - rad * 0.3); ctx.stroke();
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
  // keep the camera on the action
  follow(arena, dt) {
    const alive = arena.fighters;
    if (!alive.length) return;
    let c = v3(), n = 0;
    for (const f of alive) { c = vadd(c, f.body.parts.pelvis.pos); n++; }
    c = vscale(c, 1 / n); c.y = 0.9;
    let spread = 0;
    for (const f of alive) spread = Math.max(spread, vlen(vsub(v3(f.body.parts.pelvis.pos.x, 0.9, f.body.parts.pelvis.pos.z), c)));
    // v0.10 zoom (view only: the simulation never reads the camera) and following one fighter
    if (this.followF && !this.followF.removed) { const p = this.followF.body.parts.pelvis.pos; c = v3(p.x, 0.9, p.z); spread = 1.5; }
    const k = Math.min(1, dt * 2);
    this.cam.target = vadd(this.cam.target, vscale(vsub(c, this.cam.target), k));
    const wantDist = Math.max(4.5, spread * 2.4 + 3) * (this.zoom ?? 1);
    this.cam.dist += (wantDist - this.cam.dist) * k;
  }
}
