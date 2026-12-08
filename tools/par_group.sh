#!/bin/bash
# 4 workers x N fights of SIDES (e.g. 2,2) for SECS; one JSON line per worker. Usage: tools/par_group.sh N SECS SIDES
N=${1:-4}; S=${2:-40}; SD=${3:-2,2}; B=${S0:-1}
for w in 0 1 2 3; do SEED0=$((B + w * N)) node tools/v6_group.mjs $N $S $SD & done; wait
