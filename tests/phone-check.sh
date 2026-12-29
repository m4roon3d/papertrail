#!/usr/bin/env bash
# Smoke test on the emulator: install, open, share a PDF in, then check what's on screen.
set -x
mkdir -p phone-check
screen_text() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
  adb shell cat /sdcard/ui.xml | grep -oE '(text|content-desc)="[^"]+"' | sed -E 's/^(text|content-desc)=//' | tr '\n' ' ' | cut -c1-1500
  echo
}
adb install -r papertrail.apk
adb shell am start -n io.github.m4roon3d.papertrail/.MainActivity
sleep 15
adb exec-out screencap -p > phone-check/1-home.png
echo "SCREEN home: $(screen_text)"
adb push tests/fixtures/sample.pdf /sdcard/Download/sample.pdf
adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/sample.pdf
sleep 4
ID=$(adb shell content query --uri content://media/external/file --projection _id --where "_display_name=\'sample.pdf\'" | sed -n 's/.*_id=\([0-9]*\).*/\1/p' | head -1)
echo "media id: $ID"
adb shell am start -a android.intent.action.SEND -t application/pdf --eu android.intent.extra.STREAM "content://media/external/file/$ID" --grant-read-uri-permission -n io.github.m4roon3d.papertrail/.MainActivity
sleep 12
adb exec-out screencap -p > phone-check/2-shared.png
echo "SCREEN after share: $(screen_text)"
adb shell am force-stop io.github.m4roon3d.papertrail
adb shell am start -a android.intent.action.VIEW -d "content://media/external/file/$ID" -t application/pdf --grant-read-uri-permission -n io.github.m4roon3d.papertrail/.MainActivity
sleep 15
adb exec-out screencap -p > phone-check/3-open-with.png
echo "SCREEN after open with: $(screen_text)"
adb logcat -d | grep -iE "papertrail|Capacitor|chromium|AndroidRuntime" | tail -200 > phone-check/log.txt
echo "APP LOG:"; adb logcat -d | grep -E "PapertrailFiles|Capacitor/Console|E Capacitor" | grep -v "To Native|from Native|writeFile|appendFile" | tail -40
grep -E "FATAL EXCEPTION" -A8 phone-check/log.txt | head -20
exit 0
