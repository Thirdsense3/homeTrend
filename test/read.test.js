// 표·차트 읽기 (로드맵 18번): 시작점 100 비교, 최근 거래의 가운데 50%
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../lib/analyze');
const pts = (vs, from = 1) => vs.map((v, i) => ({ ym: `2026${String(from + i).padStart(2, '0')}`, v }));

test('보이는 구간의 첫 달을 100으로 맞춘다', () => {
  const r = A.rebase([{ code: 'a', points: pts([50, 100, 110, 120]) }, { code: 'b', points: pts([10, 200, 200, 190]) }], 2);
  assert.deepEqual(r.yms, ['202602', '202603', '202604']);
  assert.deepEqual(r.lines, [{ code: 'a', values: [100, 110, 120] }, { code: 'b', values: [100, 100, 95] }]);
  assert.equal(A.rebase([{ code: 'a', points: pts([50, 100]) }], 0).yms.length, 2);
});

test('시작 달은 모든 지역에 값이 있는 첫 달이고, 값이 없는 지역은 빼고 알려 준다', () => {
  const r = A.rebase([{ code: 'a', points: pts([100, 200, 220]) }, { code: 'b', points: pts([null, 50, 60]) }, { code: 'c', points: pts([null, null, 5]) }], 0);
  assert.deepEqual(r.yms, ['202602', '202603']);
  assert.deepEqual(r.lines.map((l) => l.values), [[100, 110], [100, 120]]);
  assert.deepEqual(r.skipped, ['c']);
  // 겹치는 달이 없으면 빈 결과
  assert.deepEqual(A.rebase([{ code: 'a', points: pts([1, 2]) }, { code: 'b', points: pts([1, 2], 5) }], 0).yms, []);
  assert.deepEqual(A.rebase([], 12), { yms: [], lines: [], skipped: [] });
});

test('중간에 빈 달은 0이 아니라 빈 값이다', () => {
  assert.deepEqual(A.rebase([{ code: 'a', points: pts([100, null, 120]) }], 0).lines[0].values, [100, null, 120]);
});

test('시작 달 뒤로 견줄 값이 모자란 지역은 빼고 시작 달을 다시 정한다', () => {
  const r = A.rebase([{ code: 'a', points: pts([100, 110, null]) }, { code: 'b', points: pts([null, 100, 110]) }], 0);
  assert.deepEqual(r, { yms: ['202602', '202603'], lines: [{ code: 'b', values: [100, 110] }], skipped: ['a'] });
});

test('마지막 달에 값이 있는 지역이 없으면 묶음 중간값을 내지 않는다', () => {
  assert.equal(A.rebaseMedian([{ code: 'a', points: pts([100, 110, null]) }], ['202601', '202602', '202603']), null);
});

test('묶음 중간값은 시작 달에 값이 있는 지역만 센다', () => {
  const list = [pts([100, 110]), pts([100, 120]), pts([10, 15]), pts([null, 999])].map((points, i) => ({ code: String(i), points }));
  assert.deepEqual(A.rebaseMedian(list, ['202601', '202602']), { n: 3, values: [100, 120] });
});

const yms = Array.from({ length: 24 }, (_, i) => `${2025 + Math.floor(i / 12)}${String((i % 12) + 1).padStart(2, '0')}`);
const deal = (date, price, extra = {}) => ({ date, price, kind: '중개거래', ...extra });

test('최근 6개월의 가운데 50%. 직거래와 일괄 거래는 뺀다', () => {
  const h = A.middleHalf([deal('2026-06-30', 1), ...[100, 110, 120, 130, 140].map((p, i) => deal(`2026-07-0${i + 1}`, p)),
    deal('2026-08-01', 5, { kind: '직거래' }), deal('2026-08-01', 5, { bulk: true })], yms);
  assert.deepEqual([h.months, h.n, h.lo, h.hi], [6, 5, 110, 130]);
  assert.equal(h.yms[0], '202607');
});

test('6개월에 5건이 안 되면 12개월로 늘리고, 그래도 적으면 내지 않는다', () => {
  const few = [100, 110, 120, 130].map((p, i) => deal(`2026-09-0${i + 1}`, p));
  assert.equal(A.middleHalf(few, yms), null);
  const h = A.middleHalf([deal('2026-01-01', 90), ...few], yms);
  assert.deepEqual([h.months, h.n, h.lo, h.hi], [12, 5, 100, 120]);
  assert.equal(A.middleHalf([], yms), null);
  assert.equal(A.middleHalf(few, yms.slice(-3)), null);
});

test('전세는 거래 유형이 없어도 센다', () => {
  assert.equal(A.middleHalf([1, 2, 3, 4, 5].map((p) => ({ date: '2026-12-01', price: p })), yms).n, 5);
});
