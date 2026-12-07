#!/bin/bash
# Parallel pace probe: 4 workers x N seeds from S0. Usage: TUNE=.. BRAIN=.. S0=1 tools/par_pace.sh N SECS
N=${1:-8}; SECS=${2:-40}
for w in 0 1 2 3; do SEED0=$((${S0:-1} + w * N)) JSONOUT=1 node tools/pace_probe.mjs $N $SECS & done | node -e "
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const L=s.trim().split('\n').map(l=>JSON.parse(l));const t={duels:0,ended:0,attacks:0,landed:0,falls:0,getUps:0,_endT:[],_firstReal:[],_closeV:[],_secs:0,_time:{},src:{}};
for(const o of L){for(const k of ['duels','ended','attacks','landed','falls','getUps','_secs'])t[k]+=o[k];for(const k of ['_endT','_firstReal','_closeV'])t[k]=t[k].concat(o[k]);for(const k in o._time)t._time[k]=(t._time[k]||0)+o._time[k];for(const k in o.src){t.src[k]??={};for(const q in o.src[k])t.src[k][q]=(t.src[k][q]||0)+o.src[k][q];}}
const med=(a)=>{if(!a.length)return null;const s=[...a].sort((x,y)=>x-y);return +s[s.length>>1].toFixed(2);};
for(const k in t.src)t.src[k].E=Math.round(t.src[k].E);
const r={duels:t.duels,ended:t.ended,end_med:med(t._endT),firstReal_med:med(t._firstReal),attPerMin:+(t.attacks/(t._secs*2/60)).toFixed(1),landPerMin:+(t.landed/(t._secs*2/60)).toFixed(1),attacks:t.attacks,landed:t.landed,falls:t.falls,getUps:t.getUps,closeV_med:med(t._closeV),timePct:Object.fromEntries(Object.entries(t._time).map(([k,v])=>[k,k==='stand'||k==='down'?Math.round(v):Math.round(100*v/t._time.stand)])),src:t.src};
console.log(JSON.stringify(r));})"
