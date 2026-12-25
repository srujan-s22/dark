// Runs on PDFs opened from this computer, such as files dragged into the browser.
// replace() keeps the original address out of the history, so Back works as expected.
if (document.contentType === 'application/pdf') {
  location.replace(chrome.runtime.getURL('viewer.html') + '?local=' + location.href);
}
