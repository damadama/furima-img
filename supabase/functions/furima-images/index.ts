// フリマ画像一括ダウンローダー 中継サーバー
//   GET ?url=<商品ページURL>  → { site, itemId, title, images: [url...] }
//   GET ?img=<画像URL>        → 画像本体（CORS付き。対応サイトの画像ホストのみ）
// 読み取り専用で、対応サイト以外へのアクセスは拒否する。

const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const UA_PC =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// 商品ページ
const SITES: { key: string; name: string; re: RegExp }[] = [
  { key: "mercari", name: "メルカリ", re: /^https:\/\/jp\.mercari\.com\/(item|shops\/product)\/[A-Za-z0-9]+/ },
  { key: "yahuoku", name: "ヤフオク", re: /^https:\/\/(page\.)?auctions\.yahoo\.co\.jp\/jp\/auction\/[A-Za-z0-9]+/ },
  { key: "yflea", name: "Yahooフリマ", re: /^https:\/\/paypayfleamarket\.yahoo\.co\.jp\/item\/[A-Za-z0-9]+/ },
  { key: "rakuma", name: "ラクマ", re: /^https:\/\/item\.fril\.jp\/[0-9a-f]+/ },
  { key: "rakuten", name: "楽天市場", re: /^https:\/\/item\.rakuten\.co\.jp\/[^/]+\/[^/?#]+/ },
  { key: "offmall", name: "オフモール", re: /^https:\/\/netmall\.hardoff\.co\.jp\/product\/\d+/ },
];

// アプリの「共有」で渡される短縮URL（リダイレクト先が対応サイトなら許可）
const SHORT_HOSTS = ["merc.li", "a.r10.to", "r10.to", "hb.afl.rakuten.co.jp", "yahoo.jp", "paypayfleamarket.yahoo.co.jp", "jp.mercari.com"];

// 画像の取得を許可するホスト
const IMG_HOSTS = [
  /^static\.mercdn\.net$/, /^static\.mercari\.com$/, /^assets\.mercari-shops-static\.com$/,
  /^auctions\.c\.yimg\.jp$/, /^auc-pctr\.c\.yimg\.jp$/,
  /^img\.fril\.jp$/,
  /^tshop\.r10s\.jp$/, /^shop\.r10s\.jp$/, /^image\.rakuten\.co\.jp$/, /^www\.rakuten\.ne\.jp$/,
  /^[a-z0-9-]+\.imageflux\.jp$/,
];

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

async function getHtml(url: string, ua = UA_PC): Promise<{ html: string; finalUrl: string; status: number }> {
  const r = await fetch(url, {
    headers: { "User-Agent": ua, "Accept-Language": "ja,en;q=0.8", Accept: "text/html,application/xhtml+xml" },
    redirect: "follow",
  });
  // 文字コード（楽天は EUC-JP など）に合わせてデコード
  const buf = new Uint8Array(await r.arrayBuffer());
  let charset = ((r.headers.get("content-type") || "").match(/charset=([\w-]+)/i) || [])[1] || "";
  if (!charset) {
    const head = new TextDecoder("latin1").decode(buf.subarray(0, 4096));
    charset = (head.match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1] || "utf-8";
  }
  let html: string;
  try { html = new TextDecoder(charset.toLowerCase()).decode(buf); } catch { html = new TextDecoder().decode(buf); }
  lastFetch = { url, status: r.status, finalUrl: r.url, charset, length: html.length, head: html.slice(0, 300) };
  if (r.status === 404 || r.status === 410) throw new Error("商品ページが見つかりません（削除済み・公開終了の可能性があります）");
  return { html, finalUrl: r.url, status: r.status };
}
let lastFetch: Record<string, unknown> = {};

const uniq = (a: (string | undefined | null)[]) => [...new Set(a.filter(Boolean) as string[])];
const decodeEntities = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)));
const meta = (html: string, prop: string) => {
  const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']`, "i")) ||
    html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`, "i"));
  return m ? decodeEntities(m[1]) : "";
};
const nextData = (html: string) => {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  return m ? JSON.parse(m[1]) : null;
};
const ldJsons = (html: string) => {
  const out: any[] = [];
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { out.push(JSON.parse(m[1])); } catch { /* ignore */ }
  }
  return out;
};
const cleanTitle = (s: string) => decodeEntities(s).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

// メルカリShops: 商品画像は large サイズ。small 等は「似た商品」など別商品の画像なので除外
function shopsLargeImages(html: string) {
  const byKey = new Map<string, string>();
  for (const raw of html.match(/https:\/\/assets\.mercari-shops-static\.com\/[^"'\s)\\<>]+/g) || []) {
    const u = decodeEntities(raw);
    if (!/\/-\/large\//.test(u) || /\/(avatar|icon|logo|shop)/i.test(u)) continue;
    const k = u.replace(/\/-\/[^/]+\/[^/]+\//, "/").split("?")[0];
    if (!byKey.has(k)) byKey.set(k, u);
  }
  return [...byKey.values()];
}

// Cloudflare Browser Rendering（REST API）でページを表示し、表示後のHTMLから画像を集める
// 必要な設定: Supabase の Edge Function シークレット CF_ACCOUNT_ID と CF_BR_TOKEN
async function renderShops(url: string): Promise<{ images: string[]; note: string }> {
  const acc = Deno.env.get("CF_ACCOUNT_ID");
  const tok = Deno.env.get("CF_BR_TOKEN");
  if (!acc || !tok) return { images: [], note: "メルカリShopsは1枚目のみ（ブラウザ取得が未設定）" };
  const body = JSON.stringify({
    url,
    gotoOptions: { waitUntil: "domcontentloaded", timeout: 30000 },
    waitForSelector: { selector: 'img[src*="/-/large/"]', timeout: 20000 },
    rejectResourceTypes: ["image", "font", "media", "stylesheet"],
  });
  for (const ep of ["browser-run", "browser-rendering"]) {
    let r: Response;
    try {
      r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${acc}/${ep}/content`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" },
        body,
      });
    } catch { return { images: [], note: "メルカリShopsは1枚目のみ（ブラウザ取得に接続できませんでした）" }; }
    if (r.status === 404) continue;
    const j = await r.json().catch(() => null);
    if (r.status === 429) return { images: [], note: "メルカリShopsは1枚目のみ（今日のブラウザ無料枠を使い切りました）" };
    if (!r.ok || !j?.success) {
      const msg = (j?.errors?.[0]?.message || "").slice(0, 120);
      return { images: [], note: `メルカリShopsは1枚目のみ（ブラウザ取得エラー ${r.status}${msg ? ": " + msg : ""}）` };
    }
    const html = typeof j.result === "string" ? j.result : (j.result?.content || "");
    const images = shopsLargeImages(html);
    return { images, note: images.length > 1 ? "" : "メルカリShopsは1枚目のみ（ブラウザでも画像が見つかりませんでした）" };
  }
  return { images: [], note: "メルカリShopsは1枚目のみ（ブラウザ取得の窓口が見つかりません）" };
}

// ---------------- サイト別 ----------------
async function mercari(url: string) {
  const path = new URL(url).pathname;
  const isShops = path.startsWith("/shops/");
  const itemId = (path.match(/\/(?:item|shops\/product)\/([A-Za-z0-9]+)/) || [])[1] || "";
  let html = "";
  try { html = (await getHtml(url)).html; } catch { /* タイトルが取れないだけ */ }
  const title = meta(html, "og:title").replace(/\s*[-|｜]\s*メルカリ.*$/, "").replace(/\s+by\s+メルカリ.*$/, "").trim();

  if (isShops) {
    // 最初のページには1枚目しか入っていないため、2枚目以降は Cloudflare のブラウザで表示して集める
    let images = shopsLargeImages(html);
    let note = "";
    if (images.length <= 1) {
      const r = await renderShops(url);
      if (r.images.length > images.length) images = r.images;
      note = r.note;
    }
    return { itemId, title, images, note };
  }

  // 通常出品: オリジナル画像URLを1〜20枚目まで並列で存在確認し、1枚目から連続する分を採用
  const cand = Array.from({ length: 20 }, (_, i) => `https://static.mercdn.net/item/detail/orig/photos/${itemId}_${i + 1}.jpg`);
  const ok = await Promise.all(cand.map(async (u) => {
    try {
      const r = await fetch(u, { method: "HEAD", headers: { "User-Agent": UA_PC } });
      return r.ok && (r.headers.get("content-type") || "").startsWith("image");
    } catch { return false; }
  }));
  const images: string[] = [];
  for (let i = 0; i < cand.length; i++) { if (!ok[i]) break; images.push(cand[i]); }
  return { itemId, title, images };
}

async function yahuoku(url: string) {
  const itemId = (new URL(url).pathname.match(/\/auction\/([A-Za-z0-9]+)/) || [])[1] || "";
  const { html } = await getHtml(url);
  const it = nextData(html)?.props?.pageProps?.initialState?.item?.detail?.item || {};
  const title = cleanTitle(it.title || meta(html, "og:title").replace(/\s*-\s*Yahoo!オークション.*$/, ""));
  return { itemId, title, images: uniq((it.img || []).map((x: any) => x.image)) };
}

async function yflea(url: string) {
  const itemId = (new URL(url).pathname.match(/\/item\/([A-Za-z0-9]+)/) || [])[1] || "";
  const { html } = await getHtml(url);
  const it = nextData(html)?.props?.initialState?.itemsState?.items?.item || {};
  const title = cleanTitle(it.title || meta(html, "og:title").replace(/｜Yahoo!フリマ.*$/, ""));
  return { itemId, title, images: uniq((it.images || []).map((x: any) => x.url)) };
}

async function rakuma(url: string) {
  const itemId = (new URL(url).pathname.match(/^\/([0-9a-f]+)/) || [])[1] || "";
  const { html } = await getHtml(url);
  let title = "";
  for (const j of ldJsons(html)) if (!title && j?.name) title = j.name;
  if (!title) title = meta(html, "og:title").replace(/の通販 by .*$/, "").replace(/｜ラクマ$/, "");
  const og = meta(html, "og:image");
  const dir = (og.match(/img\.fril\.jp\/img\/(\d+)\//) || [])[1];
  const found = [og, ...(html.match(/https:\/\/img\.fril\.jp\/img\/\d+\/[a-z]+\/\d+\.(?:jpe?g|png|webp)(?:\?\d+)?/gi) || [])];
  const images = uniq(found
    .filter((u) => u && /img\.fril\.jp\/img\/\d+\//.test(u) && (!dir || u.includes(`/img/${dir}/`)))
    .map((u) => u.replace(/\/img\/(\d+)\/[a-z]+\//, "/img/$1/l/").split("?")[0]));
  return { itemId, title: cleanTitle(title), images };
}

async function rakuten(url: string) {
  const u = new URL(url);
  const [, shop = "", code = ""] = u.pathname.split("/");
  const { html } = await getHtml(`https://item.rakuten.co.jp/${shop}/${code}/`);
  const m = html.match(/<script[^>]*id=["']item-page-app-data["'][^>]*>([\s\S]*?)<\/script>/);
  const findKey = (o: any, key: string): any => {
    if (!o || typeof o !== "object") return null;
    if (key in o) return o[key];
    for (const k in o) { const r = findKey(o[k], key); if (r) return r; }
    return null;
  };
  let info: any = null;
  if (m) { try { info = findKey(JSON.parse(m[1]), "itemInfoSku"); } catch { /* ignore */ } }
  const toUrl = (img: any) => {
    const loc: string = img.location || "";
    if (/^https?:/.test(loc)) return loc.split("?")[0];
    if (img.type === "GOLD") return `https://www.rakuten.ne.jp/gold/${shop}${loc}`;
    return `https://tshop.r10s.jp/${shop}/cabinet${loc}`;
  };
  let images: string[] = info?.pcFields?.images ? info.pcFields.images.map(toUrl) : [];
  if (!images.length) images = [meta(html, "og:image")];
  const title = cleanTitle(info?.title || meta(html, "og:title").replace(/^【楽天市場】/, "").replace(/：[^：]*$/, ""));
  return { itemId: code, title, images: uniq(images) };
}

async function offmall(url: string) {
  const itemId = (new URL(url).pathname.match(/\/product\/(\d+)/) || [])[1] || "";
  const { html } = await getHtml(url);
  let imgs: string[] = [];
  let name = "";
  for (const j of ldJsons(html)) {
    if (j?.["@type"] === "Product") {
      imgs = [].concat(j.image || []);
      name = [j.brand?.name, j.name].filter(Boolean).join(" ");
    }
  }
  const images = uniq(imgs.map((u) => u.replace(/\/c!\/[^/]+\//, "/"))); // 縮小指定を外して元画像に
  const title = cleanTitle(name || meta(html, "og:title").split("|").slice(0, 2).join(" "));
  return { itemId, title, images };
}

const HANDLERS: Record<string, (u: string) => Promise<{ itemId: string; title: string; images: string[]; note?: string }>> = {
  mercari, yahuoku, yflea, rakuma, rakuten, offmall,
};

// 共有テキストから最初のURLを取り出し、短縮URLなら展開する
async function resolveUrl(input: string): Promise<string> {
  const m = input.match(/https?:\/\/[^\s"'<>]+/);
  if (!m) throw new Error("URLが見つかりません");
  let url = m[0].replace(/[)）」』】、。]+$/, "");
  if (SITES.some((s) => s.re.test(url))) return url;
  const host = new URL(url).hostname;
  if (!SHORT_HOSTS.includes(host)) throw new Error("対応していないサイトです");
  const r = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow" });
  await r.body?.cancel();
  url = r.url;
  return url;
}

// ---------------- エントリポイント ----------------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const q = new URL(req.url).searchParams;

  // 画像プロキシ
  const img = q.get("img");
  if (img) {
    let u: URL;
    try { u = new URL(img); } catch { return json({ error: "bad url" }, 400); }
    if (u.protocol !== "https:" || !IMG_HOSTS.some((re) => re.test(u.hostname))) return json({ error: "host not allowed" }, 403);
    const r = await fetch(u.href, { headers: { "User-Agent": UA_PC, Referer: `https://${u.hostname}/` } });
    const type = r.headers.get("content-type") || "";
    if (!r.ok || !type.startsWith("image/")) return json({ error: `image fetch failed (${r.status})` }, 502);
    return new Response(r.body, {
      headers: { ...CORS, "Content-Type": type, "Cache-Control": "public, max-age=86400" },
    });
  }

  // 商品ページ解析
  const input = q.get("url");
  if (!input) return json({ ok: true, usage: "?url=<商品ページURL> または ?img=<画像URL>" });
  try {
    const url = await resolveUrl(input);
    const site = SITES.find((s) => s.re.test(url));
    if (!site) return json({ error: "対応していないサイトです", url }, 400);
    const r = await HANDLERS[site.key](url);
    return json({ site: site.name, siteKey: site.key, url, ...r, ...(q.get("debug") ? { debug: lastFetch } : {}) });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
