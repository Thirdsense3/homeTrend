// 공시가격과 보유세 (로드맵 32번). 금액 단위는 모두 만원
// 1세대 1주택 실거주자가 2026년 6월 1일에 갖고 있었다면 낸 재산세와 종합부동산세를 2026년 공시가격으로 계산한다.
// 2027년분은 공시가격(4-30 공시 예정)과 공정시장가액비율(시행령)이 정해지지 않아 계산하지 않는다.
// 한 사람 이름으로 가진 경우다. 부부 공동명의는 각각 9억 원을 공제받는 등 종부세가 다르다.
// 결과는 참고값이다. 지역자원시설세(건물 시가표준액이 있어야 함)와 고령자·장기보유 세액공제는 넣지 않는다.
// 2023년까지 재산세가 나온 집에 2028년까지 남아 있는 종전 세부담 상한(지방세법 부칙 법률 제19230호 제15조)도 넣지 않는다.
// 지난해에 실제로 매긴 세액이 기준이라 재작년 공시가격까지 이어 계산해야 한다. 그래서 실제 세금은 이보다 적을 수 있다.
// Node(테스트·빌드)와 브라우저 양쪽에서 쓴다 → analyze.js처럼 IIFE로 감쌈
(function (root) {
  // 누진세율 표: [과세표준 상한, 세율]
  const RULES = {
    year: 2026,
    asOf: '2027-01-02', // 아래 값을 국가법령정보센터 원문으로 마지막 확인한 날
    property: {
      // 1세대 1주택 공정시장가액비율: [공시가격 상한(이하), 비율] (지방세법 시행령 제109조제1항제2호, 2026년 납세의무분)
      ratio: [[30000, 0.43], [60000, 0.44], [Infinity, 0.45]],
      capRate: 0.05, // 과세표준상한율 (지방세법 제110조제3항, 시행령 제109조의2)
      standard: [[6000, 0.001], [15000, 0.0015], [30000, 0.0025], [Infinity, 0.004]], // 지방세법 제111조제1항제3호
      special: [[6000, 0.0005], [15000, 0.001], [30000, 0.002], [Infinity, 0.0035]], // 제111조의2, 1세대 1주택
      specialMax: 90000, // 특례세율을 쓰는 공시가격 상한(이하)
      urban: 0.0014, // 도시지역분 (제112조)
      education: 0.2, // 지방교육세: 도시지역분을 뺀 재산세의 20% (제151조제1항제6호)
    },
    // 종합부동산세법 제8~10조 (법률 제21224호, 2026-01-01 시행), 시행령 제2조의4. 2주택 이하 세율
    comprehensive: {
      deduction: 120000, ratio: 0.6, burdenCap: 1.5,
      rates: [[30000, 0.005], [60000, 0.007], [120000, 0.01], [250000, 0.013], [500000, 0.015], [940000, 0.02], [Infinity, 0.027]],
      rural: 0.2, // 농어촌특별세 (농어촌특별세법 제5조제1항제8호)
    },
    sources: {
      property: 'https://www.law.go.kr/법령/지방세법시행령/제109조',
      comprehensive: 'https://www.law.go.kr/법령/종합부동산세법/(20260101,21224,20251223)',
    },
  };

  function progressive(base, table) {
    let tax = 0, from = 0;
    for (const [to, rate] of table) {
      if (base <= from) break;
      tax += (Math.min(base, to) - from) * rate;
      from = to;
    }
    return tax;
  }

  // 종부세 본세. 재산세로 이미 낸 몫(시행령 제4조의3)을 뺀다. 1주택이고 공시가격 12억 초과면 재산세가 표준세율 최고 구간이라
  // '재산세 × (겹치는 과세표준의 표준세율 세액 ÷ 표준세율 재산세)'가 겹치는 과세표준 × 최고 세율과 같다
  function comprehensive(official, propertyTax) {
    const C = RULES.comprehensive, P = RULES.property;
    const base = Math.max(0, official - C.deduction) * C.ratio;
    if (!base) return 0;
    const overlap = base * P.ratio[P.ratio.length - 1][1] * P.standard[P.standard.length - 1][1];
    return Math.max(0, progressive(base, C.rates) - Math.min(overlap, propertyTax));
  }

  const ratioOf = (official) => RULES.property.ratio.find(([max]) => official <= max)[1];
  const ownRate = (official, base) => progressive(base, official <= RULES.property.specialMax ? RULES.property.special : RULES.property.standard);

  // official: 올해 공시가격, prev: 지난해 공시가격 (모르면 0 → 상한을 적용하지 않는다)
  function tax(official, prev = 0) {
    if (!(official > 0)) return null;
    const P = RULES.property, C = RULES.comprehensive;
    const ratio = ratioOf(official);
    const full = official * ratio;
    const base = prev > 0 ? Math.min(full, prev * ratio + full * P.capRate) : full;
    const property = ownRate(official, base);
    const urban = base * P.urban, education = property * P.education;
    let comp = comprehensive(official, property);
    // 세부담 상한: 재산세(도시지역분 제외)와 종부세의 합이 지난해 상당액의 150%를 넘으면 넘는 만큼 종부세에서 뺀다.
    // 지난해 상당액은 지난해 법으로 계산한다. 2025년의 1주택 비율·세율·공제는 2026년과 같다
    let burdenCapped = false;
    if (comp > 0 && prev > 0) {
      const last = ownRate(prev, prev * ratioOf(prev));
      const over = property + comp - (last + comprehensive(prev, last)) * C.burdenCap;
      if (over > 0) { comp = Math.max(0, comp - over); burdenCapped = true; }
    }
    const rural = comp * C.rural;
    return { property, urban, education, comprehensive: comp, rural, total: property + urban + education + comp + rural, baseCapped: base < full, burdenCapped };
  }

  // 자료 한 줄: [전용면적×100, 최저, 중간, 최고, 호수, 지난해 중간(모르면 0)]
  // 실거래와 공시가격의 면적은 반올림 때문에 0.01㎡쯤 다를 때가 있다 → 0.02㎡ 안에서 가장 가까운 것
  function find(places, dong, jibun, area) {
    const k = `${dong}|${jibun}`, want = Math.round(Number(area) * 100);
    const rows = places && jibun && Object.hasOwn(places, k) ? places[k] : [];
    const gap = (r) => Math.abs(r[0] - want);
    const [near, next] = rows.filter((r) => gap(r) <= 2).sort((a, b) => gap(a) - gap(b));
    if (next && gap(next) === gap(near) && next[2] !== near[2]) return null; // 어느 쪽인지 알 수 없으면 붙이지 않는다
    return near ? { min: near[1], mid: near[2], max: near[3], n: near[4], prev: near[5] } : null;
  }

  function validate(data, regions) {
    const errors = [];
    if (data?.v !== 1 || data.year !== RULES.year || !/^\d{4}-\d{2}-\d{2}$/.test(data.updated || '') || !/^https:\/\/\S+$/.test(data.source || '')) throw new Error(`official-prices.json: v, year(${RULES.year}), updated, source가 필요합니다. 연도가 바뀌면 lib/holding.js의 RULES도 함께 고칩니다`);
    for (const r of regions) {
      const places = data.regions?.[r.code];
      if (!places || !Object.keys(places).length) { errors.push(`${r.name}: 자료 없음`); continue; }
      for (const [k, rows] of Object.entries(places)) {
        const ok = /^[^|]+\|[^|]+$/.test(k) && Array.isArray(rows) && rows.length && rows.every((x) => x.length === 6 && x.every(Number.isInteger) && x[0] > 0 && x[1] > 0 && x[1] <= x[2] && x[2] <= x[3] && x[4] > 0 && x[5] >= 0);
        if (!ok) errors.push(`${r.name} ${k}: 형식 오류`);
      }
    }
    if (errors.length) throw new Error(`official-prices.json 형식 오류 (${errors.length}건)\n  ${errors.slice(0, 20).join('\n  ')}`);
    return data;
  }
  // 그 지역 거래가격에 견준 공시가격의 중간 비율. 집값만 알고 단지를 모를 때 공시가격을 어림한다.
  // 직거래와 일괄 거래는 빼고, 이어지는 거래가 적으면 어림하지 않는다(null). 거래마다 세므로 많이 거래된 단지가 더 반영된다
  const SHARE_MIN = 30;
  function share(places, trades, from) {
    const xs = [];
    for (const t of trades) {
      if (t.date < from || t.kind === '직거래' || t.bulk || !(t.price > 0)) continue;
      const x = find(places, t.dong, t.jibun, t.area);
      if (x) xs.push(x.mid / t.price);
    }
    if (xs.length < SHARE_MIN) return null;
    xs.sort((a, b) => a - b);
    const m = xs.length >> 1;
    return { v: Math.round((xs.length % 2 ? xs[m] : (xs[m - 1] + xs[m]) / 2) * 1000) / 1000, n: xs.length };
  }
  // 집을 산 사람의 한 달 몫 보유세 (로드맵 36번). official: 아는 공시가격(없으면 null), share: 위의 지역 비율
  // est는 공시가격을 지역 비율로 어림했는지. 공시가격도 비율도 없으면 null
  function monthly({ price, official = null, prev = 0, share: s = null }) {
    const est = official == null;
    const mid = est ? (s ? Math.round(price * s.v) : 0) : official;
    const t = tax(mid, est ? 0 : prev);
    return t && { tax: t, month: t.total / 12, official: mid, est };
  }

  // 단지 화면을 열 때 그 지역 것만 받는다
  const publish = (data, code, ratio = null) => ({ year: data.year, updated: data.updated, source: data.source, share: ratio, places: data.regions[code] || {} });

  const api = { RULES, tax, monthly, share, find, validate, publish };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Holding = api;
})(typeof window !== 'undefined' ? window : globalThis);
