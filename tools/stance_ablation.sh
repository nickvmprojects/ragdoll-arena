OLD='"width":0.24,"stagger":0.18,"depth":0.86,"rearWeight":0.5,"leadToe":0.2,"rearToe":0.35,"lean":0.08'
run() { NOBRAIN=1 UNARMED=1 node tools/sweep.mjs "{\"stance\":[{$1}],\"hipYaw\":[$2],\"vDamp\":[$3]}" | sed 's/{"stance"://'; }
run "$OLD" 0 0.25
run "$OLD" 0 0.5
run "$OLD" 0.2 0.25
run "${OLD/0.86/0.80}" 0 0.25
run "${OLD/\"width\":0.24/\"width\":0.34}" 0 0.25
run "${OLD/\"stagger\":0.18/\"stagger\":0.34}" 0 0.25
run "${OLD/\"rearToe\":0.35/\"rearToe\":0.6}" 0 0.25
run "${OLD/\"rearWeight\":0.5/\"rearWeight\":0.6}" 0 0.25
