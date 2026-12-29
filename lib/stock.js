// 지역별 기존 아파트 세대수 (data/housing-stock.json, 로드맵 26번). 입주 예정 물량을 기존 세대수와 견줄 때 쓴다
// 한국부동산원 '공동주택 단지 식별정보_기본정보' CSV(해마다 갱신, 이용허락범위 제한 없음)를 scripts/stock.js가 지역별로 더해 만든다. 손으로 고치지 않는다
const { parseCsv, regionPrefix } = require('./supply');

const DATE = /^\d{4}-\d{2}-\d{2}$/;
// 이 파일은 시 이름에서 '시'를 빼고 구를 붙여 쓴다 ('경기도 성남분당구')
const prefixes = (region) => {
  const p = regionPrefix(region);
  const [sido, city, gu] = p.split(' ');
  return gu ? [p, `${sido} ${city.replace(/시$/, '')}${gu}`] : [p];
};

// 화성시는 2026년에 구가 생겼지만 파일은 구 없이 적는다. 읍·면·동으로 나눈다 (국토부 실거래의 지역 코드와 맞춰 확인, 2026-12-29)
// 능동만 두 구에 걸쳐 있어 병점구 쪽 지번을 적는다
const HWASEONG = {
  41597: ['송동', '반송동', '청계동', '영천동', '목동', '산척동', '장지동', '석우동', '여울동', '신동', '오산동', '능동'],
  41595: ['병점동', '반월동', '기산동', '진안동', '반정동', '안녕동', '송산동'],
  41593: ['봉담읍', '정남면', '비봉면', '매송면', '기안동'],
  41591: ['남양읍', '향남읍', '우정읍', '팔탄면', '장안면', '송산면', '마도면', '서신면', '양감면', '새솔동'],
};
const NEUNG_BYEONGJEOM = ['1039', '1041', '1282', '1283', '1287'];
function hwaseong(address) {
  const [, , dong, jibun] = address.split(' ');
  if (dong === '능동' && NEUNG_BYEONGJEOM.includes(jibun)) return '41595';
  return Object.keys(HWASEONG).find((c) => HWASEONG[c].includes(dong)) || null;
}

// CSV → { 지역 코드: 아파트 세대수 }. 어느 지역에도 붙지 않는 화성시 주소가 있거나 세대수가 0인 지역이 나오면 멈춘다
function aggregate(csv, regions) {
  const rows = parseCsv(csv);
  const head = rows.shift().map((h) => h.trim());
  const col = Object.fromEntries(['주소', '단지종류', '세대수'].map((k) => [k, head.indexOf(k)]));
  if (Object.values(col).includes(-1)) throw new Error(`머리글에 주소·단지종류·세대수가 필요합니다 (받은 것: ${head.join(',')})`);
  const table = regions.flatMap((r) => prefixes(r).map((p) => [`${p} `, r.code]));
  const out = Object.fromEntries(regions.map((r) => [r.code, 0]));
  const errors = [];
  for (const r of rows) {
    if (r[col.단지종류].trim() !== '1') continue; // 1: 아파트 (2 연립, 3 다세대)
    const address = r[col.주소].trim().replace(/\s+/g, ' ');
    if (!/^(서울특별시|경기도) /.test(address)) continue;
    const isHwaseong = /^경기도 화성시 [^ ]+[읍면동]( |$)/.test(address);
    const code = isHwaseong ? hwaseong(address) : table.find(([p]) => address.startsWith(p))?.[1];
    if (!code) { if (isHwaseong || address.startsWith('서울')) errors.push(`지역을 알 수 없는 주소: ${address}`); continue; }
    const units = Number(r[col.세대수]);
    if (!Number.isInteger(units) || units < 0 || !r[col.세대수].trim()) { errors.push(`세대수 '${r[col.세대수]}': ${address}`); continue; }
    out[code] += units;
  }
  for (const r of regions) if (!out[r.code]) errors.push(`세대수가 0인 지역: ${r.name}`);
  if (errors.length) throw new Error(`기존 세대수 집계 오류 (${errors.length}건)\n  ${errors.slice(0, 20).join('\n  ')}`);
  return out;
}

function validate(data, regions) {
  if (!data || !DATE.test(data.asOf || '') || !DATE.test(data.updated || '') || !/^https:\/\/\S+$/.test(data.source || '')) throw new Error('housing-stock.json: asOf·updated(YYYY-MM-DD)와 source가 필요합니다');
  const bad = regions.filter((r) => !(Number.isInteger(data.regions?.[r.code]) && data.regions[r.code] > 0)).map((r) => r.name);
  if (bad.length) throw new Error(`housing-stock.json: 세대수가 없는 지역 ${bad.join(', ')} (scripts/stock.js로 다시 만드세요)`);
  return data;
}

module.exports = { aggregate, validate };
