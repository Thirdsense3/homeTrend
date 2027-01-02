// 단지별 관리비(일부 항목)와 주차 (로드맵 36번, 자료는 scripts/apt_fees.py → data/apt-fees.json)
// 서울시 파일에는 청소비·경비비·승강기비·수선비·위탁관리수수료·장기수선충당금이 없다. 그래서 관리비 전체가 아니고,
// 모든 단지에서 실제 고지서보다 적다. '한 달 부담'에 더하지 않는다.
// Node(테스트·빌드)와 브라우저 양쪽에서 쓴다 → analyze.js처럼 IIFE로 감쌈
(function (root) {
  const HEAT = { 1: '개별난방', 2: '지역난방', 3: '중앙난방' };
  const USE = [[1, '전기'], [2, '수도'], [4, '난방'], [8, '온수'], [16, '가스']];

  // 자료 한 줄: [세대수, 주차대수(모르면 0), 난방(모르면 0), 요금 항목 비트, 요금, 운영비, 6~8월 요금, 12~2월 요금]. 금액은 전용 1㎡에 한 달 몇 원(없으면 0)
  // names: 이 단지로 묶인 원본 명칭. 명칭마다 다른 자료가 붙어 있으면 어느 것인지 알 수 없어 붙이지 않는다
  function find(apts, dong, names) {
    const rows = names.map((n) => `${dong}|${n}`).filter((k) => apts && Object.hasOwn(apts, k)).map((k) => apts[k]);
    if (!rows.length || rows.some((r) => String(r) !== String(rows[0]))) return null;
    const [homes, cars, heat, bits, use, run, summer, winter] = rows[0];
    return {
      homes, cars, perHome: cars ? cars / homes : null,
      heat: HEAT[heat] || null, heatId: heat,
      fee: use ? { use, run, total: use + run, summer, winter, items: USE.filter(([b]) => bits & b).map(([, n]) => n) } : null,
    };
  }

  // 전용 1㎡에 몇 원 → 그 면적의 한 달 금액(만원)
  const month = (won, area) => (won * Number(area)) / 10000;

  // 지역·중앙난방인데 난방비가 자료에 없는 단지가 있다. 그대로 견주면 싸 보인다
  const noHeat = (x) => x.heatId > 1 && !x.fee.items.includes('난방');
  // 견줄 중간값: 전기와 수도(지역·중앙난방은 난방도)가 모두 든 단지끼리, 난방 방식이 같을 때만
  const typical = (data, x) => (x?.fee && ['전기', '수도'].every((n) => x.fee.items.includes(n)) && !noHeat(x) ? data.typical[x.heatId]?.[0] ?? null : null);

  const ROW = (x) => Array.isArray(x) && x.length === 8 && x.every((v) => Number.isInteger(v) && v >= 0) && x[0] > 0 && x[2] <= 3 && x[3] < 32
    && (x[1] > 0 || x[4] > 0) // 둘 다 없으면 줄을 만들지 않는다
    && (x[4] > 0 ? x[3] > 0 && x[5] > 0 && x[6] > 0 && x[7] > 0 : x[3] + x[5] + x[6] + x[7] === 0);
  // 자료가 있어야 하는 곳은 서울뿐이다. 경기 자료를 더하면 여기를 고친다
  const covers = (code) => code.startsWith('11');

  function validate(data, regions) {
    const ym = /^\d{4}-(0[1-9]|1[0-2])$/, at = (s) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5));
    if (data?.v !== 1 || !ym.test(data.from || '') || !ym.test(data.to || '') || at(data.to) - at(data.from) !== 11 || !/^\d{4}-\d{2}-\d{2}$/.test(data.updated || '')
      || ![data.source?.fees, data.source?.apts].every((s) => /^https:\/\/\S+$/.test(s || '')) || !data.typical || !Object.entries(data.typical).every(([h, x]) => HEAT[h] && x.length === 2 && x.every((v) => v > 0))) throw new Error('apt-fees.json: v, from~to(12개월), updated, source, typical이 필요합니다');
    const errors = [];
    for (const r of regions.filter((x) => covers(x.code))) {
      const apts = data.regions?.[r.code];
      if (!apts || !Object.keys(apts).length) { errors.push(`${r.name}: 자료 없음`); continue; }
      for (const [k, x] of Object.entries(apts)) if (!/^[^|]+\|.+$/.test(k) || !ROW(x)) errors.push(`${r.name} ${k}: 형식 오류`);
    }
    if (errors.length) throw new Error(`apt-fees.json 형식 오류 (${errors.length}건)\n  ${errors.slice(0, 20).join('\n  ')}`);
    return data;
  }

  // 단지 화면과 후보 비교를 열 때 그 지역 것만 받는다. 자료가 없는 지역은 apts가 null
  const publish = ({ from, to, updated, source, typical: mid, regions }, code) => ({ from, to, updated, source, typical: mid, apts: regions[code] || null });

  const api = { find, month, noHeat, typical, validate, publish };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Fees = api;
})(typeof window !== 'undefined' ? window : globalThis);
