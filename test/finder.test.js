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
    ['84', '84.97', [0, 79000, 30, 81000, 39, 80000], ['84.5', '84.97'], [0, 1, 1]],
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

// ---------- 전세 찾기 (로드맵 30번) ----------
const J = require('../lib/jeonse');
const rent = (o) => ({ dong: '가동', apt: '나아파트', built: 2005, jibun: '1-2', area: 84.97, floor: 5, date: '2026-07-10', deposit: 50000, monthly: 0, lease: '신규', ...o });

test('newJeonse: 신규 전세만 남기고 보증금을 가격으로 쓴다', () => {
  const rows = F.newJeonse([
    rent({}), rent({ date: '2026-05-31' }), rent({ lease: '갱신', deposit: 40000 }), rent({ lease: '', deposit: 41000 }), rent({ monthly: 50, deposit: 10000 }), rent({ date: '2026-08-01', deposit: 52000 }),
  ], FROM);
  assert.deepEqual(rows.map((r) => [r.date, r.price]), [['2026-07-10', 50000], ['2026-08-01', 52000]]);
  assert.deepEqual(F.summarize(rows, FROM), [['가동', '나아파트', 2005, '1-2', [['84', '84.97', [39, 50000, 61, 52000]]]]]);
});

test('newJeonse: 같은 날 몰린 일괄 계약은 갱신·구분 없음까지 세어 뺀다', () => {
  const day = [...Array(10)].map((_, i) => rent({ deposit: 20000 + i, lease: i < 4 ? '신규' : i < 8 ? '갱신' : '' }));
  assert.deepEqual(F.newJeonse([...day, rent({ date: '2026-07-11' })], FROM).map((r) => r.date), ['2026-07-11']);
  assert.equal(F.newJeonse(day.slice(0, 9), FROM).length, 4);
});

test('newJeonse: 표본이 충분할 때만 유난히 낮은 보증금을 빼고, 작은 면적은 ㎡당으로 견준다', () => {
  const days = (n, o) => [...Array(n)].map((_, i) => rent({ date: `2026-08-${10 + i}`, ...o }));
  assert.equal(F.newJeonse([...days(4), rent({ deposit: 24999 })], FROM).length, 4); // 중간값 5억의 절반 미만
  assert.equal(F.newJeonse([...days(4), rent({ deposit: 25000 })], FROM).length, 5); // 꼭 절반이면 둔다
  assert.equal(F.newJeonse([...days(3), rent({ deposit: 10000 })], FROM).length, 4); // 4건뿐이면 판단하지 않는다
  assert.equal(F.newJeonse([...days(4, { area: 49, deposit: 40000 }), rent({ area: 20, deposit: 17000 })], FROM).length, 5);
});

test('전세 찾기: 가능한 최대 보증금과 같은 계약까지 센다', () => {
  const s = P.summary({ cash: 12000, income: 6000, homes: 0 });
  const top = J.maxDeposit(s, { rate: 4, age: null }).deposit;
  assert.ok(J.evaluate(s, { deposit: top, rate: 4 }).plan.left >= 0);
  assert.ok(J.evaluate(s, { deposit: top + 100, rate: 4 }).plan.left < 0);
  const d = F.file({ 11680: F.summarize(F.newJeonse([rent({ deposit: top }), rent({ deposit: top + 100 })], FROM), FROM) }, { from: FROM, partial: '202612' });
  const r = find(d, top);
  assert.deepEqual([r.total, r.under, r.items[0].midUnder], [2, 1, top]);
});

test('search: areaUnder는 상한 이하 거래에서만 고른다', () => {
  const d = data([trade({ area: 65, price: 25000 }), trade({ area: 59, price: 40000 }), trade({ area: 59, price: 41000 })]);
  const x = find(d, 30000, '59').items[0];
  assert.deepEqual([x.area, x.areaUnder, x.midUnder], ['59', '65', 25000]);
  assert.equal(find(d, 50000, '59').items[0].areaUnder, '59');
  // 중간값도 그 면적 거래로만 구할 수 있다
  const m = find(data([trade({ area: 59, price: 20000 }), trade({ area: 59, price: 29000 }), trade({ area: 65, price: 25000 })]), 30000, '59').items[0];
  assert.deepEqual([m.areaUnder, m.midAreaUnder, m.midUnder], ['59', 24500, 25000]);
});
