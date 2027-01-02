const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../lib/asking');

const iso = (n) => new Date(Date.UTC(2026, 11, 31) - n * 864e5).toISOString().slice(0, 10);
const row = (apt, ago, price, more = {}) => ({ dong: '중동', apt, area: 84.9, floor: 12, kind: '중개거래', date: iso(ago), price, ...more });
const wave = (n) => { const x = Math.sin(n * 12.9898) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; }; // -1~1, 실행마다 같다
// 30개 단지가 30일마다 한 번씩 팔린 지역. rate: 하루 변화율, 단지마다 값이 조금씩 흔들린다
const market = (rate = 0, noise = 0.02) => Array.from({ length: 30 }, (_, a) => Array.from({ length: 17 }, (_, i) => {
  const ago = i * 30 + a;
  return row(`단지${a}`, ago, Math.round(100000 * Math.exp(-rate * ago) * (1 + wave(i * 50 + a) * noise)));
})).flat();
const at = (rows, apt = '대상', floor = 12) => S.estimate(S.prepare([...market(), ...rows], iso(0)), `중동|${apt}`, 84.9, floor);

test('값이 그대로인 지역: 최근 거래의 중간값이 어림값이고 범위가 그것을 감싼다', () => {
  const e = at([row('대상', 20, 90000), row('대상', 40, 91000), row('대상', 60, 89000)]);
  assert.ok(Math.abs(e.mid / 90000 - 1) < 0.02, e.mid);
  assert.ok(e.lo < e.mid && e.mid < e.hi);
  assert.equal(e.n, 3); assert.equal(e.months, 6); assert.equal(e.age, 20);
  assert.deepEqual(e.used.map((r) => r.price), [90000, 91000, 89000]); // 최근 거래부터
});

test('오르는 지역: 지난 거래를 오늘 값으로 올린다', () => {
  const ctx = S.prepare(market(0.0006, 0.002), iso(0)); // 한 달에 약 1.8%
  const rows = [100, 120, 140].map((ago) => row('대상', ago, 100000 * Math.exp(-0.0006 * ago)));
  const e = S.estimate(S.prepare([...market(0.0006, 0.002), ...rows], iso(0)), '중동|대상', 84.9, 12);
  assert.ok(ctx.error.n >= S.RULES.testMin);
  assert.ok(Math.abs(e.mid / 100000 - 1) < 0.02, e.mid);
});

test('달이 바뀌는 하루에 한 달치가 붙지 않고, 층이 섞인 반복 거래를 가격 변화로 보지 않는다', () => {
  const up = market(0.0006, 0.002);
  const mid = (ago) => S.estimate(S.prepare([...up, ...[0, 1, 2].map((i) => row('대상', ago + i * 0.1, 90000))], iso(0)), '중동|대상', 84.9, 12).mid;
  assert.ok(Math.abs(mid(31) / mid(30) - 1) < 0.005); // 11-30과 12-01
  // 예전 거래는 모두 1층, 최근 거래는 모두 12층인 지역. 층 차이를 빼면 가격은 그대로다
  const mix = market(0, 0.002).map((r) => (r.date < iso(45) ? { ...r, floor: 1, price: Math.round(r.price * Math.exp(-0.073)) } : r));
  const e = S.estimate(S.prepare([...mix, ...[50, 60, 70].map((ago) => row('대상', ago, 90000))], iso(0)), '중동|대상', 84.9, 12);
  assert.ok(Math.abs(e.mid / 90000 - 1) < 0.01, e.mid);
});

test('낮은 층은 싸게, 층을 모르면 10~15층으로 본다', () => {
  const rows = [20, 40, 60].map((ago) => row('대상', ago, 90000));
  assert.ok(at(rows, '대상', 1).mid < at(rows).mid * 0.95);
  assert.equal(at(rows, '대상', null).mid, at(rows).mid);
  const low = [20, 40, 60].map((ago) => row('대상', ago, 90000, { floor: 1 }));
  assert.ok(at(low).mid > 94000); // 1층 거래로 12층을 어림하면 높아진다
});

test('거래가 3건이 안 되면 어림하지 않고, 직거래·1년 넘은 거래·앞날 거래는 세지 않는다', () => {
  const two = [row('대상', 20, 90000), row('대상', 40, 90000)];
  assert.deepEqual(at(two), { why: 'few', n: 2 });
  assert.equal(at([...two, row('대상', 30, 50000, { kind: '직거래' }), row('대상', 400, 90000), row('대상', -3, 90000)]).why, 'few');
  assert.equal(at([...two, row('대상', 300, 90000)]).months, 12);
  assert.equal(S.estimate(S.prepare(two, iso(0)), '중동|없는 단지', 84.9).n, 0);
});

test('지역 거래가 적으면 범위를 정하지 않는다', () => {
  const rows = [20, 40, 60].map((ago) => row('대상', ago, 90000));
  assert.deepEqual(S.estimate(S.prepare(rows, iso(0)), '중동|대상', 84.9), { why: 'region' });
});

test('판정: 범위를 벗어나면 비싸거나 싸다', () => {
  const e = { mid: 100000, lo: 95000, hi: 106000 };
  assert.equal(S.judge(106000, e).id, 'mid');
  assert.equal(S.judge(106100, e).id, 'high');
  assert.equal(S.judge(94900, e).id, 'low');
  assert.ok(Math.abs(S.judge(110000, e).diff - 0.1) < 1e-9);
});
