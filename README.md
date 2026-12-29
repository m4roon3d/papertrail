# papertrail.

Every PDF job, right on your device. papertrail is a private PDF workbench for the web and Android: open a file once, see every page, and merge, split, compress, scan and lock it in one place. Nothing is uploaded, there's no sign-in, no ads and no limits, and it works offline.

**Use it:** [m4roon3d.github.io/papertrail](https://m4roon3d.github.io/papertrail/) · **Android:** download `papertrail.apk` from the latest [release](https://github.com/m4roon3d/papertrail/releases/latest)

## What it does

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
- **Mark up:** highlight, underline and strike through text (snaps to the words), pen, text boxes, sticky notes that open as real comments in any reader, boxes, circles, lines, arrows, pictures and white-out
- **Sign:** draw, type in a handwriting style, or photograph a signature on paper (the paper is removed); signatures and initials are saved on the device only
- **Stamps:** Approved, Received, Paid, Rejected, Confidential and more, or your own words, with today's date
- **Fill in forms:** every box of a standard PDF form, by page, with an option to lock the answers
- **Redact:** by hand, or find and remove ID numbers (Aadhaar, PAN, passport, voter ID, driving licence), card and account numbers, phone numbers, email addresses or your own words. One tap keeps the last four characters. Redaction deletes the text and picture pixels underneath, it doesn't just cover them
- **Page numbers and watermarks:** six positions and four styles of numbering; words or a logo as a watermark, diagonal or straight, once or repeated
- **Searchable scans (OCR):** reads the words on scanned pages and adds an invisible text layer, so you can search, select and copy; the page looks the same. English is built in and works offline; Hindi, Kannada, Tamil, Telugu, Malayalam, Marathi, Bengali, Gujarati, Punjabi, Odia, Urdu and Sanskrit download once, then work offline too
- **PDF to Word and text:** an editable .docx with headings, bold, italics and pictures kept, or a plain .txt; scans are read first
- **Recipes:** save a set of steps (read text, compress to a size, redact IDs, remove hidden details, page numbers, watermark, password, turn into Word or text) and run it on the open file
- **Many files at once:** pick files and a recipe, and get the results back as one ZIP
- **Compare versions:** see what changed between two PDFs, word by word, marked on the pages, with picture differences for scans and stamps
- **Summary and questions:** key sentences, answers to your questions with the page they're on, and a file name from the title and date, all worked out on the device. Where the browser has its own on-device AI (Chrome's built-in model), it can write the summary instead, still free and offline
- **Certificate signatures:** sign with an identity made on the device or a .p12/.pfx from a certifying authority, and check signatures in any PDF, including whether it changed after signing
- **Archive copies (PDF/A-2b):** fonts stored inside, a colour profile, matching metadata, no scripts or attachments
- **Keyboard:** Ctrl+K tool search, R to turn, Del, Ctrl+Z, Ctrl+A, Ctrl+S, Ctrl+O

## How it's built

A Vite + React + TypeScript web app. PDF work runs in the browser: [PDF.js](https://mozilla.github.io/pdf.js/) draws pages, [pdf-lib](https://pdf-lib.js.org/) rebuilds documents, [MuPDF.js](https://mupdf.com/) handles passwords, compression and page straightening in a background worker, [OpenCV.js](https://opencv.org/) finds document edges, [Tesseract.js](https://tesseract.projectnaptha.com/) reads text on scans, and [docx](https://docx.js.org/) writes Word files. The Android app wraps the same code with [Capacitor](https://capacitorjs.com/), plus a small native plugin for Share, Open with and Save as.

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

## iPhone and iPad

See [docs/iphone.md](docs/iphone.md). It needs a Mac with Xcode and an Apple Developer account.

## Licence

GNU AGPL-3.0-or-later, because papertrail uses MuPDF. See [LICENSE](LICENSE).
