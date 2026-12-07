#!/bin/bash
# 4 parallel drop_probe workers x N seeds. Usage: tools/drop4.sh N SECS
N=${1:-6}; SECS=${2:-45}
for w in 0 1 2 3; do SEED0=$((1 + w * N)) node tools/drop_probe.mjs $N $SECS & done | node -e "
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const t={};for(const l of s.trim().split('\n')){const o=JSON.parse(l);for(const k in o){if(Array.isArray(o[k]))t[k]=(t[k]||[]).concat(o[k]);else t[k]=(t[k]||0)+o[k];}}console.log(process.env.BRAIN||'',process.env.GETUP||'',JSON.stringify(t));})"
