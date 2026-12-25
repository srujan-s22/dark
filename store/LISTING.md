# Chrome Web Store listing

Copy each part into the matching field of the developer dashboard.

## Store listing

**Category:** Tools

**Language:** English

**Description**

dark is a distraction-free dark reader for study material. Open PDF, Word and PowerPoint files in one place, dim the page to suit your eyes, and pick up where you left off.

READ
• PDF, DOC, DOCX, PPT and PPTX
• Page brightness control, full screen and presentation mode
• One-page and two-page view, zoom, fit and rotate
• Search, page thumbnails, outline and bookmarks
• Remembers the page you stopped at

MARK UP PDFS
• Draw, highlight, add text and sign
• Fill in forms
• Save an edited copy

OPEN FILES YOUR WAY
• Drag PDFs into any tab and each one opens in dark (turn on "Allow access to file URLs" in the extension's settings)
• Drop several files into the reader to open each in its own tab
• Click the toolbar button on a tab that shows a document
• Right-click a link and choose "Open link in dark"

PRIVATE
Files are opened on your device and are never uploaded. No account, no ads, no tracking.

Word and PowerPoint files are shown as a preview, so complex layouts can look simpler than in Office.

**Images**

- Store icon: `extension/icons/128.png`
- Screenshots (1280 × 800): `1-home.png`, `2-pdf.png`, `3-markup.png`, `4-slides.png`
- Small promo tile (440 × 280): `promo-440x280.png`

**Homepage URL:** https://github.com/srujan-s22/dark

**Support URL:** https://github.com/srujan-s22/dark/issues

## Privacy

**Single purpose**

Open and read PDF, Word and PowerPoint documents in a dark reader.

**activeTab justification**

When the user clicks the toolbar button, the extension reads the address of the current tab. If it is a PDF, Word or PowerPoint file, the reader opens that file.

**contextMenus justification**

Adds one item, "Open link in dark", to the right-click menu for links.

**Host permission justification**

Local files (file:///*): when the user drags a PDF from their computer into the browser, a small script on that local PDF tab opens it in the reader, and the reader reads the file on the device. This works only after the user turns on "Allow access to file URLs".

Websites: access is optional and is never requested at install. When the user opens a document from a website, the reader asks for access to that one website so it can download the document to the user's device. Documents can be on any website, such as a university course page, so the possible sites cannot be listed in advance.

**Remote code:** No, I am not using remote code. All scripts and WebAssembly files are in the package.

**Data usage:** Select none of the data types, then tick the three certification boxes.

**Privacy policy URL:** https://github.com/srujan-s22/dark/blob/main/PRIVACY.md
