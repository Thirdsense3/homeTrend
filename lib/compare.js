// 후보 비교 (로드맵 27번): 후보 목록·주소 형식과 고른 면적의 최근 가격·전세 요약
// 주소에는 단지와 면적만 넣는다. 재무 숫자와 메모는 넣지 않는다
// Node(테스트)와 브라우저 양쪽에서 쓴다 → analyze.js처럼 IIFE로 감쌈
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const A = node ? require('./analyze') : root.Analyze;
  const F = node ? require('./finder') : root.Finder;
  const MAX = 4;
  const FEW = 3; // 이보다 적은 거래로 구한 값은 '거래 적음'으로 표시한다

  const isBand = (b) => F.BANDS.some((x) => x.id === b);
  const isArea = (a) => typeof a === 'string' && /^\d{1,4}(\.\d{1,2})?$/.test(a) && Number(a) > 0;
  const idOf = (x) => `${x.code}:${x.key}`;

  // 저장된 값이나 주소 → 알려진 형식만. 같은 단지는 하나만, 최대 MAX곳
  function normalize(raw) {
    const seen = new Set(), items = [];
    for (const x of Array.isArray(raw?.items) ? raw.items : []) {
      if (!x || !/^\d{5}$/.test(x.code) || typeof x.key !== 'string' || !/^[^|]+\|.+$/.test(x.key) || x.key.length > 120) continue;
      if (seen.has(idOf(x)) || items.length >= MAX) continue;
      seen.add(idOf(x));
      items.push({ code: String(x.code), key: x.key, area: isArea(x.area) ? x.area : null });
    }
    return { band: isBand(raw?.band) ? raw.band : '84', items };
  }
  // #/compare/<면적대>/<지역>:<면적 또는 빈칸>:<단지 키>/… (parts: '#/compare/' 뒤를 '/'로 나눠 디코딩한 것)
  function parse(parts) {
    const items = parts.slice(1).map((p) => { const [code, area, ...key] = p.split(':'); return { code, area, key: key.join(':') }; });
    const v = normalize({ band: parts[0], items });
    return v.items.length ? v : null;
  }
  const href = ({ band, items }) => `#/compare/${[band, ...items.map((x) => `${x.code}:${x.area || ''}:${x.key}`)].map(encodeURIComponent).join('/')}`;
  const sameItems = (a, b) => a.length === b.length && a.every((x) => b.some((y) => idOf(x) === idOf(y)));

  const median = (xs) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const byDate = (a, b) => a.date.localeCompare(b.date);

  // 한 단지·면적대의 요약. trades·rents: 이번 달까지의 거래(일괄 거래 표시가 붙은 것), from: 최근 기간의 첫날(finder.json과 같다)
  // 단지 찾기·내 점수처럼 직거래와 일괄 거래, 공공임대로 보이는 전세는 뺀다. want: 보고 싶은 면적. 그 면적대에 거래가 없으면 가장 많이 거래된 면적
  function summarize({ trades, rents, from, band, want }) {
    const inBand = (t) => F.bandOf(t.area) === band && !t.bulk && !t.pub; // pub: 공공임대로 보이는 전세. 다른 화면의 전세 시세처럼 뺀다
    const sales = trades.filter((t) => inBand(t) && t.kind !== '직거래').sort(byDate);
    const jeonse = rents.filter((t) => inBand(t) && A.isJeonse(t)).sort(byDate);
    const count = new Map();
    const add = (t, w) => { const k = A.areaKey(t.area); count.set(k, (count.get(k) || 0) + w); };
    // 최근 매매가 많은 면적 → 오래된 매매 → 전세 순으로 대표 면적을 고른다
    sales.forEach((t) => add(t, t.date >= from ? 1e6 : 1e3));
    jeonse.forEach((t) => add(t, 1));
    const areas = [...count].sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0])).map(([a]) => a);
    if (!areas.length) return { areas, area: null, sale: null, last: null, jeonse: null, ratio: null };
    const area = areas.includes(want) ? want : areas[0];
    const mine = (t) => A.areaKey(t.area) === area;
    const all = sales.filter(mine), recent = all.filter((t) => t.date >= from);
    const used = recent.length ? recent : all.slice(-3);
    const prices = used.map((t) => t.price);
    const sale = used.length ? { mid: Math.round(median(prices)), n: used.length, min: Math.min(...prices), max: Math.max(...prices), old: !recent.length, since: used[0].date } : null;
    const rent = jeonse.filter((t) => mine(t) && t.date >= from);
    const jr = rent.length ? { mid: Math.round(median(rent.map((t) => t.deposit))), n: rent.length } : null;
    return {
      areas, area, sale, last: all[all.length - 1] || null, jeonse: jr,
      ratio: sale && !sale.old && jr ? jr.mid / sale.mid : null, // 같은 기간의 매매와 전세가 모두 있을 때만
    };
  }

  const api = { MAX, FEW, idOf, normalize, parse, href, sameItems, summarize };
  if (node) module.exports = api;
  else root.Compare = api;
})(typeof window !== 'undefined' ? window : globalThis);
