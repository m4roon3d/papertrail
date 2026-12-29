#!/usr/bin/env bash
# Smoke test on the emulator: install, open, share a PDF in, take screenshots.
set -x
mkdir -p phone-check
adb install -r papertrail.apk
adb shell am start -n io.github.m4roon3d.papertrail/.MainActivity
sleep 12
adb exec-out screencap -p > phone-check/1-home.png
adb push tests/fixtures/sample.pdf /sdcard/Download/sample.pdf
adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/sample.pdf
sleep 4
ID=$(adb shell content query --uri content://media/external/file --projection _id --where "_display_name=\'sample.pdf\'" | sed -n 's/.*_id=\([0-9]*\).*/\1/p' | head -1)
echo "media id: $ID"
adb shell am start -a android.intent.action.SEND -t application/pdf --eu android.intent.extra.STREAM "content://media/external/file/$ID" --grant-read-uri-permission -n io.github.m4roon3d.papertrail/.MainActivity
sleep 10
adb exec-out screencap -p > phone-check/2-shared.png
adb logcat -d | grep -iE "papertrail|Capacitor|chromium|AndroidRuntime" | tail -200 > phone-check/log.txt
adb shell dumpsys activity activities | grep -i papertrail | head -5 > phone-check/activity.txt
exit 0
