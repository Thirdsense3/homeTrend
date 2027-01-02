const test = require('node:test');
const assert = require('node:assert');
const H = require('../lib/holding');

const near = (got, want, tol = 1) => assert.ok(Math.abs(got - want) <= tol, `${got} ≠ ${want}`);

// 2026-03-17 비즈워치 표(1세대 1주택, 세액공제 없음, 지방교육세·도시지역분·농특세 포함)와 맞춘 값
test('보도된 2026년 보유세 추정과 같다', () => {
  const mapo = H.tax(172300, 131600); // 마포래미안푸르지오 84㎡: 439만 = 재산세 315 + 종부세 124
  near(mapo.total, 439);
  near(mapo.property + mapo.urban + mapo.education, 315);
  near(mapo.comprehensive + mapo.rural, 124);
  const one = H.tax(456900, 343600); // 래미안 원베일리 84㎡: 2,855만, 종부세 1,908 (세부담 상한에 걸림)
  near(one.total, 2855);
  near(one.comprehensive + one.rural, 1908);
  assert.ok(one.burdenCapped);
  near(H.tax(124965, 117500).total, 281.2); // 분당 상록마을우성1 101㎡
  near(H.tax(55800, 52400).total, 71); // 공릉동 풍림 84㎡ (특례세율)
});

test('공시가격 구간의 경계: 특례세율 9억 이하, 종부세 12억 초과', () => {
  const at9 = H.tax(90000), over9 = H.tax(90001);
  near(at9.property, 42 + (40500 - 30000) * 0.0035, 1e-6);
  near(over9.property, 57 + (90001 * 0.45 - 30000) * 0.004, 1e-6);
  assert.equal(H.tax(120000).comprehensive, 0);
  assert.ok(H.tax(120100).comprehensive > 0);
  near(H.tax(30000).property, 3 + (12900 - 6000) * 0.001, 1e-6);
  near(H.tax(60000).urban, 60000 * 0.44 * 0.0014, 1e-6);
});

test('지난해 공시가격이 없으면 상한을 적용하지 않고, 내렸으면 올해 과세표준을 쓴다', () => {
  assert.equal(H.tax(100000).baseCapped, false);
  assert.equal(H.tax(100000, 110000).baseCapped, false);
  const up = H.tax(100000, 80000);
  assert.ok(up.baseCapped && up.total < H.tax(100000).total);
  assert.equal(H.tax(0), null);
});

test('단지 찾기: 지번과 면적(0.02㎡ 안에서 가장 가까운 것)', () => {
  const places = { '중계동|1': [[8490, 1, 2, 3, 4, 5], [8492, 6, 7, 8, 9, 0]] };
  assert.equal(H.find(places, '중계동', '1', '84.92').mid, 7);
  assert.equal(H.find(places, '중계동', '1', '84.89').mid, 2);
  assert.equal(H.find(places, '중계동', '1', '84.95'), null);
  assert.equal(H.find(places, '중계동', '1', '84.91'), null); // 양쪽이 똑같이 가깝고 값이 다르다
  assert.equal(H.find(places, '중계동', '2', '84.9'), null);
  assert.equal(H.find(places, '중계동', '', '84.9'), null);
  assert.equal(H.find(null, '중계동', '1', '84.9'), null);
});

test('자료 파일 형식', () => {
  const regions = require('../data/regions.json');
  const data = require('../data/official-prices.json');
  H.validate(data, regions);
  const first = regions[0].code;
  assert.throws(() => H.validate({ ...data, year: 2025 }, regions), /RULES/);
  assert.throws(() => H.validate({ ...data, regions: { ...data.regions, [first]: {} } }, regions), /자료 없음/);
  assert.throws(() => H.validate({ ...data, regions: { ...data.regions, [first]: { '동|1': [[100, 5, 4, 6, 1, 0]] } } }, regions), /형식 오류/);
  assert.equal(H.publish(data, first).places, data.regions[first]);
});

test('집값에 견준 공시가격 비율: 직거래·일괄·기간 밖 거래를 빼고, 적으면 어림하지 않는다', () => {
  const places = { '동|1': [[8490, 50000, 55000, 60000, 10, 52000]] };
  const t = (price, more) => ({ dong: '동', jibun: '1', area: 84.9, date: '2026-08-01', kind: '중개거래', price, ...more });
  const rows = Array.from({ length: 30 }, () => t(100000));
  assert.deepEqual(H.share(places, rows, '2026-07-01'), { v: 0.55, n: 30 });
  assert.equal(H.share(places, rows.slice(1), '2026-07-01'), null);
  const noise = [t(1, { kind: '직거래' }), t(1, { bulk: true }), t(1, { date: '2026-06-30' }), t(1, { jibun: '2' })];
  assert.deepEqual(H.share(places, [...rows, ...noise], '2026-07-01'), { v: 0.55, n: 30 });
});

test('한 달 몫 보유세: 아는 공시가격이 먼저, 없으면 지역 비율, 둘 다 없으면 null', () => {
  const known = H.monthly({ price: 300000, official: 172300, prev: 131600, share: { v: 0.5, n: 99 } });
  assert.equal(known.est, false);
  near(known.month, 439 / 12, 0.1);
  const est = H.monthly({ price: 100000, prev: 1, share: { v: 0.55, n: 99 } }); // 지난해 값은 단지를 알 때만 쓴다
  assert.equal(est.est, true);
  assert.equal(est.official, 55000);
  assert.equal(est.tax.total, H.tax(55000).total);
  assert.equal(H.monthly({ price: 100000 }), null);
});
