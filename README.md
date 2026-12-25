# dark

A dark, distraction-free reader for study material. Opens PDF, Word (`.doc`, `.docx`) and PowerPoint (`.ppt`, `.pptx`) files in the browser. Files are opened on your device and are never uploaded.

![dark showing a PDF with page thumbnails](store/2-pdf.png)

## Features

- Page brightness control, full screen and presentation mode
- One-page and two-page view, zoom, fit and rotate
- Search, page thumbnails, outline and bookmarks
- Draw, highlight, add text and sign PDFs, then save an edited copy
- Fill in PDF forms and open password-protected PDFs
- Remembers the page you stopped at

Word and PowerPoint files are shown as a preview, so complex layouts can look simpler than in Office.

## Use it

### Browser extension

Needs Chrome 145 or newer, or another Chromium browser of the same version, such as Edge or Brave.

1. Download this repository (**Code**, then **Download ZIP**) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder.
4. Click **Details** on dark and make sure **Allow access to file URLs** is on. Browsers do not let an extension turn this on by itself.

PDFs you drag into any tab, or open from your computer in the browser, now open in dark. Each file gets its own tab. To go back to the browser's own PDF viewer, turn off **Allow access to file URLs**.

You can also drop several PDF, Word or PowerPoint files into the reader at once.

Click the toolbar button to open the reader. If the current tab is a PDF, Word or PowerPoint file, that file opens. You can also right-click a link and choose **Open link in dark**.

### Single file

Open `dark.html` in a browser. It works offline and needs no installation.

## Development

`dark.html` is the source for both versions. After changing it, rebuild the extension:

```bash
node build-extension.mjs
```

The build writes `viewer.html`, `app.js`, `pdfjs.js`, `pdflib.js` and `pdf.worker.js` into `extension/`. Edit the other files in that folder directly.

To make the package for the Chrome Web Store:

```bash
(cd extension && zip -r -X ../dark-extension.zip . -x '.*')
```

## Privacy

See [PRIVACY.md](PRIVACY.md).

## Third-party software

dark includes [PDF.js](https://github.com/mozilla/pdf.js), [pdf-lib](https://github.com/Hopding/pdf-lib), OpenJPEG and the PDFium JBIG2 decoder. Their license texts are inside `dark.html` and `extension/viewer.html`.
