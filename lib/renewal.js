// 서울 재개발·재건축 자료 (data/renewal.json, 로드맵 25번). scripts/coords/renewal.py가 서울시 분기 파일로 만든다. 손으로 고치지 않는다
//
// 항목: { id, code 지역 코드, name 구역명, type 사업유형, public 공공 여부, stage 추진단계, on 그 단계에 처음 이른 날,
//         homes 기존 가구수, planned 건립 세대수 (모르면 null), dong·jibun 대표 지번, at [위도, 경도] 또는 null }
const { endOf } = require('./developments');
const STAGES = ['구역지정', '추진위', '조합설립', '건축심의', '사업시행', '관리처분', '착공'];

function validate(data, regions) {
  const errors = [];
  const codes = new Set(regions.filter((r) => r.group === '서울').map((r) => r.code));
  if (!data || !/^\d{4}-(03|06|09|12)$/.test(data.asOf || '') || !/^https:\/\/\S+$/.test(data.source || '') || !Array.isArray(data.items) || !data.items.length) throw new Error('renewal.json: asOf(분기 끝 달), source, items가 필요합니다');
  const ids = new Set(), last = endOf(data.asOf);
  const count = (n) => n === null || (Number.isInteger(n) && n > 0);
  data.items.forEach((p, i) => {
    const bad = (msg) => errors.push(`items[${i}] (${p?.id} ${p?.name}): ${msg}`);
    if (typeof p?.id !== 'string' || !p.id || ids.has(p.id)) bad('id가 없거나 중복');
    ids.add(p?.id);
    if (!codes.has(p.code)) bad(`알 수 없는 지역: ${p.code}`);
    if (typeof p.name !== 'string' || !p.name || typeof p.type !== 'string' || !/재개발|재건축/.test(p.type)) bad('name과 type(재개발·재건축) 필요');
    if (!STAGES.includes(p.stage)) bad(`알 수 없는 단계: ${p.stage}`);
    if (p.on !== null && !(/^\d{4}-\d{2}-\d{2}$/.test(p.on || '') && endOf(p.on) === p.on && p.on <= last)) bad(`on은 있는 날짜(YYYY-MM-DD, ${last}까지) 또는 null`);
    if (!count(p.homes) || !count(p.planned)) bad('homes·planned는 1 이상 정수 또는 null');
    if (!p.dong !== !p.jibun) bad('dong과 jibun은 함께 적습니다');
    if (p.at !== null && !(p.at?.[0] > 37.4 && p.at[0] < 37.72 && p.at[1] > 126.75 && p.at[1] < 127.2)) bad('at은 서울 범위의 [위도, 경도] 또는 null');
  });
  if (errors.length) throw new Error(`renewal.json 형식 오류\n  ${errors.slice(0, 20).join('\n  ')}`);
  return data;
}

module.exports = { STAGES, validate };
