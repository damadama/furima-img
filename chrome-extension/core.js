'use strict';
// ポップアップと右クリックメニュー（background）の共通処理

const MAX_PHOTOS = 20; // メルカリの1商品あたりの最大枚数
const DEFAULT_SETTINGS = {
  folder: 'フリマ画像/{site}',
  filename: '{date}_{title}_{no}',
  saveAs: false,
  squareMode: 'square', // 'off' = 元画像のみ / 'square' = 正方形のみ / 'both' = 元画像＋正方形
  padColor: 'auto'      // 'auto' = 写真の背景色に合わせる / 'white' = 白
};
const SQUARE_MAX = 1600; // eBay推奨の長辺上限
const SQUARE_MIN = 500;  // eBayの最低長辺
const DATA_URL_LIMIT = 1900000; // chrome.downloads に渡せるURL長の目安（約2MB）

// 対応サイト
const SITES = [
  { key: 'mercari', name: 'メルカリ', re: /^https:\/\/jp\.mercari\.com\/(item|shops\/product)\// },
  { key: 'yahuoku', name: 'ヤフオク', re: /^https:\/\/(page\.)?auctions\.yahoo\.co\.jp\/jp\/auction\// },
  { key: 'yflea', name: 'Yahooフリマ', re: /^https:\/\/paypayfleamarket\.yahoo\.co\.jp\/item\// },
  { key: 'rakuma', name: 'ラクマ', re: /^https:\/\/item\.fril\.jp\/[0-9a-f]+/ },
  { key: 'rakuten', name: '楽天市場', re: /^https:\/\/item\.rakuten\.co\.jp\/[^/]+\/[^/?#]+/ },
  { key: 'offmall', name: 'オフモール', re: /^https:\/\/netmall\.hardoff\.co\.jp\/product\/\d+/ }
];
const MENU_URL_PATTERNS = [
  'https://jp.mercari.com/item/*',
  'https://jp.mercari.com/shops/product/*',
  'https://auctions.yahoo.co.jp/jp/auction/*',
  'https://page.auctions.yahoo.co.jp/jp/auction/*',
  'https://paypayfleamarket.yahoo.co.jp/item/*',
  'https://item.fril.jp/*',
  'https://item.rakuten.co.jp/*/*',
  'https://netmall.hardoff.co.jp/product/*'
];
function detectSite(url) {
  return SITES.find((s) => s.re.test(url || '')) || null;
}

// ---------------- 設定 ----------------
async function loadSettings() {
  const s = await chrome.storage.sync.get(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...s };
}
function saveSettings(patch) {
  return chrome.storage.sync.set(patch);
}

// ---------------- ページ内で実行される関数 ----------------
// ※ chrome.scripting.executeScript で商品ページに注入されるため、外の変数は使えない
async function scrapePage(siteKey) {
  const path = location.pathname;
  const ogTitle = (document.querySelector('meta[property="og:title"]') || {}).content || document.title || '';
  const uniq = (arr) => [...new Set(arr.filter(Boolean))];

  // Next.js のページデータを取得。サイト内移動で古い場合はHTMLを取り直す
  async function nextData(isCurrent) {
    const tag = document.getElementById('__NEXT_DATA__');
    if (tag) {
      try {
        const d = JSON.parse(tag.textContent);
        if (isCurrent(d)) return d;
      } catch (_) {}
    }
    const html = await (await fetch(location.href, { credentials: 'include' })).text();
    const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    return m ? JSON.parse(m[1]) : null;
  }

  // ---- ヤフオク ----
  if (siteKey === 'yahuoku') {
    const itemId = (path.match(/\/auction\/([A-Za-z0-9]+)/) || [])[1] || '';
    const get = (d) => d && d.props && d.props.pageProps && d.props.pageProps.initialState &&
      d.props.pageProps.initialState.item && d.props.pageProps.initialState.item.detail &&
      d.props.pageProps.initialState.item.detail.item;
    const d = await nextData((x) => { const it = get(x); return it && it.auctionId === itemId; });
    const it = get(d) || {};
    const title = it.title || (document.querySelector('h1') || {}).textContent || ogTitle;
    return { itemId, title: title.trim(), urls: uniq((it.img || []).map((x) => x.image)), final: true };
  }

  // ---- Yahoo!フリマ ----
  if (siteKey === 'yflea') {
    const itemId = (path.match(/\/item\/([A-Za-z0-9]+)/) || [])[1] || '';
    const get = (d) => d && d.props && d.props.initialState && d.props.initialState.itemsState &&
      d.props.initialState.itemsState.items && d.props.initialState.itemsState.items.item;
    const d = await nextData((x) => { const it = get(x); return it && it.id === itemId; });
    const it = get(d) || {};
    const title = it.title || (document.querySelector('h1') || {}).textContent || ogTitle;
    return { itemId, title: title.trim(), urls: uniq((it.images || []).map((x) => x.url)), final: true };
  }

  // ---- ラクマ ----
  if (siteKey === 'rakuma') {
    const itemId = (path.match(/^\/([0-9a-f]+)/) || [])[1] || '';
    let title = '';
    document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
      try { const j = JSON.parse(s.textContent); if (!title && j.name) title = j.name; } catch (_) {}
    });
    if (!title) title = ogTitle.replace(/の通販 by .*$/, '').replace(/｜ラクマ$/, '');
    // 商品画像は img.fril.jp/img/{商品番号}/{サイズ}/{写真番号}.jpg。og:image から商品番号を特定
    const og = (document.querySelector('meta[property="og:image"]') || {}).content || '';
    const dir = (og.match(/img\.fril\.jp\/img\/(\d+)\//) || [])[1];
    const scope = document.querySelector('#photoFrame, #item-slider') || document;
    const found = [];
    scope.querySelectorAll('img').forEach((img) => {
      [img.currentSrc, img.src, img.getAttribute('data-src'), img.getAttribute('data-lazy')].forEach((u) => u && found.push(u));
    });
    if (og) found.unshift(og);
    const urls = uniq(found
      .filter((u) => /img\.fril\.jp\/img\/\d+\/[a-z]+\/\d+\./.test(u))
      .filter((u) => !dir || u.includes(`/img/${dir}/`))
      .map((u) => u.replace(/\/img\/(\d+)\/[a-z]+\//, '/img/$1/l/'))); // l = 1080px
    return { itemId, title: title.trim(), urls, final: true };
  }

  // ---- 楽天市場 ----
  if (siteKey === 'rakuten') {
    const [, shop = '', code = ''] = path.split('/');
    // 商品画像の一覧は <script id="item-page-app-data"> のJSON内 itemInfoSku.pcFields.images にある
    const findKey = (o, key) => {
      if (!o || typeof o !== 'object') return null;
      if (key in o) return o[key];
      for (const k in o) { const r = findKey(o[k], key); if (r) return r; }
      return null;
    };
    let info = null;
    const tag = document.getElementById('item-page-app-data');
    if (tag) { try { info = findKey(JSON.parse(tag.textContent), 'itemInfoSku'); } catch (_) {} }
    const toUrl = (img) => {
      const loc = img.location || '';
      if (/^https?:/.test(loc)) return loc.split('?')[0];
      if (img.type === 'GOLD') return `https://www.rakuten.ne.jp/gold/${shop}${loc}`;
      return `https://tshop.r10s.jp/${shop}/cabinet${loc}`; // CABINET（通常の商品画像）
    };
    let urls = info && info.pcFields && info.pcFields.images ? info.pcFields.images.map(toUrl) : [];
    if (!urls.length) {
      const og = (document.querySelector('meta[property="og:image"]') || {}).content;
      urls = [og];
    }
    const title = (info && info.title) || ogTitle.replace(/^【楽天市場】/, '').replace(/：[^：]*$/, '');
    const cleanTitle = title.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(); // <BR> などを除去
    return { itemId: code, title: cleanTitle, urls: uniq(urls), final: true };
  }

  // ---- オフモール ----
  if (siteKey === 'offmall') {
    const itemId = (path.match(/\/product\/(\d+)/) || [])[1] || '';
    let imgs = [];
    let name = '';
    document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
      try {
        const j = JSON.parse(s.textContent);
        if (j['@type'] === 'Product') {
          imgs = [].concat(j.image || []);
          name = [j.brand && j.brand.name, j.name].filter(Boolean).join(' ');
        }
      } catch (_) {}
    });
    if (!imgs.length) {
      document.querySelectorAll('.product-detail-images-main img').forEach((i) => imgs.push(i.currentSrc || i.src));
    }
    // 縮小指定（/c!/w=…/）を外すと元画像になる
    const urls = uniq(imgs.map((u) => u.replace(/\/c!\/[^/]+\//, '/')));
    const title = name || ogTitle.split('|').slice(0, 2).join(' ');
    return { itemId, title: title.trim(), urls, final: true };
  }

  // ---- メルカリ ----
  const m = path.match(/\/item\/(m\d+)/) || path.match(/\/shops\/product\/([A-Za-z0-9]+)/);
  const itemId = m ? m[1] : '';
  const isShops = path.includes('/shops/product/');
  const title = ogTitle.replace(/\s*[-|｜]\s*メルカリ.*$/, '').replace(/\s+by\s+メルカリ.*$/, '').trim();

  const urls = new Set();
  const add = (u) => {
    if (!u) return;
    try { urls.add(new URL(u, location.href).href); } catch (_) {}
  };
  const addSrcset = (s) => (s || '').split(',').forEach((p) => add(p.trim().split(/\s+/)[0]));
  document.querySelectorAll('img').forEach((img) => {
    if (isShops && img.naturalWidth && img.naturalWidth < 150) return;
    add(img.currentSrc); add(img.src); addSrcset(img.srcset);
    add(img.getAttribute('data-src'));
  });
  document.querySelectorAll('source').forEach((s) => addSrcset(s.srcset));
  const html = document.documentElement.innerHTML;
  const re = /https:\/\/(?:static\.mercdn\.net|static\.mercari\.com|assets\.mercari-shops-static\.com)\/[^"'\s)\\<>]+/g;
  (html.match(re) || []).forEach((u) => add(u.replace(/&amp;/g, '&')));

  return { itemId, title, isShops, urls: [...urls], final: false };
}

// ---------------- メルカリ用のURL整理 ----------------
function origUrl(itemId, n) {
  return `https://static.mercdn.net/item/detail/orig/photos/${itemId}_${n}.jpg`;
}

async function exists(url) {
  try {
    const r = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    return r.ok && (r.headers.get('content-type') || '').startsWith('image');
  } catch (_) {
    return false;
  }
}

async function resolveMercariItem(itemId, scraped) {
  const esc = itemId.replace(/[^A-Za-z0-9]/g, '');
  const re = new RegExp(`${esc}_(\\d+)\\.(?:jpe?g|webp|png)`, 'i');
  const found = new Map();
  scraped.forEach((u) => {
    if (!/static\.(mercdn\.net|mercari\.com)/.test(u)) return;
    const m = u.match(re);
    if (m) {
      const n = Number(m[1]);
      if (!found.has(n) || /orig/.test(u)) found.set(n, u);
    }
  });
  const results = [];
  const maxSeen = found.size ? Math.max(...found.keys()) : 0;
  for (let n = 1; n <= MAX_PHOTOS; n++) {
    const url = origUrl(itemId, n);
    if (await exists(url)) results.push(url);
    else if (found.has(n)) results.push(found.get(n));
    else if (n > maxSeen) break;
  }
  return results;
}

function resolveMercariShops(scraped) {
  const byKey = new Map();
  scraped.forEach((u) => {
    if (!u.includes('assets.mercari-shops-static.com')) return;
    if (/\/(avatar|icon|logo|shop)/i.test(u)) return;
    // 商品画像は large サイズで表示される。small 等は「似た商品」など別商品の画像なので除外
    if (!/\/-\/large\//.test(u)) return;
    const large = u;
    const key = large.replace(/\/-\/[^/]+\/[^/]+\//, '/').split('?')[0];
    if (!byKey.has(key)) byKey.set(key, large);
  });
  return [...byKey.values()];
}

// タブから商品情報と画像URL一覧を取得
async function collectFromTab(tabId, url) {
  const site = detectSite(url);
  if (!site) throw new Error('unsupported');
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: scrapePage, args: [site.key] });
  const data = res.result;
  let images = data.urls;
  if (!data.final) {
    images = data.isShops ? resolveMercariShops(data.urls) : await resolveMercariItem(data.itemId, data.urls);
  }
  return { site: site.name, itemId: data.itemId, title: data.title, images };
}

// ---------------- ファイル名 ----------------
function sanitize(s) {
  return s
    .replace(/[\\/:*?"<>|\u0000-\u001f~]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 80) || 'untitled';
}

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

function fill(tpl, meta, no = '') {
  return tpl
    .replaceAll('{site}', meta.site || '')
    .replaceAll('{id}', meta.itemId)
    .replaceAll('{title}', meta.title)
    .replaceAll('{date}', today())
    .replaceAll('{no}', no);
}

function buildFolder(settings, meta) {
  return (settings.folder.trim() || DEFAULT_SETTINGS.folder)
    .split('/')
    .map((seg) => sanitize(fill(seg, meta)))
    .filter(Boolean)
    .join('/');
}

function buildFilename(settings, meta, no) {
  let tpl = settings.filename.trim() || DEFAULT_SETTINGS.filename;
  if (!tpl.includes('{no}')) tpl += '_{no}'; // 同名で上書きされないよう番号を必ず付ける
  // 長い商品名で末尾の番号が切れないよう、商品名を先に40文字までにし、番号の部分は切らずに残す
  const title = Array.from(meta.title || '').slice(0, 40).join('');
  const MARK = '\u0001NO\u0001';
  const full = sanitizeKeep(fill(tpl, { ...meta, title }, MARK));
  const [head, ...rest] = full.split(MARK);
  const tail = no + rest.join(no);
  const room = Math.max(1, 80 - Array.from(tail).length);
  return (Array.from(head).slice(0, room).join('').trim() + tail).replace(/^\.+|\.+$/g, '') || `untitled_${no}`;
}
// sanitize と同じ置き換えをするが、長さは切らない（番号の目印 \u0001 は残す）
function sanitizeKeep(s) {
  return s.replace(/[\\/:*?"<>|\u0002-\u001f~]/g, '_').replace(/[ \t\r\n]+/g, ' ').trim();
}

function extOf(url) {
  const m = url.split('?')[0].match(/\.(jpe?g|png|webp|gif)(?:@|$)/i);
  return m ? m[1].toLowerCase().replace('jpeg', 'jpg') : 'jpg';
}

// ---------------- 正方形（1:1）変換 ----------------
// 縦長なら左右、横長なら上下に余白を足す。画像は切り抜かない。
async function makeSquare(url, padColor) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bmp = await createImageBitmap(await res.blob());
  const { width: w, height: h } = bmp;
  const long = Math.max(w, h);

  // 出力サイズ: 長辺を最大1600pxに縮小。500px未満のみ500pxに拡大
  let side = Math.min(long, SQUARE_MAX);
  if (side < SQUARE_MIN) side = SQUARE_MIN;
  const scale = side / long;
  const dw = Math.round(w * scale);
  const dh = Math.round(h * scale);

  // すでに正方形で縮小も不要なら変換しない
  if (w === h && scale === 1) return { unchanged: true };

  const canvas = new OffscreenCanvas(side, side);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = padColor === 'white' ? '#ffffff' : edgeColor(bmp);
  ctx.fillRect(0, 0, side, side);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, Math.round((side - dw) / 2), Math.round((side - dh) / 2), dw, dh);
  bmp.close();

  // JPEGで書き出し。URLが長すぎる場合は画質を少し下げる
  for (const q of [0.92, 0.88, 0.82, 0.75, 0.65]) {
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: q });
    const dataUrl = await blobToDataUrl(blob);
    if (dataUrl.length < DATA_URL_LIMIT) return { dataUrl };
  }
  throw new Error('画像が大きすぎます');
}

// 余白を付ける辺の端でいちばん多い色を、背景の色とみなす
function edgeColor(bmp) {
  const W = 64;
  const H = Math.max(1, Math.round((bmp.height / bmp.width) * W));
  const c = new OffscreenCanvas(W, H);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, W, H);
  const d = ctx.getImageData(0, 0, W, H).data;
  const px = [];
  const push = (x, y) => { const k = (y * W + x) * 4; px.push([d[k], d[k + 1], d[k + 2]]); };
  if (bmp.height >= bmp.width) {
    for (let y = 0; y < H; y++) { push(0, y); push(1, y); push(W - 1, y); push(W - 2, y); } // 左右の端
  } else {
    for (let x = 0; x < W; x++) { push(x, 0); push(x, 1); push(x, H - 1); push(x, H - 2); } // 上下の端
  }
  // いちばん多い色のまとまり＝背景とみなす（端に商品や影がかかっていても引っ張られない。白には逃がさない）
  let best = [];
  for (const p of px) {
    const group = px.filter((q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2 <= 40 ** 2);
    if (group.length > best.length) best = group;
  }
  return `rgb(${[0, 1, 2].map((i) => Math.round(best.reduce((a, p) => a + p[i], 0) / best.length)).join(',')})`;
}

async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return `data:${blob.type};base64,${btoa(bin)}`;
}

// ---------------- ダウンロード ----------------
// items: [{url, no}]  no は画像の通し番号（1始まり）
async function downloadImages(items, meta, settings, onProgress) {
  const folder = buildFolder(settings, meta);
  const mode = settings.squareMode || 'off';
  let ok = 0;
  const failed = [];
  for (let i = 0; i < items.length; i++) {
    const { url, no } = items[i];
    const base = `${folder}/${buildFilename(settings, meta, String(no).padStart(2, '0'))}`;
    if (onProgress) onProgress(i + 1, items.length);
    try {
      const dl = (u, name) => chrome.downloads.download({ url: u, filename: name, saveAs: settings.saveAs, conflictAction: 'uniquify' });
      if (mode === 'off' || mode === 'both') {
        await dl(url, `${base}.${extOf(url)}`);
      }
      if (mode === 'square' || mode === 'both') {
        const suffix = mode === 'both' ? '_1x1' : '';
        const sq = await makeSquare(url, settings.padColor);
        if (sq.unchanged) {
          if (mode === 'square') await dl(url, `${base}.${extOf(url)}`); // 元から正方形
        } else {
          await dl(sq.dataUrl, `${base}${suffix}.jpg`);
        }
      }
      ok++;
    } catch (e) {
      console.error(url, e);
      failed.push(no);
    }
  }
  return { ok, total: items.length, folder, failed };
}
