#!/usr/bin/env bash
# `tauri build` for a Mac in GitHub Actions, in two halves: the program once, and its packages as many times
# as it takes. While a `.dmg` is made it is mounted as a disk, and on those machines the system is sometimes
# still reading it when it has to be let go ("hdiutil: couldn't eject … Resource busy").
#   scripts/build-mac.sh <target> [options for tauri]
set -euo pipefail
target=$1
shift

pnpm tauri build --target "$target" --no-bundle "$@"
for attempt in 1 2 3 4; do
  if pnpm tauri bundle --target "$target" "$@"; then exit 0; fi
  [ "$attempt" = 4 ] && break
  echo "::warning::No se pudieron crear los paquetes (intento $attempt de 4). Se repite."
  sleep "${PAUSE:-20}"
  # What the failed attempt left: its disk, which has a name of its own, and the unfinished `.dmg` under it.
  for volume in /Volumes/dmg.*; do
    if [ -d "$volume" ]; then hdiutil detach -force "$volume" || true; fi
  done
  rm -f src-tauri/target/"$target"/release/bundle/*/rw.*.dmg
done
exit 1
