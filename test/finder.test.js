const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../lib/finder');
const L = require('../lib/loan');
const P = require('../lib/profile');

const FROM = '2026-06-01';
const trade = (o) => ({ dong: '가동', apt: '나아파트', built: 2005, jibun: '1-2', area: 84.97, floor: 5, date: '2026-07-10', price: 80000, kind: '중개거래', ...o });
const data = (trades, extra) => F.file({ 11680: F.summarize(trades, FROM) }, { from: FROM, partial: '202612', ...extra });
const find = (d, limit, band = '84') => F.search(d, { band, codes: ['11680'], limit: typeof limit === 'function' ? limit : () => limit })[0];

test('bandOf: 경계는 이하이고, 85㎡ 초과가 따로 나뉜다', () => {
  assert.deepEqual([50, 50.01, 66, 66.01, 80, 80.01, 85, 85.01].map(F.bandOf), ['s', '59', '59', '74', '74', '84', '84', 'l']);
  assert.equal(F.isOver85(F.bandOf(85)), false);
  assert.equal(F.isOver85(F.bandOf(85.01)), true);
});

test('fromDate: 완성된 마지막 6개월의 첫날', () => {
  assert.equal(F.fromDate(['202604', '202605', '202606', '202607', '202608', '202609', '202610', '202611']), '2026-06-01');
});

test('summarize: 기간 밖 거래와 직거래를 빼고 면적대별로 묶는다', () => {
  const rows = F.summarize([
    trade({ date: '2026-05-31', price: 1000 }),
    trade({ date: '2026-08-01', price: 2000, kind: '직거래' }),
    trade({ date: '2026-07-10', price: 80000 }),
    trade({ date: '2026-06-01', price: 79000, area: 84.5 }),
    trade({ date: '2026-07-01', price: 81000 }),
    trade({ date: '2026-12-02', price: 60000, area: 59.9 }),
  ], FROM);
  assert.deepEqual(rows, [['가동', '나아파트', 2005, '1-2', [
    ['59', '59.9', [184, 60000]],
    ['84', '84.97', [0, 79000, 30, 81000, 39, 80000]],
  ]]]);
});

test('search: 상한 이하 거래 수·범위·마지막 계약일은 실제 거래로 센다', () => {
  const d = data([
    trade({ date: '2026-06-10', price: 70000 }),
    trade({ date: '2026-07-10', price: 75000 }),
    trade({ date: '2026-07-20', price: 80000 }), // 상한과 같으면 들어간다
    trade({ date: '2026-12-01', price: 90000 }),
    trade({ apt: '비싼아파트', date: '2026-12-05', price: 200000 }),
  ]);
  const r = find(d, 80000);
  assert.deepEqual([r.total, r.under, r.apts, r.aptsUnder, r.min, r.max, r.last], [5, 3, 2, 1, 70000, 200000, '2026-12-05']);
  assert.equal(r.items.length, 1);
  const x = r.items[0];
  assert.deepEqual([x.key, x.total, x.under, x.min, x.max, x.last, x.midUnder], ['가동|나아파트', 4, 3, 70000, 90000, '2026-12-01', 75000]);
  assert.deepEqual(x.lastUnder, { date: '2026-07-20', price: 80000 }); // 마지막 계약(9억)과 다르다
});

test('search: 모든 면적은 면적대마다 상한을 따로 쓰고, 단지는 한 번만 센다', () => {
  const d = data([trade({}), trade({ area: 59.9, price: 60000 }), trade({ area: 114.8, price: 79500 })]);
  const seen = [];
  const r = find(d, (code, over85) => { seen.push(over85); return over85 ? 79000 : 80000; }, 'all');
  assert.deepEqual(seen, [false, false, true]);
  assert.deepEqual([r.total, r.under, r.apts, r.aptsUnder], [3, 2, 1, 1]);
  assert.deepEqual(r.items.map((x) => x.band), ['59', '84']);
});

test('search: 지역의 상한 이하 마지막 거래는 상한을 넘은 거래와 섞이지 않는다', () => {
  const a = [trade({ date: '2026-06-10', price: 70000 }), trade({ date: '2026-12-01', price: 90000 })];
  const b = [trade({ date: '2026-11-10', price: 78000 }), trade({ apt: '다른아파트', date: '2026-09-01', price: 60000 })];
  const d = F.file({ 1: F.summarize(a, FROM), 2: F.summarize(b, FROM) }, { from: FROM, partial: '202612' });
  const r = F.search(d, { band: '84', codes: ['1', '2'], limit: () => 80000 });
  assert.deepEqual(r.map((x) => [x.last, x.lastUnder.date]), [['2026-12-01', '2026-06-10'], ['2026-11-10', '2026-11-10']]);
});

test('file: 담은 달 수를 그대로 적는다', () => {
  assert.equal(F.file({}, { from: FROM, partial: '202612' }).months, 6);
  assert.equal(F.file({}, { from: FROM, partial: '202612', months: 3 }).months, 3);
});

test('search: 거래가 없는 지역·상한 0', () => {
  const none = F.search(data([]), { band: '84', codes: ['11680', '99999'], limit: () => 1e9 });
  assert.deepEqual(none.map((r) => [r.total, r.under, r.min, r.last]), [[0, 0, null, null], [0, 0, null, null]]);
  assert.equal(find(data([trade({})]), 0).under, 0);
});

test('maxBudget: 1천만 원 단위로 필요 현금이 내 자금 이하인 가장 높은 가격 (전부 훑은 결과와 같다)', () => {
  const profiles = [
    { cash: 15000, income: 5000, homes: 0, firstTime: true },
    { cash: 30000, deposit: 20000, income: 9000, homes: 0 },
    { cash: 33000, homes: 0, firstTime: true }, // 소득 미입력
    { cash: 95000, income: 30000, homes: 0, firstTime: true }, // 15억 상한 구간 부근
    { cash: 250000, income: 30000, homes: 0 },
    { cash: 20000, income: 0, homes: 0 },
    { cash: 1200000, income: 0, homes: 0 }, // 100억 원을 넘는 가능가
  ];
  for (const raw of profiles) {
    const s = P.summary(raw);
    for (const code of ['11680', '41360']) {
      for (const over85 of [false, true]) {
        const opts = { code, over85, rate: 4.2 };
        let best = 0;
        for (let price = 1000; price <= 1300000; price += 1000) if (L.evaluate(s, { ...opts, price }).need <= s.funds) best = price;
        assert.equal(L.maxBudget(s, opts), best, JSON.stringify({ raw, code, over85 }));
      }
    }
  }
});

test('maxBudget: 자금이 없으면 null, 1천만 원짜리도 안 되면 0', () => {
  assert.equal(L.maxBudget(P.summary({ homes: 0 }), { code: '11680', rate: 4 }), null);
  assert.equal(L.maxBudget(P.summary({ cash: 100, homes: 0, income: 0 }), { code: '11680', rate: 4 }), 0);
});
