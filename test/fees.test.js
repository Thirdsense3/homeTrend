const test = require('node:test');
const assert = require('node:assert');
const F = require('../lib/fees');
const regions = require('../data/regions.json');
const data = require('../data/apt-fees.json');

const row = [200, 248, 1, 3, 1000, 600, 1200, 1100];

test('단지 찾기: 세대당 주차와 이 면적의 한 달 금액', () => {
  const x = F.find({ '중계동|가': row }, '중계동', ['가']);
  assert.equal(x.perHome, 1.24);
  assert.equal(x.heat, '개별난방');
  assert.deepEqual(x.fee.items, ['전기', '수도']);
  assert.equal(x.fee.total, 1600);
  assert.equal(F.month(x.fee.total, '84.9'), 13.584); // 만원
  assert.equal(F.find({ '중계동|가': row }, '상계동', ['가']), null);
  assert.equal(F.find(null, '중계동', ['가']), null); // 자료가 없는 지역
  assert.equal(F.find({}, '중계동', ['constructor']), null);
});

test('여러 명칭으로 나뉜 단지는 자료가 같을 때만 붙인다', () => {
  const other = [300, 100, 1, 3, 900, 500, 1000, 1000];
  assert.ok(F.find({ '동|가': row, '동|나': [...row] }, '동', ['대표', '가', '나']));
  assert.equal(F.find({ '동|가': row, '동|나': other }, '동', ['가', '나']), null);
});

test('관리비나 주차만 있는 단지', () => {
  const car = F.find({ '동|가': [200, 100, 1, 0, 0, 0, 0, 0] }, '동', ['가']);
  assert.equal(car.fee, null);
  assert.equal(car.perHome, 0.5);
  const fee = F.find({ '동|가': [200, 0, 2, 7, 1000, 600, 700, 1900] }, '동', ['가']);
  assert.equal(fee.perHome, null);
  assert.equal(fee.fee.winter, 1900);
});

test('중간값은 난방 방식이 같고 전기·수도가 모두 든 단지에만 견준다', () => {
  const d = { typical: { 1: [1700, 100] } };
  const of = (r) => F.find({ '동|가': r }, '동', ['가']);
  assert.equal(F.typical(d, of(row)), 1700);
  assert.equal(F.typical(d, of([200, 0, 1, 2, 1000, 600, 700, 900])), null); // 수도만
  assert.equal(F.typical(d, of([200, 0, 2, 3, 1000, 600, 700, 900])), null); // 견줄 지역난방 중간값 없음
  const d2 = { typical: { 2: [2600, 100] } };
  assert.equal(F.typical(d2, of([200, 0, 2, 3, 1000, 600, 700, 900])), null); // 지역난방인데 난방비가 없음
  assert.equal(F.typical(d2, of([200, 0, 2, 7, 1000, 600, 700, 900])), 2600);
  assert.equal(F.typical(d, of([200, 9, 1, 0, 0, 0, 0, 0])), null);
});

test('자료 파일 형식', () => {
  F.validate(data, regions);
  const first = '11680', bad = (x) => () => F.validate({ ...data, regions: { ...data.regions, [first]: x } }, regions);
  assert.throws(bad({}), /자료 없음/);
  assert.throws(bad({ '동|가': [200, 100, 1, 3, 1000, 0, 1, 1] }), /형식 오류/); // 요금만 있고 운영비 없음
  assert.throws(bad({ '동|가': [200, 0, 1, 0, 0, 0, 0, 0] }), /형식 오류/); // 아무것도 없음
  assert.throws(bad({ '동|가': [0, 10, 1, 0, 0, 0, 0, 0] }), /형식 오류/);
  assert.throws(() => F.validate({ ...data, from: '2025-10' }, regions), /12개월/);
  assert.equal(F.publish(data, first).apts, data.regions[first]);
  assert.equal(F.publish(data, '41135').apts, null);
  assert.ok(!('regions' in F.publish(data, first)));
});

test('자료의 값이 상식 안에 있다', () => {
  const all = Object.values(data.regions).flatMap((x) => Object.values(x));
  assert.ok(all.length > 2000);
  for (const [homes, cars, , , use, run] of all) {
    if (cars) assert.ok(cars / homes >= 0.1 && cars / homes <= 5);
    if (use) assert.ok(use + run >= 150 && use + run <= 11000);
  }
});
