# papertrail on iPhone and iPad: the plan

The whole app is web code wrapped by Capacitor, which also supports iOS, so nearly everything carries over unchanged.
What can't be done from a Linux build server is the Apple part: building needs a Mac with Xcode, and publishing needs an Apple Developer account.

## What you need

- **Apple Developer Program:** an individual membership, which Apple charges for yearly. Sign up at developer.apple.com with your Apple ID.
- **A Mac with Xcode:** any recent Mac. Xcode is free from the Mac App Store.
- **An iPhone or iPad** for testing (optional: Xcode's simulator covers most of it).

## Steps on the Mac

1. Clone the repo and run `npm ci`, then `npx vite build`.
2. Run `npm i -D @capacitor/ios@9` and `npx cap add ios`, then `npx cap sync ios`. This makes the `ios/` Xcode project.
3. Open it with `npx cap open ios`. In **Signing & Capabilities**, pick your team. Keep the bundle ID `io.github.m4roon3d.papertrail` or choose your own.
4. Run it on the simulator or a plugged-in iPhone.

## Code to add for iOS (I can write this; it needs a Mac to build and test)

The Android app has a small native plugin, `PapertrailFiles`, for three things. iOS needs the same three in Swift:

| Job | Android today | iOS equivalent |
|---|---|---|
| Open PDFs from other apps | "Open with" intent | `CFBundleDocumentTypes` for PDF and images in `Info.plist`, plus handling `application(_:open:)` |
| Receive files from the Share button | `SEND` intent | A **Share Extension** target, passing files to the app through an App Group |
| Save as | Android's "Save to" screen | `UIDocumentPickerViewController(forExporting:)` |
| Share results | Android share sheet | `@capacitor/share` already works on iOS |

Camera scanning, OCR (English is bundled; other languages download from the website), signatures, redaction and everything else run in the web view and need no iOS code.

## Publishing

1. In App Store Connect, create the app (name, bundle ID, category Productivity).
2. Privacy: papertrail collects no data, so the privacy label is "Data not collected".
3. In Xcode, **Product > Archive**, then **Distribute App** to upload to TestFlight.
4. Test with TestFlight on your phone, then submit for review.

The app is AGPL-licensed with public source, which App Store distribution allows as long as the source stays public, as it does now.
