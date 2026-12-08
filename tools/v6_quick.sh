#!/bin/bash
# quick A/B: falls etc. on 16 duels x 30 s (seeds S0..S0+15); prints a short summary line. Usage: P6=.. tools/v6_quick.sh [S0]
S0=${1:-1} timeout 115 tools/par_v6.sh 4 30 | python3 -c "
import sys,json
for l in sys.stdin:
  d=json.loads(l); print(json.dumps({k:d[k] for k in ['attPerMin','landPerMin','falls','fallWhy','getUps','getUpStarts','downPct','ended','errDeg','assistPctBW','fallSrc','drainsPerMin','look']}))"
