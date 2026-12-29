// 호재 자료 (data/developments.json, 로드맵 25번). 정책 자료처럼 사람이 원문을 확인한 뒤 PR로 고치고, 빌드가 형식을 검사한다
// 단계·날짜·원문만 보여 준다. 가격에 미칠 영향은 해석하지 않는다
//
// 항목: { id, kind, name, stage, summary, dates, dueWhat, regions, points, unlocated, source, history, reviews }
//   stage      구상(기본계획·지구 지정 전) → 계획 확정 → 착공 → 개통·준공
//   dates      { announced, started, due, done } 발표·착공·예정·실제. 모르면 null.
//              원문이 적은 만큼만 적는다: YYYY, YYYY-H1(상반기)·YYYY-H2, YYYY-MM, YYYY-MM-DD
//   dueWhat    예정일이 무엇의 예정일인지 (개통, 첫 입주, 착공 등)
//   regions    'all', 묶음 이름, 지역 코드 (정책 자료와 같다)
//   points     거리 계산에 쓸 지점. 지금 있는 역은 이름만 적고(data/stations.json에서 찾는다), 그 밖은 { name, lat, lon }
//   unlocated  위치 자료가 없어 거리 계산에서 빠진 지점 (화면에 이름만 적는다)
//   history    예정일이 바뀐 기록 [{ on 알려진 날, from, to, source }]. 미정이면 null이고, from은 바로 앞 기록의 to와 같다
//   reviews    확인 예정. 정책 자료와 같다 (lib/policy-reviews.js)
const { appliesTo } = require('./policies');

const KINDS = ['철도', '도로', '정비사업', '택지', '업무·산업'];
const STAGES = ['구상', '계획 확정', '착공', '개통·준공'];

// 예정일의 마지막 날 (YYYY-MM-DD). 형식이 틀리면 null. 늦어졌는지 비교하고 지난 예정일을 가릴 때 쓴다
function endOf(d) {
  if (typeof d !== 'string') return null; // 따옴표를 빠뜨린 2031도 틀린 형식이다 (화면은 문자열로 읽는다)
  const m = /^(\d{4})(?:-(?:H([12])|(\d{2})(?:-(\d{2}))?))?$/.exec(d);
  if (!m) return null;
  const [, y, half, mm, dd] = m;
  if (dd) return new Date(`${d}T00:00:00Z`).toString() !== 'Invalid Date' && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d ? d : null;
  const month = half ? half * 6 : mm ? Number(mm) : 12;
  if (month < 1 || month > 12) return null;
  return new Date(Date.UTC(Number(y), month, 0)).toISOString().slice(0, 10);
}
// 늦어진 횟수. 새 예정일을 정하지 못한 것(미정)도 늦어진 것으로 센다. 미정이던 예정일이 정해진 것은 세지 않는다
const delays = (item) => item.history.filter((h) => h.from && (!h.to || endOf(h.to) > endOf(h.from))).length;

function validate(data, regions, stations) {
  const errors = [];
  const known = new Set(['all', ...regions.flatMap((r) => [r.group, r.code])]);
  const count = new Map();
  for (const [name] of stations) count.set(name, (count.get(name) || 0) + 1);
  const day = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && endOf(s) === s;
  const https = (s) => /^https:\/\/\S+$/.test(s || '');
  const text = (s) => typeof s === 'string' && !!s.trim();
  if (!data || !day(data.updated) || !Array.isArray(data.items)) throw new Error('developments.json: updated(날짜)와 items(배열)가 필요합니다');
  const ids = new Set();
  data.items.forEach((p, i) => {
    const bad = (msg) => errors.push(`items[${i}]${p?.id ? ` (${p.id})` : ''}: ${msg}`);
    if (!/^[a-z0-9-]+$/.test(p?.id || '')) bad('id는 영문 소문자·숫자·하이픈');
    else if (ids.has(p.id)) bad('id 중복');
    ids.add(p?.id);
    if (!KINDS.includes(p.kind)) bad(`kind는 ${KINDS.join(' / ')} 중 하나`);
    if (!STAGES.includes(p.stage)) bad(`stage는 ${STAGES.join(' / ')} 중 하나`);
    for (const k of ['name', 'summary', 'dueWhat']) if (!text(p[k])) bad(`${k} 필요`);
    for (const k of ['announced', 'started', 'due', 'done']) {
      const v = p.dates?.[k];
      if (v === undefined) bad(`dates.${k} 필요 (모르면 null)`);
      else if (v !== null && !endOf(v)) bad(`dates.${k}는 YYYY, YYYY-H1, YYYY-MM, YYYY-MM-DD 또는 null`);
    }
    if ((p.stage === '개통·준공') !== !!p.dates?.done) bad("stage '개통·준공'과 dates.done은 함께 적습니다");
    if (!Array.isArray(p.regions) || !p.regions.length) bad('regions 필요');
    else p.regions.forEach((r) => { if (!known.has(r)) bad(`알 수 없는 지역: ${r}`); });
    if (!Array.isArray(p.points)) bad('points는 배열');
    else p.points.forEach((x) => {
      if (typeof x === 'string') {
        if (count.get(x) !== 1) bad(`역 '${x}'${count.has(x) ? '이 여러 곳입니다. { name, lat, lon }으로 적으세요' : '을 stations.json에서 찾지 못했습니다'}`);
      } else if (!text(x?.name) || !(x.lat > 36.8 && x.lat < 38.1) || !(x.lon > 126.3 && x.lon < 127.9)) bad('points의 지점은 { name, lat, lon } (서울·경기 범위)');
    });
    if (!Array.isArray(p.unlocated) || !p.unlocated.every(text)) bad('unlocated는 이름 배열');
    if (!https(p.source)) bad('source는 https 주소');
    if (!Array.isArray(p.history)) bad('history는 배열');
    else {
      p.history.forEach((h, j) => {
        const hb = (msg) => bad(`history[${j}]: ${msg}`);
        if (!endOf(h?.on)) hb('on은 날짜');
        const prev = p.history[j - 1];
        if (h?.from !== null && !endOf(h?.from)) hb('from은 날짜 또는 null');
        else if (prev ? h.from !== prev.to : h.from === null) hb(prev ? `from이 앞 기록의 to와 다릅니다 (${prev.to} / ${h.from})` : '첫 기록의 from은 날짜');
        if (h?.to !== null && !endOf(h?.to)) hb('to는 날짜 또는 null');
        if (!https(h?.source)) hb('source는 https 주소');
      });
      // 마지막 변경의 새 예정일이 지금 예정일과 다르면 한쪽을 고치지 않은 것이다
      const last = p.history[p.history.length - 1];
      if (last && p.stage !== '개통·준공' && last.to !== (p.dates?.due ?? null)) bad(`dates.due와 마지막 history의 to가 다릅니다 (${p.dates?.due} / ${last.to})`);
    }
    const rids = new Set();
    if (!Array.isArray(p.reviews)) bad('reviews는 배열');
    else p.reviews.forEach((r, j) => {
      const rb = (msg) => bad(`reviews[${j}]: ${msg}`);
      if (!/^[a-z0-9-]+$/.test(r?.id || '')) rb('id는 영문 소문자·숫자·하이픈');
      else if (rids.has(r.id)) rb('id 중복');
      rids.add(r?.id);
      if (!day(r?.by)) rb('by는 YYYY-MM-DD');
      if (!text(r?.what)) rb('what 필요');
      if (r?.done != null && !day(r.done)) rb('done은 YYYY-MM-DD 또는 null');
    });
  });
  if (errors.length) throw new Error(`developments.json 형식 오류\n  ${errors.join('\n  ')}`);
  return data;
}

// 화면에 보낼 자료: 역 이름을 좌표로 바꾸고, 늦어진 횟수와 예정일의 마지막 날을 붙인다. 확인 예정(reviews)은 뺀다
function publish(data, stations) {
  const at = new Map(stations.map(([name, lat, lon]) => [name, { name: name.endsWith('역') ? name : `${name}역`, lat, lon }]));
  return {
    v: 1, updated: data.updated,
    items: data.items.map(({ reviews, ...p }) => ({ ...p, points: p.points.map((x) => (typeof x === 'string' ? at.get(x) : x)), delays: delays(p), dueEnd: endOf(p.dates.due) })),
  };
}

module.exports = { KINDS, STAGES, endOf, delays, validate, publish, appliesTo };
