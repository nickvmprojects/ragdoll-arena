#!/bin/bash
# Parallel duel stats: 4 workers x N duels each. Usage: TUNE='{...}' NOATTACK=1 tools/par_stats.sh N SECS
N=${1:-6}; SECS=${2:-30}
for w in 0 1 2 3; do SEED0=$((1 + w * N)) JSONOUT=1 node tools/combat_stats.mjs $N $SECS & done | node -e "
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const t={};for(const l of s.trim().split('\n')){const o=JSON.parse(l);for(const k in o)t[k]=(t[k]||0)+o[k];}console.log(process.env.TUNE||'{}', ($N*4)+' duels:', JSON.stringify(t,(k,v)=>typeof v==='number'?+v.toFixed(0):v));})"
