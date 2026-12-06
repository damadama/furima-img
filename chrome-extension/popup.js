'use strict';
// 共通処理は core.js

const $ = (id) => document.getElementById(id);
let meta = { itemId: '', title: '' };
let images = []; // [{url, no, selected}]
let settings = { ...DEFAULT_SETTINGS };

function setStatus(msg, isError = false) {
  const el = $('status');
  el.textContent = msg;
  el.classList.toggle('error', isError);
  el.classList.toggle('hidden', !msg);
}

function render() {
  const grid = $('grid');
  grid.innerHTML = '';
  images.forEach((img) => {
    const div = document.createElement('div');
    div.className = 'thumb' + (img.selected ? '' : ' off');
    div.title = img.url;
    const im = document.createElement('img');
    im.src = img.url;
    im.loading = 'lazy';
    const no = document.createElement('span');
    no.className = 'no';
    no.textContent = img.no;
    div.append(im, no);
    div.addEventListener('click', () => {
      img.selected = !img.selected;
      render();
    });
    grid.appendChild(div);
  });
  const sel = images.filter((x) => x.selected).length;
  $('count').textContent = `${sel} / ${images.length} 枚`;
  $('checkAll').checked = sel === images.length;
  $('download').disabled = sel === 0;
  $('toolbar').classList.toggle('hidden', images.length === 0);
}

async function onDownload() {
  $('download').disabled = true;
  const targets = images.filter((x) => x.selected);
  const verb = settings.squareMode === 'off' ? 'ダウンロード中' : '正方形に変換して保存中';
  setStatus(`${verb}… 0 / ${targets.length}`);
  const onMsg = (m) => { if (m && m.type === 'progress') setStatus(`${verb}… ${m.i} / ${m.n}`); };
  chrome.runtime.onMessage.addListener(onMsg);
  const res = await chrome.runtime.sendMessage({
    type: 'download',
    items: targets.map(({ url, no }) => ({ url, no })),
    meta
  });
  chrome.runtime.onMessage.removeListener(onMsg);
  setStatus(res.ok === res.total
    ? `✅ ${res.ok}枚を「${res.folder}」に保存しました`
    : `⚠️ ${res.ok} / ${res.total}枚を保存しました（失敗: ${res.failed.join(', ')}枚目）`, res.ok !== res.total);
  $('download').disabled = false;
}

async function init() {
  settings = await loadSettings();
  $('folder').value = settings.folder;
  $('filename').value = settings.filename;
  $('saveAs').checked = settings.saveAs;
  $('squareMode').value = settings.squareMode;
  $('padColor').value = settings.padColor;
  const bind = (id, key, prop = 'value') =>
    $(id).addEventListener('change', () => {
      settings[key] = $(id)[prop];
      saveSettings({ [key]: settings[key] });
    });
  bind('folder', 'folder');
  bind('filename', 'filename');
  bind('saveAs', 'saveAs', 'checked');
  bind('squareMode', 'squareMode');
  bind('padColor', 'padColor');

  $('checkAll').addEventListener('change', (e) => {
    images.forEach((x) => (x.selected = e.target.checked));
    render();
  });
  $('download').addEventListener('click', onDownload);

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !detectSite(tab.url)) {
    setStatus('対応サイト（メルカリ・ヤフオク・Yahoo!フリマ・ラクマ・楽天市場・オフモール）の商品ページを開いてから使ってください。', true);
    return;
  }

  try {
    const r = await collectFromTab(tab.id, tab.url);
    meta = { site: r.site, itemId: r.itemId, title: r.title };
    images = r.images.map((url, i) => ({ url, no: i + 1, selected: true }));
  } catch (e) {
    setStatus('ページを読み取れませんでした。ページを再読み込みしてもう一度お試しください。', true);
    return;
  }

  $('meta').textContent = `[${meta.site}] ${meta.title}`;
  setStatus(images.length ? '' : '画像が見つかりませんでした。ページを最後まで読み込んでから再度お試しください。', !images.length);
  render();
}

init();
