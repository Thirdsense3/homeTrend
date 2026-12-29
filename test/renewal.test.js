const test = require('node:test');
const assert = require('node:assert/strict');
const renewal = require('../lib/renewal');
const near = require('../lib/nearby');
const regions = require('../data/regions.json');
const data = require('../data/renewal.json');

const item = (extra = {}) => ({ id: '1', code: '11680', name: '가', type: '공동주택재건축', public: false, stage: '조합설립', on: '2025-01-02', homes: 10, planned: null, dong: '대치동', jibun: '1', at: null, ...extra });
const check = (...items) => renewal.validate({ asOf: '2026-06', source: 'https://a.kr', items }, regions);

test('저장소의 재개발·재건축 자료가 형식을 지킨다', () => {
  assert.doesNotThrow(() => renewal.validate(data, regions));
  const eunma = data.items.find((p) => p.name === '은마아파트');
  assert.deepEqual([eunma.code, eunma.dong, eunma.jibun], ['11680', '대치동', '316']);
});

test('형식 오류', () => {
  assert.doesNotThrow(() => check(item()));
  assert.throws(() => check(item(), item()), /중복/);
  assert.throws(() => check(item({ code: '41360' })), /지역/); // 서울 자료만
  assert.throws(() => check(item({ stage: '준공' })), /단계/);
  assert.throws(() => check(item({ planned: 0 })), /planned/);
  assert.throws(() => check(item({ jibun: null })), /함께/);
  assert.throws(() => check(item({ at: [127, 37.5] })), /at은/);
});

test('단지와 관련 있는 재개발·재건축: 같은 지번 → 가까운 순 → 위치를 모르는 같은 동', () => {
  const me = { code: '11680', dong: '대치동', jibun: '316', at: [37.4976, 127.0655] };
  const rows = [
    item({ id: 'dong', name: '같은 동' }),
    item({ id: 'far', dong: '개포동', at: [37.52, 127.0655] }), // 2.5km
    item({ id: 'near', code: '11710', dong: '잠실동', at: [37.5, 127.0655] }), // 270m, 다른 구
    item({ id: 'own', jibun: '316' }),
    item({ id: 'other-gu', code: '11650' }), // 이름이 같은 다른 구의 동
    item({ id: 'none', dong: null, jibun: null }),
  ];
  assert.deepEqual(near.nearRenewals(me, rows).map((x) => [x.item.id, x.own]), [['own', true], ['near', false], ['dong', false]]);
  assert.deepEqual(near.nearRenewals({ ...me, at: null }, rows).map((x) => x.item.id), ['own', 'dong']);
  assert.equal(near.nearRenewals({ ...me, jibun: undefined }, [item({ jibun: '316' })])[0].own, false);
});
