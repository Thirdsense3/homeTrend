// 후보 비교 (로드맵 27번, lib/compare.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../lib/compare');

const item = (key, area = null, code = '11680') => ({ code, key, area });
const decode = (href) => href.replace(/^#\/?/, '').split('/').map(decodeURIComponent).slice(1); // 라우터와 같은 방식

test('주소: 단지와 면적만 담고 그대로 되돌린다', () => {
  const v = { band: '59', items: [item('대치동|은마', '59.9'), item('역삼동|a/b:c %|2차')] };
  assert.deepEqual(C.parse(decode(C.href(v))), v);
  // 주소에 다른 값이 섞이지 않는다
  assert.equal(C.href({ ...v, cash: 35000, items: [{ ...v.items[0], memo: '비밀' }] }).includes('35000'), false);
  assert.equal(decodeURIComponent(C.href({ ...v, items: [{ ...v.items[0], memo: '비밀' }] })), '#/compare/59/11680:59.9:대치동|은마');
});

test('주소·저장값 정리: 잘못된 후보와 중복을 빼고 4곳까지', () => {
  assert.equal(C.parse([]), null);
  assert.equal(C.parse(['84']), null);
  assert.equal(C.parse(['84', 'x:84:동|가', '11680:84:가', '11680']), null);
  const v = C.normalize({ band: '<b>', items: [item('동|가'), item('동|가', '84'), ...['나', '다', '라', '마'].map((n) => item(`동|${n}`, '<b>'))] });
  assert.equal(v.band, '84');
  assert.deepEqual(v.items, [item('동|가'), item('동|나'), item('동|다'), item('동|라')]);
  assert.equal(C.sameItems([item('동|가'), item('동|나')], [item('동|나', '84'), item('동|가')]), true);
  assert.equal(C.sameItems([item('동|가')], [item('동|가', null, '11650')]), false);
});

const sale = (date, price, x = {}) => ({ date, price, area: 84.9, floor: 5, kind: '중개거래', ...x });
const rent = (date, deposit, x = {}) => ({ date, deposit, monthly: 0, area: 84.9, floor: 5, ...x });
const base = { from: '2026-06-01', band: '84', want: null };

test('요약: 최근 기간의 중간값. 직거래·일괄 거래·다른 면적대·월세는 뺀다', () => {
  const r = C.summarize({ ...base,
    trades: [sale('2026-12-02', 110000), sale('2026-05-31', 50000), sale('2026-06-01', 100000), sale('2026-07-01', 1, { kind: '직거래' }), sale('2026-07-01', 2, { bulk: true }), sale('2026-07-01', 3, { area: 59.9 })],
    rents: [rent('2026-07-01', 60000), rent('2026-08-01', 66000), rent('2026-08-01', 5000, { monthly: 100 }), rent('2026-05-01', 10000), rent('2026-08-02', 1, { bulk: true })] });
  assert.equal(r.area, '84.9');
  assert.deepEqual(r.sale, { mid: 105000, n: 2, min: 100000, max: 110000, old: false, since: '2026-06-01' });
  assert.equal(r.last.date, '2026-12-02');
  assert.deepEqual(r.jeonse, { mid: 63000, n: 2 });
  assert.equal(r.ratio, 0.6);
});

test('요약: 최근 거래가 없으면 마지막 3건으로 구하고 전세가율은 비운다', () => {
  const r = C.summarize({ ...base, trades: [1, 2, 3, 4].map((m) => sale(`2025-0${m}-01`, m * 10000)), rents: [rent('2026-07-01', 20000)] });
  assert.deepEqual(r.sale, { mid: 30000, n: 3, min: 20000, max: 40000, old: true, since: '2025-02-01' });
  assert.equal(r.ratio, null);
  assert.equal(r.jeonse.n, 1);
});

test('요약: 고른 면적이 있으면 그 면적, 없거나 그 면적대가 아니면 최근 매매가 많은 면적', () => {
  const trades = [sale('2026-07-01', 1e5), sale('2026-07-02', 1e5), sale('2026-07-02', 9e4, { area: 84.5 }), ...Array.from({ length: 9 }, () => sale('2025-01-01', 8e4, { area: 84.1 }))];
  const run = (want) => C.summarize({ ...base, trades, rents: [rent('2026-07-01', 5e4, { area: 83 })], want });
  assert.deepEqual(run(null).areas, ['84.9', '84.5', '84.1', '83']);
  assert.equal(run('84.5').sale.mid, 90000);
  assert.equal(run('59.9').area, '84.9');
  assert.equal(run('83').sale, null);
  assert.deepEqual(C.summarize({ ...base, trades: [], rents: [] }).areas, []);
});
