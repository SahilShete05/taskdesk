#!/usr/bin/env bash
# Screenshots of the Android app on a running emulator (the Android workflow's `shots` job, reactivecircus/android-emulator-runner).
# Usage: scripts/android-shots.sh <apk> <out dir>. The app starts in its in-app demo (`--ez demo true`) and opens a page
# (`--es open <page>`); nothing leaves the emulator.
set -euo pipefail
apk="$1"; out="$2"
pkg=dev.taskdesk.mobile
mkdir -p "$out"
adb wait-for-device
adb install -r "$apk"
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0

shot() { adb shell screencap -p "/sdcard/$1.png"; adb pull "/sdcard/$1.png" "$out/$1.png" >/dev/null; }

dump_ui() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null &&
    adb pull /sdcard/ui.xml "$out/ui.xml" >/dev/null
}

start_map() {
  adb shell am force-stop "$pkg"
  adb shell am start -n "$pkg/.MainActivity" --ez demo true --es open devices
}

wait_for_map() {
  for attempt in $(seq 1 20); do
    if dump_ui && grep -Fq 'text="Taskdesk network"' "$out/ui.xml"; then return 0; fi
    # Deliver the page intent again after startup if the first frame was still the welcome page.
    if [ "$attempt" -eq 5 ]; then
      adb shell am start -n "$pkg/.MainActivity" --ez demo true --es open devices
    elif [ "$attempt" -eq 10 ]; then
      # Re-delivering the intent can leave the same activity in front throughout startup.
      shot map-before-restart
      start_map
    fi
    sleep 2
  done
  shot map-timeout
  echo "The Environments map did not load" >&2
  return 1
}

card_center() {
  python3 - "$out/ui.xml" "$1" <<'PYMAP'
import re
import sys
import xml.etree.ElementTree as ET

for node in ET.parse(sys.argv[1]).iter("node"):
    if node.get("content-desc", "") == sys.argv[2]:
        left, top, right, bottom = map(int, re.findall(r"\d+", node.attrib["bounds"]))
        print((left + right) // 2, (top + bottom) // 2)
        break
else:
    sys.exit(1)
PYMAP
}

tap_card() {
  # uiautomator sometimes returns an empty tree ("null root node"): dump again until the card is there.
  local at x y
  for _ in $(seq 1 10); do
    if dump_ui && at=$(card_center "$1" 2>/dev/null); then
      read -r x y <<<"$at"
      adb shell input tap "$x" "$y"
      return 0
    fi
    sleep 1
  done
  echo "Map card not found: $1" >&2
  return 1
}

show_details() {
  local width height
  read -r width height < <(adb shell wm size | tail -1 | tr -d '\r' | awk '{split($NF, size, "x"); print size[1], size[2]}')
  adb shell input swipe "$((width / 2))" "$((height * 9 / 10))" "$((width / 2))" "$((height * 2 / 5))" 400
  sleep 1
}

start_map
wait_for_map
shot 1-environments-map

tap_card "Build server"
show_details
shot 2-environments-map-details

start_map
wait_for_map
tap_card "Old box"
show_details
shot 3-environments-map-offline
rm -f "$out/ui.xml"
