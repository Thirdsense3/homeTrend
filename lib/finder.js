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
  //   전세에서 공공임대로 보이는 계약(markPublic의 pub)이 있으면 그 순서 번호들을 맨 뒤에 붙인다. 이때 면적이 하나면 면적들·번호 자리는 0이다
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
        const pub = rows.flatMap((r, i) => (r.pub ? [i] : []));
        return [b.id, mostArea(keys), flat, ...(areas.length > 1 ? [areas, keys.map((k) => areas.indexOf(k))] : pub.length ? [0, 0] : []), ...(pub.length ? [pub] : [])];
      }),
    ]);
  }

  // 전월세 거래 → summarize에 넣을 신규 전세 (from부터). 갱신 계약은 이미 살던 사람의 보증금이라 새로 들어갈 수 있는 금액으로 보지 않고,
  // 구분이 없는 계약도 갱신일 수 있어 뺀다. 같은 날 몰린 일괄 계약(공공임대 등)은 지역 전세 지표처럼 뺀다.
  // 같은 단지·면적대의 신규 전세가 LOW_MIN건 이상인데 ㎡당 보증금이 중간값의 절반도 안 되는 계약(공공임대·가족 간 계약으로 보임)도 뺀다
  // 공공임대로 보이는 계약(rents에 markPublic이 붙인 pub)은 빼지 않는다. 화면이 처음에는 가리고, 원하면 보여 준다
  const LOW_MIN = 5;
  function newJeonse(rents, from) {
    const rows = A.markBulk(rents.filter((r) => r.date >= from && A.isJeonse(r)), () => true).filter((r) => !r.bulk && A.leaseOf(r) === 'fresh')
      .map((r) => ({ ...r, price: r.deposit }));
    const groups = new Map(), key = (r) => `${A.aptKey(r)}|${bandOf(r.area)}`, per = (r) => r.deposit / r.area;
    for (const r of rows) if (!r.pub) { if (!groups.has(key(r))) groups.set(key(r), []); groups.get(key(r)).push(per(r)); }
    const floor = new Map([...groups].map(([k, v]) => [k, v.length >= LOW_MIN ? median(v) / 2 : 0]));
    return rows.filter((r) => r.pub || per(r) >= floor.get(key(r)));
  }

  // 공공임대(장기전세 등)로 보이는 전세에 pub을 붙인 사본을 돌려준다 (로드맵 30·35번). 전세 찾기·시세·전세가율·점수가 모두 이 표시를 쓴다.
  // 실거래 자료에는 공공임대 표시가 없어 보증금의 모양으로 짐작한다.
  // 임대사업자는 보증금을 산식으로 정해 4억 5,006만원처럼 우수리가 있고, 같은 단지·면적의 여러 집이 똑같다. 집주인마다 다른 일반 전세에서는 드물다
  //  - 100만원으로 나누어떨어지지 않는 같은 보증금이 같은 단지·면적에 앞뒤 PUB_MONTHS 안에 또 있는 계약
  //  - 그런 계약이 PUB_SHARE 이상이고 매매가 전세 계약의 1%도 안 되는 단지는 단지 전체 (한 번만 나온 금액까지).
  //    계약한 달을 가운데에 둔 PUB_MONTHS로 세고, 자료의 처음과 끝에서는 창을 안쪽으로 민다. 화면에서 빠지는 일괄 계약은 이 비율에 넣지 않는다.
  //    매매를 다 받지 못했으면(trades가 null) 이 판정을 하지 않는다
  // 계약 구분(신규·갱신)은 2021-06부터만 있으므로 가리지 않는다. 구분으로 나누면 그 달을 앞뒤로 빠지는 계약이 달라져 시세에 가짜 계단이 생긴다
  // 100만원 단위 금액에서 꼭 5% 올린 보증금(105만원의 배수, 그런 금액을 한 번 더 5% 올린 갱신)은 갱신 상한을 따른 일반 계약일 수 있어 세지 않는다
  const PUB_MONTHS = 24, PUB_SHARE = 0.7, PUB_MIN = 3;
  const plain = (won) => won % 100 === 0 || won % 105 === 0;
  const capped = (r) => r.prev > 0 && plain(r.prev) && Math.abs(r.deposit - r.prev * 1.05) <= 1;
  const monthNo = (date) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
  function markPublic(rents, trades = null) {
    const rows = A.markBulk(rents, A.isJeonse).map((r) => ({ r, m: monthNo(r.date), hit: false })), jeonse = rows.filter((x) => A.isJeonse(x.r));
    const group = (list, key) => { const g = new Map(); for (const x of list) { const k = key(x); if (!g.has(k)) g.set(k, []); g.get(k).push(x); } return g; };
    for (const same of group(jeonse.filter(({ r }) => !plain(r.deposit) && !capped(r)), ({ r }) => `${A.aptKey(r)}|${A.areaKey(r.area)}|${r.deposit}`).values()) {
      same.sort((a, b) => a.m - b.m);
      for (let i = 1; i < same.length; i++) if (same[i].m - same[i - 1].m <= PUB_MONTHS) same[i].hit = same[i - 1].hit = true;
    }
    const whole = new Set(); // '단지|달'
    if (trades && jeonse.length) {
      const sales = trades.map((t) => ({ key: A.aptKey(t), m: monthNo(t.date) })), sold = group(sales, (t) => t.key);
      const span = [...new Set([...jeonse, ...sales].map((x) => x.m))], lo = Math.min(...span), hi = Math.max(...span);
      for (const [key, list] of group(jeonse.filter((x) => !x.r.bulk), ({ r }) => A.aptKey(r))) {
        if (list.filter((x) => x.hit).length < PUB_MIN) continue;
        for (const m of new Set(list.map((x) => x.m))) {
          const start = Math.max(lo, Math.min(m - PUB_MONTHS / 2, hi - PUB_MONTHS)), inside = (x) => x.m >= start && x.m <= start + PUB_MONTHS;
          const near = list.filter(inside), hits = near.filter((x) => x.hit).length;
          if (hits >= PUB_MIN && hits >= near.length * PUB_SHARE && (sold.get(key) || []).filter(inside).length < near.length * 0.01) whole.add(`${key}|${m}`);
        }
      }
    }
    return rows.map(({ r: { bulk, pub, ...r }, m, hit }) => (hit || whole.has(`${A.aptKey(r)}|${m}`) ? { ...r, pub: true } : r));
  }

  // 여러 달치 요약 파일. months: 실제로 담은 완성월 수, missing: 이 기간의 매매를 다 받지 못한 지역
  // pubMarked: 공공임대로 보이는 계약을 가려 둔 전세 파일인지. 없으면 그 전에 만든 파일이라 화면이 알려 준다
  const file = (regions, { from, partial, months = MONTHS, missing = [], pubMarked }) => ({ v: VERSION, months, from, partial, missing, ...(pubMarked ? { pubMarked } : {}), regions });

  // 가격 이하로 체결된 거래가 있었던 지역과 단지
  //   band: 면적대 id 또는 'all', codes: 지역 코드 목록, limit(code, over85): 그 지역·면적의 가격 상한(만원)
  //   pub: false면 공공임대로 보이는 계약을 빼고 센다. 뺀 계약 가운데 상한 이하인 건수는 지역의 hidden에 둔다. 넣을 때는 items의 pub에 상한 이하인 건수를 둔다
  //   all: true면 상한 이하 거래가 없는 단지도 items에 넣고(lastUnder·midUnder는 null) 전체 거래의 중간값 mid를 붙인다
  // 결과는 지역마다 { code, total, under, apts, aptsUnder, min, max, last, lastUnder, items }. last는 전체, lastUnder는 상한 이하의 마지막 거래. items는 상한 이하 거래가 있는 단지·면적대만
  function search(data, { band, codes, limit, all = false, pub = true }) {
    return codes.map((code) => {
      const r = { code, total: 0, under: 0, apts: 0, aptsUnder: 0, min: null, max: null, last: null, lastUnder: null, hidden: 0, items: [] };
      for (const [dong, apt, built, jibun, bands] of data.regions[code] || []) {
        let any = false, hit = false;
        for (const [id, most, every, areas, nos, pubs] of bands) {
          if (band !== 'all' && id !== band) continue;
          const top = limit(code, isOver85(id)), marked = new Set(pubs);
          const rows = []; // [며칠, 가격, 면적, 공공임대로 보이는지]
          for (let i = 0; i < every.length; i += 2) {
            const isPub = marked.has(i / 2);
            if (pub || !isPub) rows.push([every[i], every[i + 1], areas ? areas[nos[i / 2]] : most, isPub]);
            else if (every[i + 1] <= top) r.hidden++;
          }
          if (!rows.length) continue;
          any = true;
          const area = rows.length * 2 === every.length ? most : mostArea(rows.map((x) => x[2]));
          const it = { key: `${dong}|${apt}`, dong, apt, built, jibun, band: id, area, total: rows.length, under: 0, pub: 0, min: Infinity, max: 0 };
          const under = [];
          for (const [day, price, a, isPub] of rows) {
            it.min = Math.min(it.min, price);
            it.max = Math.max(it.max, price);
            if (price <= top) { under.push([day, price, a]); if (isPub) it.pub++; }
          }
          it.last = dayDate(rows[rows.length - 1][0], data.from);
          it.under = under.length;
          if (all) it.mid = Math.round(median(rows.map((x) => x[1])));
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

  const api = { VERSION, MONTHS, PUB_MONTHS, BANDS, bandOf, isOver85, fromDate, markPublic, newJeonse, summarize, file, search, since };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Finder = api;
})(typeof window !== 'undefined' ? window : globalThis);
