// 내 돈으로 살 수 있는 단지 찾기 (로드맵 24번): 지역·단지·면적대별 최근 매매 요약과 가격 이하 거래 찾기
// - 빌드(Node): summarize → data/finder.json. 공개 실거래만 들어가고 개인 재무 정보는 없다
// - 전세 찾기(로드맵 30번)는 newJeonse로 고른 신규 전세를 같은 형식으로 요약해 data/finder-jeonse.json에 둔다. 가격 자리에 보증금이 들어간다
// - 브라우저: search. 가능가는 화면이 lib/loan.js로 구해 넘긴다
// Node(빌드·테스트)와 브라우저 양쪽에서 쓴다 → analyze.js처럼 IIFE로 감쌈
(function (root) {
  const A = typeof module !== 'undefined' && module.exports ? require('./analyze') : root.Analyze;
  const VERSION = 1;
  const MONTHS = 6; // 완성된 달 수. 여기에 이번 달(신고 진행 중)을 더한다

  // 면적대 (전용 ㎡, 이하). 84㎡대의 끝을 85로 맞춰 농어촌특별세(85㎡ 초과) 경계와 면적대 경계가 같다
  const BANDS = [
    { id: 's', max: 50 },
    { id: '59', rep: 59, max: 66 },
    { id: '74', rep: 74, max: 80 },
    { id: '84', rep: 84, max: 85 },
    { id: 'l', max: Infinity },
  ];
  const bandOf = (area) => BANDS.find((b) => area <= b.max).id;
  const isOver85 = (band) => band === 'l';

  const DAY = 86400000;
  const dayNo = (date, from) => Math.round((Date.parse(date) - Date.parse(from)) / DAY);
  const dayDate = (n, from) => new Date(Date.parse(from) + n * DAY).toISOString().slice(0, 10);
  const median = (xs) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

  // 요약 기간의 시작일: 완성된 달(yms, YYYYMM) 가운데 마지막 MONTHS개월의 첫날
  const fromDate = (yms) => { const ym = yms.slice(-MONTHS)[0]; return `${ym.slice(0, 4)}-${ym.slice(4)}-01`; };

  // 가장 많이 나온 면적. 같으면 작은 쪽
  function mostArea(keys) {
    const n = new Map();
    for (const k of keys) n.set(k, (n.get(k) || 0) + 1);
    return [...n].sort((x, y) => y[1] - x[1] || Number(x[0]) - Number(y[0]))[0][0];
  }

  // 한 지역의 요약. 어떤 가격으로도 '이하 거래 수'를 정확히 셀 수 있게 사분위 대신 거래별 (계약일, 가격)을 둔다
  //   [[동, 단지명, 준공연도, 지번, [[면적대, 가장 많이 거래된 면적(A.areaKey), [시작일부터 며칠, 가격(만원), …], 면적들?, 거래별 면적 번호?], …]], …]
  //   면적들·번호는 한 면적대에 면적이 둘 이상일 때만 붙인다 (상한 이하 거래에서 가장 많은 면적을 고를 때 쓴다)
  // 직거래(가족 간 저가 거래 등)와 일괄 거래는 뺀다(유형이 비어 있는 거래는 다른 화면처럼 둔다). 시세보다 싼 거래가 '살 수 있다'로 보이지 않게
  function summarize(trades, from) {
    const apts = new Map();
    for (const t of trades) {
      if (t.date < from || t.kind === '직거래') continue;
      const key = A.aptKey(t);
      if (!apts.has(key)) apts.set(key, { info: t, bands: new Map() });
      const a = apts.get(key);
      if (t.date > a.info.date || (!a.info.jibun && t.jibun)) a.info = { ...t, jibun: t.jibun || a.info.jibun };
      const band = bandOf(t.area);
      if (!a.bands.has(band)) a.bands.set(band, []);
      a.bands.get(band).push(t);
    }
    return [...apts.values()].map(({ info, bands }) => [
      info.dong, info.apt, info.built || 0, info.jibun || '',
      BANDS.filter((b) => bands.has(b.id)).map((b) => {
        const rows = bands.get(b.id).sort((x, y) => x.date.localeCompare(y.date) || x.price - y.price);
        const keys = rows.map((r) => A.areaKey(r.area)), areas = [...new Set(keys)];
        const flat = rows.flatMap((r) => [dayNo(r.date, from), r.price]);
        return [b.id, mostArea(keys), flat, ...(areas.length > 1 ? [areas, keys.map((k) => areas.indexOf(k))] : [])];
      }),
    ]);
  }

  // 전월세 거래 → summarize에 넣을 신규 전세 (from부터). 갱신 계약은 이미 살던 사람의 보증금이라 새로 들어갈 수 있는 금액으로 보지 않고,
  // 구분이 없는 계약도 갱신일 수 있어 뺀다. 같은 날 몰린 일괄 계약(공공임대 등)은 지역 전세 지표처럼 뺀다.
  // 같은 단지·면적대의 신규 전세가 LOW_MIN건 이상인데 ㎡당 보증금이 중간값의 절반도 안 되는 계약(공공임대·가족 간 계약으로 보임)도 뺀다
  const LOW_MIN = 5;
  function newJeonse(rents, from) {
    const rows = A.markBulk(rents.filter((r) => r.date >= from && A.isJeonse(r)), () => true).filter((r) => !r.bulk && A.leaseOf(r) === 'fresh');
    const groups = new Map(), key = (r) => `${A.aptKey(r)}|${bandOf(r.area)}`, per = (r) => r.deposit / r.area;
    for (const r of rows) { if (!groups.has(key(r))) groups.set(key(r), []); groups.get(key(r)).push(per(r)); }
    const floor = new Map([...groups].map(([k, v]) => [k, v.length >= LOW_MIN ? median(v) / 2 : 0]));
    return rows.filter((r) => per(r) >= floor.get(key(r))).map((r) => ({ ...r, price: r.deposit }));
  }

  // 여러 달치 요약 파일. months: 실제로 담은 완성월 수, missing: 이 기간의 매매를 다 받지 못한 지역
  const file = (regions, { from, partial, months = MONTHS, missing = [] }) => ({ v: VERSION, months, from, partial, missing, regions });

  // 가격 이하로 체결된 거래가 있었던 지역과 단지
  //   band: 면적대 id 또는 'all', codes: 지역 코드 목록, limit(code, over85): 그 지역·면적의 가격 상한(만원)
  //   all: true면 상한 이하 거래가 없는 단지도 items에 넣고(lastUnder·midUnder는 null) 전체 거래의 중간값 mid를 붙인다
  // 결과는 지역마다 { code, total, under, apts, aptsUnder, min, max, last, lastUnder, items }. last는 전체, lastUnder는 상한 이하의 마지막 거래. items는 상한 이하 거래가 있는 단지·면적대만
  function search(data, { band, codes, limit, all = false }) {
    return codes.map((code) => {
      const r = { code, total: 0, under: 0, apts: 0, aptsUnder: 0, min: null, max: null, last: null, lastUnder: null, items: [] };
      for (const [dong, apt, built, jibun, bands] of data.regions[code] || []) {
        let any = false, hit = false;
        for (const [id, area, flat, areas, nos] of bands) {
          if (band !== 'all' && id !== band) continue;
          any = true;
          const top = limit(code, isOver85(id));
          const it = { key: `${dong}|${apt}`, dong, apt, built, jibun, band: id, area, total: flat.length / 2, under: 0, min: Infinity, max: 0 };
          const under = [];
          for (let i = 0; i < flat.length; i += 2) {
            const price = flat[i + 1];
            it.min = Math.min(it.min, price);
            it.max = Math.max(it.max, price);
            if (price <= top) under.push([flat[i], price, areas ? areas[nos[i / 2]] : area]);
          }
          it.last = dayDate(flat[flat.length - 2], data.from);
          it.under = under.length;
          if (all) it.mid = Math.round(median(flat.filter((_, i) => i % 2)));
          r.total += it.total;
          r.under += it.under;
          r.min = r.min == null ? it.min : Math.min(r.min, it.min);
          r.max = Math.max(r.max || 0, it.max);
          if (!r.last || it.last > r.last) r.last = it.last;
          if (!under.length) {
            if (all) r.items.push({ ...it, lastUnder: null, midUnder: null });
            continue;
          }
          hit = true;
          const [d, price] = under[under.length - 1];
          it.lastUnder = { date: dayDate(d, data.from), price };
          if (!r.lastUnder || it.lastUnder.date > r.lastUnder.date) r.lastUnder = it.lastUnder;
          it.areaUnder = mostArea(under.map((x) => x[2])); // 상한 이하 거래에서 가장 많은 면적. area는 상한을 넘은 거래까지 본 것이다
          it.midAreaUnder = Math.round(median(under.filter((x) => x[2] === it.areaUnder).map((x) => x[1]))); // 그 면적 거래의 중간값
          it.midUnder = Math.round(median(under.map((x) => x[1]))); // 필요 현금 여유를 계산할 가격
          r.items.push(it);
        }
        if (any) r.apts++;
        if (hit) r.aptsUnder++;
      }
      return r;
    });
  }

  // 한 지역에서 date(YYYY-MM-DD) 뒤에 계약한 거래의 중간값과 건수: Map('동|단지명|면적대' → { mid, n })
  // 파일의 기간(data.from부터) 안의 거래만 본다. 점수 기록을 나중 가격과 견줄 때 쓴다
  function since(data, code, date) {
    const out = new Map();
    for (const [dong, apt, , , bands] of data.regions[code] || []) {
      for (const [band, , flat] of bands) {
        const prices = [];
        for (let i = 0; i < flat.length; i += 2) if (dayDate(flat[i], data.from) > date) prices.push(flat[i + 1]);
        if (prices.length) out.set(`${dong}|${apt}|${band}`, { mid: Math.round(median(prices)), n: prices.length });
      }
    }
    return out;
  }

  const api = { VERSION, MONTHS, BANDS, bandOf, isOver85, fromDate, newJeonse, summarize, file, search, since };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Finder = api;
})(typeof window !== 'undefined' ? window : globalThis);
