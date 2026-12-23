#!/bin/sh
# usage: ./build.sh [path to gbdk]   (GBDK-2020 4.3.0, Node for the art converter)
set -e; cd "$(dirname "$0")"; G=${1:-${GBDK:-./tk/gbdk}}; mkdir -p gen obj
W=${WEB:-./web}; [ -d "$W" ] && node conv.js "$W" >/dev/null
for f in src/*.c gen/*.c; do "$G/bin/lcc" -Wa-l -Wf--max-allocs-per-node10000 -c -o "obj/$(basename "$f" .c).o" "$f"; done
"$G/bin/lcc" -Wm-yC -Wm-yt0x10 -Wm-yoA -Wm-ya1 -Wm-yn"PRIZEPOCKET" -autobank -Wb-ext=.rel -Wl-m -Wl-j -o prize-pocket.gbc obj/*.o
"$G/bin/romusage" prize-pocket.map -a 2>/dev/null || true
