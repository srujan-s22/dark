// Builds the browser extension from dark.html, so both always share the same reader.
// Run after every change to dark.html:  node build-extension.mjs
import {readFileSync, writeFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';

const root = new URL('./', import.meta.url);
const out = new URL('extension/', root);
const source = readFileSync(new URL('dark.html', root), 'utf8');
const save = (name, text) => writeFileSync(new URL(name, out), text);

// Extensions may not run inline scripts, so every script moves to its own file.
const files = ['pdfjs.js', 'pdflib.js', 'app.js'];
let html = source.replace(/<script([^>]*)>([\s\S]*?)<\/script>/g, (whole, attributes, code) => {
  if (attributes.includes('id="decoder"')) {
    save('pdf.worker.js', gunzipSync(Buffer.from(code, 'base64')));
    return '';
  }
  if (/type="(text\/plain|application\/json)"/.test(attributes)) return whole;
  const name = files.shift();
  if (!name) throw new Error('dark.html has more scripts than expected');
  save(name, name === 'app.js' ? code + '\nexport {loadFile, note};\n' : code);
  return `<script${attributes} src="${name}"></script>`;
});
if (files.length) throw new Error('Missing scripts: ' + files.join(', '));

// The manifest carries the content security policy.
html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n?/, '')
  .replace('</body>', '<script type="module" src="open-link.js"></script>\n</body>');
save('viewer.html', html);
console.log('Extension built in ' + out.pathname);
