// Opens the document given as viewer.html?src=<address>.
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
  const local = url.protocol === 'file:';
  title.textContent = 'Allow access to open this file';
  hint.textContent = local
    ? 'dark needs your permission to read files on this computer.'
    : 'dark needs your permission to download from ' + url.host + '.';
  const allow = document.createElement('button');
  allow.className = 'primary';
  allow.id = 'allow';
  allow.style.cssText = 'height:45px;min-width:170px;border-radius:10px;margin-bottom:12px';
  allow.textContent = 'Allow and open';
  allow.onclick = async () => {
    const origins = [local ? 'file:///*' : url.protocol + '//' + url.hostname + '/*'];
    if (!await chrome.permissions.request({origins}).catch(() => false)) return;
    allow.remove();
    [title.textContent, hint.textContent] = before;
    open(url, false);
  };
  document.getElementById('open').before(allow);
  allow.focus();
}

async function open(url, mayAsk) {
  note('Downloading file…', 0);
  try {
    const file = await download(url.href);
    note();
    await loadFile(file);
  } catch (error) {
    note();
    if (error.page) note('This link opens a web page, not a document.', 7000);
    else if (error.status) note('The website refused this file (' + error.message + '). Sign in there and try again.', 7000);
    else if (url.protocol === 'file:' && !await chrome.extension.isAllowedFileSchemeAccess()) {
      note('Turn on “Allow access to file URLs” in the extension’s details, or drop the file here.', 0);
    }
    else if (mayAsk) askAccess(url);
    else note('Could not download this file. Download it in the browser, then drop it here.', 0);
  }
}

const source = new URLSearchParams(location.search).get('src');
if (source && URL.canParse(source)) {
  const url = new URL(source);
  if (/^(https?|file):$/.test(url.protocol)) open(url, true);
}
