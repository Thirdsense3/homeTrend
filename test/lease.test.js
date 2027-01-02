// 전세 신규·갱신 구분 (로드맵 17번)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const an = require('../lib/analyze');
const molit = require('../lib/molit');
const { pack } = require('../lib/pack');

const raw = (o) => ({ aptNm: '가', umdNm: '동', excluUseAr: '84.9', floor: '5', deposit: '52,500', monthlyRent: '0', dealYear: '2026', dealMonth: '10', dealDay: '3', buildYear: '2000', ...o });
const rent = (date, deposit, lease = '', more = {}) => ({ dong: '동', apt: '가', area: 84.9, floor: 5, built: 2000, date, deposit, monthly: 0, lease, renewRight: false, prev: 0, prevMonthly: 0, ...more });
const sale = (date, price) => ({ dong: '동', apt: '가', area: 84.9, floor: 5, built: 2000, date, price, kind: '중개거래' });

test('normalizeRent: 계약 구분·갱신요구권·이전 보증금, 빈 값과 모르는 값은 구분 없음', () => {
  const r = molit.normalizeRent(raw({ contractType: '갱신', useRRRight: '사용', preDeposit: '50,000', preMonthlyRent: '0' }));
  assert.deepStrictEqual([r.lease, r.renewRight, r.prev, r.prevMonthly], ['갱신', true, 50000, 0]);
  assert.strictEqual(molit.normalizeRent(raw({ contractType: '신규', useRRRight: ' ' })).renewRight, false);
  for (const v of [undefined, '', ' ', '-']) assert.strictEqual(molit.normalizeRent(raw({ contractType: v })).lease, '');
});

test('lacksLease: 신고제(2021-06) 뒤의 옛 형식 캐시만 다시 받는다', () => {
  const old = [{ apt: '가', deposit: 1 }], now = [molit.normalizeRent(raw({}))];
  assert.strictEqual(molit.lacksLease('202106', old), true);
  assert.strictEqual(molit.lacksLease('202105', old), false);
  assert.strictEqual(molit.lacksLease('202610', now), false); // 구분이 모두 비어 있어도 새 형식이면 다시 받지 않는다
  assert.strictEqual(molit.lacksLease('202610', []), false);
});

test('refetchMonth: 실패하거나 절반 아래로 줄면 받아 둔 것을 지킨다', async () => {
  const code = '00001', dir = path.join(__dirname, '..', 'data', 'cache', 'rent', code), file = path.join(dir, '202201.json');
  fs.mkdirSync(dir, { recursive: true });
  try {
    const old = JSON.stringify([1, 2, 3, 4]);
    fs.writeFileSync(file, old);
    await assert.rejects(molit.refetchMonth('rent', code, '202201', async () => [1]), /너무 적습니다/);
    await assert.rejects(molit.refetchMonth('rent', code, '202201', async () => { throw new Error('한도'); }), /한도/);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), old);
    await molit.refetchMonth('rent', code, '202201', async () => [5, 6, 7]);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '[5,6,7]');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('pack: 구분이 있을 때만 뒤에 붙이고, 월세를 끼던 계약의 이전 보증금은 뺀다', () => {
  const { j } = pack(['202610'], [], [
    rent('2026-10-01', 50000),
    rent('2026-10-01', 50000, '신규'),
    rent('2026-10-01', 50000, '갱신', { prev: 48000 }),
    rent('2026-10-01', 50000, '갱신', { prev: 48000, renewRight: true }),
    rent('2026-10-01', 50000, '갱신', { prev: 10000, prevMonthly: 100 }),
  ]);
  assert.deepStrictEqual(j.map((r) => r.slice(6)), [[], [1], [2, 48000], [3, 48000], [2]]);
});

test('leaseSummary: 신규·갱신이 3건씩 있으면 3개월, 모자라면 6개월로 넓힌다', () => {
  const rents = [
    ...[60000, 62000, 61000].map((d, i) => rent(`2026-11-0${i + 1}`, d, '신규')),
    ...[50000, 52500, 51000].map((d, i) => rent(`2026-10-0${i + 1}`, d, '갱신', { prev: 50000 })),
    rent('2026-08-01', 40000, '갱신'),
    rent('2026-06-01', 10000, '신규'),
  ];
  const s = an.leaseSummary(rents, [100000, 98000, 102000].map((p, i) => sale(`2026-11-1${i}`, p)), '2026-12-29');
  assert.strictEqual(s.months, 3);
  assert.deepStrictEqual([s.groups.fresh.median, s.groups.renew.median, s.groups.renew.n], [61000, 51000, 3]);
  assert.strictEqual(s.gap, 0.1961);
  assert.strictEqual(s.raise, 0.02);
  assert.strictEqual(s.groups.fresh.ratio, 0.61);
  const w = an.leaseSummary(rents.slice(1), [], '2026-12-29');
  assert.strictEqual(w.months, 6);
  assert.deepStrictEqual([w.groups.fresh.n, w.groups.fresh.median, w.groups.renew.n, w.gap], [2, null, 4, null]);
  assert.strictEqual(w.groups.renew.ratio, null); // 매매가 없으면 전세가율도 없다
});

test('leaseSummary: 연초에도 기간이 작년으로 넘어간다', () => {
  assert.strictEqual(an.leaseSummary([rent('2026-10-30', 1, '신규'), rent('2026-07-10', 1, '갱신'), rent('2026-07-09', 1, '갱신')], [], '2027-01-10').n, 2);
});

test('regionSummary: 신규 계약만 본 전세가율. 구분 없는 계약이 30%를 넘으면 비운다', () => {
  const yms = Array.from({ length: 12 }, (_, i) => `2026${String(i + 1).padStart(2, '0')}`);
  const days = (ym, n, f) => Array.from({ length: n }, (_, i) => f(`${ym.slice(0, 4)}-${ym.slice(4)}-${String(i + 1).padStart(2, '0')}`, i));
  const sales = yms.flatMap((ym) => days(ym, 5, (d) => sale(d, 100000)));
  const rents = (unknown) => yms.flatMap((ym) => days(ym, 20, (d, i) => (i < unknown ? rent(d, 50000) : i % 2 ? rent(d, 60000, '신규') : rent(d, 50000, '갱신'))));
  const ok = an.regionSummary(yms, sales, rents(2)).indicators.lease;
  assert.deepStrictEqual([ok.fresh, ok.renew, ok.unknown], [54, 54, 12]);
  assert.ok(Math.abs(ok.ratio - 0.6) < 0.001);
  assert.strictEqual(an.regionSummary(yms, sales, rents(8)).indicators.lease.ratio, null);
});

test('leaseSummary: 월말이면 기간 시작을 그 달 말일로 맞춘다', () => {
  const rents = [...['02-28', '03-02', '04-01'].map((d) => rent(`2026-${d}`, 2, '신규')), ...['05-01', '05-02', '05-03'].map((d) => rent(`2026-${d}`, 1, '갱신')), rent('2025-12-01', 1, '갱신')];
  const s = an.leaseSummary(rents, [], '2026-05-31');
  assert.deepStrictEqual([s.months, s.n], [3, 6]);
});

test('refillLease: 한 달 실패는 건너뛰고, 한도 초과·연속 실패면 멈추고, 하루 요청 수를 이어서 센다', async () => {
  const file = path.join(require('os').tmpdir(), `lease-refill-${process.pid}.json`);
  const list = ['202401', '202403', '202402'].map((ym) => ({ code: '11110', ym }));
  let calls = 0, seen = [];
  const run = (refetch, more = {}) => { seen = []; return molit.refillLease(more.list || list, { limit: 100, today: '2026-12-29', file, used: () => calls, down: () => false, refetch: async (k, c, ym) => { calls++; seen.push(ym); await refetch(ym); }, ...more }); };
  try {
    let r = await run((ym) => { if (ym === '202403') throw new Error('형식'); });
    assert.deepStrictEqual([seen, r.fetched, r.left, r.stopped, r.calls], [['202403', '202402', '202401'], 2, 1, null, 3]);
    r = await run(() => {}, { limit: 4 }); // 같은 날 다시 빌드: 앞의 3회를 센다
    assert.deepStrictEqual([r.fetched, r.calls], [1, 4]);
    r = await run(() => {}, { limit: 4, today: '2026-12-30' });
    assert.strictEqual(r.fetched, 3);
    r = await run(() => { throw Object.assign(new Error('한도'), { quota: true }); });
    assert.deepStrictEqual([seen.length, r.stopped], [1, '한도']);
    r = await run(() => { throw new Error('형식'); }, { list: Array.from({ length: 9 }, (_, i) => ({ code: '11110', ym: `20240${i + 1}` })) });
    assert.strictEqual(seen.length, 5);
  } finally { fs.rmSync(file, { force: true }); }
});

test('fetchMonth strict: 전체 건수를 다 받기 전에 빈 페이지가 오면 실패, 일일 한도(22)는 429여도 바로 멈춘다', async () => {
  const conn = require('../lib/connection'), saved = conn.get, key = process.env.MOLIT_API_KEY;
  const id = require.resolve('../lib/molit');
  process.env.MOLIT_API_KEY = 'test';
  delete require.cache[id];
  let n = 0, reply;
  conn.get = async () => { n++; return reply(n); };
  try {
    const m = require('../lib/molit');
    const item = '<item><aptNm>가</aptNm><deposit>1</deposit></item>';
    reply = (k) => ({ status: 200, body: `<resultCode>000</resultCode>${k === 1 ? `${item}<totalCount>2</totalCount>` : '<totalCount>0</totalCount>'}` });
    await assert.rejects(m.fetchMonth('rent', '11110', '202401', { strict: true }), /2건 중 1건/);
    n = 0; reply = () => ({ status: 429, body: '<returnReasonCode>22</returnReasonCode>' });
    await assert.rejects(m.fetchMonth('rent', '11110', '202401'), (e) => e.quota === true);
    assert.strictEqual(n, 1);
  } finally {
    conn.get = saved; delete require.cache[id];
    if (key === undefined) delete process.env.MOLIT_API_KEY; else process.env.MOLIT_API_KEY = key;
  }
});

test('공공임대로 보이는 전세와 일괄 계약은 시세에서 빼고, 그런 계약만 있는 면적은 남긴다', () => {
  const A = require('../lib/analyze'), C = require('../lib/compare');
  const j = (date, deposit, o) => ({ dong: '가동', apt: '나아파트', built: 2005, jibun: '1-2', area: 84.97, floor: 5, date, deposit, monthly: 0, lease: '신규', ...o });
  const rents = [j('2026-09-01', 60000), j('2026-09-02', 30006, { pub: true }), j('2026-09-03', 30006, { pub: true, area: 59.9 }), ...[...Array(10)].map(() => j('2026-09-05', 20000))];
  assert.deepEqual(A.marketJeonse(rents).map((r) => r.deposit), [60000]);
  const d = A.apartmentDetail(['202609', '202610'], [], rents);
  assert.deepEqual(d.areas.map((a) => [a.area, a.series[0].jeonse, a.series[0].jeonseCount]).sort(), [['59.9', null, 0], ['84.97', 60000, 1]]);
  assert.equal(A.regionSummary(['202609', '202610'], [], rents).series[0].jeonseCount, 1);
  const s = C.summarize({ trades: [], rents: rents.slice(0, 2), from: '2026-06-01', band: '84' });
  assert.deepEqual([s.jeonse.mid, s.jeonse.n], [60000, 1]);
});

test('pack: 공공임대로 보이는 전세의 순서 번호를 전세 행 기준으로 담는다', () => {
  const r = { dong: '가동', apt: '나아파트', area: 84.97, floor: 5, date: '2026-09-01', deposit: 30006, monthly: 0 };
  const p = pack(['202609'], [], [{ ...r, monthly: 30, pub: true }, r, { ...r, pub: true }]); // 월세는 담지 않으므로 번호도 밀린다
  assert.deepEqual([p.j.length, p.pub], [2, [1]]);
});
