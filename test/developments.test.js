const test = require('node:test');
const assert = require('node:assert/strict');
const dev = require('../lib/developments');
const pr = require('../lib/policy-reviews');
const near = require('../lib/nearby');
const regions = require('../data/regions.json');
const stations = require('../data/stations.json');
const coords = require('../data/complex-coords.json');
const data = require('../data/developments.json');

const item = (extra = {}) => ({
  id: 'x-1', kind: '철도', name: '노선', stage: '착공', summary: '요약', dates: { announced: null, started: '2025', due: '2028-08', done: null }, dueWhat: '개통',
  regions: ['11680'], points: ['삼성'], unlocated: [], source: 'https://www.korea.kr/x', history: [], reviews: [], ...extra,
});
const check = (...items) => dev.validate({ updated: '2026-12-29', items }, regions, stations.items);
const dates = (extra) => ({ ...item().dates, ...extra });

test('저장소의 호재 자료가 형식을 지키고, 지점이 모두 좌표로 바뀐다', () => {
  const out = dev.publish(dev.validate(data, regions, stations.items), stations.items);
  assert.ok(out.items.length > 0);
  for (const p of out.items) {
    assert.ok(p.points.every((x) => x.name && x.lat && x.lon), p.id);
    assert.equal(p.reviews, undefined);
  }
});

test('날짜는 원문이 적은 만큼만: 마지막 날', () => {
  assert.equal(dev.endOf('2031'), '2031-12-31');
  assert.equal(dev.endOf('2027-H1'), '2027-06-30');
  assert.equal(dev.endOf('2028-H2'), '2028-12-31');
  assert.equal(dev.endOf('2028-02'), '2028-02-29');
  assert.equal(dev.endOf('2026-09-15'), '2026-09-15');
  for (const bad of ['2026-13', '2026-02-30', '2027-H3', '2027.06', '', null, undefined, 2031, ['2031']]) assert.equal(dev.endOf(bad), null, String(bad));
});

test('형식 오류', () => {
  assert.doesNotThrow(() => check(item()));
  assert.throws(() => check(item(), item()), /id 중복/);
  assert.throws(() => check(item({ kind: '공원' })), /kind/);
  assert.throws(() => check(item({ stage: '공사중' })), /stage/);
  assert.throws(() => check(item({ regions: ['99999'] })), /알 수 없는 지역/);
  assert.throws(() => check(item({ points: ['없는역이름'] })), /찾지 못했습니다/);
  assert.throws(() => check(item({ points: ['신촌'] })), /여러 곳/); // 2호선·경의중앙선 신촌은 다른 역
  assert.throws(() => check(item({ points: [{ name: '지점', lat: 127, lon: 37 }] })), /points/); // 위도·경도가 바뀐 경우
  assert.throws(() => check(item({ dates: dates({ due: '2028.08' }) })), /dates\.due/);
  assert.throws(() => check(item({ dates: { due: null } })), /dates\.started 필요/);
  assert.throws(() => check(item({ stage: '개통·준공' })), /dates\.done/);
  assert.throws(() => check(item({ history: [{ on: '2026', from: '2027', to: '2029', source: 'https://a.kr' }] })), /마지막 history/);
  assert.throws(() => check(item({ kind: '택지', history: [{ on: '2026', from: '2027', to: '2028-03', source: 'https://a.kr' }] })), /마지막 history/); // 철도만 보지 않는다
  assert.throws(() => check(item({ dates: dates({ due: 2028 }) })), /dates\.due/);
  assert.throws(() => check(item({ source: 'http://a.kr' })), /source/);
});

test('늦어진 횟수: 앞당긴 것은 세지 않고, 미정이 된 것은 센다', () => {
  const h = (from, to) => ({ on: '2026', from, to, source: 'https://a.kr' });
  assert.equal(dev.delays(item({ history: [h('2025-04', '2026-12'), h('2026-12', '2028-H2')] })), 2);
  assert.equal(dev.delays(item({ history: [h('2028', '2027-06')] })), 0);
  assert.equal(dev.delays(item({ history: [h('2026-12', null)] })), 1);
});

test('예정일 기록: 미정이 됐다가 다시 정해질 수 있고, 앞뒤 기록이 이어져야 한다', () => {
  const h = (from, to) => ({ on: '2026', from, to, source: 'https://a.kr' });
  const back = item({ history: [h('2026-12', null), h(null, '2028-08')] });
  assert.doesNotThrow(() => check(back));
  assert.equal(dev.delays(back), 1);
  assert.throws(() => check(item({ history: [h(null, '2028-08')] })), /첫 기록/);
  assert.throws(() => check(item({ history: [h('2026', '2027'), h(null, '2028-08')] })), /앞 기록의 to/);
  assert.throws(() => check(item({ history: [h('2026', '2027'), h('2026-12', '2028-08')] })), /앞 기록의 to/);
});

test('GTX-C 과천 정차역은 정부과천청사역이다', () => {
  const c = data.items.find((p) => p.id === 'gtx-c');
  assert.ok(c.points.includes('정부과천청사') && !c.points.includes('과천'));
});

test('거리와 반경', () => {
  const at = [37.4976, 127.0655]; // 은마
  const d = near.distance([37.5546, 126.9716], [37.4979, 127.0276]); // 서울역~강남역 약 8km
  assert.ok(d > 7500 && d < 8500, d);
  assert.deepEqual(near.nearStations(at, [['가', 37.4986, 127.0655], ['나', 37.7, 127], ['다', 37.4977, 127.0655]]).map((s) => s.name), ['다', '가']);
  assert.deepEqual(near.nearStations(at, [['멂', 37.7, 127], ['더 멂', 37.9, 127]]).map((s) => s.name), ['멂']); // 2km 안에 없으면 가장 가까운 하나
  const p = (kind, lat) => ({ kind, points: [{ name: '먼 곳', lat: 37.9, lon: 127 }, { name: '지점', lat, lon: 127.0655 }] });
  const got = near.nearDevelopments(at, [p('택지', 37.53), p('철도', 37.53), p('철도', 37.51), { kind: '택지', points: [] }]); // 3.6km, 3.6km, 1.4km
  assert.deepEqual(got.map((x) => [x.item.kind, x.name, Math.round(x.m / 100)]), [['철도', '지점', 14], ['택지', '지점', 36]]);
  assert.equal(near.fmtDistance(12), '약 50m');
  assert.equal(near.fmtDistance(974), '약 950m');
  assert.equal(near.fmtDistance(990), '약 1.0km');
  assert.equal(near.fmtDistance(1150), '약 1.2km');
});

test('좌표 파일: 추적 지역마다 있고 서울·경기 범위 안이다', () => {
  assert.deepEqual(Object.keys(coords.regions).sort(), regions.map((r) => r.code).sort());
  for (const [code, apts] of Object.entries(coords.regions)) {
    for (const [key, [lat, lon]] of Object.entries(apts)) assert.ok(key.includes('|') && lat > 36.8 && lat < 38.1 && lon > 126.3 && lon < 127.9, `${code} ${key}`);
  }
  // 구역 하나를 동이 다른 두 단지에 붙이지 않는다 (scripts/coords/build.py)
  for (const [code, apts] of Object.entries(coords.regions)) {
    const dongAt = new Map();
    for (const [key, at] of Object.entries(apts)) {
      const dong = key.split('|')[0], k = at.join();
      assert.ok(!dongAt.has(k) || dongAt.get(k) === dong, `${code} ${key}: ${dongAt.get(k)}의 단지와 좌표가 같음`);
      dongAt.set(k, dong);
    }
  }
  // 알려진 단지: 은마는 대치역(37.4945, 127.0633) 500m 안
  assert.ok(near.distance(coords.regions['11680']['대치동|은마'], [37.4945, 127.0633]) < 500);
});

test('예정일 확인 이슈: 정책과 표시가 섞이지 않고 다시 열지 않는다', () => {
  const doc = { items: [item({ reviews: [{ id: 'due', by: '2027-01-31', what: '고시 확인', done: null }] })] };
  const [issue] = pr.dueReviews(doc, '2026-12-29', new Set(), 'development');
  assert.equal(issue.title, '호재 확인: 노선 (2027-01-31)');
  assert.match(issue.body, /data\/developments\.json/);
  assert.match(issue.body, /<!-- development-review:x-1\/due@2027-01-31 -->/);
  assert.equal(pr.dueReviews(doc, '2026-12-29', pr.markersIn(issue.body), 'development').length, 0);
});
