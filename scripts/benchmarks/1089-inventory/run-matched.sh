#!/bin/zsh
# Matched pre/post timing campaign for #1089. Run only on an otherwise idle machine.
# Timed runs never use --count (counting Proxy + stack capture would distort timing).
# Order is interleaved ABBA per round to spread drift; each cold run is a fresh node process.
# Env: PRE, POST (absolute paths of clean built checkouts at the commits asserted below), FIXTURE (booksDir
#      containing syn1089), OUT (new dir), ROUNDS (default 5), MODES ("direct route"), WARM_REPEAT (default 4)
set -u
PRE=${PRE:?set PRE to the d8013193 checkout}; POST=${POST:?set POST to the 15fc0bd4 checkout}
H=${0:A:h}
[[ $(node -v) == v22.23.2 ]] || { echo "node $(node -v) != v22.23.2"; exit 3; }
FIXTURE=${FIXTURE:?}; OUT=${OUT:?}; ROUNDS=${ROUNDS:-5}; MODES=(${=MODES:-direct route}); WARM_REPEAT=${WARM_REPEAT:-4}
[[ -e $OUT ]] && { echo "refusing to reuse $OUT"; exit 2; }
mkdir -p $OUT
[[ $(git -C $PRE rev-parse HEAD) == d8013193a73f83c2b5572009ed8c80c2c244b568 ]] || { echo "pre HEAD mismatch"; exit 3; }
[[ $(git -C $POST rev-parse HEAD) == 15fc0bd4b61064ff119a08d99646969dc07c4e40 ]] || { echo "post HEAD mismatch"; exit 3; }
[[ -z $(git -C $PRE status --porcelain) && -z $(git -C $POST status --porcelain) ]] || { echo "worktree dirty"; exit 3; }
(cd $FIXTURE && find syn1089 -type f | sort | xargs shasum -a 256) > $OUT/fixture-before.sha256
{ date -u +%FT%TZ; sw_vers; uname -srm; sysctl -n machdep.cpu.brand_string hw.ncpu hw.memsize; node -v; pmset -g batt; pmset -g therm 2>/dev/null; uptime; ps -Ao pid,pcpu,comm | sort -k2 -nr | head -15; } > $OUT/env.txt 2>&1
run() { # side mode kind idx [extra]
  local side=$1 mode=$2 kind=$3 idx=$4; shift 4
  local wt=$PRE; [[ $side == post ]] && wt=$POST
  local tag=$kind-$mode-$side-$idx
  { date -u +%FT%TZ; node -v; uptime; } > $OUT/$tag.pre.txt
  (cd $wt && /usr/bin/time -l node $H/run-build.mjs --wt . --template $FIXTURE --work $OUT/work-$tag --mode $mode "$@" > $OUT/$tag.json 2> $OUT/$tag.err)
  echo "$tag exit=$?" | tee -a $OUT/exits.txt
}
for mode in $MODES; do
  for r in $(seq 1 $ROUNDS); do
    if (( r % 2 )); then order=(pre post post pre); else order=(post pre pre post); fi
    i=0; for side in $order; do i=$((i+1)); run $side $mode cold r${r}s$i; done
  done
  for side in pre post; do run $side $mode warm 1 --repeat $WARM_REPEAT; done
done
(cd $FIXTURE && find syn1089 -type f | sort | xargs shasum -a 256) > $OUT/fixture-after.sha256
cmp -s $OUT/fixture-before.sha256 $OUT/fixture-after.sha256 && echo FIXTURE_UNCHANGED >> $OUT/exits.txt || echo FIXTURE_CHANGED >> $OUT/exits.txt
node $H/summarize.mjs $OUT > $OUT/summary.json
# Output equivalence on the first cold round of each mode (separate from timing):
for mode in $MODES; do
  a=$(ls -d $OUT/work-cold-$mode-pre-r1s*/iter-01/syn1089/adt | head -1); b=$(ls -d $OUT/work-cold-$mode-post-r1s*/iter-01/syn1089/adt | head -1)
  node $H/compare-outputs.mjs --a $a --b $b --expected $FIXTURE/syn1089.expected.json > $OUT/compare-$mode.json; echo "compare-$mode exit=$?" >> $OUT/exits.txt
done
{ date -u +%FT%TZ; uptime; } > $OUT/env-end.txt
