const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('../lib/score');
const F = require('../lib/finder');
const N = require('../lib/nearby');
const stock = require('../lib/stock');
const regions = require('../data/regions.json');
const { monthRange } = require('../lib/data');

const near = (a, b, d = 1e-6) => assert.ok(Math.abs(a - b) <= d, `${a} ≠ ${b}`);
const row = { chg3m: 0.015, chg12m: 0.025, jeonseRatio: 0.55, volVsAvg: 0.15, volRecent: 100, volLongN: 36 };
const supply = { from: '2026-12', regions: { A: [{ ym: '2027-03', units: 500 }, { ym: '2028-06', units: 500 }], B: [], C: [{ ym: '2028-00', units: 900 }, { ym: '2027-00', units: 100 }] } };
const base = (o) => S.regionItems({ row, stock: 10000, supply, code: 'A', dev: [], budget: { under: 3, total: 4 }, rule: 'regulated', ...o });

test('가중치: 0~5 정수만 받고 나머지는 기본값', () => {
  const w = S.normalizeWeights({ price: 0, jeonse: 9, volume: '3', dev: 5, extra: 1, updated: 'x' });
  assert.equal(w.price, 0);
  assert.equal(w.dev, 5);
  assert.equal(w.jeonse, S.defaults().jeonse);
  assert.equal(w.volume, S.defaults().volume);
  assert.equal(w.extra, undefined);
  assert.equal(w.updated, null);
});

test('지역 항목: 범위의 가운데는 50점, 범위 밖은 0·100에서 멈춘다', () => {
  const i = base();
  for (const k of ['price', 'jeonse', 'volume', 'rule']) near(i[k].s, 50);
  assert.equal(i.budget.s, 75);
  const hi = base({ row: { ...row, chg3m: 1, chg12m: 1, jeonseRatio: 0.9, volVsAvg: -0.9 } });
  assert.deepEqual([hi.price.s, hi.jeonse.s, hi.volume.s], [100, 100, 0]);
});

test('공급: 자료가 끝나는 달까지를 한 해 비율로 바꾸고, 월 미정은 그해가 다 들어올 때만 센다', () => {
  const a = base().supply; // 2026-12~2028-06 = 19개월, 1,000세대 ÷ 10,000세대
  assert.equal(a.to, '2028-06');
  near(a.perYear, 0.1 / (19 / 12));
  assert.equal(a.s, 0); // 연 5% 이상
  assert.equal(base({ code: 'B' }).supply.s, 100);
  assert.equal(base({ code: 'C' }).supply.units, 100);
  assert.equal(base({ code: '없음' }).supply.s, null);
  assert.equal(base({ stock: undefined }).supply.s, null);
  const long = { from: '2026-12', regions: { A: [{ ym: '2028-11', units: 10 }, { ym: '2028-12', units: 99 }] } };
  const x = base({ supply: long }).supply; // 24개월까지만
  assert.deepEqual([x.to, x.units], ['2028-11', 10]);
});

test('호재: 단계 점수를 더해 100에서 멈추고, 끝난 사업은 세지 않는다', () => {
  const p = (stage) => ({ name: stage, stage });
  assert.equal(base({ dev: [p('착공'), p('구상'), p('개통·준공')] }).dev.s, 50);
  assert.equal(base({ dev: [p('착공'), p('착공'), p('착공')] }).dev.s, 100);
  assert.equal(base({ dev: null }).dev.s, null);
});

test('단지 호재: 500m 안은 그대로, 반경 끝에서 0, 위치를 모르면 자료 없음', () => {
  const at = [37.5, 127];
  const item = (m) => [{ kind: '철도', stage: '착공', name: 'x', points: [{ name: '역', lat: 37.5 + m / (N.distance([37, 127], [38, 127])), lon: 127 }] }];
  near(S.aptDev(at, item(400)).s, 40);
  near(S.aptDev(at, item(1250)).s, 20, 0.05);
  assert.equal(S.aptDev(at, item(2100)).s, 0);
  assert.equal(S.aptDev(null, item(400)).s, null);
  // 위치를 모르는 단지는 그 지역에서 위치를 아는 단지의 평균을 받는다
  const devAvg = S.devAverage({ a: at, b: [37.9, 127] }, item(400));
  near(devAvg.s, 20);
  const unknown = S.aptItems({ base: base(), at: null, dev: item(400), devAvg, budget: null }).dev;
  assert.deepEqual([unknown.average, unknown.count], [true, 2]);
  assert.equal(S.devAverage({}, item(400)), null);
});

test('가중 평균: 자료 없는 항목은 빼고 나눈다. 자료가 절반보다 적으면 순위를 매기지 않는다', () => {
  const zero = Object.fromEntries(S.ITEMS.map((x) => [x.id, 0]));
  const i = base({ budget: null });
  assert.equal(i.budget.s, null);
  const t = S.total(i, { ...zero, budget: 1, jeonse: 1, rule: 1 });
  near(t.score, 50);
  assert.deepEqual([t.missing, t.ranked], [['budget'], true]);
  assert.equal(S.total(i, { ...zero, budget: 3, jeonse: 1 }).ranked, false);
  const none = S.total(i, zero);
  assert.deepEqual([none.score, none.ranked], [null, false]);
  assert.deepEqual(S.total(i, { ...zero, jeonse: 1 }).missing, []); // 가중치 0인 항목은 빠진 것으로 세지 않는다
  const r = (n, score, ranked) => ({ n, t: { score, ranked, cover: 1 } });
  assert.deepEqual(S.rank([r('a', 90, false), r('b', 10, true), r('c', 20, true)]).map((x) => x.n), ['c', 'b', 'a']);
});

// 2023-01~2026-11 (47개월). 신고 진행 중인 2026-11은 빼고 최근 6개월은 2026-05~10
const yms = monthRange(47, new Date('2026-12-15T00:00:00Z'));
const t = (date, price, o) => ({ dong: '가동', apt: '나', jibun: '1', area: 84, floor: 3, date, price, kind: '중개거래', ...o });
const rent = (date, deposit) => ({ dong: '가동', apt: '나', jibun: '1', area: 84, date, deposit, monthly: 0 });
const keys = new Set(['가동|나|84']);

test('단지 지표: 신고 끝난 최근 6개월과 1년 전 6개월을 견주고, 직거래·신고 중인 달·찾기에 없는 단지는 뺀다', () => {
  assert.equal(yms.at(-1), '202611');
  const trades = [
    ...['2025-05-01', '2025-07-01', '2025-10-31'].map((d) => t(d, 80000)),
    ...['2026-05-01', '2026-07-01', '2026-10-31'].map((d) => t(d, 88000)),
    t('2026-11-05', 200000), t('2026-08-01', 1000, { kind: '직거래' }), t('2026-08-01', 1, { apt: '다' }),
    ...Array.from({ length: 9 }, (_, i) => t(`2024-0${i + 1}-10`, 80000)),
  ];
  const rents = ['2026-05-03', '2026-06-03', '2026-10-03', '2026-11-03'].map((d) => rent(d, 44000));
  const out = S.aptRows(yms, trades, rents, keys);
  assert.deepEqual(out, { '가동|나': { 84: [0.1, 3, 3, 0.5, 3, 0.5, 12] } }); // 거래량 3 ÷ (12 ÷ 6) - 1
  const base1 = base();
  const i = S.aptItems({ m: out['가동|나'][84], base: base1, at: null, dev: [], budget: { under: 1, total: 2 } });
  near(i.price.s, 80);
  assert.equal(i.price.region, undefined);
  assert.equal(i.supply.region, true);
  assert.equal(i.dev.s, null);
});

test('단지 지표: 거래가 모자라면 비우고 지역 값을 쓴다', () => {
  assert.deepEqual(S.aptRows(yms, [t('2026-07-01', 88000), t('2025-07-01', 80000)], [], keys), {});
  const b = base();
  const i = S.aptItems({ m: undefined, base: b, at: null, dev: [], budget: null });
  assert.equal(i.price.s, b.price.s);
  assert.equal(i.price.region, true);
});

test('단지 찾기의 all: 상한 이하 거래가 없는 단지도 나온다', () => {
  const rows = F.summarize([t('2026-07-01', 90000), t('2026-08-01', 100000)], '2026-06-01');
  assert.deepEqual([...S.keysOf(rows)], ['가동|나|84']);
  const d = F.file({ A: rows }, { from: '2026-06-01', partial: '202612' });
  const q = (all) => F.search(d, { band: '84', codes: ['A'], limit: () => 50000, all })[0];
  assert.equal(q(false).items.length, 0);
  assert.deepEqual([q(true).items[0].mid, q(true).items[0].midUnder, q(true).aptsUnder], [95000, null, 0]);
});

const CSV = (lines) => ['단지고유번호,주소,단지종류,세대수', ...lines.map((l, i) => `${i},${l}`)].join('\n');
test('기존 세대수: 아파트만, 시·구를 붙여 쓴 이름과 화성시 구를 지역에 잇는다', () => {
  const few = regions.filter((r) => ['11110', '41135', '41597', '41595'].includes(r.code));
  const ok = ['서울특별시 종로구 청운동 1,1,10', '서울특별시 종로구 청운동 2,3,99', '경기도 성남분당구 정자동 1,1,20', '경기도 화성시 능동 1041,1,30', '경기도 화성시 능동 1131,1,40', '부산광역시 중구 1,1,7', '경기도 파주시 목동동 1,1,7'];
  assert.deepEqual(stock.aggregate(CSV(ok), few), { 11110: 10, 41135: 20, 41595: 30, 41597: 40 });
  assert.throws(() => stock.aggregate(CSV([...ok, '경기도 화성시 없는동 1,1,5']), few), /지역을 알 수 없는 주소/);
  assert.throws(() => stock.aggregate(CSV(ok.slice(1)), few), /세대수가 0인 지역/);
});

test('data/housing-stock.json: 모든 지역에 세대수가 있다', () => {
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/housing-stock.json'), 'utf8'));
  stock.validate(data, regions);
  assert.throws(() => stock.validate({ ...data, regions: { ...data.regions, 11680: 0 } }, regions), /강남구/);
});

test('공급: 월 미정은 그해 중간부터 계산하면 세지 않는다', () => {
  const list = [{ ym: '2027-00', units: 302 }, { ym: '2028-06', units: 100 }];
  const at = (from) => S.supplyItem({ from, regions: { A: list } }, 'A', 10000).units;
  assert.equal(at('2027-12'), 100);
  assert.equal(at('2027-01'), 402);
});

test('수집에 실패한 달은 거래 0건으로 세지 않고, 그 달이 들어가는 지표만 비운다', () => {
  const A = require('../lib/analyze');
  const ym60 = monthRange(60, new Date('2026-12-15T00:00:00Z'));
  const day = (ym) => `${ym.slice(0, 4)}-${ym.slice(4)}-10`;
  const trades = ym60.map((ym) => t(day(ym), 80000)), rents = ym60.map((ym) => rent(day(ym), 40000));
  const run = (kind, lost) => {
    const left = (list, k) => (k === kind ? list.filter((x) => x.date !== day(lost)) : list);
    const tr = left(trades, 'trade'), re = left(rents, 'rent'), gaps = { trade: [], rent: [], ...(kind && { [kind]: [lost] }) };
    const { apts, ...region } = { ...S.regionRow(A.regionSummary(ym60, tr, re), gaps), apts: S.aptRows(ym60, tr, re, keys, gaps)['가동|나'][84] };
    return { region, apt: [apts[0], apts[3], apts[5]].map((x) => x != null), has: ['chg3m', 'chg12m', 'jeonseRatio', 'volVsAvg'].map((x) => region[x] != null) };
  };
  assert.deepEqual([run().has, run().apt], [[true, true, true, true], [true, true, true]]);
  assert.equal(run().region.volVsAvg, 0);
  const done = ym60.slice(0, -1);
  const cut = (n) => done.at(-n);
  assert.deepEqual(run('rent', cut(1)).has, [true, true, false, true]);
  assert.deepEqual(run('rent', cut(1)).apt, [true, false, true]);
  assert.deepEqual(run('trade', cut(13)).has, [true, false, true, false]);
  assert.deepEqual(run('trade', cut(13)).apt, [false, true, false]);
  assert.deepEqual(run('trade', cut(50)).has, [true, true, true, true]);
  assert.equal(run('trade', cut(13)).region.ma.at(-13)[1], null);
  // 최근 달이 빠지면 단지 지표가 모두 비어 지역 값으로 넘어가고, 지역 값도 비어 있다
  const gaps = { trade: [cut(1)], rent: [] };
  assert.deepEqual(S.aptRows(ym60, trades.filter((x) => x.date !== day(cut(1))), rents, keys, gaps), {});
});

test('점수 기록 비교: 기록한 날 뒤에 계약한 거래만 센다', () => {
  const rows = F.summarize([t('2026-06-10', 60000), t('2026-07-10', 80000), t('2026-08-10', 80000), t('2026-09-10', 70000)], '2026-06-01');
  const d = F.file({ A: rows }, { from: '2026-06-01', partial: '202612' });
  assert.equal(F.since(d, 'A', '2026-09-10').size, 0);
  assert.deepEqual(F.since(d, 'A', '2026-07-10').get('가동|나|84'), { mid: 75000, n: 2 });
  assert.equal(F.since(d, '없음', '2026-07-10').size, 0);
});
