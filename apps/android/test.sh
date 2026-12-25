#!/usr/bin/env bash
# Runs inside the emulator step: installs the app, opens it, shares a text to it, and takes pictures.
set -euo pipefail
apk=$1; app=com.harisree.warehouse; mkdir -p screens
front() { adb shell dumpsys activity activities | grep -E "topResumedActivity|mResumedActivity" | head -1; }
wait_for() { for _ in $(seq 1 40); do if adb logcat -d | grep -q "FATAL EXCEPTION.*" && adb logcat -d | grep -A2 "FATAL EXCEPTION" | grep -q "$app"; then adb logcat -d | grep -A15 "FATAL EXCEPTION"; exit 1; fi; front | grep -q "$1" && return 0; sleep 2; done; echo "In front: $(front)"; return 1; }
# Chrome's welcome questions are not part of this test.
adb shell "echo '_ --disable-fre --no-first-run --no-default-browser-check' > /data/local/tmp/chrome-command-line" || true
adb shell am set-debug-app --persistent com.android.chrome || true
adb logcat -c
adb install -r "$apk"
adb shell pm grant $app android.permission.POST_NOTIFICATIONS
adb shell monkey -p $app -c android.intent.category.LAUNCHER 1 > /dev/null
wait_for com.android.chrome || { adb exec-out screencap -p > screens/open.png; exit 1; }
sleep 20; adb exec-out screencap -p > screens/open.png
adb shell input keyevent HOME
adb shell am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT "SUGAR-10-bags" -n $app/com.google.androidbrowserhelper.trusted.LauncherActivity
wait_for com.android.chrome
sleep 12; adb exec-out screencap -p > screens/share.png
echo "It opens, and takes a share. In front: $(front)"
