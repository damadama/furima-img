// 実行: node --test tests/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildFileName, dedupeNames } = require('../naming.js');

const LONG = '稼働 セイコー スピリット QZ ホワイト文字盤 8N41-6080 メンズ腕時計 KMR 2000000 NSK - USEDTOKYONO1_クーポン配布中';
const v = { date: '20261210', title: LONG, id: 'abc', site: 'メルカリShops', folder: 'No183_WT-2612-00118' };

test('長い商品名×4枚でも _01〜_04 の別々の名前になる', () => {
  const names = [1, 2, 3, 4].map((n) => buildFileName('{date}_{title}_{no}', v, n, 'jpg'));
  assert.equal(new Set(names).size, 4);
  names.forEach((n, i) => assert.match(n, new RegExp(`_0${i + 1}\\.jpg$`)));
  names.forEach((n) => assert.ok(Array.from(n).length <= 104, n));
  assert.ok(names[0].startsWith('20261210_稼働 セイコー'));
});

test('短い名前はそのまま', () => {
  assert.equal(buildFileName('{date}_{title}_{no}', { ...v, title: 'SEIKO 5' }, 3, 'jpg'), '20261210_SEIKO 5_03.jpg');
});

test('{no} が途中にあるテンプレートでも番号が残る', () => {
  const n1 = buildFileName('{no}_{title}_{date}', v, 1, 'jpg');
  const n2 = buildFileName('{no}_{title}_{date}', v, 2, 'jpg');
  assert.ok(n1.startsWith('01_') && n2.startsWith('02_'));
  assert.ok(n1.endsWith('_20261210.jpg'));
  assert.notEqual(n1, n2);
});

test('{no} がないテンプレートは末尾に _番号 を足す', () => {
  assert.equal(buildFileName('{date}', v, 7, 'png'), '20261210_07.png');
});

test('暫定の設定 {date}_{no} もそのまま動く', () => {
  assert.equal(buildFileName('{date}_{no}', v, 12, 'jpg'), '20261210_12.jpg');
});

test('使えない文字は置き換え、10枚以上でも番号が2桁以上で残る', () => {
  const n = buildFileName('{date}_{title}_{no}', { ...v, title: 'a/b:c*d?"e<f>g|h' }, 10, 'jpg');
  assert.equal(n, '20261210_a_b_c_d__e_f_g_h_10.jpg');
});

test('差し込む文字が全部長くても、番号は消えない', () => {
  const big = 'あ'.repeat(200);
  const n = buildFileName('{folder}_{site}_{title}_{id}_{no}', { date: '', title: big, id: big, site: big, folder: big }, 5, 'jpg');
  assert.match(n, /_05\.jpg$/);
  assert.ok(Array.from(n).length <= 104);
});

test('同じ保存の中で名前が重なったら -2, -3 を付ける', () => {
  const { names, dup } = dedupeNames(['a_01.jpg', 'a_01.jpg', 'a_02.jpg', 'A_01.jpg']);
  assert.deepEqual(names, ['a_01.jpg', 'a_01-2.jpg', 'a_02.jpg', 'A_01-3.jpg']);
  assert.equal(dup, 2);
});
