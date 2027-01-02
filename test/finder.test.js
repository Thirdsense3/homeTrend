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

// 공공임대로 보이는 계약 (로드맵 30번)
const many = (n, o) => [...Array(n)].map((_, i) => rent({ date: `2026-08-${String(10 + i).padStart(2, '0')}`, ...o }));
const pubs = (rows) => rows.filter((r) => r.pub).map((r) => r.price);
const newJeonse = (rents, from, trades) => F.newJeonse(F.markPublic(rents, trades), from);

test('newJeonse: 우수리가 있는 같은 보증금이 되풀이된 계약만 공공임대로 본다', () => {
  const market = many(6, { deposit: 70000 });
  assert.deepEqual(pubs(newJeonse([...market, ...many(2, { deposit: 45006 })], FROM)), [45006, 45006]);
  assert.deepEqual(pubs(newJeonse([...market, rent({ deposit: 45006 }), rent({ deposit: 47006 })], FROM)), []); // 한 번씩만 나오면 판단하지 않는다
  assert.deepEqual(pubs(newJeonse([...market, ...many(2, { deposit: 59850 })], FROM)), []); // 5억 7천에서 5% 올린 금액
  assert.deepEqual(pubs(newJeonse([...market, rent({ deposit: 45006 }), rent({ deposit: 45006, area: 59.9 })], FROM)), []); // 면적이 다르다
  assert.deepEqual(pubs(newJeonse([...market, rent({ deposit: 45006 }), rent({ deposit: 45006, lease: '갱신' })], FROM)), [45006]); // 갱신·구분 없음과도 견준다. 신규만 보면 구분이 없던 2021-06 앞과 기준이 달라진다
  assert.deepEqual(pubs(newJeonse([...market, rent({ deposit: 45006 }), rent({ deposit: 45006, date: '2025-03-02' })], FROM)), [45006]); // 지난 2년까지 견주되 기간 밖은 담지 않는다
});

test('newJeonse: 공공임대로 보이는 계약은 낮은 보증금 기준에 넣지 않고 빼지도 않는다', () => {
  const rows = newJeonse([...many(5, { deposit: 80000 }), ...many(9, { deposit: 30006 }), rent({ deposit: 39000 })], FROM);
  assert.equal(pubs(rows).length, 9);
  assert.ok(!rows.some((r) => r.price === 39000)); // 일반 계약의 중간값 8억의 절반 미만
});

test('newJeonse: 매매가 거의 없고 대부분 되풀이된 단지는 통째로 공공임대로 본다', () => {
  const rows = [...many(8, { deposit: 45006 }), rent({ deposit: 47100 }), rent({ deposit: 46000 })];
  assert.equal(pubs(newJeonse(rows, FROM, [])).length, 10);
  assert.equal(pubs(newJeonse(rows, FROM)).length, 8); // 매매를 다 받지 못했으면 판정하지 않는다
  assert.equal(pubs(newJeonse(rows, FROM, [trade({ apt: '나아파트', date: '2024-07-31' })])).length, 10); // 2년이 지난 매매는 세지 않는다
  const sold = [trade({ apt: '나아파트', date: '2026-01-05' })];
  assert.equal(pubs(newJeonse([...rows, rent({ apt: '다아파트' })], FROM, sold)).length, 8); // 다른 단지의 계약일에 따라 달라지지 않는다
  assert.equal(pubs(newJeonse([...rows, ...[...Array(200)].map(() => rent({ date: '2026-01-10' }))], FROM, sold)).length, 8); // 일괄 계약으로 매매 비율이 낮아지지 않는다
  const bulk = [...Array(10)].map(() => rent({ deposit: 45006 }));
  assert.deepEqual(newJeonse([...bulk, rent({ area: 59.9, date: '2026-09-01', deposit: 70000 })], FROM, []).map((r) => !!r.pub), [false]); // 일괄 계약만으로 다른 면적까지 가리지 않는다
  assert.equal(pubs(newJeonse(rows, FROM, [trade({ apt: '나아파트' })])).length, 8); // 매매가 전세의 1%를 넘으면 되풀이된 계약만
  assert.equal(pubs(newJeonse([...rows, ...many(5, { deposit: 70000 })], FROM, [])).length, 8); // 일반 계약이 많으면 되풀이된 계약만
});

test('search: pub이 false면 공공임대로 보이는 계약을 빼고 세고, 뺀 건수를 알려 준다', () => {
  const rows = newJeonse([...many(3, { deposit: 45006 }), ...many(2, { area: 84.5, deposit: 70000 }), ...many(2, { apt: '다아파트', deposit: 45006 })], FROM);
  const d = F.file({ 11680: F.summarize(rows, FROM) }, { from: FROM, partial: '202612' });
  const go = (pub, top) => F.search(d, { band: '84', codes: ['11680'], limit: () => top, pub })[0];
  const off = go(false, 80000), on = go(true, 80000);
  assert.deepEqual([off.total, off.under, off.hidden, off.apts, off.min], [2, 2, 5, 1, 70000]);
  const shown = require('../lib/analyze').areaKey(84.5); // 가린 계약의 면적(84.97㎡)으로 보이지 않는다
  assert.deepEqual([off.items[0].area, off.items[0].areaUnder, off.items[0].pub], [shown, shown, 0]);
  assert.deepEqual([on.total, on.under, on.hidden, on.apts], [7, 7, 0, 2]);
  assert.deepEqual(on.items.map((x) => x.pub), [3, 2]);
  assert.equal(go(false, 50000).hidden, 5);
  assert.equal(go(false, 40000).hidden, 0); // 상한을 넘는 계약은 세지 않는다
});

test('markPublic: 시기와 계약 구분에 상관없이 앞뒤 2년 안의 같은 보증금으로 가린다', () => {
  const pub = (rows, trades) => F.markPublic(rows, trades).map((r) => !!r.pub);
  const at = (date, o) => rent({ deposit: 45006, date, ...o });
  assert.deepEqual(pub([at('2018-03-02', { lease: '' }), at('2020-03-20', { lease: '' }), at('2026-08-01')]), [true, true, false]); // 24개월 안. 6년 뒤 것은 따로
  assert.deepEqual(pub([at('2018-03-02'), at('2020-04-01')]), [false, false]); // 25개월
  // 신고제 시작(2021-06) 앞뒤로 같은 계약이면 판정이 같다
  assert.deepEqual(pub([at('2021-05-30', { lease: '' }), at('2021-06-02')]), [true, true]);
  // 5억에서 5% 올린 뒤 다시 5% 올린 갱신 (5억 5,125만)은 일반 계약일 수 있다
  assert.deepEqual(pub([1, 2].map((d) => rent({ deposit: 55125, prev: 52500, lease: '갱신', date: `2026-08-0${d}` }))), [false, false]);
  assert.deepEqual(pub([1, 2].map((d) => rent({ deposit: 47256, prev: 45006, lease: '갱신', date: `2026-08-0${d}` }))), [true, true]); // 이전 보증금부터 우수리가 있다
  assert.deepEqual(pub([at('2026-08-01', { monthly: 30 }), at('2026-08-02', { monthly: 30 })]), [false, false]); // 월세가 있으면 전세가 아니다
});

test('markPublic: 단지 통째 판정은 계약한 달의 앞뒤 1년으로 하고, 다시 가리면 앞의 표시를 지운다', () => {
  const month = (ym, n, deposit) => [...Array(n)].map((_, i) => rent({ date: `${ym}-${String(i + 1).padStart(2, '0')}`, deposit: deposit + (deposit % 100 ? 0 : i * 100) }));
  const rows = [...month('2018-01', 5, 45006), rent({ date: '2018-02-01', deposit: 47000 }), ...month('2026-08', 6, 70000)];
  const out = F.markPublic(rows, [trade({ apt: '나아파트', date: '2024-01-05' })]);
  assert.deepEqual(out.map((r) => !!r.pub), [true, true, true, true, true, true, false, false, false, false, false, false]); // 임대였던 때만 통째로 본다
  assert.deepEqual(F.markPublic(out.slice(5), null).map((r) => !!r.pub), Array(7).fill(false));
});
