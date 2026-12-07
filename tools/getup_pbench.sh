#!/bin/bash
# Parallel get-up bench: seeds 1..N (default 8) split across processes. Usage: tools/getup_pbench.sh [N] [impulse]
N=${1:-8}; IMP=${2:-150}; OFF=${OFF:-0}
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
for s in $(seq $((OFF+1)) $((OFF+N))); do SEED0=$s node tools/getup_bench.mjs 1 $IMP > $tmp/$s.txt 2>&1 & 
  if (( s % 4 == 0 )); then wait; fi
done; wait
cat $tmp/*.txt | grep "^seed" | sort -t' ' -k2 -n
cat $tmp/*.txt | grep -h "^fails" | sed 's/fails by stage //' | node -e 'let t={};require("fs").readFileSync(0,"utf8").trim().split("\n").forEach(l=>{for(const[k,v]of Object.entries(JSON.parse(l)))t[k]=(t[k]||0)+v});console.log("fails by stage",JSON.stringify(t))'
st=$(cat $tmp/*.txt | grep -c "stood up"); rf=$(cat $tmp/*.txt | grep -c "fell again"); echo "stood $st/$((2*N)), fell again after standing: $rf"
rm -r $tmp
