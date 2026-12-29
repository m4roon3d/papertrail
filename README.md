# papertrail.

Every PDF job, right on your device. papertrail is a private PDF workbench for the web and Android: open a file once, see every page, and merge, split, compress, scan and lock it in one place. Nothing is uploaded, there's no sign-in, no ads and no limits, and it works offline.

**Use it:** [m4roon3d.github.io/papertrail](https://m4roon3d.github.io/papertrail/) · **Android:** download `papertrail.apk` from the latest [release](https://github.com/m4roon3d/papertrail/releases/latest)

## What it does (phases 1 and 2)

- **Pages:** drag to reorder, turn, delete, duplicate, reverse, add blank pages, undo and redo everything
- **Merge:** add more PDFs or photos at any point
- **Split:** by ranges (`1-3, 4-8`), every N pages, or every page, saved as a ZIP
- **Extract:** save just the selected pages as a new PDF
- **Compress:** Light, Balanced or Strong, or **under a size** like 200 KB for portals, with black-and-white and hidden-details options
- **Password:** lock with AES-256 (optionally block printing, copying or changes), open locked files, remove a password
- **Photos to PDF:** JPG, PNG, WebP and HEIC, fixed orientation, A4, Letter or fit to photo
- **PDF to images:** JPG or PNG at screen, standard or print quality
- **Scanner:** documents (finds the page edges, straightens it, evens out the light, with clean colour, grayscale or black-and-white looks) and photos, from the camera or from photos you already took
- **Android:** open PDFs with papertrail, share PDFs and photos to it, save anywhere through the system Save screen, share results back
- **Keyboard:** Ctrl+K tool search, R to turn, Del, Ctrl+Z, Ctrl+A, Ctrl+S, Ctrl+O

## How it's built

A Vite + React + TypeScript web app. PDF work runs in the browser: [PDF.js](https://mozilla.github.io/pdf.js/) draws pages, [pdf-lib](https://pdf-lib.js.org/) rebuilds documents, [MuPDF.js](https://mupdf.com/) handles passwords, compression and page straightening in a background worker, and [OpenCV.js](https://opencv.org/) finds document edges. The Android app wraps the same code with [Capacitor](https://capacitorjs.com/), plus a small native plugin for Share, Open with and Save as.

```bash
npm install
npm run dev          # local dev server
npm test             # unit tests
npm run build        # production build in dist/
npx cap sync android # copy the build into the Android project
```

`tests/e2e.mjs` drives the built app in Chromium at desktop and phone sizes.

## Android signing

Builds use a public **test key** until you add your own. Updates only install over an app signed with the same key, so add yours before you rely on the app (you'll need to uninstall the test build once):

1. Make a key: `keytool -genkeypair -v -keystore papertrail.keystore -alias papertrail -keyalg RSA -keysize 2048 -validity 10000`
2. In the repo's Settings > Secrets and variables > Actions, add `PAPERTRAIL_KEYSTORE_BASE64` (the output of `base64 -w0 papertrail.keystore`), `PAPERTRAIL_KEYSTORE_PASSWORD`, `PAPERTRAIL_KEY_ALIAS` (`papertrail`) and `PAPERTRAIL_KEY_PASSWORD`.
3. Keep the keystore file and passwords somewhere safe.

## Licence

GNU AGPL-3.0-or-later, because papertrail uses MuPDF. See [LICENSE](LICENSE).
