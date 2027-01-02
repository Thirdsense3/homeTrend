// 실거래 데이터 → 월별 시계열, 추세 지표, 국면(벌집순환모형) 판단
// Node(서버·빌드)와 브라우저(정적 사이트) 양쪽에서 쓴다 → 전역 이름 충돌을 피하려고 IIFE로 감쌈
(function (root) {
  const PYEONG = 3.305785;

  const ymOf = (date) => date.slice(0, 4) + date.slice(5, 7);
  // 매매 API는 aptSeq를 주지 않고 전월세 API만 준다 → 두 데이터를 잇기 위해 동+단지명으로 묶는다
  const aptKey = (r) => `${r.dong}|${r.apt}`;
  // 상세 화면은 원본 면적을 구분하고, 지역 지표·대표 평형은 기존 정수 그룹을 유지한다.
  const areaKey = (area) => String(Math.round(Number(area) * 100) / 100);
  const metricAreaKey = (area) => String(Math.round(area));

  // 검증된 별칭만 연결한다. 같은 지번이라는 이유만으로 자동 병합하지 않는다.
  const ALIASES = typeof module !== 'undefined' && module.exports ? require('./complexes') : root.ComplexAliases;
  function apartmentNames(code, dong, name, jibun) {
    return ALIASES.find((a) => a.code === code && a.dong === dong && a.jibun === jibun && a.names.includes(name))?.names || [name];
  }
  // 주소를 알 수 없는 옛 링크는 지역 데이터에서 실제 단지를 확인한 뒤 연결한다.
  // 다른 주소의 동명 단지가 그대로 존재하면 그 키를 우선한다.
  function canonicalKey(code, key, rows = []) {
    const a = ALIASES.find((a) => a.code === code && a.names.some((name) => key === `${a.dong}|${name}`));
    if (!a) return key;
    const normalized = normalizeRows(code, rows);
    if (normalized.some((r) => aptKey(r) === key)) return key;
    return normalized.some((r) => r.dong === a.dong && r.apt === a.name && r.jibun === a.jibun)
      ? `${a.dong}|${a.name}` : key;
  }
  function normalizeRows(code, rows) {
    return rows.map((r) => {
      const a = ALIASES.find((a) => a.code === code && a.dong === r.dong && a.names.includes(r.apt) && r.jibun === a.jibun);
      return a ? { ...r, apt: a.name, sourceApt: r.sourceApt || r.apt } : r;
    });
  }
  // 전월세 자료에는 지번을 담지 않아 normalizeRows로는 대표 단지에 이어지지 않는다 → 받은 기간 전체의 매매(trades)로 확인해 잇는다.
  // 매매에 대표 단지가 있고, 같은 동에 같은 원본 이름을 쓰는 다른 지번(또는 지번을 모르는) 매매가 없을 때만 잇는다. 원본 이름은 sourceApt에 남긴다
  function linkRents(code, rents, trades) {
    const to = new Map();
    for (const a of ALIASES.filter((x) => x.code === code)) {
      const same = normalizeRows(code, trades.filter((r) => r.dong === a.dong));
      if (!same.some((r) => r.apt === a.name && r.jibun === a.jibun)) continue;
      for (const name of a.names) if (name !== a.name && !same.some((r) => r.apt === name)) to.set(`${a.dong}|${name}`, a);
    }
    if (!to.size) return rents;
    return rents.map((r) => {
      const a = !r.jibun && to.get(aptKey(r));
      return a ? { ...r, apt: a.name, jibun: a.jibun, sourceApt: r.sourceApt || r.apt } : r;
    });
  }

  function median(xs) {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b);
    const mid = s.length >> 1;
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }
  const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const round = (x, d = 0) => (x == null || !isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);

  function rolling(values, w) {
    return values.map((_, i) => {
      const win = values.slice(Math.max(0, i - w + 1), i + 1).filter((v) => v != null);
      return win.length ? mean(win) : null;
    });
  }

  const isJeonse = (r) => r.monthly === 0 && r.deposit > 0;

  // 같은 단지·같은 날 직거래가 이만큼 몰리면 임대주택 통매각 같은 일괄 거래로 본다 → 시세·거래량 계산에서 뺀다.
  // 전세도 같은 날 이만큼 몰리면 공공임대 일괄 계약 같은 것으로 보고 지역 전세 시세에서 뺀다.
  // 입력은 브라우저가 캐시해 여러 화면에서 같이 쓰므로 고치지 않고, bulk 표시를 붙인 사본을 돌려준다
  const BULK_MIN = 10;
  function markBulk(rows, candidate = (r) => r.kind === '직거래') {
    const n = new Map();
    const k = (r) => `${r.dong}|${r.sourceApt || r.apt}|${r.date}`;
    for (const r of rows) if (candidate(r)) n.set(k(r), (n.get(k(r)) || 0) + 1);
    return rows.map((r) => ({ ...r, bulk: candidate(r) && n.get(k(r)) >= BULK_MIN }));
  }
  const marketOnly = (trades) => markBulk(trades).filter((r) => !r.bulk);
  // 전세 시세에 쓰는 계약: 일괄 계약과 공공임대로 보이는 계약(lib/finder.js markPublic이 붙인 pub)을 뺀다 (로드맵 35번).
  // 지역·단지 화면, 관심단지, 비교, 점수, 예측이 모두 이 함수를 거쳐 같은 기준으로 계산한다
  const marketJeonse = (rents) => markBulk(rents.filter(isJeonse), () => true).filter((r) => !r.bulk && !r.pub);
  // 한국 시간 기준 오늘 (YYYY-MM-DD). lib/kst.js와 같은 계산 — 이 파일은 브라우저에서도 돌아 require를 못 쓴다
  const kstToday = (ms = Date.now()) => new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);

  function groupBy(rows, fn) {
    const m = new Map();
    for (const r of rows) {
      const k = fn(r);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return m;
  }

  // 월별 시계열. valueFn: 행 → 비교 가능한 값 (평당가 또는 가격)
  function monthly(yms, trades, rents, valueFn, rentValueFn, w = 3) {
    const t = groupBy(trades, (r) => ymOf(r.date));
    const j = groupBy(rents.filter(isJeonse), (r) => ymOf(r.date));
    const rows = yms.map((ym) => {
      const tr = t.get(ym) || [];
      const jr = j.get(ym) || [];
      return {
        ym,
        count: tr.length,
        median: round(median(tr.map(valueFn))),
        jeonse: round(median(jr.map(rentValueFn))),
        jeonseCount: jr.length,
      };
    });
    const ma = rolling(rows.map((r) => r.median), w);
    const jma = rolling(rows.map((r) => r.jeonse), w);
    rows.forEach((r, i) => { r.ma = round(ma[i]); r.jeonseMa = round(jma[i]); });
    return rows;
  }

  // 국면: 가격(3개월 변화 ±1.5%)과 거래량(최근 3개월 월평균 ÷ 과거 36개월 월 거래량 중위값, ±15%)을 따로 판정한다.
  // 벌집순환 이름(1~6)은 두 축 중 거래량이 뚜렷할 때만 붙인다. 거래량이 평년 수준이면 가격 방향만 적는다(7·8, 0).
  // 설명(note)에는 실거래 가격·거래 건수로 관측한 것만 적는다 (매물·호가·매수 시점 같은 말은 쓰지 않는다)
  // 번호의 뜻은 바꾸지 않는다 (거래 이력의 국면 변화와 비교). 분류를 바꾸면 lib/changes.js의 PHASE_V를 올린다
  const PHASES = {
    1: { name: '회복기', desc: '가격↑ 거래량↑', note: '가격이 오르고 거래량도 평년보다 많은 구간' },
    2: { name: '호황기', desc: '가격↑ 거래량↓', note: '가격은 오르는데 거래량은 평년보다 적은 구간' },
    3: { name: '침체진입', desc: '가격→ 거래량↓', note: '가격은 제자리이고 거래량이 평년보다 적은 구간' },
    4: { name: '침체기', desc: '가격↓ 거래량↓', note: '가격이 내리고 거래량도 평년보다 적은 구간' },
    5: { name: '불황기', desc: '가격↓ 거래량↑', note: '가격은 내리는데 거래량은 평년보다 많은 구간' },
    6: { name: '회복진입', desc: '가격→ 거래량↑', note: '가격은 제자리이고 거래량이 평년보다 많은 구간' },
    7: { name: '가격 상승', desc: '가격↑ 거래량 평년 수준', note: '가격은 오르고 거래량은 평년 수준인 구간' },
    8: { name: '가격 하락', desc: '가격↓ 거래량 평년 수준', note: '가격은 내리고 거래량은 평년 수준인 구간' },
    0: { name: '보합', desc: '가격→ 거래량 평년 수준', note: '가격과 거래량 모두 뚜렷한 방향이 없는 구간' },
  };
  const isCycle = (id) => id >= 1 && id <= 6; // 벌집순환 국면 번호를 붙이는 상태

  function phaseOf(priceChg, volChg) {
    if (priceChg == null || volChg == null) return null;
    const p = priceChg > 0.015 ? 1 : priceChg < -0.015 ? -1 : 0;
    const v = volChg > 0.15 ? 1 : volChg < -0.15 ? -1 : 0;
    let id;
    if (p > 0) id = v > 0 ? 1 : v < 0 ? 2 : 7;
    else if (p < 0) id = v > 0 ? 5 : v < 0 ? 4 : 8;
    else id = v > 0 ? 6 : v < 0 ? 3 : 0;
    return { id, ...PHASES[id] };
  }

  // 단지 구성 보정: log(값) = 단지·평형 효과 + 월 효과 를 교대로 풀어 월 효과만 남긴다
  // 비싼 단지 거래가 몰린 달에 평당가가 튀는 것(구성 효과)을 없앤다. 거래 없는 달은 null
  // 교대 풀이는 거래가 드문 지역(단지·월 연결이 약함)에서 느리게 수렴한다 → 월 효과 변화가 tol 아래가 될 때까지 반복
  function mixIndex(yms, rows, valueFn, maxIters = 200, tol = 1e-6) {
    const mi = new Map(yms.map((ym, i) => [ym, i]));
    const gi = new Map();
    const obs = [];
    for (const r of rows) {
      const t = mi.get(ymOf(r.date));
      const v = valueFn(r);
      if (t == null || !(v > 0)) continue;
      const g = `${r.dong}|${r.sourceApt || r.apt}|${metricAreaKey(r.area)}`;
      if (!gi.has(g)) gi.set(g, gi.size);
      obs.push([gi.get(g), t, Math.log(v)]);
    }
    const c = new Float64Array(gi.size), cn = new Float64Array(gi.size);
    const m = new Float64Array(yms.length), mn = new Float64Array(yms.length);
    for (let k = 0; k < maxIters; k++) {
      c.fill(0); cn.fill(0);
      for (const [g, t, y] of obs) { c[g] += y - m[t]; cn[g]++; }
      for (let g = 0; g < c.length; g++) c[g] /= cn[g];
      const sum = new Float64Array(yms.length);
      mn.fill(0);
      for (const [g, t, y] of obs) { sum[t] += y - c[g]; mn[t]++; }
      let diff = 0;
      for (let t = 0; t < m.length; t++) {
        const v = mn[t] ? sum[t] / mn[t] : 0;
        diff = Math.max(diff, Math.abs(v - m[t]));
        m[t] = v;
      }
      if (diff < tol) break;
    }
    return Array.from(m, (x, t) => (mn[t] ? Math.exp(x) : null));
  }

  // series[key](원래 이동평균)를 보정 지수의 이동평균으로 바꾼다.
  // 수준은 최근 6개 완성월에서 원래 이동평균과 같아지도록 맞춘다 (현재 시세 수준은 그대로, 과거 흐름만 보정)
  function applyMix(series, key, idx, w) {
    const adj = rolling(idx, w);
    const end = Math.max(1, series.length - 1); // 마지막 달(신고 진행 중) 제외
    const pairs = series.slice(Math.max(0, end - 6), end).map((r, i) => [r[key], adj[Math.max(0, end - 6) + i]])
      .filter(([a, b]) => a != null && b != null);
    if (!pairs.length) return;
    const k = mean(pairs.map(([a]) => a)) / mean(pairs.map(([, b]) => b));
    series.forEach((r, i) => { r[key] = adj[i] == null ? null : round(adj[i] * k); });
  }

  // series: monthly() 결과. 마지막 달은 신고기한(30일) 때문에 덜 잡혀 가격·거래량 지표 모두 직전 달까지로 계산
  function indicators(series) {
    const L = series.length - 1;
    const E = Math.max(0, L - 1); // 마지막 완성월
    const ma = series.map((r) => r.ma);
    const at = (i) => (i >= 0 ? ma[i] : null);
    const chg = (a, b) => (a != null && b ? a / b - 1 : null);

    const done = series.slice(0, E + 1);
    const cur = at(E);
    let peak = null, peakYm = null, low = null, lowYm = null;
    done.forEach((r) => {
      if (r.ma == null) return;
      if (peak == null || r.ma > peak) { peak = r.ma; peakYm = r.ym; }
    });
    // 고점 이후 저점 (고점이 마지막이면 저점 없음)
    const peakIdx = done.findIndex((r) => r.ym === peakYm);
    done.slice(peakIdx).forEach((r) => {
      if (r.ma != null && (low == null || r.ma < low)) { low = r.ma; lowYm = r.ym; }
    });

    const counts = series.slice(0, L).map((r) => r.count); // 마지막 달 제외
    const C = counts.length;
    const vRecent = mean(counts.slice(Math.max(0, C - 3)));
    const vPrev = mean(counts.slice(Math.max(0, C - 6), Math.max(0, C - 3)));
    // 장기 기준은 중위값: 한두 번 거래가 몰린 달이 기준을 끌어올리지 않게
    // 조회 기간이 짧으면(예: 지역 화면 3년 = 완성월 35개) 그만큼만 쓴다. 화면이 실제 개월 수를 적도록 volLongN에 담는다
    const longCounts = counts.slice(Math.max(0, C - 36));
    const vLong = median(longCounts);

    const last6 = done.slice(-6);
    const tMed = median(last6.map((r) => r.median).filter((v) => v != null));
    const jMed = median(last6.map((r) => r.jeonse).filter((v) => v != null));

    const priceChg3 = chg(cur, at(E - 3));
    const volChg = chg(vRecent, vPrev);
    // 국면의 거래량은 장기 기준(36개월 중위) 대비로 본다. 직전 3개월 대비는 그 사이 거래가 한 번 몰리면 전부 '거래↓'로 쏠린다
    const volVsAvg = chg(vRecent, vLong);
    return {
      current: round(cur),
      currentYm: series[E]?.ym || null,
      chg3m: round(priceChg3, 4),
      chg12m: round(chg(cur, at(E - 12)), 4),
      peak: round(peak), peakYm,
      fromPeak: round(chg(cur, peak), 4),
      low: lowYm === peakYm ? null : round(low), lowYm: lowYm === peakYm ? null : lowYm,
      fromLow: lowYm === peakYm ? null : round(chg(cur, low), 4),
      volRecent: round(vRecent, 1),
      volLong: round(vLong, 1),
      volLongN: longCounts.length,
      volChg: round(volChg, 4),
      volVsAvg: round(volVsAvg, 4),
      jeonseRatio: round(tMed && jMed ? jMed / tMed : null, 4),
      phase: phaseOf(priceChg3, volVsAvg),
    };
  }

  // 전세 지표: 전세 평당가 이동평균(jeonseMa)과 전세 거래 수를 매매와 같은 계산(indicators)에 넣는다.
  // 국면은 매매 가격·거래량으로 정의한 것이라 넣지 않는다 (전세가율은 매매 지표에 있다)
  function jeonseIndicators(series) {
    const { jeonseRatio, phase, ...ind } = indicators(series.map((r) => ({ ym: r.ym, ma: r.jeonseMa, median: r.jeonse, count: r.jeonseCount })));
    return ind;
  }

  // 거래 온도: 같은 단지·평형의 이전 거래와 비교해 신고가·상승·하락 거래를 월별로 센다.
  // 이전 거래가 없는 첫 거래는 비교 대상이 없어 세지 않는다
  function tradeHeat(trades) {
    const prev = new Map();
    const out = new Map();
    for (const r of [...trades].sort((a, b) => a.date.localeCompare(b.date))) {
      const k = `${r.dong}|${r.sourceApt || r.apt}|${metricAreaKey(r.area)}`;
      const p = prev.get(k);
      if (!p) { prev.set(k, { max: r.price, last: r.price }); continue; }
      const ym = ymOf(r.date);
      if (!out.has(ym)) out.set(ym, { n: 0, high: 0, up: 0, down: 0 });
      const o = out.get(ym);
      o.n++;
      if (r.price > p.max) o.high++;
      if (r.price > p.last) o.up++;
      else if (r.price < p.last) o.down++;
      p.max = Math.max(p.max, r.price);
      p.last = r.price;
    }
    return out;
  }
  // 조회 시작 직후엔 비교할 이전 거래가 적어 신고가가 부풀려진다 → 처음 이만큼은 비워 둔다
  const HEAT_WARMUP = 12;
  const share = (a, n) => (n >= 10 ? round(a / n, 4) : null);

  const ppy = (r) => r.price / (r.area / PYEONG);
  const jppy = (r) => r.deposit / (r.area / PYEONG);

  function regionSummary(yms, trades, rents) {
    const marked = markBulk(trades);
    const mkt = marked.filter((r) => !r.bulk);
    const jeonse = marketJeonse(rents);
    const series = monthly(yms, mkt, jeonse, ppy, jppy);
    applyMix(series, 'ma', mixIndex(yms, mkt, ppy), 3);
    applyMix(series, 'jeonseMa', mixIndex(yms, jeonse, jppy), 3);
    const bulk = groupBy(marked.filter((r) => r.bulk), (r) => ymOf(r.date));
    const heat = tradeHeat(mkt);
    series.forEach((r, i) => {
      r.bulk = bulk.get(r.ym)?.length || 0;
      const h = i >= HEAT_WARMUP && heat.get(r.ym);
      r.newHigh = h ? share(h.high, h.n) : null;
      r.upShare = h ? share(h.up, h.n) : null;
      r.downShare = h ? share(h.down, h.n) : null;
    });
    // 최근 3개 완성월 합산
    const h3 = { n: 0, high: 0, up: 0, down: 0 };
    for (let i = Math.max(HEAT_WARMUP, series.length - 4); i < series.length - 1; i++) {
      const h = heat.get(series[i].ym);
      if (h) for (const k in h3) h3[k] += h[k];
    }
    // 국면 지도 궤적: 3·6개월 전 시점에서 본 위치
    const trail = [6, 3].map((back) => {
      const x = series.length - back > 1 ? indicators(series.slice(0, series.length - back)) : null;
      return x && x.chg3m != null && x.volVsAvg != null ? { ym: x.currentYm, chg3m: x.chg3m, volVsAvg: x.volVsAvg } : null;
    }).filter(Boolean);
    // 직거래 비율 (최근 3개 완성월): 가족 간 거래처럼 시세와 동떨어진 거래가 섞일 여지
    const recent = new Set(series.slice(-4, -1).map((r) => r.ym));
    const rec = mkt.filter((r) => recent.has(ymOf(r.date)));
    const directShare = rec.length ? round(rec.filter((r) => r.kind === '직거래').length / rec.length, 4) : null;
    return {
      series,
      indicators: {
        ...indicators(series), directShare, trail,
        newHighShare: share(h3.high, h3.n), upShare: share(h3.up, h3.n), downShare: share(h3.down, h3.n),
        jeonse: jeonseIndicators(series),
        lease: regionLease(series, jeonse),
      },
    };
  }

  // ---------- 전세 신규·갱신 (로드맵 17번) ----------
  // 갱신은 이전 보증금에서 5% 안쪽으로 올리는 계약이 많아 지금 새로 구하는 전세보다 낮을 수 있다 → 나눠서 본다
  const leaseOf = (r) => (r.lease === '신규' ? 'fresh' : r.lease === '갱신' ? 'renew' : 'unknown');

  // 지역: 최근 6개 완성월의 구분별 계약 수와, 신규 계약만으로 구한 전세가율 (계산 방식은 indicators의 jeonseRatio와 같다)
  // 구분이 없는 계약이 많거나 신규가 적으면 비율은 비운다
  const LEASE_MIN = 30, LEASE_MAX_UNKNOWN = 0.3;
  function regionLease(series, jeonse) {
    const months = series.slice(-7, -1);
    const by = groupBy(jeonse, (r) => ymOf(r.date));
    const n = { fresh: 0, renew: 0, unknown: 0 }, fresh = [];
    for (const { ym } of months) {
      const rows = by.get(ym) || [];
      for (const r of rows) n[leaseOf(r)]++;
      const m = median(rows.filter((r) => leaseOf(r) === 'fresh').map(jppy));
      if (m != null) fresh.push(m);
    }
    const total = n.fresh + n.renew + n.unknown;
    const sale = median(months.map((r) => r.median).filter((v) => v != null));
    const enough = n.fresh >= LEASE_MIN && n.unknown <= total * LEASE_MAX_UNKNOWN;
    return { ...n, ratio: enough && sale ? round(median(fresh) / sale, 4) : null };
  }

  // 단지 한 면적: 최근 3개월 계약을 신규·갱신·구분 없음으로 나눈다. 신규나 갱신이 3건이 안 되면 6개월로 넓힌다
  // rents·sales: 그 면적의 거래(이번 달 포함). 일괄 거래와 공공임대로 보이는 전세, 매매 직거래는 부르는 쪽에서 뺀다
  const LEASE_FEW = 3; // 이보다 적으면 중간값 대신 개별 계약만 보여 준다
  function leaseSummary(rents, sales, today = kstToday()) {
    const since = (n) => {
      const k = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1 - n;
      const y = Math.floor(k / 12), m = (k % 12) + 1;
      const day = Math.min(Number(today.slice(8)), new Date(Date.UTC(y, m, 0)).getUTCDate()); // 그 달에 없는 날이면 말일
      return `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    };
    const pick = (n) => rents.filter((r) => isJeonse(r) && r.date >= since(n)).sort((a, b) => a.date.localeCompare(b.date));
    const count = (rows, id) => rows.filter((r) => leaseOf(r) === id).length;
    const short = pick(3);
    const months = count(short, 'fresh') >= LEASE_FEW && count(short, 'renew') >= LEASE_FEW ? 3 : 6;
    const rows = months === 3 ? short : pick(6);
    const stat = (list, value) => {
      const v = list.map(value), enough = list.length >= LEASE_FEW;
      return { n: list.length, median: enough ? median(v) : null, min: enough ? Math.min(...v) : null, max: enough ? Math.max(...v) : null, last: list[list.length - 1]?.date || null, rows: list };
    };
    const sale = stat(sales.filter((r) => r.date >= since(months)).sort((a, b) => a.date.localeCompare(b.date)), (r) => r.price);
    const groups = {};
    for (const id of ['fresh', 'renew', 'unknown']) {
      const g = stat(rows.filter((r) => leaseOf(r) === id), (r) => r.deposit);
      groups[id] = { ...g, ratio: g.median && sale.median ? round(g.median / sale.median, 4) : null };
    }
    const raises = groups.renew.rows.filter((r) => r.prev > 0).map((r) => r.deposit / r.prev - 1);
    return {
      months, n: rows.length, groups, sale,
      gap: groups.fresh.median && groups.renew.median ? round(groups.fresh.median / groups.renew.median - 1, 4) : null, // 신규가 갱신보다 얼마나 높은지
      raise: raises.length >= LEASE_FEW ? round(median(raises), 4) : null, // 갱신하면서 올린 비율
    };
  }

  function mainArea(rows) {
    const g = groupBy(rows, (r) => metricAreaKey(r.area));
    return [...g.entries()].sort((a, b) => b[1].length - a[1].length)[0][0];
  }

  // value: 비교할 금액 필드. 전세 목록은 apartmentList(marketJeonse(전세 행), 'deposit', () => false)로 보증금을 쓴다
  function apartmentList(trades, value = 'price', bulkCandidate) {
    const today = kstToday();
    const cutoff = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`; // 1년 전 (문자열 비교용)
    const v = (r) => r[value];
    const marked = markBulk(trades, bulkCandidate);
    const bulk = groupBy(marked.filter((r) => r.bulk), aptKey);
    const out = [];
    for (const [key, rows] of groupBy(marked.filter((r) => !r.bulk), aptKey)) {
      rows.sort((a, b) => a.date.localeCompare(b.date));
      const area = mainArea(rows);
      const same = rows.filter((r) => metricAreaKey(r.area) === area);
      const peakRow = same.reduce((a, b) => (v(b) > v(a) ? b : a));
      const recent = median(same.slice(-3).map(v));
      const last = rows[rows.length - 1];
      out.push({
        key,
        apt: last.apt,
        dong: last.dong,
        built: last.built,
        jibun: last.jibun,
        count: rows.length,
        count12m: rows.filter((r) => r.date >= cutoff).length,
        mainArea: Number(area),
        recentPrice: recent,
        peakPrice: v(peakRow),
        peakDate: peakRow.date,
        fromPeak: round(recent / v(peakRow) - 1, 4),
        ppy: round(median(same.slice(-5).map((r) => v(r) / (r.area / PYEONG)))),
        lastDate: last.date,
        lastPrice: v(last),
        lastArea: last.area,
        bulk: bulk.get(key)?.length || 0,
      });
    }
    return out.sort((a, b) => b.count12m - a.count12m || b.count - a.count);
  }

  function apartmentDetail(yms, trades, rents) {
    trades = marketOnly(trades);
    const byArea = groupBy(trades, (r) => areaKey(r.area));
    const rentByArea = groupBy(marketJeonse(rents), (r) => areaKey(r.area));
    // 시세에서 뺀 전세만 있는 면적도 골라서 이유를 볼 수 있게 남긴다 (시계열은 비어 있다)
    const keys = new Set([...byArea.keys(), ...rents.filter(isJeonse).map((r) => areaKey(r.area))]);
    const areas = [...keys]
      .map((area) => {
        const rows = byArea.get(area) || [];
        const rr = rentByArea.get(area) || [];
        const series = monthly(yms, rows, rr, (r) => r.price, (r) => r.deposit, 6);
        return {
          area,
          count: rows.length,
          series,
          indicators: indicators(series),
          maxPrice: rows.length ? Math.max(...rows.map((r) => r.price)) : null,
        };
      })
      .sort((a, b) => b.count - a.count || Number(a.area) - Number(b.area));
    return { areas };
  }

  // 단지 검색 목록: [[동, 단지명, 거래 수, 지번]], 거래 많은 순
  function searchEntries(trades) {
    const m = new Map();
    for (const r of trades) {
      const e = m.get(aptKey(r));
      if (e) e[2]++;
      else m.set(aptKey(r), [r.dong, r.apt, 1, r.jibun || '']);
    }
    return [...m.values()].sort((a, b) => b[2] - a[2]);
  }

  // 관측 지표에 대한 설명 가능한 실험 점수. 5년 후 상승 확률이나 수익률을 뜻하지 않는다.
  function candidateScore(ind, series) {
    const done = series.slice(0, -1);
    if (done.length < 36 || done.filter((r) => r.count > 0).length < 30 || !(ind.volRecent >= 10) ||
        [ind.chg3m, ind.chg12m, ind.volVsAvg, ind.jeonseRatio].some((v) => v == null)) return null;
    const scale = (v, lo, hi) => Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
    const factors = [
      { name: '3개월 가격 흐름', max: 25, points: Math.round(25 * scale(ind.chg3m, -0.03, 0.06)) },
      { name: '12개월 가격 흐름', max: 25, points: Math.round(25 * scale(ind.chg12m, -0.10, 0.15)) },
      { name: '36개월 중위 대비 거래량', max: 30, points: Math.round(30 * scale(ind.volVsAvg, -0.30, 0.60)) },
      { name: '전세가율', max: 20, points: Math.round(20 * scale(ind.jeonseRatio, 0.35, 0.75)) },
    ];
    return { score: factors.reduce((n, f) => n + f.points, 0), factors, asOf: ind.currentYm, version: 1 };
  }

  // 지역 비교 (로드맵 18번): 여러 지역의 이동평균을 보이는 구간의 첫 달 = 100으로 맞춘다.
  // list: [{ code, points: [{ ym, v }] }] (신고 진행 중인 달은 부르는 쪽에서 뺀다), months: 몇 달 전부터 볼지 (0 = 전체)
  // 시작 달은 값이 있는 지역 모두에 값이 있는 첫 달이다. 지역마다 다른 달을 100으로 두면 서로 견줄 수 없다
  function rebase(list, months) {
    const every = [...new Set(list.flatMap((x) => x.points.map((p) => p.ym)))].sort();
    const yms = months ? every.slice(-(months + 1)) : every;
    const rows = list.map((x) => { const by = new Map(x.points.map((p) => [p.ym, p.v])); return { code: x.code, raw: yms.map((ym) => by.get(ym) ?? null) }; });
    // 시작 달 뒤로 견줄 값이 2개가 안 되는 지역은 빼고, 남은 지역으로 시작 달을 다시 정한다
    let usable = rows, from = 0;
    for (;;) {
      const next = usable.filter((r) => r.raw.slice(from).filter((v) => v > 0).length >= 2);
      const at = next.length ? yms.findIndex((_, i) => next.every((r) => r.raw[i] > 0)) : -1;
      const same = next.length === usable.length && at === from;
      usable = next; from = at;
      if (same || from < 0) break;
    }
    const skipped = rows.filter((r) => !usable.includes(r)).map((r) => r.code);
    if (from < 0 || from >= yms.length - 1) return { yms: [], lines: [], skipped };
    return {
      yms: yms.slice(from),
      lines: usable.map((r) => ({ code: r.code, values: r.raw.slice(from).map((v) => (v > 0 ? round((v / r.raw[from]) * 100, 2) : null)) })),
      skipped,
    };
  }
  // 묶음(서울·경기)의 달마다 가운데 값. 달마다 같은 지역끼리 세도록 시작 달과 마지막 달에 모두 값이 있는 지역만 쓰고, 없으면 null
  function rebaseMedian(list, yms) {
    const vals = list.map((x) => { const by = new Map(x.points.map((p) => [p.ym, p.v])); return yms.map((ym) => by.get(ym) ?? null); }).filter((v) => v[0] > 0 && v.at(-1) > 0);
    if (!vals.length) return null;
    return { n: vals.length, values: yms.map((_, i) => round(median(vals.filter((v) => v[i] > 0).map((v) => (v[i] / v[0]) * 100)), 2)) };
  }

  // 최근 거래의 가운데 50% (로드맵 18번). 직거래와 일괄 거래는 뺀다.
  // yms: 차트의 달 목록. 최근 6개월에 5건이 안 되면 12개월로 늘리고, 그래도 적으면 null
  const HALF_FEW = 5;
  function middleHalf(trades, yms) {
    const ok = trades.filter((t) => !t.bulk && t.kind !== '직거래');
    for (const months of [6, 12]) {
      const span = yms.slice(-months), from = `${span[0].slice(0, 4)}-${span[0].slice(4)}-01`;
      const prices = ok.filter((t) => t.date >= from).map((t) => t.price).sort((a, b) => a - b);
      if (prices.length >= HALF_FEW) {
        const q = (p) => { const k = (prices.length - 1) * p, i = Math.floor(k); return Math.round(prices[i] + (k - i) * ((prices[i + 1] ?? prices[i]) - prices[i])); };
        return { months: span.length, yms: span, n: prices.length, lo: q(0.25), hi: q(0.75), prices };
      }
      if (yms.length <= months) break;
    }
    return null;
  }

  const api = { rebase, rebaseMedian, middleHalf, apartmentNames, canonicalKey, normalizeRows, linkRents, candidateScore, searchEntries, regionSummary, jeonseIndicators, leaseOf, leaseSummary, apartmentList, isJeonse, apartmentDetail, markBulk, marketJeonse, aptKey, areaKey, PHASES, isCycle, kstToday };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Analyze = api;
})(typeof window !== 'undefined' ? window : globalThis);
