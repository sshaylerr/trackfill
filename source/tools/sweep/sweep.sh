#!/bin/bash
# tools/sweep/sweep.sh "desk deskdark mac" [names,with,commas]: the whole sweep, four shards at a time; what it found goes to /tmp/swl-<finish>.log
cd "$(dirname "$0")"
for s in $1; do rm -f /tmp/swl-$s-*; for k in 0 1 2 3; do timeout 280 node sweep.cjs $s $k 4 "$2" > /tmp/swl-$s-$k.log 2>&1 & done; wait; cat /tmp/swl-$s-*.log | grep -v "^errs \[\]$" > /tmp/swl-$s.log
  echo "$s: $(ls ${SWDIR:-/tmp/sw}/$s-*.png | wc -l) pages, $(grep -c '^errs' /tmp/swl-$s.log) shards with errors"; grep '^errs\|Error' /tmp/swl-$s.log; done
