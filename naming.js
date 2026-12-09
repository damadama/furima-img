// ファイル名を組み立てる（index.html とテストの両方から使う）
// 長い商品名でも、末尾の番号（{no}）と拡張子は必ず残す。
(function (root) {
  'use strict';

  const MAX_NAME = 100;   // 拡張子を除いた最大文字数（ドライブは255バイトまで。全角でも収まる長さ）
  const MAX_TITLE = 40;   // 商品名は先に40文字までに短くする

  const chars = (s) => Array.from(String(s ?? ''));  // 絵文字などのサロゲートペアを壊さず数える

  /** ファイル名に使えない文字を置き換え、空白をまとめる（長さは切らない） */
  function clean(s) {
    return String(s ?? '').replace(/[\\/:*?"<>|\u0000-\u001f~]/g, '_').replace(/\s+/g, ' ');
  }
  /** 前後の空白・ドットを取り、長さを max 文字までにする。空なら 'image' */
  function sanitize(s, max = 80) {
    const t = clean(s).trim().replace(/^\.+|\.+$/g, '');
    return chars(t).slice(0, max).join('').trim() || 'image';
  }

  /**
   * テンプレートからファイル名を作る。
   * vars: { date, title, id, site, folder }、no: 画像番号（1から）、ext: 拡張子
   * ・{no} がなければ末尾に _{no} を足す
   * ・{title} は先に MAX_TITLE 文字までに切る
   * ・それでも長いときは、番号と固定の文字（_ など）は残して、差し込む文字（商品名など）を長いものから削る
   */
  function buildFileName(template, vars, no, ext, opts = {}) {
    const maxLen = opts.maxLen ?? MAX_NAME;
    const maxTitle = opts.maxTitle ?? MAX_TITLE;
    let t = String(template ?? '').trim() || '{date}_{title}_{no}';
    if (!t.includes('{no}')) t += '_{no}';
    const noStr = String(no).padStart(2, '0');
    const value = {
      date: vars.date ?? '', title: chars(clean(vars.title)).slice(0, maxTitle).join('').trim(),
      id: vars.id ?? '', site: vars.site ?? '', folder: vars.folder ?? '',
    };
    // テンプレートを「固定の文字」「番号」「差し込む文字」に分ける
    const parts = [];
    let last = 0;
    for (const m of t.matchAll(/\{(date|title|id|site|folder|no)\}/g)) {
      if (m.index > last) parts.push({ text: clean(t.slice(last, m.index)), cut: false });
      if (m[1] === 'no') parts.push({ text: noStr, cut: false, no: true });
      else parts.push({ text: clean(value[m[1]]), cut: true });
      last = m.index + m[0].length;
    }
    if (last < t.length) parts.push({ text: clean(t.slice(last)), cut: false });

    // 長すぎるときは、差し込んだ文字のうち一番長いものから1文字ずつ削る
    const total = () => parts.reduce((n, p) => n + chars(p.text).length, 0);
    let guard = 2000;
    while (total() > maxLen && guard-- > 0) {
      const p = parts.filter((x) => x.cut && x.text).sort((a, b) => chars(b.text).length - chars(a.text).length)[0];
      if (!p) break;
      p.text = chars(p.text).slice(0, -1).join('');
    }
    let name = parts.map((p) => p.text).join('').replace(/\s+/g, ' ').trim()
      .replace(/^[._\s-]+/, '').replace(/[.\s]+$/, '');
    // 固定の文字だけで長すぎる場合も、番号は必ず残す（先頭側を削る）
    if (chars(name).length > maxLen) {
      const tail = '_' + noStr;
      name = chars(name).slice(0, maxLen - tail.length).join('') + tail;
    }
    if (!name || name === noStr) name = `image_${noStr}`;
    return `${name}.${String(ext || 'jpg').replace(/^\./, '')}`;
  }

  /** 同じ保存の中で名前が重なったら、拡張子の前に -2, -3… を付けて区別する。重なった数も返す */
  function dedupeNames(names) {
    const seen = new Map();
    let dup = 0;
    const out = names.map((n) => {
      const key = n.toLowerCase();
      if (!seen.has(key)) { seen.set(key, 1); return n; }
      dup++;
      let k = seen.get(key) + 1, cand;
      const dot = n.lastIndexOf('.');
      const base = dot > 0 ? n.slice(0, dot) : n, ext = dot > 0 ? n.slice(dot) : '';
      do { cand = `${base}-${k++}${ext}`; } while (seen.has(cand.toLowerCase()));
      seen.set(key, k - 1); seen.set(cand.toLowerCase(), 1);
      return cand;
    });
    return { names: out, dup };
  }

  const api = { sanitize, buildFileName, dedupeNames, MAX_NAME, MAX_TITLE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FurimaNaming = api;
})(typeof self !== 'undefined' ? self : this);
