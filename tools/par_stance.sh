#!/bin/bash
# Parallel stance probe + duel probe summary: 4 workers x N seeds. Usage: TUNE=.. BRAIN=.. tools/par_stance.sh N SECS
N=${1:-8}; SECS=${2:-40}
for w in 0 1 2 3; do SEED0=$((1 + w * N)) node tools/stance_probe.mjs $N $SECS & done | node -e "
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const t={};for(const l of s.trim().split('\n')){const o=JSON.parse(l);for(const w in o){const a=(t[w]??={n:0});a.n++;for(const k in o[w]){const v=o[w][k];if(typeof v==='object'){a[k]??={};for(const q in v)a[k][q]=(a[k][q]||0)+v[q];}else a[k]=(a[k]||0)+v;}}}
const avg=['stagger','width','pelvis','knee','lean','offPct','hoverPct','closeV'];for(const w in t){for(const k of avg)t[w][k]=+(t[w][k]/t[w].n).toFixed(3);delete t[w].n;}console.log(JSON.stringify(t));})"
