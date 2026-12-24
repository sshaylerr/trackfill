#!/bin/bash
# Runs steps of page script in one of the WebKits (setup.sh) and takes a picture after each:
#   tools/webkit/run.sh <jammy|kinetic|lunar|noble> <steps.js> <prefix> [width height scale]  →  /tmp/wk/out/<name>-<prefix>-<step>.png
# Steps are split by a line of three dashes; RELOAD alone reloads the page. Each step's value is printed. URL= the page, LW= wait after loading,
# SW= wait after each step (ms), TW= seconds in all. "(699)" with no message and no further steps means that the page's process quit.
# All pages of a finish:  node tools/webkit/pages.cjs mac > /tmp/mac.js;  SW=350 TW=330 tools/webkit/run.sh lunar /tmp/mac.js m 430 932 3
N=$1; JS=$2; O=$3; W=${4:-430}; H=${5:-932}; S=${6:-3}; HERE=$(cd "$(dirname "$0")" && pwd); D=/tmp/wk; mkdir -p $D/out; U=${URL:-http://localhost:8765/}; T=${TW:-55}; clean() { grep -v "libEGL\|^$\|dconf\|MESA" | cut -c1-3000; }
if [ "$N" = noble ]; then GDK_SCALE=$S LW=${LW:-2500} SW=${SW:-900} TW=$T timeout $((T + 5)) xvfb-run -a -s "-screen 0 $((W * S))x$((H * S))x24" /usr/bin/python3 "$HERE/wk.py" "$U" "$D/out/$N-$O.png" "$W" "$H" < "$JS" 2>&1 | clean
else R=/opt/wk-$N; mkdir -p $R$D/out; mountpoint -q $R/proc || mount -t proc proc $R/proc; mountpoint -q $R/dev || mount --bind /dev $R/dev; mountpoint -q $R/dev/shm || mount -t tmpfs shm $R/dev/shm; cp "$HERE/wk.py" $R$D/; cp "$JS" $R$D/steps-$O.js
  chroot $R /bin/bash -c "cd $D; export HOME=/root GDK_SCALE=$S LW=${LW:-2500} SW=${SW:-900} TW=$T LIBGL_ALWAYS_SOFTWARE=1; timeout $((T + 5)) xvfb-run -a -s '-screen 0 $((W * S))x$((H * S))x24' python3 wk.py $U $D/out/$N-$O.png $W $H < steps-$O.js" 2>&1 | clean; mv $R$D/out/$N-$O*.png $D/out/ 2>/dev/null; fi
ls $D/out/$N-$O*.png 2>/dev/null | wc -l
