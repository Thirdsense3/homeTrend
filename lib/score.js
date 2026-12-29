// 내 기준 지역·단지 점수 (로드맵 26번): 항목마다 0~100점을 매기고 내가 정한 가중치로 평균 낸다
// - 빌드(Node): regionRow·aptRows → data/score.json. 공개 실거래와 공식 자료만 들어가고 개인 재무 정보나 가중치는 없다
// - 브라우저: regionItems·aptItems → total. 예산 적합도는 화면이 lib/finder.js로 센 거래 수를 넘긴다
// 점수는 지금까지 관측한 숫자를 내 기준으로 줄 세운 것이고, 앞으로의 가격을 뜻하지 않는다
// Node(빌드·테스트)와 브라우저 양쪽에서 쓴다 → analyze.js처럼 IIFE로 감쌈
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const A = node ? require('./analyze') : root.Analyze;
  const F = node ? require('./finder') : root.Finder;
  const N = node ? require('./nearby') : root.Nearby;
  const VERSION = 1;

  // ---------- 가중치 ----------
  const ITEMS = [
    { id: 'budget', name: '내 예산 적합도', def: 5 },
    { id: 'price', name: '가격 흐름', def: 3 },
    { id: 'jeonse', name: '전세가율', def: 2 },
    { id: 'volume', name: '거래 활발', def: 2 },
    { id: 'supply', name: '공급 부담 적음', def: 2 },
    { id: 'dev', name: '호재', def: 2 },
    { id: 'rule', name: '규제 적음', def: 1 },
  ];
  const WEIGHT_MAX = 5;
  const defaults = () => Object.fromEntries(ITEMS.map((x) => [x.id, x.def]));
  // 저장된 값이나 입력 → 알려진 항목만, 0~5 정수. 없거나 잘못된 항목은 기본값
  function normalizeWeights(raw) {
    const w = raw && typeof raw === 'object' ? raw : {};
    const out = { v: VERSION };
    for (const { id, def } of ITEMS) out[id] = Number.isInteger(w[id]) && w[id] >= 0 && w[id] <= WEIGHT_MAX ? w[id] : def;
    out.updated = typeof w.updated === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(w.updated) ? w.updated : null;
    return out;
  }

  // ---------- 0~100으로 바꾸는 기준 (화면의 '점수 기준'도 이 값을 쓴다) ----------
  // [0점, 100점]. 가격·전세가율·거래량은 '최근 상승·거래 신호'(docs/candidate-score.md)와 같은 범위
  const RANGES = {
    chg3m: [-0.03, 0.06],
    chg12m: [-0.10, 0.15],
    jeonse: [0.35, 0.75],
    volume: [-0.30, 0.60],
    supply: [0.05, 0], // 기존 세대수 대비 한 해 입주 예정 비율. 많을수록 낮다
  };
  // 사업 하나의 점수. 더해서 100까지. 끝난 사업은 앞으로의 일정이 아니라 0
  const DEV_POINTS = { 착공: 40, '계획 확정': 25, 구상: 10, '개통·준공': 0 };
  const RULE_POINTS = { permit: 0, regulated: 50, none: 100 };
  const SUPPLY_MONTHS = 24;
  const MIN_COVER = 0.5; // 자료가 있는 항목의 가중치가 이보다 적으면 순위를 매기지 않는다

  const scale = (v, [lo, hi]) => (v == null || !Number.isFinite(v) ? null : Math.max(0, Math.min(1, (v - lo) / (hi - lo))) * 100);

  // ---------- 빌드: 지역·단지 지표 ----------
  // gaps: 수집에 실패한 달 { trade: [YYYYMM], rent: [YYYYMM] }. 그 달은 거래 0건으로 보이므로, 그 달이 계산에 들어가는 지표는 비운다(자료 없음)
  const gapIn = (gaps, kind, yms) => !!gaps?.[kind]?.some((ym) => yms.includes(ym));
  // 지역: 개요 지표에서 점수에 쓰는 것만. ma는 기록한 점수와 나중 가격을 견줄 때 쓴다(신고 진행 중인 마지막 달 제외)
  // 평당가(ma)는 3개월 이동평균이라 한 시점에 세 달이 들어간다 (lib/analyze.js indicators)
  function regionRow({ series, indicators: i }, gaps) {
    const done = series.slice(0, -1).map((r) => r.ym), last = done.length - 1;
    const maGap = (k) => k >= 0 && gapIn(gaps, 'trade', done.slice(Math.max(0, k - 2), k + 1));
    const vol = gapIn(gaps, 'trade', done.slice(-36));
    return {
      ym: i.currentYm,
      chg3m: maGap(last) || maGap(last - 3) ? null : i.chg3m,
      chg12m: maGap(last) || maGap(last - 12) ? null : i.chg12m,
      jeonseRatio: gapIn(gaps, 'trade', done.slice(-6)) || gapIn(gaps, 'rent', done.slice(-6)) ? null : i.jeonseRatio,
      volRecent: vol ? null : i.volRecent, volVsAvg: vol ? null : i.volVsAvg, volLongN: i.volLongN,
      ma: series.slice(0, -1).map((r, k) => [r.ym, maGap(k) ? null : r.ma]).slice(-24),
    };
  }

  const MIN_DEALS = 3; // 단지 지표에 필요한 최소 거래 수 (매매·전세 각각)
  const MIN_BASE = 12; // 거래량 비교에 필요한 지난 3년 거래 수
  const median = (xs) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const r4 = (x) => Math.round(x * 1e4) / 1e4;

  // 단지·면적대별 지표 { '동|단지명': { 면적대: [12개월 변화, 최근 건수, 1년 전 건수, 전세가율, 전세 건수, 거래량 변화, 지난 3년 건수] } }
  // 최근은 신고가 끝난 마지막 6개월. 같은 면적대에도 면적이 섞여 있어 ㎡당 가격의 중간값을 견준다. 거래가 적어 못 구한 값은 null
  // keys: 단지 찾기에 나오는 '동|단지명|면적대'만 남긴다. 직거래와 일괄 거래는 단지 찾기처럼 뺀다
  function aptRows(yms, trades, rents, keys, gaps) {
    const done = yms.slice(0, -1);
    const slot = new Map(); // 달 → 구간
    done.slice(-6).forEach((ym) => slot.set(ym, 'now'));
    if (done.length >= 18) done.slice(-18, -12).forEach((ym) => slot.set(ym, 'prev'));
    const base = done.length >= 42 ? new Set(done.slice(-42, -6)) : null;
    const nowGap = gapIn(gaps, 'trade', done.slice(-6));
    const lost = { chg: nowGap || gapIn(gaps, 'trade', done.slice(-18, -12)), ratio: nowGap || gapIn(gaps, 'rent', done.slice(-6)), vol: gapIn(gaps, 'trade', done.slice(-42)) };
    const cells = new Map();
    const add = (r, fn) => {
      const k = `${A.aptKey(r)}|${F.bandOf(r.area)}`;
      if (!keys.has(k)) return;
      if (!cells.has(k)) cells.set(k, { now: [], prev: [], rent: [], base: 0 });
      fn(cells.get(k), r.date.slice(0, 4) + r.date.slice(5, 7));
    };
    for (const t of A.markBulk(trades)) {
      if (t.bulk || t.kind === '직거래') continue;
      add(t, (c, ym) => { if (slot.has(ym)) c[slot.get(ym)].push(t.price / t.area); if (base?.has(ym)) c.base++; });
    }
    for (const t of A.markBulk(rents.filter(A.isJeonse), () => true)) {
      if (!t.bulk) add(t, (c, ym) => { if (slot.get(ym) === 'now') c.rent.push(t.deposit / t.area); });
    }
    const out = {};
    for (const [k, c] of cells) {
      const chg = !lost.chg && c.now.length >= MIN_DEALS && c.prev.length >= MIN_DEALS ? r4(median(c.now) / median(c.prev) - 1) : null;
      const ratio = !lost.ratio && c.now.length >= MIN_DEALS && c.rent.length >= MIN_DEALS ? r4(median(c.rent) / median(c.now)) : null;
      const vol = !lost.vol && base && c.base >= MIN_BASE ? r4(c.now.length / (c.base / 6) - 1) : null;
      if (chg == null && ratio == null && vol == null) continue;
      const at = k.lastIndexOf('|');
      (out[k.slice(0, at)] ||= {})[k.slice(at + 1)] = [chg, c.now.length, c.prev.length, ratio, c.rent.length, vol, c.base];
    }
    return out;
  }
  // 단지 찾기 요약(finder.summarize)에 나오는 단지·면적대
  const keysOf = (rows) => new Set(rows.flatMap(([dong, apt, , , bands]) => bands.map(([band]) => `${dong}|${apt}|${band}`)));

  // missing: 매매나 전월세를 다 받지 못한 지역
  const file = (regions, stock, missing = []) => ({ v: VERSION, stockAsOf: stock.asOf, stockSource: stock.source, missing, regions });

  // ---------- 브라우저: 항목 점수 ----------
  // 항목 하나는 { s: 0~100 또는 null(자료 없음), ...근거 숫자 }
  const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number); const k = y * 12 + m - 1 + n; return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}`; };
  const monthsBetween = (a, b) => { const n = (s) => { const [y, m] = s.split('-').map(Number); return y * 12 + m; }; return n(b) - n(a) + 1; };

  // 앞으로 24개월(자료가 그보다 일찍 끝나면 거기까지)의 입주 예정 세대수 ÷ 기존 세대수를 한 해 값으로 바꾼다
  function supplyItem(supply, code, stock) {
    const list = supply?.regions?.[code];
    const last = supply && Object.values(supply.regions).flat().map((x) => x.ym).filter((ym) => !ym.endsWith('-00')).sort().pop();
    if (!list || !stock || !last) return { s: null };
    const limit = addMonths(supply.from, SUPPLY_MONTHS - 1);
    const to = last < limit ? last : limit;
    // 월 미정(YYYY-00)은 그해가 기간 안에 다 들어올 때만 센다
    const inside = ({ ym }) => (ym.endsWith('-00') ? `${ym.slice(0, 4)}-01` >= supply.from && `${ym.slice(0, 4)}-12` <= to : ym <= to);
    const units = list.filter(inside).reduce((a, x) => a + x.units, 0);
    const perYear = units / stock / (monthsBetween(supply.from, to) / 12);
    return { s: scale(perYear, RANGES.supply), units, stock, perYear, from: supply.from, to };
  }

  const ruleItem = (kind) => ({ s: RULE_POINTS[kind], kind });
  const budgetItem = (b) => (!b || !b.total ? { s: null } : { s: (b.under / b.total) * 100, ...b });

  // 가까울수록 1, 반경 끝에서 0. 500m 안은 모두 1 (중심점 거리라 그보다 잘게 나누지 않는다)
  const nearness = (m, radius) => Math.max(0, Math.min(1, (radius - m) / (radius - 500)));
  const devSum = (list) => ({ s: Math.min(100, list.reduce((a, x) => a + x.points, 0)), list });
  // items: 그 지역에 걸친 사업
  const regionDev = (items) => (items ? devSum(items.map((p) => ({ name: p.name, stage: p.stage, points: DEV_POINTS[p.stage] })).filter((x) => x.points)) : { s: null });
  // at: 단지 좌표. 없으면 자료 없음
  function aptDev(at, items) {
    if (!at || !items) return { s: null };
    return devSum(N.nearDevelopments(at, items).map(({ item: p, name, m }) => ({
      name: p.name, stage: p.stage, near: name, m, points: DEV_POINTS[p.stage] * nearness(m, N.radiusOf(p.kind)),
    })).filter((x) => x.points > 0));
  }

  // 위치를 모르는 단지에 넣을 값: 그 지역에서 위치를 아는 단지들의 평균.
  // 항목을 아예 빼면 위치를 모르는 단지가 0점짜리 항목이 없어져 순위에서 앞선다. 아는 단지가 없으면 null
  function devAverage(apts, items) {
    const list = Object.values(apts || {});
    if (!list.length || !items) return null;
    return { s: list.reduce((a, at) => a + aptDev(at, items).s, 0) / list.length, count: list.length };
  }

  // row: score.json의 지역, budget: { under, total } 또는 null, rule: permit·regulated·none
  function regionItems({ row, stock, supply, code, dev, budget, rule }) {
    const a = scale(row?.chg3m, RANGES.chg3m), b = scale(row?.chg12m, RANGES.chg12m);
    return {
      budget: budgetItem(budget),
      price: { s: a == null || b == null ? null : (a + b) / 2, chg3m: row?.chg3m, chg12m: row?.chg12m },
      jeonse: { s: scale(row?.jeonseRatio, RANGES.jeonse), ratio: row?.jeonseRatio },
      volume: { s: scale(row?.volVsAvg, RANGES.volume), chg: row?.volVsAvg, perMonth: row?.volRecent, baseMonths: row?.volLongN },
      supply: supplyItem(supply, code, stock),
      dev: regionDev(dev),
      rule: ruleItem(rule),
    };
  }
  // 단지: 예산·호재는 단지 값, 가격·전세가율·거래량은 단지 거래로 구하고 모자라면 지역 값(region: true), 공급·규제는 지역 값
  // m: aptRows의 한 줄 또는 없음, base: 그 지역의 regionItems 결과, devAvg: 그 지역의 devAverage
  function aptItems({ m, base, at, dev, devAvg, budget }) {
    const own = (v, item, range, extra) => (v == null ? { ...item, region: true } : { s: scale(v, range), ...extra });
    const [chg, now, prev, ratio, rent, vol, past] = m || [];
    return {
      budget: budgetItem(budget),
      price: own(chg, base.price, RANGES.chg12m, { chg12m: chg, now, prev }),
      jeonse: own(ratio, base.jeonse, RANGES.jeonse, { ratio, now, rent }),
      volume: own(vol, base.volume, RANGES.volume, { chg: vol, now, past }),
      supply: { ...base.supply, region: true },
      dev: at || !devAvg ? aptDev(at, dev) : { s: devAvg.s, count: devAvg.count, average: true },
      rule: { ...base.rule, region: true },
    };
  }

  // 가중 평균. 자료가 없는 항목은 빼고 나머지 가중치로 나눈다. cover: 가중치 중 자료가 있는 비율
  function total(items, weights) {
    let sum = 0, used = 0, all = 0;
    const missing = [];
    for (const { id } of ITEMS) {
      const w = weights[id];
      if (!w) continue;
      all += w;
      if (items[id].s == null) { missing.push(id); continue; }
      sum += w * items[id].s;
      used += w;
    }
    const cover = all ? used / all : 0;
    return { score: used ? sum / used : null, used, cover, missing, ranked: used > 0 && cover >= MIN_COVER };
  }
  // 순위를 매길 수 있는 것을 점수 순으로, 자료가 모자란 것은 뒤에
  const rank = (rows) => [...rows].sort((a, b) => b.t.ranked - a.t.ranked || (b.t.score ?? -1) - (a.t.score ?? -1) || b.t.cover - a.t.cover);

  const api = {
    VERSION, ITEMS, WEIGHT_MAX, RANGES, DEV_POINTS, RULE_POINTS, SUPPLY_MONTHS, MIN_COVER, MIN_DEALS, MIN_BASE,
    defaults, normalizeWeights, regionRow, aptRows, keysOf, file, supplyItem, aptDev, devAverage, regionItems, aptItems, total, rank,
  };
  if (node) module.exports = api;
  else root.Score = api;
})(typeof window !== 'undefined' ? window : globalThis);
