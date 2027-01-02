// 부르는 값이 비싼지 보기 (로드맵 33번). 금액 단위는 모두 만원
// 같은 단지·같은 면적의 최근 거래를 '오늘, 이 층'의 값으로 옮겨 어림값을 내고, 매물 가격과 견준다.
//  1) 시기: 지역의 반복 거래(같은 단지·면적이 다시 팔린 것)로 구한 월별 변화율의 중간값을 곱한다
//  2) 층: 2024-07~2025-06 거래로 구한 층별 차이를 더한다. 2022년부터 기간을 나눠 보아도 거의 같았다
//  3) 범위: 같은 방법으로 지역의 지난 거래를 맞혀 보고, 열에 여덟이 들어온 폭을 쓴다. 시장이 출렁이면 저절로 넓어진다
// 향·수리 상태·급매 여부·세입자는 자료에 없어 반영하지 못한다.
// Node(테스트·검증)와 브라우저 양쪽에서 쓴다 → analyze.js처럼 IIFE로 감쌈
(function (root) {
  const A = typeof module !== 'undefined' && module.exports ? require('./analyze') : root.Analyze;
  const DAY = 864e5;
  const RULES = {
    min: 3, // 기준 거래가 이보다 적으면 어림값을 내지 않는다
    use: 5, // 최근 몇 건으로 계산할지
    near: 183, far: 365, // 6개월 안에 min건이 없으면 1년까지 본다
    lag: 30, // 계약하고 신고까지 걸리는 날
    pairs: 20, // 월 변화율을 구할 때 필요한 반복 거래 수. 모자라면 변화가 없다고 본다
    lean: 0.5, // 맞혀 볼 때 한쪽으로 치우친 만큼을 얼마나 고칠지. 실제로는 더 최근 거래까지 보므로 다 고치면 지나치다(급락기에 오차가 커졌다)
    test: 90, testFar: 180, testMin: 50, // 범위를 정할 때 맞혀 보는 기간(일)과 최소 거래 수
    // [층 이하, 10~15층에 견준 가격 차이(로그)]
    floors: [[1, -0.073], [2, -0.047], [3, -0.029], [5, -0.017], [9, -0.004], [15, 0], [Infinity, 0.004]],
  };
  const dayOf = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY;
  const monthOf = (day) => { const d = new Date(day * DAY); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
  const startOf = (m) => Date.UTC(Math.floor(m / 12), m % 12, 1) / DAY; // 달의 첫날
  const sorted = (a) => [...a].sort((x, y) => x - y);
  const quantile = (s, p) => { const k = (s.length - 1) * p, i = Math.floor(k); return s[i] + (k - i) * ((s[i + 1] ?? s[i]) - s[i]); };
  const median = (a) => quantile(sorted(a), 0.5);
  const floorAdj = (f) => RULES.floors.find(([lim]) => f <= lim)[1];
  const groupKey = (key, area) => `${key}|${A.areaKey(area)}`;

  // 지역 매매 전체(이번 달 신고분 포함) → 계산에 쓸 자료. 직거래와 일괄 거래는 뺀다. today: YYYY-MM-DD
  function prepare(trades, today) {
    const now = dayOf(today), groups = new Map();
    for (const t of A.markBulk(trades)) {
      if (t.bulk || t.kind === '직거래' || !(t.price > 0)) continue;
      const day = dayOf(t.date);
      if (day > now) continue;
      const k = groupKey(A.aptKey(t), t.area);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push({ day, month: monthOf(day), floor: t.floor, price: t.price, log: Math.log(t.price), date: t.date });
    }
    const pairs = new Map(); // 달 → [{ rate: 한 달 변화율(로그, 층 차이를 뺀 값), day: 알려진 날 }]. 여러 달에 걸친 짝은 같은 객체를 함께 둔다
    for (const g of groups.values()) {
      g.sort((a, b) => a.day - b.day);
      for (let i = 1; i < g.length; i++) {
        const a = g[i - 1], b = g[i], months = (b.day - a.day) / 30.4;
        if (months < 0.7 || months > 5) continue;
        const pair = { rate: (b.log - floorAdj(b.floor) - a.log + floorAdj(a.floor)) / months, day: b.day };
        for (let m = a.month + 1; m <= b.month; m++) {
          if (!pairs.has(m)) pairs.set(m, []);
          pairs.get(m).push(pair);
        }
      }
    }
    const ctx = { now, groups, pairs, steps: new Map() };
    ctx.error = errors(ctx);
    return ctx;
  }

  // m월의 한 달 변화율. known일까지 계약된 거래만 보고, 그 달과 앞 달의 반복 거래를 함께 쓴다
  function step(ctx, m, known) {
    const k = `${m}:${known}`;
    if (!ctx.steps.has(k)) {
      const v = [...new Set([m - 1, m].flatMap((x) => ctx.pairs.get(x) || []))].filter((x) => x.day <= known).map((x) => x.rate);
      ctx.steps.set(k, v.length >= RULES.pairs ? median(v) : 0);
    }
    return ctx.steps.get(k);
  }

  // rows(날짜순) 가운데 known일까지의 거래로 at일·floor층의 가격을 어림한다. floor가 없으면 10~15층 기준
  function predict(ctx, rows, floor, at, known) {
    const from = (days) => rows.filter((r) => r.day <= known && r.day > at - days);
    const near = from(RULES.near), pool = near.length >= RULES.min ? near : from(RULES.far);
    if (pool.length < RULES.min) return null;
    // 아직 신고가 덜 된 달은 마지막으로 아는 변화가 이어진다고 본다. 신고가 늦는 달의 변화율은 쓰지 않는다
    const cut = Math.min(known, at - RULES.lag), known10 = Math.floor(cut / 10) * 10, last = monthOf(known10), to = monthOf(at);
    // 계약일부터 at일까지, 달마다 지난 날수만큼만 변화율을 더한다
    const drift = (r) => {
      let s = 0;
      for (let m = r.month; m <= to; m++) {
        const a = startOf(m), b = startOf(m + 1);
        s += (step(ctx, Math.min(m, last), known10) * (Math.min(at, b) - Math.max(r.day, a))) / (b - a);
      }
      return s;
    };
    const f = floor == null ? 0 : floorAdj(floor);
    const used = pool.slice(-RULES.use).map((r) => ({ ...r, log: r.log + drift(r) - floorAdj(r.floor) + f }));
    return { log: median(used.map((r) => r.log)), used, n: pool.length, months: pool === near ? 6 : 12 };
  }

  // 지난 거래를 같은 방법으로 맞혀 본 오차(실제 ÷ 어림의 로그). 신고가 늦는 것까지 흉내 내 lag일 전까지의 거래만 쓴다
  function errors(ctx) {
    const end = ctx.now - RULES.lag;
    for (const span of [RULES.test, RULES.testFar]) {
      const out = [];
      for (const g of ctx.groups.values()) for (const r of g) {
        if (r.day > end || r.day <= end - span) continue;
        const p = predict(ctx, g, r.floor, r.day, r.day - RULES.lag);
        if (p) out.push(r.log - p.log);
      }
      if (out.length >= RULES.testMin) { const s = sorted(out); const mid = quantile(s, 0.5) * RULES.lean; return { n: s.length, days: span, lo: Math.min(quantile(s, 0.1), mid), mid, hi: Math.max(quantile(s, 0.9), mid) }; }
    }
    return null;
  }

  // 단지·면적·층의 어림값과 범위. why: 'few'(기준 거래 부족) | 'region'(지역 거래가 적어 범위를 정하지 못함)
  function estimate(ctx, key, area, floor = null) {
    const rows = ctx.groups.get(groupKey(key, area)) || [];
    const p = predict(ctx, rows, floor, ctx.now, ctx.now);
    if (!p) return { why: 'few', n: rows.filter((r) => r.day > ctx.now - RULES.far).length };
    if (!ctx.error) return { why: 'region' };
    const at = (e) => Math.round(Math.exp(p.log + e) / 100) * 100; // 100만원 단위로 보인다
    return {
      mid: at(ctx.error.mid), lo: at(ctx.error.lo), hi: at(ctx.error.hi), n: p.n, months: p.months, age: ctx.now - p.used.at(-1).day, test: { n: ctx.error.n, days: ctx.error.days },
      used: p.used.map((r) => ({ date: r.date, floor: r.floor, price: r.price, now: Math.round(Math.exp(r.log + ctx.error.mid) / 100) * 100 })).reverse(),
    };
  }

  // 매물 가격 판정. diff: 어림값보다 얼마나 높은지
  const judge = (price, e) => ({ diff: price / e.mid - 1, id: price > e.hi ? 'high' : price < e.lo ? 'low' : 'mid' });

  const api = { RULES, prepare, estimate, judge };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Asking = api;
})(typeof window !== 'undefined' ? window : globalThis);
