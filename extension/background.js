const isDocument = url => /^(https?|file):/.test(url) && /\.(pdf|docx?|pptx?)$/i.test(new URL(url).pathname);

function openReader(tab, source) {
  const query = source ? '?src=' + encodeURIComponent(source) : '';
  chrome.tabs.create({url: 'viewer.html' + query, index: tab ? tab.index + 1 : undefined});
}

// On a document tab the button opens that document; anywhere else it opens an empty reader.
chrome.action.onClicked.addListener(tab => openReader(tab, tab.url && isDocument(tab.url) ? tab.url : ''));

chrome.runtime.onInstalled.addListener(({reason}) => {
  if (reason === 'install') openReader();
  chrome.contextMenus.create({
    id: 'open-link',
    title: 'Open link in dark',
    contexts: ['link'],
    targetUrlPatterns: ['http://*/*', 'https://*/*', 'file:///*']
  });
});
chrome.contextMenus.onClicked.addListener((info, tab) => openReader(tab, info.linkUrl));
