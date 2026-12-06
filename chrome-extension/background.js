'use strict';
importScripts('core.js');

const MENU_ID = 'mercari-download-all';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: 'このページの画像を一括ダウンロード',
      contexts: ['page', 'image', 'link', 'selection'],
      documentUrlPatterns: MENU_URL_PATTERNS
    });
  });
});

function badge(tabId, text, color) {
  chrome.action.setBadgeBackgroundColor({ tabId, color });
  chrome.action.setBadgeText({ tabId, text });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab || !detectSite(tab.url)) return;
  const tabId = tab.id;
  badge(tabId, '…', '#888');
  try {
    const settings = await loadSettings();
    const meta = await collectFromTab(tabId, tab.url);
    if (!meta.images.length) {
      badge(tabId, '0', '#c00');
      return;
    }
    const items = meta.images.map((url, i) => ({ url, no: i + 1 }));
    const res = await downloadImages(items, meta, settings, (i, n) => badge(tabId, `${i}/${n}`, '#888'));
    badge(tabId, res.ok === res.total ? `✓${res.ok}` : `!${res.ok}`, res.ok === res.total ? '#1a7f37' : '#c00');
  } catch (e) {
    console.error(e);
    badge(tabId, 'ERR', '#c00');
  }
  setTimeout(() => chrome.action.setBadgeText({ tabId, text: '' }), 5000);
});

// ポップアップからの保存依頼（ポップアップを閉じても処理は続く）
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'download') return;
  (async () => {
    const settings = await loadSettings();
    const res = await downloadImages(msg.items, msg.meta, settings, (i, n) => {
      chrome.runtime.sendMessage({ type: 'progress', i, n }).catch(() => {});
    });
    sendResponse(res);
  })();
  return true; // 非同期で sendResponse する
});
