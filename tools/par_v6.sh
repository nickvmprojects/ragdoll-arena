#!/bin/bash
# Parallel v0.6 probe: 4 workers x N seeds from S0. Usage: P6=.. B6=.. S0=1 tools/par_v6.sh N SECS
N=${1:-8}; SECS=${2:-40}
for w in 0 1 2 3; do SEED0=$((${S0:-1} + w * N)) JSONOUT=1 node tools/v6_probe.mjs $N $SECS & done | node -e "
let s='';process.stdin.on('data',d=>s+=d).on('end',async()=>{const L=s.trim().split('\n').map(l=>JSON.parse(l));const t=L[0];
const add=(a,b)=>{for(const k in b){if(Array.isArray(b[k]))a[k]=(a[k]??[]).concat(b[k]);else if(typeof b[k]==='object')add(a[k]??={},b[k]);else if(k==='aFmax')a[k]=Math.max(a[k],b[k]);else a[k]=(a[k]??0)+b[k];}};
for(const o of L.slice(1))add(t,o);const {out}=await import('./tools/v6_probe.mjs?x');console.log(JSON.stringify(out(t)));})"
