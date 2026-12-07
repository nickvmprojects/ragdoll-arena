#!/bin/bash
# 4 parallel duel_probe workers x N seeds (seeds 1..4N). Usage: BRAIN='{..}' tools/dp4.sh N SECS
N=${1:-8}; SECS=${2:-40}
for w in 0 1 2 3; do SEED0=$((1 + w * N)) JSONOUT=1 node tools/duel_probe.mjs $N $SECS & done | node -e "
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const t={};const add=(t,o)=>{for(const k in o){const v=o[k];if(typeof v==='number')t[k]=(t[k]||0)+v;else if(v&&typeof v==='object'&&!Array.isArray(v)){add(t[k]??={},v);}}};
const L=s.trim().split('\n').map(l=>JSON.parse(l));for(const o of L){const c={...o};delete c.inj;delete c.blood;delete c.E_med;delete c.E_p90;delete c.E_max;delete c.mean_gap;delete c.close_pct;delete c.idle_close_pct;delete c.hit_frac;add(t,c);}
t.mean_gap=+(L.reduce((a,o)=>a+o.mean_gap,0)/L.length).toFixed(2);t.idle_close_pct=+(L.reduce((a,o)=>a+o.idle_close_pct,0)/L.length).toFixed(0);t.E_med=L.map(o=>o.E_med).join('/');t.E_p90=L.map(o=>o.E_p90).join('/');
for(const k in t.per){const p=t.per[k];delete p.E_med;delete p.E_p90;}
console.log(process.env.BRAIN||'{}',JSON.stringify(t));})"
