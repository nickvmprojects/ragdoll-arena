#!/bin/bash
# v0.9 matrix: tools/v9_par.sh N SECS "kitA:kitB kitA:kitB ..."  (4 seeds-blocks in parallel per pairing)
N=${1:-8}; SECS=${2:-30}; PAIRS=${3:-"sword:mace sword+buckler:mace sword+round:mace sword+great:mace"}
cd "$(dirname "$0")/.."
for p in $PAIRS; do a=${p%%:*}; b=${p##*:}; q=$((N/4)); for w in 0 1 2 3; do echo "$a $b $((1+w*q)) $q $SECS"; done; done | xargs -P 4 -L 1 sh -c 'node tools/v9_shield.mjs $0 $1 $2 $3 $4' | node tools/v9_agg.mjs
