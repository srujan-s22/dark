// Opens the document given as viewer.html?src=<encoded address>, or ?local=<file address as it is>.
import {loadFile, note} from './app.js';

const types = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx'
};
const known = /\.(pdf|docx?|pptx?)$/i;

function safeDecode(text) {
  try { return decodeURIComponent(text); } catch { return text; }
}

function fileName(address, disposition, type) {
  const encoded = /filename\*\s*=\s*[\w-]*'[^']*'([^;]+)/i.exec(disposition)?.[1];
  const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(disposition);
  const name = (encoded && safeDecode(encoded.trim())) || plain?.[1] || plain?.[2]?.trim()
    || safeDecode(new URL(address).pathname.split('/').pop()) || 'document';
  return known.test(name) || !types[type] ? name : name + '.' + types[type];
}

// fetch() refuses file: addresses, XMLHttpRequest reads them once the user allows it.
function readLocal(address) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('GET', address);
    request.responseType = 'blob';
    request.onload = () => resolve(request.response);
    request.onerror = () => reject(new Error('Unavailable'));
    request.send();
  });
}

async function download(address) {
  if (address.startsWith('file:')) {
    const blob = await readLocal(address);
    return new File([blob], fileName(address, '', ''));
  }
  const response = await fetch(address, {credentials: 'include'});
  if (!response.ok) throw Object.assign(new Error('HTTP ' + response.status), {status: response.status});
  const blob = await response.blob();
  let type = blob.type.split(';')[0].trim().toLowerCase();
  if (await blob.slice(0, 5).text() === '%PDF-') type = 'application/pdf';
  const name = fileName(response.url || address, response.headers.get('content-disposition') || '', type);
  if (type === 'text/html' && !/\.doc$/i.test(name)) {
    throw Object.assign(new Error('Web page'), {page: true});
  }
  return new File([blob], name, {type});
}

function askAccess(url) {
  const title = document.querySelector('#start h1');
  const hint = document.getElementById('hint');
  const before = [title.textContent, hint.textContent];
  title.textContent = 'Allow access to open this file';
  hint.textContent = 'dark needs your permission to download from ' + url.host + '.';
  const allow = document.createElement('button');
  allow.className = 'primary';
  allow.id = 'allow';
  allow.style.cssText = 'height:45px;min-width:170px;border-radius:10px;margin-bottom:12px';
  allow.textContent = 'Allow and open';
  allow.onclick = async () => {
    const origins = [url.protocol + '//' + url.hostname + '/*'];
    if (!await chrome.permissions.request({origins}).catch(() => false)) return;
    allow.remove();
    [title.textContent, hint.textContent] = before;
    open(url, false);
  };
  document.getElementById('open').before(allow);
  allow.focus();
}

async function open(url, mayAsk) {
  note(url.protocol === 'file:' ? 'Opening file…' : 'Downloading file…', 0);
  try {
    const file = await download(url.href);
    note();
    await loadFile(file);
  } catch (error) {
    note();
    if (error.page) note('This link opens a web page, not a document.', 7000);
    else if (error.status) note('The website refused this file (' + error.message + '). Sign in there and try again.', 7000);
    else if (url.protocol === 'file:') {
      note(await chrome.extension.isAllowedFileSchemeAccess()
        ? 'Could not read this file. It may have been moved or deleted.'
        : 'Turn on “Allow access to file URLs” in the extension’s settings, or drop the file here.', 0);
    }
    else if (mayAsk) askAccess(url);
    else note('Could not download this file. Download it in the browser, then drop it here.', 0);
  }
}

// Browsers let only the user turn on file access, so point to the switch while it is off.
async function offerFileAccess() {
  // Tabs opened for extra dropped files have no extension API. They already hold a document.
  if (!chrome.extension || await chrome.extension.isAllowedFileSchemeAccess()) return;
  const box = document.createElement('div');
  box.id = 'fileAccess';
  box.style.cssText = 'margin-top:28px;padding-top:22px;border-top:1px solid #2b2b2b;color:#acacac;font-size:14px;line-height:1.55;max-width:400px';
  const text = document.createElement('p');
  text.style.margin = '0 0 14px';
  text.textContent = 'To open PDFs here when you drag them into any tab, turn on “Allow access to file URLs” in the extension’s settings.';
  const button = document.createElement('button');
  button.className = 'primary';
  button.textContent = 'Open settings';
  button.onclick = () => chrome.tabs.create({url: 'chrome://extensions/?id=' + chrome.runtime.id});
  box.append(text, button);
  document.getElementById('types').after(box);
}
offerFileAccess();

const source = location.search.startsWith('?local=')
  ? location.search.slice(7)
  : new URLSearchParams(location.search).get('src');
if (source && URL.canParse(source)) {
  const url = new URL(source);
  if (/^(https?|file):$/.test(url.protocol)) open(url, true);
}
