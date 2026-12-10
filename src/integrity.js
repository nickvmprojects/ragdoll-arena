// Body-integrity tab, Dwarf Fortress style: every body part of every fighter, colored by its worst
// wound. Tap a part to see its layers (armor first, then skin, fat, muscle, bone, organs).
import { partSeverity } from './anatomy.js';
import { layerColor } from './damage.js';
import { PART_NAMES } from './combat.js';

const ORDER = ['head', 'chest', 'abdomen', 'pelvis', 'upperArmL', 'forearmL', 'handL', 'upperArmR', 'forearmR', 'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'];
export const SEV_COLOR = ['#e8e8e8', '#e8d050', '#f09040', '#ff5040', '#808080'];
const SEV_WORD = ['', 'bruised', 'torn', 'broken', 'missing'];
const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

export function renderBody(arena, open, only = null) {
  if (!arena) return '';
  let h = `<div class="legend">${SEV_COLOR.map((c, i) => `<span style="color:${c}">■ ${['unhurt', 'bruised', 'torn / cut', 'broken / ruptured', 'missing'][i]}</span>`).join('')}</div>`;
  for (const f of only ? [only] : arena.fighters) {
    if (!f.health) continue;
    const st = (f.kills ? ` ⚔${f.kills}` : '') + (f.dead ? ' (dead)' : f.out ? ' (unconscious)' : f.down ? ' (down)' : '');
    h += `<div class="who" style="color:${f.color}">${esc(f.name)}${st}</div>`;
    const inj = f.injury;
    if (inj) h += `<div class="lay">blood ${Math.round(inj.blood * 100)}%${inj.bleedRate > 0.0005 ? ' (bleeding)' : ''} · strength ${Math.round((inj.global ?? 1) * 100)}%</div>`;
    for (const k of ORDER) {
      const p = f.health.parts[k]; if (!p) continue;
      const sev = partSeverity(p), key = `${f.name}:${k}`;
      h += `<div class="bp" data-k="${key}" style="color:${SEV_COLOR[sev]}">${esc(PART_NAMES[k])}${sev ? ' — ' + SEV_WORD[sev] : ''}</div>`;
      if (open.has(key)) for (const l of p.layers) h += `<div class="lay" style="color:${layerColor(l.state)}">${esc(l.name)}${l.state !== 'ok' ? ': ' + l.state : ''}</div>`;
    }
  }
  return h;
}
