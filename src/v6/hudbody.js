// v0.16b takeover HUD body outlines (Nick, Dec 12: "add a transparent visual outline to represent body integrity, and,
// whenever an enemy is hit, also show the same outline ... with a highlight on the last part struck and a small
// indicator or the damage amount"). View only: reads f.health / f.injury, never writes the sim.
// A front-on figure (seen from behind: his left on the left), each part filled with its worst tissue wound in the
// body panel's colours (integrity.js), armour as a steel rim that turns amber once dented or cut, a lost part dashed.
// Parts the figure has no place for (a centaur's horse body, a beast's legs) are drawn as chips below it.
import { partSeverity } from '../anatomy.js';
import { PART_NAMES } from '../combat.js';

// figure layout in a 60 x 112 box: [kind, x, y, w, h] (kind r: rounded box, c: circle at x,y radius w)
const FIG = {
  head: ['c', 30, 9, 7.5],
  chest: ['r', 20, 18, 20, 19], abdomen: ['r', 21.5, 37.5, 17, 11], pelvis: ['r', 20, 49, 20, 10],
  upperArmL: ['r', 11.5, 19, 7.5, 18], forearmL: ['r', 9.5, 37.5, 7, 16], handL: ['c', 13, 57.5, 3.6],
  upperArmR: ['r', 41, 19, 7.5, 18], forearmR: ['r', 43.5, 37.5, 7, 16], handR: ['c', 47, 57.5, 3.6],
  thighL: ['r', 21, 59.5, 8.5, 22], shinL: ['r', 22, 82, 7, 20], footL: ['r', 18.5, 102.5, 10, 5],
  thighR: ['r', 30.5, 59.5, 8.5, 22], shinR: ['r', 31, 82, 7, 20], footR: ['r', 31.5, 102.5, 10, 5],
};
const W = 60, H = 112;
const FILL = ['rgba(232,232,232,0.10)', 'rgba(232,208,80,0.55)', 'rgba(240,144,64,0.65)', 'rgba(255,80,64,0.75)', 'rgba(0,0,0,0)'];
const WORD = { dent: 'dented', tearArmor: 'torn', bruise: 'bruised', chip: 'chipped', tear: 'torn', through: 'cut through', cutbone: 'cut', fracture: 'broken', tearOrgan: 'ruptured' };
const RANK = { dent: 1, tearArmor: 1, bruise: 2, chip: 3, tear: 4, through: 5, cutbone: 7, fracture: 7, tearOrgan: 8 };
const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

// the worst thing one wound did, DF style: "ribs broken", "mail torn", "steel helm held"
export function hitWord(effects, severed, part) {
  if (severed) return `${PART_NAMES[part] || part} severed`;
  let best = null;
  for (const x of effects || []) if (!best || (RANK[x.effect] ?? 0) > (RANK[best.effect] ?? 0)) best = x;
  return best ? `${best.layer.name} ${WORD[best.effect] || best.effect}` : 'glanced off';
}

function armourState(p) {
  let worn = false, hurt = false;
  for (const l of p.layers) if (l.armor) { worn = true; if (l.state !== 'ok') hurt = true; }
  return worn ? (hurt ? 'hurt' : 'ok') : null;
}

function shape(ctx, s) {
  ctx.beginPath();
  if (s[0] === 'c') ctx.arc(s[1], s[2], s[3], 0, 7);
  else if (ctx.roundRect) ctx.roundRect(s[1], s[2], s[3], s[4], 2.5);
  else ctx.rect(s[1], s[2], s[3], s[4]);
}

// draws f's figure on canvas cv (CSS size set by the page); hit = { part, t } highlights a part for ~1.6 s
export function drawBody(cv, f, hit, now) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2), cw = cv.clientWidth || 70, ch = cv.clientHeight || 130;
  if (cv.width !== Math.round(cw * dpr)) { cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr); }
  const ctx = cv.getContext('2d'); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
  if (!f || !f.health) return;
  const parts = f.health.parts, extra = Object.keys(parts).filter((k) => !FIG[k] && k !== 'blade');
  const rows = Math.ceil(extra.length / 4), exH = rows ? rows * 9 + 3 : 0, figH = Object.keys(FIG).some((k) => parts[k]) ? H : 0;
  const k = Math.min(cv.width / W, cv.height / (figH + exH || 1));
  ctx.setTransform(k, 0, 0, k, (cv.width - W * k) / 2, 0);
  const age = hit ? (now - hit.t) / 1000 : 9, glow = age < 1.6 ? 1 - age / 1.6 : 0;
  const pulse = glow > 0 ? 0.55 + 0.45 * Math.sin(now / 70) : 0;
  const one = (key, s) => {
    const p = parts[key]; if (!p) return;
    const sev = partSeverity(p), arm = armourState(p);
    shape(ctx, s);
    if (sev < 4) { ctx.fillStyle = FILL[sev]; ctx.fill(); }
    ctx.setLineDash(sev === 4 ? [2, 2] : []);
    ctx.lineWidth = arm ? 1.6 : 0.9;
    ctx.strokeStyle = sev === 4 ? 'rgba(160,160,160,0.7)' : arm === 'hurt' ? 'rgba(240,190,90,0.85)' : arm ? 'rgba(170,195,220,0.8)' : 'rgba(255,255,255,0.45)';
    ctx.stroke(); ctx.setLineDash([]);
    if (glow > 0 && hit.part === key) {
      shape(ctx, s); ctx.lineWidth = 2.6; ctx.strokeStyle = `rgba(255,255,255,${(glow * pulse).toFixed(3)})`; ctx.stroke();
      ctx.lineWidth = 5; ctx.strokeStyle = `rgba(255,220,120,${(0.35 * glow).toFixed(3)})`; ctx.stroke();
    }
  };
  if (figH) for (const [key, s] of Object.entries(FIG)) one(key, s);
  // the rest: chips, 4 to a row
  extra.forEach((key, i) => one(key, ['r', 2 + (i % 4) * 14.5, figH + 3 + Math.floor(i / 4) * 9, 12.5, 6.5]));
}

// the small line under a figure: blood and strength
export function vitals(f) {
  const inj = f.injury; if (!inj) return '';
  const b = Math.round(inj.blood * 100), cls = b < 60 ? 'bad' : b < 85 ? 'warn' : '';
  return `<span class="${cls}">blood ${b}%${inj.bleedRate > 0.0005 ? ' ▼' : ''}</span>${(inj.global ?? 1) < 0.98 ? ` · str ${Math.round((inj.global ?? 1) * 100)}%` : ''}`;
}

export const hitHtml = (h) => h ? `<b>${esc(PART_NAMES[h.part] || h.part)}</b>${h.energy ? ` <span class="dmg">${Math.round(h.energy)} J</span>` : ''}<br><span class="${h.sev ? 'bad' : ''}">${esc(h.word || '')}</span>` : '';
