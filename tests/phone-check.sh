#!/usr/bin/env bash
# Smoke test on the emulator: install, open, open a PDF in the app, and report what the app logs.
set -x
mkdir -p phone-check
T="timeout 60"
applog() { $T adb logcat -d -t 2000 > /tmp/lc.txt; grep -E "PapertrailFiles|Capacitor/Console|E Capacitor|FATAL|ANR in" /tmp/lc.txt | cut -c1-240 | tail -25; }
$T adb install -r papertrail.apk
$T adb shell am start -n io.github.m4roon3d.papertrail/.MainActivity
sleep 20
echo "== after launch =="; applog
$T adb shell top -n 1 -b | head -12
$T adb push tests/fixtures/sample.pdf /sdcard/Download/sample.pdf
$T adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/sample.pdf
sleep 4
ID=$($T adb shell content query --uri content://media/external/file --projection _id --where "_display_name=\'sample.pdf\'" | sed -n 's/.*_id=\([0-9]*\).*/\1/p' | head -1)
echo "media id: $ID"
$T adb shell am force-stop io.github.m4roon3d.papertrail
$T adb shell am start -a android.intent.action.VIEW -d "content://media/external/file/$ID" -t application/pdf --grant-read-uri-permission -n io.github.m4roon3d.papertrail/.MainActivity
sleep 30
echo "== after open with =="; applog
$T adb shell top -n 1 -b | head -12
$T adb exec-out screencap -p > phone-check/open-with.png
cp /tmp/lc.txt phone-check/log.txt
exit 0
