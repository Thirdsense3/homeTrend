/* homeTrend 프론트엔드 — 해시 라우팅 + Chart.js */
const app = document.getElementById('app');
const state = { meta: null, overview: {}, raw: {}, charts: [], sort: { overview: ['chg3m', -1], overviewJ: ['chg3m', -1], apts: ['count12m', -1] }, deal: 'sale', pv: { median: true, jeonse: true, policy: true }, ap: { mode: 'dots', jeonse: true, low: true, policy: true, band: true, budget: true }, idx: { codes: null, months: 12, slots: new Map() } };
// 정적 사이트(GitHub Pages): 빌드된 data/*.json을 읽는다. 로컬 서버: /api/* 를 호출한다
const STATIC = !!window.HT_STATIC;
const A = window.Analyze;

// ---------- 유틸 ----------
const api = async (p) => {
  const r = await fetch(p);
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(j?.error || r.statusText);
  if (!j) throw new Error('자료를 읽지 못했어요.'); // 200인데 JSON이 아닌 응답 (빈 자료로 넘기지 않는다)
  return j;
};

// ---------- 데이터 ----------
const getMeta = () => api(STATIC ? 'data/meta.json' : '/api/meta');
const getOverview = (code) => api(STATIC ? `data/overview/${code}.json` : `/api/overview/${code}`);
// 금리·주택가격 전망 심리 (한국은행). 키가 없어 파일이 없으면 null → 카드를 그리지 않는다
const getMacro = () => (state.macro ||= api(STATIC ? 'data/macro.json' : '/api/macro').catch(() => null));
// 주간 가격지수·매입자 거주지 (한국부동산원). 키가 없어 파일이 없으면 null → 해당 칸·카드를 그리지 않는다
const getReb = () => (state.rebPromise ||= api(STATIC ? 'data/reb.json' : '/api/reb').then((d) => (state.reb = d)).catch(() => (state.reb = null)));
const rebInd = (code) => state.reb?.regions?.[code]?.ind;
// 변화 파일 (scripts/build.js, lib/changes.js): 오늘 확인된 변화와 최근 30일 삭제·급등·국면 변화. 이력이 없는 빌드·로컬 서버는 null
const getChanges = () => (state.changesPromise ||= (STATIC && state.meta?.buildNo ? api('data/changes.json') : Promise.reject()).catch(() => null));
const getRecent = () => (state.recentPromise ||= (STATIC && state.meta?.buildNo ? api('data/changes-30d.json') : Promise.reject()).catch(() => null));
// 정책 자료 (data/policies.json, 로드맵 9번). 없거나 실패하면 null → 차트 표식·타임라인을 그리지 않는다
const getPolicies = () => (state.policyPromise ||= api(STATIC ? 'data/policies.json' : '/api/policies').then((d) => (state.policies = d)).catch(() => (state.policies = null)));
// 입주 예정 물량 (data/supply.json, 로드맵 20번, lib/supply.js). 없거나 실패하면 null → 카드를 그리지 않는다
const getSupply = () => (state.supplyPromise ||= api(STATIC ? 'data/supply.json' : '/api/supply').then((d) => (state.supply = d)).catch(() => (state.supply = null)));
// 호재 자료·역·단지 좌표 (로드맵 25번). 없거나 실패하면 null → 카드를 그리지 않는다. 실패는 기억하지 않아 다음 화면에서 다시 받는다
const optional = (key, path) => ((state.optional ||= {})[key] ||= api(path).catch(() => { delete state.optional[key]; return null; }));
const getDevelopments = () => optional('developments', STATIC ? 'data/developments.json' : '/api/developments');
const getRenewal = () => optional('renewal', STATIC ? 'data/renewal.json' : '/api/renewal');
const getStations = () => optional('stations', STATIC ? 'data/stations.json' : '/api/stations');
const getCoords = (code) => optional(`coords/${code}`, STATIC ? `data/coords/${code}.json` : `/api/coords/${code}`);
// 단지·면적별 공시가격 (로드맵 32번, lib/holding.js). 단지 화면과 후보 비교를 열 때 그 지역 것만 받는다
const getOfficial = (code) => optional(`official/${code}`, STATIC ? `data/official/${code}.json` : `/api/official/${code}`);
// 서울 단지별 관리비(일부 항목)와 주차 (로드맵 38번, lib/fees.js). 단지 화면과 후보 비교를 열 때 그 지역 것만 받는다
const getFees = (code) => optional(`fees/${code}`, STATIC ? `data/fees/${code}.json` : `/api/fees/${code}`);
const getForecasts = () => (state.forecastPromise ||= api(STATIC ? 'data/forecasts.json' : '/api/forecasts').then((d) => (state.forecasts = d)).catch(() => (state.forecasts = { status: 'unavailable', regions: {}, validation: {} })));

// ---------- 방문 측정 (개인정보처리방침 #/privacy, 규칙은 infra/functions/metrics/metrics.mjs) ----------
// 무작위 기기 ID와 행동 종류만 보낸다. 검색어·단지 이름·관심 목록은 보내지 않는다. API 주소(meta.api)가 없으면 아무것도 보내지 않는다
const metrics = {
  queue: [], timer: 0,
  get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
  set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (_) { /* 저장 불가 */ } },
  available: () => !!state.meta?.api && !!window.crypto?.randomUUID,
  off() { return this.get('homeTrend.metricsOff') === '1'; },
  setOff(off) { this.set('homeTrend.metricsOff', off ? '1' : null); if (off) this.queue = []; },
  device() {
    let d = this.get('homeTrend.device');
    if (!/^[0-9a-f-]{36}$/.test(d || '')) {
      d = crypto.randomUUID();
      this.set('homeTrend.device', d);
      if (this.get('homeTrend.device') !== d) return null; // 저장할 수 없는 브라우저는 매번 새 기기가 되므로 보내지 않는다
    }
    return d;
  },
  // 첫 방문 시각. 기기 기록이 서버에서 지워진 뒤 돌아와도 신규로 세지 않게 브라우저에 둔다.
  // 측정 전부터 관심단지·좋아요·테마를 저장해 둔 브라우저는 기존 사용자로 표시한다
  firstVisit() {
    let fv = this.get('homeTrend.firstVisit');
    if (!fv) {
      const old = ['homeTrend.watch', 'homeTrend.regionLikes', 'homeTrend.theme'].some((k) => this.get(k) != null);
      fv = old ? '2020-01-01T00:00:00.000Z' : new Date().toISOString();
      this.set('homeTrend.firstVisit', fv);
    }
    return fv;
  },
  track(type, p) {
    if (!this.available() || this.off()) return;
    this.queue.push({ id: crypto.randomUUID(), type, ...(p && { p }) });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 2000);
  },
  flush() {
    clearTimeout(this.timer);
    if (!this.queue.length || !this.available() || this.off()) return;
    const d = this.device();
    if (!d) { this.queue = []; return; }
    const fv = this.firstVisit(), m = matchMedia('(pointer: coarse)').matches ? 1 : 0;
    // text/plain 본문이라 사전 요청(CORS preflight) 없이 보낸다. 실패해도 화면에는 영향 없음
    while (this.queue.length) {
      fetch(`${state.meta.api}/events`, { method: 'POST', body: JSON.stringify({ d, fv, m, e: this.queue.splice(0, 30) }), keepalive: true }).catch(() => {});
    }
  },
  // 이 기기 기록 삭제: 서버 기록을 지우고 기기 ID를 새로 만든다
  async remove() {
    this.queue = [];
    const d = this.get('homeTrend.device');
    if (d) {
      const r = await fetch(`${state.meta.api}/devices/${d}`, { method: 'DELETE' });
      if (!r.ok) throw new Error(r.statusText || String(r.status));
    }
    this.set('homeTrend.device', null);
  },
};
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') metrics.flush(); });
// 첫 방문 판별은 이번 방문에서 관심단지·테마를 저장하기 전, 스크립트를 읽을 때 한 번 확정한다
metrics.firstVisit();
const buildId = () => (state.meta?.build ? `${state.meta.build.runNumber}.${state.meta.build.runAttempt}` : undefined);

const dateStr = (n) => { const s = String(n); return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`; };
function unpack(p, months, code) {
  const yms = p.yms.slice(-months);
  const from = Number(yms[0] + '01');
  const apts = p.apts;
  // 조회 기간 밖 단지도 포함해 옛 링크와 관심단지의 주소를 확인한다.
  // 전세에만 나오는 옛 이름은 대표 단지로 잇는다 (빌드에서 이미 이은 파일이면 그대로)
  const all = apts.map(([dong, apt, built, jibun]) => ({ dong, apt, jibun }));
  const soldIds = new Set(p.t.map((r) => r[0])), sold = all.filter((_, i) => soldIds.has(i));
  (state.complexes ||= {})[code] = A.linkRents(code, all, sold);
  const link = (rows) => A.linkRents(code, A.normalizeRows(code, rows), sold);
  // firstSeen: 이 거래를 처음 확인한 데이터 빌드 번호 (0 = 이력을 쌓기 전부터 있던 거래)
  // 조회 기간(완성된 달) 뒤의 거래는 이번 달(신고 진행 중) 거래다. 지표·차트에 섞이지 않게 partial로 따로 둔다
  const to = Number(p.yms[p.yms.length - 1] + '31');
  const tradeRows = p.t.filter((r) => r[1] >= from).map(([i, d, a, floor, price, direct, source, firstSeen]) => ({
    dong: apts[i][0], apt: apts[i][1], built: apts[i][2], jibun: apts[i][3],
    sourceApt: p.names?.[source] || apts[i][1],
    date: dateStr(d), area: a / 100, floor, price, kind: direct ? '직거래' : '중개거래', firstSeen: firstSeen || 0, partial: d > to,
  }));
  const trades = tradeRows.filter((t) => !t.partial), partial = tradeRows.filter((t) => t.partial);
  // 전세도 같다: 이번 달 전세는 partialRents로 떼어 전세 보기 단지 화면의 목록에만 쓴다
  const pubs = new Set(p.pub); // 공공임대로 보이는 전세의 순서 번호 (lib/pack.js)
  const rentRows = p.j.map((r, n) => [r, pubs.has(n)]).filter(([r]) => r[1] >= from).map(([[i, d, a, floor, deposit, source, lease, prev], pub]) => ({
    dong: apts[i][0], apt: apts[i][1], built: apts[i][2], jibun: apts[i][3],
    sourceApt: p.names?.[source] || apts[i][1],
    date: dateStr(d), area: a / 100, floor, deposit, monthly: 0, partial: d > to,
    lease: lease === 1 ? '신규' : lease >= 2 ? '갱신' : '', renewRight: lease === 3, prev: prev || 0, pub,
  }));
  const rents = rentRows.filter((r) => !r.partial), partialRents = rentRows.filter((r) => r.partial);
  return { yms, trades: A.normalizeRows(code, trades), partial: A.normalizeRows(code, partial), rents: link(rents), partialRents: link(partialRents) };
}
// 지역 원본은 한 번 받아 메모리에 두고, 지역·단지 화면 모두 여기서 계산
async function getRaw(code, months) {
  const k = `${code}:${months}`;
  if (!state.raw[k]) {
    state.raw[k] = (STATIC
      ? (state.raw[code] ||= api(`data/region/${code}.json`)).then((p) => unpack(p, months, code))
      : api(`/api/raw/${code}?months=${months}`).then((p) => unpack(p, months, code))
    ).catch((e) => { delete state.raw[k]; delete state.raw[code]; throw e; });
  }
  return state.raw[k];
}
// brokerOnly: 직거래(가족 간 거래 등 시세와 동떨어질 수 있는 거래)를 빼고 계산
// jeonse: 단지 목록을 전세 거래(보증금)로 만든다. 지역 전세 지표처럼 일괄 계약과 공공임대로 보이는 계약은 뺀다 (A.marketJeonse)
async function getRegion(code, months, brokerOnly, jeonse) {
  const raw = await getRaw(code, months);
  const trades = brokerOnly ? raw.trades.filter((t) => t.kind !== '직거래') : raw.trades;
  const summary = A.regionSummary(raw.yms, trades, raw.rents);
  const pubs = raw.rents.filter((t) => t.pub);
  summary.indicators.candidate = hasMissing(code) ? null : A.candidateScore(summary.indicators, summary.series);
  if (jeonse) {
    const apartments = A.apartmentList(A.marketJeonse(raw.rents), 'deposit', () => false), listed = new Set(apartments.map((r) => r.key));
    return { ...summary, apartments, pubCount: pubs.length, pubApts: new Set(pubs.map(A.aptKey).filter((k) => !listed.has(k))).size };
  }
  const partial = brokerOnly ? raw.partial.filter((t) => t.kind !== '직거래') : raw.partial;
  return { ...summary, apartments: withPartial(A.apartmentList(trades), partial), pubCount: pubs.length };
}
// 단지 목록에 이번 달(신고 진행 중) 거래를 더한다: 거래 수와 최근 거래만. 평당가·시세·최고가는 지난달까지로 둔다.
// 이번 달에만 거래가 있는 단지도 목록에 넣고 가격 칸은 비워 둔다
function withPartial(list, partial) {
  const by = new Map();
  for (const t of A.markBulk(partial)) {
    if (t.bulk) continue;
    const k = A.aptKey(t);
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(t);
  }
  const latest = (ts) => ts.reduce((a, b) => (b.date > a.date ? b : a));
  const out = list.map((r) => {
    const p = by.get(r.key);
    if (!p) return r;
    by.delete(r.key);
    const last = latest(p);
    return { ...r, partialCount: p.length, count12m: r.count12m + p.length, lastDate: last.date, lastPrice: last.price, lastArea: last.area, lastPartial: true };
  });
  for (const [key, p] of by) {
    const last = latest(p);
    out.push({
      key, apt: last.apt, dong: last.dong, built: last.built, jibun: last.jibun, count: p.length, count12m: p.length, partialCount: p.length,
      mainArea: null, recentPrice: null, peakPrice: null, peakDate: null, fromPeak: null, ppy: null,
      lastDate: last.date, lastPrice: last.price, lastArea: last.area, lastPartial: true, bulk: 0,
    });
  }
  return out;
}
// partial: 이번 달(신고 진행 중) 거래. 시세·차트·지표에는 쓰지 않고 목록에서만 따로 표시한다
// jeonseOk: 전세 보기. 매매가 없거나 일괄 거래뿐이어도 전세 거래(이번 달 포함)가 있으면 단지를 보여 준다
async function getApt(code, key, months, jeonseOk) {
  const { yms, trades, partial, rents, partialRents } = await getRaw(code, months);
  key = A.canonicalKey(code, key, state.complexes?.[code]);
  const both = A.markBulk([...trades, ...partial].filter((x) => A.aptKey(x) === key)).sort((a, b) => a.date.localeCompare(b.date));
  const t = both.filter((x) => !x.partial);
  // 전세에는 일괄 표시(bulk)와 공공임대로 보이는 표시(pub)가 붙어 있다. 목록에는 모두 두고, 시세는 inMarket인 것으로만 구한다
  const allRents = A.markBulk([...rents, ...partialRents].filter((x) => A.aptKey(x) === key && A.isJeonse(x)), () => true).sort((a, b) => a.date.localeCompare(b.date));
  const r = allRents.filter((x) => !x.partial), pr = allRents.filter((x) => x.partial);
  const jn = r.filter(A.isJeonse).length, pjn = pr.filter(A.isJeonse).length;
  if (!(jeonseOk && (jn || pjn))) {
    const hint = jn + pjn ? ` (전세 ${jn + pjn}건은 위에서 '전세'로 바꾸면 볼 수 있어요)` : '';
    if (!t.length && both.length) throw new Error(`이번 달(신고 진행 중) 거래 ${both.length}건만 있는 단지예요. 시세·차트는 신고가 끝나는 다음 달부터 계산해요${hint}`);
    if (!t.length) throw new Error(`해당 기간에 ${jn ? '매매 ' : ''}거래가 없는 단지예요${hint}`);
    if (t.every((x) => x.bulk)) throw new Error(`해당 기간에 일괄 거래(통매각)만 있어 시세를 계산할 수 없는 단지예요${hint}`);
  }
  const last = t[t.length - 1] || r[r.length - 1] || both[both.length - 1] || pr[pr.length - 1];
  const cur = both.filter((x) => x.partial);
  // 평형 목록: 시세·차트는 지난달까지로 계산하되, 이번 달에만 거래가 있는 평형도 고를 수 있게 뒤에 붙인다 (partialOnly)
  const { areas } = A.apartmentDetail(yms, t, r);
  const curCount = (area) => cur.filter((x) => A.areaKey(x.area) === area).length;
  areas.forEach((a) => { a.partialCount = curCount(a.area); });
  for (const area of new Set(cur.map((x) => A.areaKey(x.area)))) {
    if (!areas.some((a) => a.area === area)) areas.push({ area, count: 0, partialCount: curCount(area), partialOnly: true });
  }
  // 이번 달 전세만 있는 평형도 전세 보기에서 고를 수 있게 붙인다 (jeonseOnly: 매매 보기에서는 뺀다)
  for (const area of new Set(pr.filter(A.isJeonse).map((x) => A.areaKey(x.area)))) {
    if (!areas.some((a) => a.area === area)) areas.push({ area, count: 0, partialCount: 0, partialOnly: true, jeonseOnly: true });
  }
  return {
    apt: { key, name: last.apt, dong: last.dong, jibun: last.jibun, built: last.built },
    areas,
    trades: t,
    partial: cur,
    rents: r,
    partialRents: pr,
  };
}
// 정적 사이트는 빌드한 기간까지만 선택 가능. 지표는 months(5년), 지역 데이터 파일은 historyMonths(10년)까지 담는다
const monthOpts = (opts) => (STATIC ? opts.filter(([m]) => m <= (state.meta.historyMonths || state.meta.months)) : opts);

const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
// '#rrggbb'(또는 '#rgb') 색에 투명도를 붙인 rgba 문자열. 캔버스 그라디언트용
const withAlpha = (hex, a) => {
  const h = hex.replace('#', ''), f = h.length === 3 ? [...h].map((c) => c + c).join('') : h.slice(0, 6);
  return `rgba(${parseInt(f.slice(0, 2), 16)}, ${parseInt(f.slice(2, 4), 16)}, ${parseInt(f.slice(4, 6), 16)}, ${a})`;
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PYEONG = 3.305785;
// 면적 표시 단위: ㎡(기본) 또는 평. 상단에서 고르고 이 브라우저에 기억한다 (initUnit)
// 평은 두 가지를 함께 적는다: 전용면적을 그대로 바꾼 '전용 N평'과, 흔히 부르는 공급면적 기준 '약 N평형'.
// 실거래 자료에는 전용면적만 있어 평형은 전용률 75%(공급 = 전용 × 4/3)로 어림한다. 단지마다 공용면적이 달라 1~2평 틀릴 수 있다
const isPy = () => state.unit === 'py';
const pyOf = (a) => Number(a) / PYEONG;
const pyType = (a) => Math.round((Number(a) * 4) / 3 / PYEONG);
// short: 버튼·표처럼 좁은 곳 ('25.7평·34평형')
function fmtArea(a, short = false) {
  if (a == null || a === '' || !(Number(a) > 0)) return '–';
  if (!isPy()) return `${a}㎡`;
  return short ? `${pyOf(a).toFixed(1)}평·${pyType(a)}평형` : `전용 ${pyOf(a).toFixed(1)}평 · 약 ${pyType(a)}평형`;
}
const AREA_NOTE = '평형은 전용면적에서 어림한 값이에요 (전용률 75% 가정, 단지마다 1~2평 다를 수 있어요)';

function fmtEok(v) { // 만원 → "12억 3,000"
  if (v == null) return '–';
  v = Math.round(v);
  const eok = Math.floor(v / 10000), rest = v % 10000;
  if (!eok) return `${rest.toLocaleString()}만`;
  return rest ? `${eok}억\u00a0${rest.toLocaleString()}` : `${eok}억`; // 줄이 바뀌어도 금액이 나뉘지 않게 (nbsp)
}
const fmtWon = (v) => (v == null ? '–' : `${fmtEok(v).replace(/(\d)$/, '$1만')}\u00a0원`); // 문장에 쓰는 금액: "3억 6,000만 원"
const fmtMan = (v) => (v == null ? '–' : `${Math.round(v).toLocaleString()}만`);
const manOr = (v) => (v > 0 && Math.round(v) < 1 ? '1만 미만' : fmtMan(v));
const fmtPct = (x, d = 1) => (x == null ? '–' : `${(x * 100).toFixed(d)}%`);
function delta(x, d = 1) {
  if (x == null) return '<span class="muted">–</span>';
  if (Math.abs(x) * 100 < 0.5 * 10 ** -d) return `<span class="muted">${(0).toFixed(d)}%</span>`;
  return x > 0 ? `<span class="up">▲\u00a0${(x * 100).toFixed(d)}%</span>` : `<span class="down">▼\u00a0${(-x * 100).toFixed(d)}%</span>`;
}
// 옅은 바탕색 (style.css .tone-*, .heat). 방향은 늘 ▲▼나 글자가 함께 전한다. 0에 가까우면 칠하지 않는다
const tone = (x) => (x == null || Math.abs(x) < 0.003 ? '' : x > 0 ? ' tone-up' : ' tone-down');
const HEAT = { chg3m: [0.003, 0.015, 0.04], chg12m: [0.01, 0.06, 0.15] }; // 이 크기부터 1·2·3단계
const heat = (x, k) => { const n = x == null ? 0 : HEAT[k].filter((v) => Math.abs(x) >= v).length; return n ? `<span class="heat ${x > 0 ? 'u' : 'd'}${n}">${delta(x)}</span>` : delta(x); };
const fmtYm = (ym) => (ym ? `${ym.slice(2, 4)}.${ym.slice(4)}` : '–');
const fmtDate = (d) => (d ? `${d.slice(2, 4)}.${d.slice(5, 7)}.${d.slice(8, 10)}` : '–'); // 2026-10-05 → 26.10.05
const tsLabel = (v) => { const d = new Date(v); return `${String(d.getUTCFullYear()).slice(2)}.${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
// 아이콘 (public/icons.svg, lucide). 뜻은 늘 옆 글자나 단추의 이름표가 전하므로 화면을 읽어 주는 기기에서는 숨긴다
const icon = (name) => `<svg class="ic" aria-hidden="true"><use href="icons.svg#${name}"/></svg>`;
// 꼭 필요한 한 줄만 보이고 나머지는 '자세히'로 편다. 링크는 short에 넣지 않는다 (summary 안의 링크는 누르기 어렵다)
const fold = (short, long) => (long ? `<details class="fold"><summary>${short} </summary><p>${long}</p></details>` : `<p class="muted tv-note">${short}</p>`);
// ⓘ 설명 말풍선: 데스크톱은 마우스를 올리면, 모바일은 누르면 (아래쪽 시트로) 보인다. 긴 설명 문단 대신 쓴다
const tip = (text) => `<button type="button" class="tip" aria-label="설명 보기" aria-description="${esc(text)}" data-tip="${esc(text)}">${icon('info')}</button>`;
document.addEventListener('click', (e) => {
  const t = e.target.closest('.tip');
  document.querySelectorAll('.tip.open').forEach((x) => x !== t && x.classList.remove('open'));
  if (t) { t.classList.remove('hush'); t.classList.toggle('open'); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('.tip.open, .tip:hover').forEach((x) => { x.classList.remove('open'); x.classList.add('hush'); x.addEventListener('pointerleave', () => x.classList.remove('hush'), { once: true }); }); });
// 화면을 열지 못했을 때: 무엇이 안 됐는지와 다음에 할 수 있는 일을 함께 보인다
const failCard = (msg, title = '화면을 열지 못했어요') => `<h1>${esc(title)}</h1><div class="card" role="alert"><p class="err" style="margin:0 0 12px">${esc(msg)}</p><div class="row"><button type="button" class="btn primary" data-reload>다시 불러오기</button><a href="#/">시세 화면으로 가기</a></div></div>`;
document.addEventListener('click', (e) => { if (e.target.closest('[data-reload]')) location.reload(); });
// 주제 조사: 마지막 한글 글자에 받침이 있으면 '은', 없으면 '는' (양평군은 / 강남구는)
function topic(word) {
  const c = [...String(word)].reverse().find((ch) => ch >= '가' && ch <= '힣');
  return c && (c.charCodeAt(0) - 0xac00) % 28 ? '은' : '는';
}
// 문장 안의 변화율. 방향은 뒤따르는 말(올랐어요·내렸어요)이 전한다
const pctSpan = (x, d = 1) => `<span class="${x > 0 ? 'up' : 'down'}">${Math.abs(x * 100).toFixed(d)}%</span>`;
// 데이터를 기다리는 동안 보여 줄 회색 틀
const skeleton = (note = '') => `<div class="sk sk-title"></div><div class="sk sk-line"></div><div class="kpis">${'<div class="sk sk-kpi"></div>'.repeat(4)}</div><div class="sk sk-chart"></div>${note ? `<p class="muted" style="font-size:var(--fs-sm)">${note}</p>` : ''}`;
// 국면 이름: 벌집순환 국면(1~6)만 번호를 붙인다. 거래량이 평년 수준인 상태(0·7·8)는 가격 방향만 적는다
// 거래량 기준 이름: 지표가 실제로 쓴 완성월 수 (최대 36, 조회 기간이 짧으면 그만큼. lib/analyze.js volLongN)
const volBase = (ind) => `${ind?.volLongN ?? 36}개월 중위`;
const PHASE_RULE = '가격은 3개월 변화 ±1.5%, 거래량은 최근 3개월 월평균 ÷ 과거 최대 36개월(조회 기간이 짧으면 그만큼)의 월 거래량 중위값 ±15%를 넘을 때 방향이 있다고 봐요.';
const phaseTitle = (p) => `${A.isCycle(p.id) ? `${p.id}국면 ` : ''}${p.name}`;
const phaseTone = (p) => (/가격↑/.test(p.desc) ? 'tone-up' : /가격↓/.test(p.desc) ? 'tone-down' : 'tone-flat');
const phaseChip = (p) => (p ? `<span class="phase" title="${esc(`${p.note}. ${PHASE_RULE}`)}"><b>${esc(phaseTitle(p))}</b><span class="muted">${esc(p.desc)}</span></span>` : '<span class="muted">–</span>');

// 관심단지 (브라우저 저장). checked: 마지막으로 확인한 데이터 빌드 번호(meta.buildNo)
// → 그 뒤 빌드에서 처음 확인된 거래를 '새로 확인된 거래'로 표시한다 (계약일이 지난 거래가 늦게 신고돼도 잡힌다)
// 예전 seen(마지막으로 본 계약일)은 버리고, 전환 뒤 첫 방문의 빌드부터 다시 센다 (adopt)
// area: 관심 평형(A.areaKey 값). 없으면 주력 평형으로 요약한다. months: 단지 화면 조회 기간
// 동기화 코드를 연결했으면 저장할 때마다 서버에 맞춘다 (sync). quiet: 서버에서 받은 목록을 쓸 때
const isArea = (a) => typeof a === 'string' && /^\d+(\.\d+)?$/.test(a);
const watch = {
  list() {
    try {
      const raw = JSON.parse(localStorage.getItem('homeTrend.watch'));
      if (!Array.isArray(raw)) return [];
      const merged = new Map();
      for (const w of raw) {
        if (!w || typeof w.code !== 'string' || typeof w.key !== 'string') continue;
        const key = A.canonicalKey(w.code, w.key, w.jibun ? [{ dong: w.key.split('|')[0], apt: w.key.split('|').slice(1).join('|'), jibun: w.jibun }] : state.complexes?.[w.code]);
        const old = merged.get(`${w.code}:${key}`);
        const checked = [old?.checked, w.checked].filter(Number.isInteger);
        const area = isArea(w.area) ? w.area : isArea(old?.area) ? old.area : undefined;
        merged.set(`${w.code}:${key}`, { ...w, key, name: key.split('|').slice(1).join('|'), checked: checked.length ? Math.min(...checked) : undefined, area });
      }
      return [...merged.values()];
    } catch (_) { return []; }
  },
  save(l, quiet) { try { localStorage.setItem('homeTrend.watch', JSON.stringify(l)); } catch (_) { /* 저장 불가 */ } if (!quiet) sync.schedule(); },
  get(code, key) { key = A.canonicalKey(code, key, state.complexes?.[code]); return this.list().find((w) => w.code === code && w.key === key) || null; },
  has(code, key) { return !!this.get(code, key); },
  toggle(item) {
    item = { ...item, key: A.canonicalKey(item.code, item.key, state.complexes?.[item.code]), checked: state.meta?.buildNo || undefined };
    let l = this.list();
    l = this.has(item.code, item.key) ? l.filter((w) => !(w.code === item.code && w.key === item.key)) : [...l, item];
    this.save(l);
    const on = this.has(item.code, item.key);
    // a: 관심 평형까지 골라 저장했는지 (어떤 평형인지는 보내지 않는다)
    metrics.track(on ? 'watch_add' : 'watch_remove', { n: this.list().length, ...(on && { a: item.area ? 1 : 0 }) });
    return on;
  },
  // 관심 평형 저장·변경 (저장된 단지만)
  setArea(code, key, area) {
    key = A.canonicalKey(code, key, state.complexes?.[code]);
    const l = this.list();
    const w = l.find((x) => x.code === code && x.key === key);
    if (!w || w.area === area) return;
    w.area = area;
    this.save(l);
    metrics.track('watch_area');
  },
  // 단지 화면에서 고른 조회 기간을 기억한다 (저장된 단지만)
  setMonths(code, key, months) {
    key = A.canonicalKey(code, key, state.complexes?.[code]);
    const l = this.list();
    const w = l.find((x) => x.code === code && x.key === key);
    if (!w || w.months === months) return;
    w.months = months;
    this.save(l);
  },
  // 확인 표시: 이 빌드까지 들어온 거래는 본 것으로 한다 (code 없이 부르면 전체)
  markChecked(code, key, no) {
    if (!no) return;
    if (code) key = A.canonicalKey(code, key, state.complexes?.[code]);
    const l = this.list();
    let changed = false;
    for (const w of l) if ((!code || (w.code === code && w.key === key)) && !(w.checked >= no)) { w.checked = no; changed = true; }
    if (changed) this.save(l);
  },
  // 빌드 번호로 바꾸기 전에 저장한 항목(seen만 있음)은 지금 빌드부터 센다. 전환 첫날 늦은 신고가 한꺼번에 새 거래로 뜨지 않게
  adopt(no) {
    if (!no) return;
    let raw;
    try { raw = JSON.parse(localStorage.getItem('homeTrend.watch')); } catch (_) { return; }
    if (!Array.isArray(raw) || !raw.some((w) => w && (!Number.isInteger(w.checked) || 'seen' in w))) return;
    this.save(this.list().map(({ seen, ...w }) => ({ ...w, checked: Number.isInteger(w.checked) ? w.checked : no })));
  },
};

// ---------- 관심 목록 동기화 코드 (로드맵 5번, 규칙은 infra/functions/sync/sync.mjs) ----------
// 브라우저 목록이 먼저 저장되고 서버는 나중에 맞춘다. 서버가 없거나 실패해도 저장은 그대로이고, 다음 동기화 때 다시 보낸다.
// 항목: 관심단지 w:<지역>:<단지 키> = { name, jibun, region, area, months }, 좋아요한 지역 r:<지역> = {}. 마지막 확인 빌드(checked)는 기기마다 따로
// homeTrend.sync: { code, rev: 마지막으로 받은 서버 리비전, snap: 그때 서버 목록 { id: { r, v } | { r, d } }, at: 받은 시각(표시용) }
// → 지금 목록과 snap의 차이가 보낼 변경이고, 항목마다 snap의 리비전(from)을 함께 보내 서버가 충돌을 판정한다. 기기 시각으로 정하지 않는다
// homeTrend.syncHeld: { reason, changes: [{ id, v, name }] } 서버에 바로 반영하지 않고 사용자 확인을 기다리는 이 기기 변경
//   conflict: 같은 항목을 다른 기기가 먼저 바꿈 / stale: 오래 동기화하지 않아 서버 목록을 먼저 받음 / link: 연결할 때 이 기기에만 있던 항목
//   vault: 비밀번호를 넣어 다른 기기의 내 조건을 받았는데 이 기기에서 따로 입력한 값과 다름
// 암호문 항목 x:profile 등 (로드맵 22번 2단계): 값은 lib/vault.js의 암호문 상자. homeTrend.sealed에 { id: 상자 }로 두고,
// 다른 항목처럼 리비전으로만 맞춘다(서버는 내용을 볼 수 없다). 상자를 열고 만드는 일은 profileVault(아래 '내 조건')가 한다
const SYNC_MONTHS = [36, 60, 120, 192]; // APT_MONTHS
const SYNC_BATCH = 100; // 요청 하나에 담는 변경 수 (서버 MAX_CHANGES 300·본문 64KB 안)
const SYNC_BYTES = 48 * 1024; // 요청 하나의 변경 크기 (본문 64KB 안. 암호문 항목은 하나에 16KB까지)
const sealed = {
  KEY: 'homeTrend.sealed',
  read() { try { const v = JSON.parse(localStorage.getItem(this.KEY)); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch (_) { return {}; } },
  write(v) { try { if (Object.keys(v).length) localStorage.setItem(this.KEY, JSON.stringify(v)); else localStorage.removeItem(this.KEY); } catch (_) { /* 저장 불가 */ } },
  get(id) { return this.read()[id] || null; },
  set(id, box, quiet) { const v = this.read(); if (box) v[id] = box; else delete v[id]; this.write(v); if (!quiet) sync.schedule(); },
};
const isSealedBox = (b) => !!b && typeof b === 'object' && typeof b.ct === 'string' && typeof b.salt === 'string';
const syncSame = (a, b) => JSON.stringify(a ?? null, Object.keys(a ?? {}).sort()) === JSON.stringify(b ?? null, Object.keys(b ?? {}).sort());
const fmtCode = (c) => c.replace(/(.{5})(?=.)/g, '$1-');
const SEALED_NAMES = { profile: '내 조건 (암호화)', weights: '점수 가중치 (암호화)', memo: '임장 메모 (암호화)' };
// 임장 메모는 단지마다 항목이 따로라 단지 이름을 붙인다 (x:memo:<지역>:<동|단지명>)
const sealedName = (id) => `${id.startsWith('x:memo:') ? `${id.split('|').slice(1).join('|')} ` : ''}${SEALED_NAMES[id.split(':')[1]] || id}`;
const sync = {
  KEY: 'homeTrend.sync', HELD: 'homeTrend.syncHeld',
  timer: 0, busy: null, again: false, lastRun: 0, status: '', notice: '',
  read(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (_) { return null; } },
  write(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* 저장 불가 */ } },
  available: () => !!state.meta?.api,
  conf() { const c = this.read(this.KEY); return c && typeof c.code === 'string' && c.snap && typeof c.snap === 'object' ? c : null; },
  held() { const h = this.read(this.HELD); return h && Array.isArray(h.changes) && h.changes.length ? h : null; },
  // 지금 브라우저 목록 → 동기화 항목. 서버가 받지 않는 형식은 빼서 요청 전체가 거부되지 않게 한다
  local() {
    const m = new Map();
    for (const w of watch.list()) {
      if (!/^\d{5}$/.test(w.code) || !w.key || w.key.length > 120 || !w.name || w.name.length > 100) continue;
      const v = { name: w.name };
      for (const k of ['jibun', 'region']) if (typeof w[k] === 'string' && w[k].length <= 40) v[k] = w[k];
      if (isArea(w.area) && /^\d{1,4}(\.\d{1,2})?$/.test(w.area)) v.area = w.area;
      if (SYNC_MONTHS.includes(w.months)) v.months = w.months;
      m.set(`w:${w.code}:${w.key}`, v);
    }
    for (const c of regionLikes.list()) if (/^\d{5}$/.test(c)) m.set(`r:${c}`, {});
    for (const [id, box] of Object.entries(sealed.read())) if (id.startsWith('x:') && isSealedBox(box)) m.set(id, box);
    return m;
  },
  // 동기화 항목 → 브라우저 목록. 기존 순서를 지키고 새 항목은 뒤에 붙인다. 새로 받은 단지는 지금 빌드부터 새 거래를 센다
  setLocal(items) {
    const old = new Map(watch.list().map((w) => [`w:${w.code}:${w.key}`, w]));
    const no = state.meta?.buildNo || undefined;
    const ids = [...old.keys(), ...regionLikes.list().map((c) => `r:${c}`), ...items.keys()];
    const list = [], likes = [];
    for (const id of new Set(ids)) {
      if (!items.has(id)) continue;
      const [kind, code, ...rest] = id.split(':');
      if (kind === 'r') likes.push(code);
      else if (kind === 'w') list.push({ code, key: rest.join(':'), ...items.get(id), checked: old.get(id)?.checked ?? no });
    }
    watch.save(list, true);
    regionLikes.save(likes, true);
    // 암호문 항목: 바뀐 것만 쓰고 알린다(받은 상자를 열어 내 조건에 반영하는 건 onSealed)
    const before = sealed.read();
    const after = Object.fromEntries([...items].filter(([id, v]) => id.startsWith('x:') && isSealedBox(v)));
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((id) => !syncSame(before[id], after[id]));
    if (changed.length) { sealed.write(after); this.onSealed?.(changed); }
  },
  onSealed: null, // (바뀐 암호문 항목 id 목록) → 내 조건 화면이 받은 상자를 연다
  onDropped: null, // 연결을 끊거나 다른 코드로 바꿀 때 → 이전 코드와 맞춘 기준을 지운다
  onRotated: null, // 코드를 재발급한 뒤 → 그동안 보내지 못한 입력을 새 코드로 보낸다
  onConnected: null, // 코드를 만들거나 연결한 뒤 → 비밀번호가 있고 서버에 내 조건이 없으면 암호화해 올린다
  serverItems(items) { return new Map(Object.entries(items || {}).filter(([, it]) => !it.d).map(([id, it]) => [id, it.v])); },
  pending(c, local = this.local()) {
    const out = [];
    for (const id of new Set([...local.keys(), ...Object.keys(c.snap)])) {
      const s = c.snap[id];
      const v = local.has(id) ? local.get(id) : null;
      if (!syncSame(v, s && !s.d ? s.v : null)) out.push({ id, v, from: s?.r || 0 });
    }
    return out;
  },
  async call(op, body) {
    const text = JSON.stringify(body);
    // text/plain 본문이라 사전 요청(CORS preflight) 없이 보낸다. 코드는 주소가 아니라 본문에만 담는다
    const r = await fetch(`${state.meta.api}/sync/${op}`, { method: 'POST', body: text, keepalive: text.length < 60000 });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || r.statusText || String(r.status)); e.status = r.status; throw e; }
    return j;
  },
  // 바뀐 게 있을 때만 잠시 모아서 보낸다
  schedule() {
    const c = this.conf();
    if (!c || !this.available() || !this.pending(c).length) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), 1500);
  },
  run() {
    clearTimeout(this.timer);
    if (!this.conf() || !this.available()) return Promise.resolve();
    if (this.busy) { this.again = true; return this.busy; }
    this.busy = this.push().finally(() => {
      this.busy = null;
      if (this.again) { this.again = false; this.run(); }
    });
    return this.busy;
  },
  async push() {
    const c = this.conf();
    const sent = this.local();
    const all = this.pending(c, sent);
    // 변경이 많으면 나눠 보낸다. 삭제를 먼저 보내 중간 상태에서도 서버 항목 수 상한을 넘지 않게 한다
    // 본문 크기도 나눠 본다(암호문 항목은 하나가 커서 개수만으로는 64KB를 넘을 수 있다)
    const changes = [];
    let bytes = 0;
    for (const x of [...all.filter((y) => !y.v), ...all.filter((y) => y.v)]) {
      const n = JSON.stringify(x).length;
      if (changes.length >= SYNC_BATCH || (changes.length && bytes + n > SYNC_BYTES)) break;
      changes.push(x);
      bytes += n;
    }
    this.lastRun = Date.now();
    this.setStatus('syncing');
    let j;
    try {
      j = await this.call('push', { code: c.code, base: c.rev, changes });
    } catch (e) {
      if (this.conf()?.code !== c.code) return; // 그 사이 다른 코드로 연결했다. 이전 코드의 오류로 새 연결을 끊지 않는다
      if (e.status === 404) this.drop('이 동기화 코드는 재발급·삭제됐거나 1년간 쓰지 않아 없어졌어요. 연결을 끊었고, 목록은 이 브라우저에 그대로 있어요.');
      else this.setStatus('error');
      return;
    }
    if (this.conf()?.code !== c.code) return; // 그 사이 연결을 바꿨다
    const byId = new Map(changes.map((x) => [x.id, x]));
    // 오래된 기기: 아직 보내지 않은 변경까지 모두 확인을 받는다 (다음 묶음이 확인 없이 적용되지 않게)
    const unsent = j.stale ? new Set() : new Set(all.filter((x) => !byId.has(x.id)).map((x) => x.id));
    const conflicts = new Set(j.stale ? [] : (j.conflicts || []).map((x) => x.id).filter((id) => byId.has(id)));
    if (j.stale) this.hold('stale', all, c);
    else if (conflicts.size) {
      // 보내는 동안 또 바꿨으면 그 값을 기다리게 한다
      const now = this.local();
      this.hold('conflict', [...conflicts].map((id) => ({ id, v: now.get(id) ?? null })), c);
      metrics.track('sync', { k: 'conflict' });
    }
    this.adopt(c.code, j, sent, { batch: new Set(byId.keys()), unsent, conflicts });
    if (unsent.size) this.again = true; // 남은 묶음을 이어서 보낸다
    this.setStatus('ok');
  },
  // 서버 목록을 받아 브라우저 목록에 쓴다. 보내는 동안 이 기기에서 또 바꾼 항목과 아직 보내지 않은 항목(unsent)은 그대로 두고 다음에 보낸다.
  // 이번 묶음(batch)에 없던 그런 항목은 snap에 원래 기준 리비전을 남긴다. 최신 리비전으로 바꾸면 다음 요청이 다른 기기의 변경을 충돌 없이 덮어쓴다.
  // 충돌 난 항목(conflicts)은 서버 값을 보여 주고, 이 기기 값은 hold로 확인을 기다린다
  adopt(code, j, sent, { batch = new Set(), unsent = new Set(), conflicts = new Set() } = {}) {
    const now = this.local();
    const next = this.serverItems(j.items);
    const before = this.conf()?.snap || {};
    const snap = { ...j.items };
    // 아직 보내지 않은 삭제는 지금 목록에도 보낸 목록에도 없으므로 unsent도 함께 본다
    for (const id of new Set([...now.keys(), ...sent.keys(), ...unsent])) {
      if (conflicts.has(id) || (!unsent.has(id) && syncSame(now.get(id), sent.get(id)))) continue;
      if (now.has(id)) next.set(id, now.get(id)); else next.delete(id);
      if (!batch.has(id)) { if (before[id]) snap[id] = before[id]; else delete snap[id]; }
    }
    this.write(this.KEY, { code, rev: j.rev, snap, at: Date.now() });
    const changed = next.size !== now.size || [...next].some(([id, v]) => !now.has(id) || !syncSame(v, now.get(id)));
    if (changed) this.setLocal(next);
    this.schedule();
    if (changed && location.hash.startsWith('#/watch')) route();
    if (changed && document.getElementById('mine')) redrawMine(); // 첫 화면
    if (changed) { state.idx.redraw?.(); state.redrawPolicy?.(); } // 좋아요·관심단지로 지역을 고르는 곳
  },
  // 사용자 확인을 기다리는 변경. 이름은 지금(서버 값으로 바뀌기 전) 목록에서 찾아 둔다
  hold(reason, changes, c) {
    if (!changes.length) return;
    const local = this.local();
    const named = changes.map(({ id, v }) => {
      const s = c?.snap?.[id];
      return { id, v, name: id.startsWith('r:') ? regionOf(id.slice(2))?.name || id.slice(2) : id.startsWith('x:') ? sealedName(id) : (v || local.get(id) || (s && s.v))?.name || id.split(':').slice(2).join(':') };
    });
    // 같은 항목이 이미 기다리고 있으면 새 변경으로 바꾼다
    const prev = (this.held()?.changes || []).filter((x) => !named.some((n) => n.id === x.id));
    this.write(this.HELD, { reason, changes: [...prev, ...named] });
  },
  // 기다리던 변경 적용: 브라우저 목록에 쓰고 보낸다 (snap에 지금 서버 리비전이 있으므로 이번에는 적용된다)
  // 지금 비밀번호와 다른 키로 잠근 암호문은 보내지 않고 계속 기다리게 한다. 보내면 바꾸기 전 비밀번호가 되살아난다
  applyHeld() {
    const h = this.held();
    if (!h) return;
    const stay = h.changes.filter((x) => !this.canApply(x));
    this.write(this.HELD, stay.length ? { ...h, changes: stay } : null);
    const next = this.local();
    for (const { id, v } of h.changes.filter((x) => !stay.includes(x))) { if (v) next.set(id, v); else next.delete(id); }
    this.setLocal(next);
    this.run();
  },
  usable: null, // (항목 id, 암호문) → 지금 비밀번호로 잠근 것인지
  canApply({ id, v }) { return !v || !id.startsWith('x:') || !this.usable || this.usable(id, v); },
  discardHeld() { this.write(this.HELD, null); },
  // 새 코드: 지금 목록을 올린다
  async create() {
    const j = await this.call('create', { changes: [...this.local()].map(([id, v]) => ({ id, v, from: 0 })) });
    this.write(this.KEY, { code: j.code, rev: j.rev, snap: j.items, at: Date.now() });
    this.write(this.HELD, null);
    metrics.track('sync', { k: 'create' });
    this.onConnected?.();
  },
  // 다른 기기의 코드에 연결: 서버 목록을 받고, 이 기기에만 있거나 값이 다른 항목은 합칠지 묻는다
  async link(input) {
    const code = normalizeSyncCode(input);
    if (!code) throw new Error('코드 형식이 맞지 않아요. 26자를 그대로 넣어 주세요');
    let j;
    try {
      j = await this.call('push', { code, base: 0, changes: [] });
    } catch (e) {
      throw e.status === 404 ? new Error('없는 코드예요. 재발급·삭제됐거나 1년간 쓰지 않은 코드일 수 있어요') : e;
    }
    const server = this.serverItems(j.items);
    // 암호문은 이전 코드의 키로 만든 것일 수 있어 합치지 않는다. 내 조건·가중치는 평문에서 다시 맞춘다(absorb)
    const extra = [...this.local()].filter(([id, v]) => !id.startsWith('x:') && !syncSame(v, server.get(id))).map(([id, v]) => ({ id, v }));
    this.onDropped?.();
    this.write(this.HELD, null);
    this.hold('link', extra);
    this.write(this.KEY, { code, rev: j.rev, snap: j.items, at: Date.now() });
    this.setLocal(server);
    this.notice = '';
    metrics.track('sync', { k: 'link' });
    this.onConnected?.();
  },
  async rotate() {
    const c = this.conf();
    await this.run();
    const j = await this.call('rotate', { code: c.code });
    this.write(this.KEY, { ...this.conf(), code: j.code });
    this.onRotated?.();
    metrics.track('sync', { k: 'rotate' });
  },
  async remove() {
    const c = this.conf();
    try { await this.call('delete', { code: c.code }); } catch (e) { if (e.status !== 404) throw e; }
    this.drop('');
    metrics.track('sync', { k: 'delete' });
  },
  // 이 기기만 연결 해제 (서버 목록과 다른 기기는 그대로)
  unlink() { this.drop(''); metrics.track('sync', { k: 'unlink' }); },
  // 연결을 끊으면 서버에서 받은 암호문도 지운다(내 조건 평문은 이 브라우저에 그대로)
  drop(notice) {
    clearTimeout(this.timer);
    this.write(this.KEY, null);
    this.write(this.HELD, null);
    sealed.write({});
    this.onDropped?.();
    this.notice = notice;
    this.setStatus('');
  },
  setStatus(s) { this.status = s; document.dispatchEvent(new Event('ht:sync')); },
};
// sync.mjs normalizeCode와 같은 규칙: 대소문자·하이픈·공백 무시, i·l → 1, o → 0
function normalizeSyncCode(s) {
  const c = String(s || '').toLowerCase().replace(/[\s-]/g, '').replace(/[il]/g, '1').replace(/o/g, '0');
  return /^[0-7][0-9a-hjkmnp-tv-z]{25}$/.test(c) ? c : null;
}

function sparkline(values, w = 110, h = 28) {
  const v = values.filter((x) => x != null);
  if (v.length < 2) return '';
  const min = Math.min(...v), max = Math.max(...v), span = max - min || 1;
  const pts = values.map((x, i) => (x == null ? null : `${((i / (values.length - 1)) * (w - 4) + 2).toFixed(1)},${(h - 2 - ((x - min) / span) * (h - 4)).toFixed(1)}`)).filter(Boolean);
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline fill="none" stroke="${css('--series-1')}" stroke-width="1.5" stroke-linejoin="round" points="${pts.join(' ')}"/></svg>`;
}

// ---------- 차트 ----------
function chartDefaults() {
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.font.size = 12;
  Chart.defaults.color = css('--muted');
  Chart.defaults.borderColor = css('--grid');
  Chart.defaults.plugins.legend.display = false;
  Chart.defaults.maintainAspectRatio = false;
  Chart.defaults.animation = false;
  Object.assign(Chart.defaults.plugins.tooltip, {
    backgroundColor: css('--surface'), titleColor: css('--ink'), bodyColor: css('--ink-2'),
    borderColor: css('--border'), borderWidth: 1, padding: 10, boxPadding: 4, usePointStyle: true,
  });
}
function makeChart(canvas, cfg) {
  const c = new Chart(canvas, cfg);
  state.charts.push(c);
  return c;
}
// 글꼴이 차트보다 늦게 오면 대신 쓴 글꼴로 그려져 있으므로 다시 그린다
document.fonts?.addEventListener?.('loadingdone', () => state.charts.forEach((c) => { if (c instanceof Chart) c.update('none'); }));
function destroyCharts() { state.charts.forEach((c) => c.destroy()); state.charts = []; }

// 선 끝에 계열 이름을 직접 표시 (색만으로 구분하지 않게, 글자는 본문 색). 오른쪽 여백은 차트 layout.padding으로 확보
const endLabels = {
  id: 'endLabels',
  afterDatasetsDraw(c) {
    const { ctx } = c;
    ctx.save();
    ctx.font = `12px ${Chart.defaults.font.family}`; ctx.fillStyle = css('--ink-2'); ctx.textBaseline = 'middle';
    const labels = [];
    c.data.datasets.forEach((ds, i) => {
      if (ds.endLabel === false) return;
      const pts = c.getDatasetMeta(i).data;
      const j = ds.data.findLastIndex((v) => v != null);
      if (j >= 0) labels.push({ text: ds.label, x: pts[j].x + 6, y: pts[j].y });
    });
    // 끝 값이 비슷한 선끼리 이름이 겹치지 않게 아래로 밀고, 차트 밖으로 나가면 위로 되민다
    labels.sort((a, b) => a.y - b.y);
    const gap = 14;
    labels.forEach((l, i) => { if (i) l.y = Math.max(l.y, labels[i - 1].y + gap); });
    for (let i = labels.length - 1, max = c.chartArea.bottom; i >= 0; i--, max = labels[i + 1].y - gap) labels[i].y = Math.min(labels[i].y, max);
    labels.forEach((l) => ctx.fillText(l.text, l.x, l.y));
    ctx.restore();
  },
};
// ---------- 시계열 차트 (TradingView Lightweight Charts) ----------
// 십자선·축 현재값·확대/이동이 기본 제공되는 금융 차트. 월 단위 데이터는 매달 1일 UTC 초로 넣는다
const LWC = window.LightweightCharts;
const ymSec = (ym) => Date.UTC(+ym.slice(0, 4), +ym.slice(4) - 1, 1) / 1000;
const secLabel = (t) => tsLabel(t * 1000);
// 축 눈금: 해가 바뀌는 곳은 연도, 나머지는 '4월'
const secTick = (t, type) => { const d = new Date(t * 1000); return type === LWC.TickMarkType.Year ? `${d.getUTCFullYear()}` : `${d.getUTCMonth() + 1}월`; };
const alpha = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`; };
function tvChart(el) {
  // 십자선: 격자(--grid)·축(--axis)보다 확실히 진하게, 점선으로 구분
  const line = { color: css('--muted'), width: 1, style: LWC.LineStyle.Dashed, labelBackgroundColor: css('--ink-2') };
  const chart = LWC.createChart(el, {
    autoSize: true,
    layout: {
      background: { type: 'solid', color: 'transparent' }, textColor: css('--muted'), fontSize: 12,
      fontFamily: getComputedStyle(document.body).fontFamily, attributionLogo: false, // 출처는 바닥글에 표기
      panes: { separatorColor: css('--grid'), separatorHoverColor: css('--brand-wash') },
    },
    grid: { vertLines: { visible: false }, horzLines: { color: css('--grid') } },
    rightPriceScale: { borderVisible: false },
    timeScale: { borderVisible: false, fixLeftEdge: true, fixRightEdge: true, lockVisibleTimeRangeOnResize: true, tickMarkFormatter: secTick },
    crosshair: { mode: LWC.CrosshairMode.Magnet, vertLine: line, horzLine: line },
    localization: { locale: 'ko-KR', timeFormatter: secLabel },
    handleScroll: { vertTouchDrag: false }, // 모바일에서 세로로 쓸면 페이지가 스크롤되게
  });
  state.charts.push({ destroy: () => chart.remove() });
  return chart;
}

// 보이는 구간이 바뀔 때: 이동평균이 있는 첫(a)·끝(b) 달을 찾아 선 색(올랐으면 빨강·내렸으면 파랑)과
// 구간 최고·최저(점 + 가로 점선, 값은 오른쪽 축 — 점 옆 글자는 차트 가장자리에서 잘린다)를 갱신하고 onChange(a, b)
// label: 축 라벨에 붙일 이름('매매'), swatch: 선 색을 따라 바뀌는 범례 표시, extra: 함께 그릴 표식(정책 발표일)
function trackRange(chart, s, ma, line, onChange, label, swatch, extra = () => []) {
  const last = s.length - 1;
  const markers = LWC.createSeriesMarkers(line, []);
  let extremes = [];
  const update = () => {
    const lr = chart.timeScale().getVisibleLogicalRange();
    const lo = Math.max(0, Math.ceil(lr?.from ?? 0)), hi = Math.min(last, Math.floor(lr?.to ?? last));
    const idx = [];
    for (let i = lo; i <= hi; i++) if (ma[i] != null) idx.push(i);
    // 이동평균이 2개 미만인 구간: 선 색·큰 숫자는 그대로 두고 최고·최저만 지운다. 정책 표식은 켜고 끈 상태대로 다시 그린다
    if (idx.length < 2) {
      markers.setMarkers(extra());
      extremes.forEach((l) => line.removePriceLine(l));
      extremes = [];
      return;
    }
    const a = idx[0], b = idx[idx.length - 1];
    const c = css(ma[b] >= ma[a] ? '--up' : '--down');
    line.applyOptions({ lineColor: c, topColor: alpha(c, 0.18), bottomColor: alpha(c, 0) });
    if (swatch) swatch.style.background = c;
    let hiI = a, loI = a;
    idx.forEach((i) => { if (ma[i] > ma[hiI]) hiI = i; if (ma[i] < ma[loI]) loI = i; });
    const ext = hiI === loI ? [] : [[hiI, `${label} 최고`, css('--up')], [loI, `${label} 최저`, css('--down')]].sort((x, y) => x[0] - y[0]);
    markers.setMarkers([...ext.map(([i, , color]) => ({ time: ymSec(s[i].ym), position: 'inBar', shape: 'circle', color, size: 0.6 })), ...extra()].sort((x, y) => x.time - y.time));
    extremes.forEach((l) => line.removePriceLine(l));
    // 지금이 최고·최저면 축의 현재값 라벨과 겹치므로 선은 생략
    extremes = ext.filter(([i]) => i !== b).map(([i, title, color]) => line.createPriceLine({ price: ma[i], color: alpha(color, 0.5), lineWidth: 1, lineStyle: LWC.LineStyle.Dotted, axisLabelVisible: true, title }));
    onChange(a, b);
  };
  chart.timeScale().subscribeVisibleLogicalRangeChange(update);
  return update;
}
// 기간 칩: 1년 = 마지막 완성월과 12개월 전을 비교. 0 = 받아 온 기간 전체
function bindRange(chart, segId, last) {
  const set = (m) => {
    if (!m) chart.timeScale().fitContent();
    else chart.timeScale().setVisibleLogicalRange({ from: last - 1 - m - 0.5, to: last + 0.5 });
  };
  const btns = app.querySelectorAll(`#${segId} button`);
  btns.forEach((btn) => btn.addEventListener('click', () => {
    btns.forEach((x) => x.classList.toggle('on', x === btn));
    set(Number(btn.dataset.r));
  }));
  set(0);
}
const rangeSeg = (id, n, opts = [[12, '1년'], [36, '3년'], [60, '5년'], [0, '전체']]) => `<div class="seg" id="${id}">${opts.filter(([m]) => m < n).map(([m, l]) => `<button data-r="${m}" class="${m === 0 ? 'on' : ''}">${l}</button>`).join('')}</div>`;
const headJoin = (parts) => parts.filter(Boolean).map((x) => `<span>${x}</span>`).join('<span class="sep">·</span>');
const volFmt = { type: 'custom', minMove: 1, formatter: (v) => `${Math.round(v)}건` };

// 정책 발표일 (로드맵 9번): 발표한 달의 선 위에 작은 ▼. 같은 달 여러 건은 표식 하나로 두고 설명 줄에 적는다.
// 이동평균이 없는 달(처음 몇 달·신고 진행 중인 달)은 표식 없이 설명 줄에만 나온다
function policyLayer(s, list, ma) {
  const byYm = new Map();
  list.forEach((p) => { const ym = p.announced.slice(0, 4) + p.announced.slice(5, 7); byYm.set(ym, [...(byYm.get(ym) || []), p]); });
  return {
    any: s.some((r) => byYm.has(r.ym)),
    at: (ym) => byYm.get(ym) || [],
    markers: () => s.flatMap((r, i) => (byYm.has(r.ym) && ma[i] != null ? [{ time: ymSec(r.ym), position: 'aboveBar', shape: 'arrowDown', color: css('--ink-2'), size: 0.5 }] : [])),
  };
}
const policyHead = (ps) => (ps.length ? `<span class="pol-mark">▼</span> ${esc(ps[0].title)}${ps.length > 1 ? ` 외 ${ps.length - 1}건` : ''}` : '');
const policyChip = (on) => `<button data-s="policy" class="${on ? 'on' : ''}" title="정책 발표일을 차트에 표시해요. 눌러서 켜고 끄기"><span class="pol-mark">▼</span>정책 발표</button>`;
const policyNote = (code) => ` <span class="pol-mark">▼</span>는 정책 발표예요 (<a href="#/policy/${code}">이 지역 정책 타임라인</a>)`;

// 전세 보기의 시계열: 전세 이동평균·중위값·건수를 매매 자리에 넣어 같은 차트로 그린다 (겹쳐 그릴 전세선은 없음)
const jeonseView = (s) => s.map((r) => ({ ...r, ma: r.jeonseMa, median: r.jeonse, count: r.jeonseCount, bulk: 0, jeonseMa: null }));
// 지역 평당가 + 거래량. 토스증권처럼 위의 큰 숫자가 십자선을 따라 바뀐다. L: 주 시리즈 이름('매매'·'전세')
function priceVolumeChart(s, ind, L = '매매', pols = []) {
  const chart = tvChart(document.getElementById('pv'));
  const last = s.length - 1; // 신고 진행 중인 달: 이동평균은 그리지 않고(지표와 같은 기준) 거래량만 옅게
  const ma = s.map((r, i) => (i < last ? r.ma : null));
  const pol = policyLayer(s, pols, ma);
  const pt = (r, v) => (v == null ? { time: ymSec(r.ym) } : { time: ymSec(r.ym), value: v });
  const manFmt = { type: 'custom', minMove: 1, formatter: fmtMan };
  const price = chart.addSeries(LWC.AreaSeries, { title: L, lineWidth: 2, priceFormat: manFmt, priceLineStyle: LWC.LineStyle.Dotted, crosshairMarkerRadius: 4, crosshairMarkerBorderColor: css('--surface') });
  price.setData(s.map((r, i) => pt(r, ma[i])));
  const jeonse = chart.addSeries(LWC.LineSeries, { title: '전세', color: css('--series-2'), lineWidth: 2, priceFormat: manFmt, priceLineVisible: false, crosshairMarkerRadius: 3, visible: state.pv.jeonse });
  jeonse.setData(s.map((r, i) => pt(r, i < last ? r.jeonseMa : null)));
  const median = chart.addSeries(LWC.LineSeries, { color: css('--series-1-soft'), lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 2.5, priceFormat: manFmt, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false, visible: state.pv.median });
  median.setData(s.map((r) => pt(r, r.median)));

  // 거래량 (아래 칸). 일괄 거래는 거래 막대 뒤에 합계 높이로 깔아 쌓인 것처럼 보이게
  const volOpts = { priceFormat: volFmt, priceLineVisible: false, lastValueVisible: false };
  const bulk = chart.addSeries(LWC.HistogramSeries, { ...volOpts, color: css('--series-4') }, 1);
  bulk.setData(s.map((r) => (r.bulk ? { time: ymSec(r.ym), value: r.count + r.bulk } : { time: ymSec(r.ym) })));
  const vol = chart.addSeries(LWC.HistogramSeries, { ...volOpts, color: css('--volume') }, 1);
  vol.setData(s.map((r, i) => ({ time: ymSec(r.ym), value: r.count, ...(i === last ? { color: alpha(css('--volume'), 0.4) } : {}) })));
  if (ind.volLong != null) vol.createPriceLine({ price: ind.volLong, color: css('--muted'), lineWidth: 1, lineStyle: LWC.LineStyle.Dashed, axisLabelVisible: true, title: volBase(ind) });
  chart.panes()[0].setStretchFactor(3);
  chart.panes()[1].setStretchFactor(1);

  // 큰 숫자: 십자선이 있는 달(없으면 보이는 구간 끝 b)의 이동평균, 등락률은 구간 시작 a 대비
  const headValue = document.getElementById('pvValue'), headSub = document.getElementById('pvSub');
  let a = ma.findIndex((v) => v != null), b = last - 1;
  const showHead = (i) => {
    const k = i ?? b, r = s[k], v = ma[k];
    const chg = v != null && k > a ? v / ma[a] - 1 : null;
    headValue.innerHTML = v != null ? fmtMan(v) : '<span class="muted">신고 진행 중</span>';
    headSub.innerHTML = headJoin([
      `<b>${fmtYm(r.ym)}</b>`,
      chg != null ? `${delta(chg)} <span class="muted">${fmtYm(s[a].ym)} 대비</span>` : '',
      state.pv.median && r.median != null ? `${L} 월 중위 ${fmtMan(r.median)}` : '',
      state.pv.jeonse && k < last && r.jeonseMa != null ? `전세 이동평균 ${fmtMan(r.jeonseMa)}` : '',
      `${L} 거래 ${r.count}건${r.bulk ? ` (+일괄 ${r.bulk})` : ''}${k === last ? ' · 신고 진행 중' : ''}`,
      state.pv.policy ? policyHead(pol.at(r.ym)) : '',
    ]);
  };
  const onRange = trackRange(chart, s, ma, price, (a1, b1) => { [a, b] = [a1, b1]; showHead(null); }, L, document.getElementById('pvSwatch'), () => (state.pv.policy ? pol.markers() : []));
  const byTime = new Map(s.map((r, i) => [ymSec(r.ym), i]));
  chart.subscribeCrosshairMove((p) => showHead(p.time != null ? byTime.get(p.time) ?? null : null));

  const series = { median, jeonse };
  app.querySelectorAll('#pvToggle button').forEach((btn) => btn.addEventListener('click', () => {
    const k = btn.dataset.s;
    state.pv[k] = !state.pv[k];
    btn.classList.toggle('on', state.pv[k]);
    if (k === 'policy') onRange();
    else series[k].applyOptions({ visible: state.pv[k] });
    showHead(null);
  }));
  bindRange(chart, 'pvRange', last);
  onRange();
}

// 실거래 점 (커스텀 시리즈). 달마다 한 칸을 쓰고 칸 안에서 계약일만큼 옆으로 놓아,
// 시간 축은 월 단위로 고르게 두면서 같은 달 거래끼리 겹치지 않게 한다. 신고가는 테두리로 표시
const dayOffset = (date) => { const [y, m, d] = date.split('-').map(Number); return (d - 0.5) / new Date(Date.UTC(y, m, 0)).getUTCDate() - 0.5; };
class DotsView {
  renderer() { return this; }
  update(data, options) { this.data = data; this.opts = options; }
  priceValueBuilder(r) { const ys = r.pts.map((p) => p.y); return [Math.min(...ys), Math.max(...ys), ys[ys.length - 1]]; }
  isWhitespace(r) { return !r.pts?.length; }
  defaultOptions() { return { ...LWC.customSeriesDefaultOptions, color: '#888', ring: '#d03b3b', focus: '#000', hoverId: -1, anchorId: -1, pinId: -1, lastValueVisible: false, priceLineVisible: false }; }
  // 칸 너비 안에서 점의 x 좌표 (media 좌표)
  dotX(barX, p) { return barX + p.dx * this.data.barSpacing * 0.9; }
  draw(target, toY) {
    const d = this.data, o = this.opts;
    if (!d?.visibleRange) return;
    target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      const r = Math.max(2, Math.min(4, d.barSpacing / 3));
      const focus = [];
      for (let i = d.visibleRange.from; i < d.visibleRange.to; i++) {
        const bar = d.bars[i];
        for (const p of bar.originalData.pts || []) {
          const y = toY(p.y);
          if (y == null) continue;
          const x = this.dotX(bar.x, p) * hr;
          ctx.beginPath(); ctx.arc(x, y * vr, r * hr, 0, 2 * Math.PI);
          ctx.globalAlpha = 0.75; ctx.fillStyle = o.color; ctx.fill(); ctx.globalAlpha = 1;
          if (p.high) { ctx.lineWidth = 1.5 * hr; ctx.strokeStyle = o.ring; ctx.stroke(); }
          if (p.id === o.hoverId || p.id === o.anchorId || p.id === o.pinId) focus.push([x, y * vr]);
        }
      }
      // 마우스를 올린 점·기준점·상세 카드를 띄운 점은 맨 위에 크게
      focus.forEach(([x, y]) => {
        ctx.beginPath(); ctx.arc(x, y, (r + 3) * hr, 0, 2 * Math.PI);
        ctx.lineWidth = 2 * hr; ctx.strokeStyle = o.focus; ctx.stroke();
      });
    });
  }
}

// 단지 평형 차트: 실거래 점 / 월봉 전환 (매매·전세 모두), 6개월 이동평균, 아래 칸 월별 매매 건수.
// 점(월봉 모드에선 그 달)을 누르면 상세 카드가 뜨고, 카드에서 그 거래를 '기준'으로 잡으면 큰 숫자 옆 등락률이 기준 대비로 바뀐다.
// 전세 보기는 L = '전세'로 부르고 전세 거래를 allTrades(price = 보증금), 전세 이동평균을 sel.series의 ma에 넣어 준다 (겹쳐 그릴 전세는 없음)
// over: 함께 그릴 것 { half: 최근 거래의 가운데 50%(A.middleHalf), budget: { price, name, near } }
function aptChart(sel, allTrades, allJeonse, L = '매매', pols = [], { half = null, budget = null } = {}) {
  const s = sel.series, last = s.length - 1;
  const o = state.ap;
  const ymOf = (t) => t.date.slice(0, 4) + t.date.slice(5, 7);
  // 신고가: 조회 시작 1년 뒤부터, 같은 평형의 이전 최고가를 넘은 매매 (처음 1년은 비교 대상이 적어 빼고)
  const warm = allTrades.length ? `${+allTrades[0].date.slice(0, 4) + 1}${allTrades[0].date.slice(4)}` : '';
  let top = -Infinity;
  const tradePts = allTrades.map((t, n) => {
    const high = L === '매매' && t.date >= warm && t.price > top, prevTop = top > 0 ? top : null; // 신고가 표시는 매매만
    top = Math.max(top, t.price);
    return { id: n, y: t.price, dx: dayOffset(t.date), ym: ymOf(t), t, kind: L, high, prevTop };
  });
  const jeonsePts = allJeonse.map((t, n) => ({ id: 1e6 + n, y: t.deposit, dx: dayOffset(t.date), ym: ymOf(t), t, kind: '전세' }));
  const low = (p) => p.t.floor <= 3; // 저층(지하 포함)은 시세보다 낮게 거래되는 경우가 많다

  const chart = tvChart(document.getElementById('ap'));
  chart.applyOptions({ crosshair: { mode: LWC.CrosshairMode.Normal } });
  const eokFmt = { type: 'custom', minMove: 1, formatter: fmtEok };
  const ma = s.map((r, i) => (i < last ? r.ma : null));
  const pol = policyLayer(s, pols, ma);
  const pt = (r, v) => (v == null ? { time: ymSec(r.ym) } : { time: ymSec(r.ym), value: v });
  // 최근 거래의 가운데 50%: 그 기간에만 깔리는 옅은 띠. 거래 점과 선보다 먼저 넣어 뒤에 둔다
  let band = null;
  if (half) {
    const fill = alpha(css(L === '매매' ? '--series-1' : '--series-2'), 0.22), none = 'transparent';
    band = chart.addSeries(LWC.BaselineSeries, {
      baseValue: { type: 'price', price: half.lo }, topFillColor1: fill, topFillColor2: fill, topLineColor: none, bottomFillColor1: none, bottomFillColor2: none, bottomLineColor: none,
      priceFormat: eokFmt, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false, visible: o.band,
    });
    band.setData(s.map((r) => pt(r, half.yms.includes(r.ym) ? half.hi : null)));
  }
  const line = chart.addSeries(LWC.AreaSeries, {
    title: L, lineWidth: 2, priceFormat: eokFmt, priceLineStyle: LWC.LineStyle.Dotted, crosshairMarkerVisible: false,
    // 예산선이 거래 가격과 가까우면 확대해도 보이게 세로축 범위에 넣는다
    autoscaleInfoProvider: (orig) => {
      const r = orig();
      if (!r?.priceRange || !budget?.near || !o.budget) return r;
      const { minValue, maxValue } = r.priceRange;
      return { ...r, priceRange: { minValue: Math.min(minValue, budget.price), maxValue: Math.max(maxValue, budget.price) } };
    },
  });
  line.setData(s.map((r, i) => pt(r, ma[i])));
  let budgetLine = null;
  const drawBudget = () => {
    if (budgetLine) line.removePriceLine(budgetLine);
    budgetLine = budget?.near && o.budget ? line.createPriceLine({ price: budget.price, color: css('--ink'), lineWidth: 2, lineStyle: LWC.LineStyle.LargeDashed, axisLabelVisible: true, title: budget.name }) : null;
  };
  drawBudget();
  const jLine = chart.addSeries(LWC.LineSeries, { title: '전세', color: css('--series-2'), lineWidth: 2, priceFormat: eokFmt, priceLineVisible: false, crosshairMarkerVisible: false });
  jLine.setData(s.map((r, i) => pt(r, i < last ? r.jeonseMa : null)));
  const dotOpts = { priceFormat: eokFmt, ring: css('--up'), focus: css('--ink') };
  const jView = new DotsView(), tView = new DotsView();
  const jDots = chart.addCustomSeries(jView, { ...dotOpts, color: css('--series-2') });
  const tDots = chart.addCustomSeries(tView, { ...dotOpts, color: css(L === '매매' ? '--series-1' : '--series-2') });
  // 전세 월봉: 전세 색 하나로, 오른 달은 채움·내린 달은 속 빈 몸통. 매매 월봉보다 먼저 넣어 뒤에 깔린다
  const jCandles = chart.addSeries(LWC.CandlestickSeries, {
    priceFormat: eokFmt, upColor: css('--series-2'), downColor: 'transparent', borderUpColor: css('--series-2'), borderDownColor: css('--series-2'),
    wickUpColor: css('--series-2'), wickDownColor: css('--series-2'), lastValueVisible: false, priceLineVisible: false,
  });
  const candles = chart.addSeries(LWC.CandlestickSeries, {
    priceFormat: eokFmt, upColor: css('--up'), downColor: css('--down'), wickUpColor: css('--up'), wickDownColor: css('--down'),
    borderVisible: false, lastValueVisible: false, priceLineVisible: false,
  });
  const vol = chart.addSeries(LWC.HistogramSeries, { priceFormat: volFmt, priceLineVisible: false, lastValueVisible: false, color: css('--volume') }, 1);
  chart.panes()[0].setStretchFactor(4);
  chart.panes()[1].setStretchFactor(1);

  // 보이는 점 (층 필터·전세 토글 반영) → 각 시리즈 데이터
  let shownT = [], shownJ = [];
  const ohlc = (ps) => { if (!ps?.length) return null; const ys = ps.map((p) => p.y); return { open: ys[0], close: ys[ys.length - 1], high: Math.max(...ys), low: Math.min(...ys) }; };
  const byMonth = (pts) => { const m = new Map(); pts.forEach((p) => { if (!m.has(p.ym)) m.set(p.ym, []); m.get(p.ym).push(p); }); return m; };
  const apply = () => {
    // 신규·갱신 고르기는 전세 보기에만 있다
    const want = L === '전세' && o.lease && o.lease !== 'all' ? o.lease : null;
    shownT = tradePts.filter((p) => (o.low || !low(p)) && (!want || A.leaseOf(p.t) === want));
    shownJ = o.jeonse ? jeonsePts.filter((p) => o.low || !low(p)) : [];
    const mt = byMonth(shownT), mj = byMonth(shownJ);
    const dots = o.mode === 'dots';
    tDots.setData(s.map((r) => (dots && mt.has(r.ym) ? { time: ymSec(r.ym), pts: mt.get(r.ym) } : { time: ymSec(r.ym) })));
    jDots.setData(s.map((r) => (dots && mj.has(r.ym) ? { time: ymSec(r.ym), pts: mj.get(r.ym) } : { time: ymSec(r.ym) })));
    // 월봉: 그 달 첫 거래 → 마지막 거래가 몸통, 최저~최고가 꼬리
    const bars = (m) => s.map((r) => {
      const c = !dots && ohlc(m.get(r.ym));
      return c ? { time: ymSec(r.ym), ...c } : { time: ymSec(r.ym) };
    });
    candles.setData(bars(mt));
    jCandles.setData(bars(mj));
    vol.setData(s.map((r, i) => ({ time: ymSec(r.ym), value: mt.get(r.ym)?.length || 0, ...(i === last ? { color: alpha(css('--volume'), 0.4) } : {}) })));
    jLine.applyOptions({ visible: o.jeonse });
  };

  // 큰 숫자 + 설명 줄
  const headValue = document.getElementById('apValue'), headSub = document.getElementById('apSub');
  let a = ma.findIndex((v) => v != null), b = Math.max(0, last - 1), anchor = null, anchorLine = null;
  const dd = (date) => date.slice(2).replace(/-/g, '.');
  const vs = (v) => (anchor
    ? `${delta(v / anchor.y - 1)} <span class="muted">기준 ${dd(anchor.t.date)} ${fmtEok(anchor.y)} 대비</span>`
    : '');
  const range = (ps) => { const ys = ps.map((p) => p.y); const lo = Math.min(...ys), hi = Math.max(...ys); return lo === hi ? fmtEok(lo) : `${fmtEok(lo)}~${fmtEok(hi)}`; };
  const showHead = (k, dot) => {
    if (dot) {
      const t = dot.t, m = s[byTime.get(ymSec(dot.ym))]?.ma;
      headValue.innerHTML = `${fmtEok(dot.y)}${dot.high ? ' <span class="tag high">신고가</span>' : ''}`;
      headSub.innerHTML = headJoin([
        `<b>${dd(t.date)}</b>`, `${dot.kind} · ${t.floor}층`,
        anchor && anchor !== dot ? vs(dot.y) : (dot.kind === L && m ? `${delta(dot.y / m - 1)} <span class="muted">${L} 6개월 이동평균 대비</span>` : ''),
        dot.kind === L ? `평당 ${fmtMan(dot.y / (t.area / PYEONG))}` : '',
      ]);
      return;
    }
    const i = k ?? b, r = s[i], v = ma[i];
    const ts = shownT.filter((p) => p.ym === r.ym), js = shownJ.filter((p) => p.ym === r.ym);
    headValue.innerHTML = v != null ? fmtEok(v) : '<span class="muted">이동평균 없음</span>';
    headSub.innerHTML = headJoin([
      `<b>${fmtYm(r.ym)}</b>`,
      v != null && anchor ? vs(v) : v != null && i > a ? `${delta(v / ma[a] - 1)} <span class="muted">${fmtYm(s[a].ym)} 대비</span>` : '',
      ts.length ? `${L} ${ts.length}건 ${range(ts)}` : `${L} 없음`,
      js.length ? `전세 ${js.length}건 ${range(js)}` : '',
      i === last ? '신고 진행 중' : '',
      o.policy ? policyHead(pol.at(r.ym)) : '',
    ]);
  };
  const onRange = trackRange(chart, s, ma, line, (a1, b1) => { [a, b] = [a1, b1]; showHead(null); }, L, document.getElementById('apSwatch'), () => (o.policy ? pol.markers() : []));

  // 십자선 근처(10px 안)의 점 찾기. 점 위치는 렌더러와 같은 식으로 계산
  const byTime = new Map(s.map((r, i) => [ymSec(r.ym), i]));
  const nearest = (p) => {
    if (o.mode !== 'dots' || !p.point || p.time == null || !tView.data) return null;
    const k = byTime.get(p.time);
    let best = null, bd = 10;
    for (const j of [k - 1, k, k + 1]) {
      if (!s[j]) continue;
      const x0 = chart.timeScale().timeToCoordinate(ymSec(s[j].ym));
      if (x0 == null) continue;
      for (const q of [...shownT, ...shownJ].filter((q) => q.ym === s[j].ym)) {
        const y = line.priceToCoordinate(q.y);
        const dist = Math.hypot(tView.dotX(x0, q) - p.point.x, y - p.point.y);
        if (dist < bd) { bd = dist; best = q; }
      }
    }
    return best;
  };
  // applyOptions는 다시 그리면서 십자선 이벤트를 또 부르므로, 값이 바뀔 때만 적용 (안 그러면 무한 반복)
  const ids = { hoverId: -1, anchorId: -1, pinId: -1 };
  const focus = (k, id) => {
    if (ids[k] === id) return;
    ids[k] = id;
    [tDots, jDots].forEach((x) => x.applyOptions({ [k]: id }));
  };
  chart.subscribeCrosshairMove((p) => {
    const dot = nearest(p);
    focus('hoverId', dot ? dot.id : -1);
    showHead(p.time != null ? byTime.get(p.time) ?? null : null, dot);
  });
  // 상세 카드: 점을 누르면 그 거래, 월봉 모드에선 그 달의 매매·전세 요약. 빈 곳을 누르면 닫힌다
  const pop = document.getElementById('apPop');
  let pinned = null; // { dot } 또는 { i } (월)
  const row = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
  const dotCard = (dot) => {
    const t = dot.t, i = byTime.get(ymSec(dot.ym)), m = ma[i];
    const same = (dot.kind === L ? shownT : shownJ).filter((q) => q.ym === dot.ym);
    const isAnchor = anchor === dot;
    return `<div class="pop-head"><span class="pop-kind"><i class="dot" style="background:${css(dot.kind === '매매' ? '--series-1' : '--series-2')}"></i>${dot.kind}</span><span class="muted">${t.date.replace(/-/g, '.')}</span><button type="button" class="pop-x" aria-label="닫기">${icon('x')}</button></div>
      <div class="pop-value num">${fmtEok(dot.y)}${dot.high ? ' <span class="tag high">신고가</span>' : ''}</div>
      <dl class="pop-rows num">
        ${row('층 · 전용', `${t.floor}층 · ${fmtArea(t.area)}`)}
        ${dot.kind === L ? row('평당가', fmtMan(dot.y / (t.area / PYEONG))) : ''}
        ${dot.kind === L && t.kind ? row('거래 유형', esc(t.kind)) : ''}
        ${dot.kind === '전세' ? row('계약', leaseText(t)) : ''}
        ${dot.kind === L && m ? row('6개월 이동평균 대비', delta(dot.y / m - 1)) : ''}
        ${dot.kind === L && dot.prevTop ? row(L === '매매' ? '직전 최고가 대비' : '직전 최고 보증금 대비', `${delta(dot.y / dot.prevTop - 1)} <span class="muted">${fmtEok(dot.prevTop)}</span>`) : ''}
        ${L === '매매' && dot.kind === '전세' && m ? row('매매 이동평균 대비 (전세가율)', fmtPct(dot.y / m, 0)) : ''}
        ${row(`같은 달 ${dot.kind}`, `${same.length}건${same.length > 1 ? ` · ${range(same)}` : ''}`)}
        ${anchor && !isAnchor ? row(`기준 ${dd(anchor.t.date)} 대비`, delta(dot.y / anchor.y - 1)) : ''}
      </dl>
      <button type="button" class="pop-btn" data-anchor>${isAnchor ? '기준 해제' : '이 거래를 기준으로 비교'}</button>`;
  };
  const monthCard = (i) => {
    const r = s[i], ts = shownT.filter((p) => p.ym === r.ym), js = shownJ.filter((p) => p.ym === r.ym);
    const part = (name, ps) => {
      const c = ohlc(ps);
      if (!c) return row(name, '<span class="muted">거래 없음</span>');
      return row(`${name} ${ps.length}건`, `${delta(c.close / c.open - 1)}`)
        + row('첫 · 마지막', `${fmtEok(c.open)} → ${fmtEok(c.close)}`)
        + row('최저 ~ 최고', `${fmtEok(c.low)} ~ ${fmtEok(c.high)}`);
    };
    return `<div class="pop-head"><span class="pop-kind">${fmtYm(r.ym)} 월봉</span>${i === last ? '<span class="muted">신고 진행 중</span>' : ''}<button type="button" class="pop-x" aria-label="닫기">${icon('x')}</button></div>
      <div class="pop-value num">${ma[i] != null ? fmtEok(ma[i]) : '–'} <span class="muted" style="font-size:var(--fs-sm);font-weight:400">${L} 6개월 이동평균</span></div>
      <dl class="pop-rows num">${part(L, ts)}${o.jeonse && L === '매매' ? part('전세', js) : ''}</dl>`;
  };
  // 카드 자리: 대상 오른쪽(자리가 없으면 왼쪽), 세로는 차트 안으로. 보이는 구간 밖이면 숨김
  const place = () => {
    if (!pinned) { pop.hidden = true; return; }
    const ym = pinned.dot ? pinned.dot.ym : s[pinned.i].ym;
    const x0 = chart.timeScale().timeToCoordinate(ymSec(ym));
    const yv = pinned.dot ? pinned.dot.y : (ohlc(shownT.filter((p) => p.ym === ym)) || ohlc(shownJ.filter((p) => p.ym === ym)))?.close;
    const yc = yv != null ? line.priceToCoordinate(yv) : null;
    const box = pop.parentElement, W = box.clientWidth, H = chart.panes()[0].getHeight();
    if (x0 == null || yc == null || x0 < 0 || x0 > W) { pop.hidden = true; return; }
    const x = pinned.dot ? tView.dotX(x0, pinned.dot) : x0;
    pop.hidden = false;
    const w = pop.offsetWidth, h = pop.offsetHeight, gap = 14;
    const left = Math.max(0, Math.min(W - w, x + gap + w < W - 60 ? x + gap : x - gap - w));
    pop.style.left = `${left}px`;
    pop.style.top = `${Math.max(4, Math.min(H - h - 4, yc - h / 2))}px`;
  };
  const openCard = (target) => {
    pinned = target;
    focus('pinId', target?.dot ? target.dot.id : -1);
    if (!target) { pop.hidden = true; return; }
    pop.innerHTML = target.dot ? dotCard(target.dot) : monthCard(target.i);
    place();
    follow();
  };
  // 카드가 열려 있는 동안 매 프레임 자리를 맞춘다. 기간 이동뿐 아니라 창 크기 변경(구간이 고정돼 range 이벤트가 없다)·
  // 가격 축 드래그처럼 좌표만 바뀌는 조작에도 따라가게. 카드를 닫거나 화면을 떠나면 멈춘다
  let raf = 0;
  const follow = () => {
    if (raf) return;
    const tick = () => {
      if (!pinned || !pop.isConnected) { raf = 0; return; }
      place();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  };
  const setAnchor = (dot) => {
    anchor = dot;
    if (anchorLine) line.removePriceLine(anchorLine);
    anchorLine = anchor ? line.createPriceLine({ price: anchor.y, color: css('--ink-2'), lineWidth: 1, lineStyle: LWC.LineStyle.Dashed, axisLabelVisible: true, title: '기준' }) : null;
    focus('anchorId', anchor ? anchor.id : -1);
  };
  // 필터로 숨긴 거래는 비교 기준에서도 뺀다 (점이 없으면 기준을 풀 수도 없다)
  const dropHiddenAnchor = () => { if (anchor && !shownT.includes(anchor) && !shownJ.includes(anchor)) setAnchor(null); };
  pop.addEventListener('click', (e) => {
    if (e.target.closest('.pop-x')) openCard(null);
    else if (e.target.closest('[data-anchor]') && pinned?.dot) {
      setAnchor(anchor === pinned.dot ? null : pinned.dot);
      openCard(pinned); showHead(null);
    }
  });
  chart.subscribeClick((p) => {
    if (o.mode === 'dots') {
      const dot = nearest(p);
      openCard(dot && dot !== pinned?.dot ? { dot } : null);
      return;
    }
    const i = p.time != null ? byTime.get(p.time) : null;
    const has = i != null && (shownT.some((q) => q.ym === s[i].ym) || shownJ.some((q) => q.ym === s[i].ym));
    openCard(has && pinned?.i !== i ? { i } : null);
  });

  app.querySelectorAll('#apMode button').forEach((btn) => btn.addEventListener('click', () => {
    o.mode = btn.dataset.m;
    document.getElementById('apKind').textContent = o.mode === 'dots' ? `${L} 실거래` : `${L} 월봉`;
    const jk = document.getElementById('apJKind');
    if (jk) jk.textContent = o.mode === 'dots' ? '전세 실거래·이동평균' : '전세 월봉·이동평균';
    openCard(null);
    app.querySelectorAll('#apMode button').forEach((x) => x.classList.toggle('on', x === btn));
    apply(); showHead(null);
  }));
  app.querySelectorAll('#apLease button').forEach((btn) => btn.addEventListener('click', () => {
    o.lease = btn.dataset.m;
    app.querySelectorAll('#apLease button').forEach((x) => x.classList.toggle('on', x === btn));
    apply(); dropHiddenAnchor(); showHead(null);
    openCard(pinned?.dot && shownT.includes(pinned.dot) ? pinned : null);
  }));
  app.querySelectorAll('#apToggle button').forEach((btn) => btn.addEventListener('click', () => {
    const k = btn.dataset.s;
    o[k] = !o[k];
    btn.classList.toggle('on', o[k]);
    if (k === 'policy') onRange();
    if (k === 'band') band?.applyOptions({ visible: o.band });
    if (k === 'budget') { drawBudget(); app.querySelectorAll('.budget-text').forEach((x) => { x.hidden = !o.budget; }); }
    apply(); dropHiddenAnchor(); showHead(null);
    if (pinned?.dot && !(pinned.dot.kind === L ? shownT : shownJ).includes(pinned.dot)) openCard(null);
    else openCard(pinned);
  }));
  apply();
  bindRange(chart, 'apRange', last);
  onRange();
}

const legend = (items) => `<div class="legend">${items.map(([label, color, dot]) => `<span><i class="${dot ? 'dot' : ''}" style="background:${color}"></i>${label}</span>`).join('')}</div>`;

// ---------- 라우터 ----------
// 화면이 바뀌면 routeId가 증가 → 늦게 도착한 이전 화면의 응답은 버린다
state.routeId = 0;
const isStale = (id) => id !== state.routeId;

async function route() {
  const id = ++state.routeId;
  if (!state.keepView) destroyCharts(); // 기간 변경 중엔 기존 차트를 남겨두고, 새로 그릴 때 정리
  chartDefaults();
  try {
    if (!state.meta) {
      state.meta = await getMeta();
      const live = (state.meta.source || state.meta.mode) === 'live';
      const b = document.getElementById('mode');
      b.textContent = live ? '국토부 실거래 데이터' : '데모 데이터 (실제 시세 아님)';
      if (STATIC && state.meta.builtAt) {
        const t = new Date(state.meta.dataAt || state.meta.builtAt); // 화면만 다시 배포해도 자료를 받은 날을 적는다
        b.textContent += ` · ${t.getMonth() + 1}/${t.getDate()} 갱신`;
      }
      b.className = 'badge' + (live ? '' : ' demo'); // 실제 데이터면 상단에는 숨기고 설정 안에만 적는다 (데모는 늘 보인다)
      document.getElementById('modeNote').textContent = b.textContent;
      initRegionJump();
      watch.adopt(state.meta.buildNo);
      document.dispatchEvent(new Event('ht:meta')); // 먼저 눌러 둔 검색창이 이어서 목록을 받도록
      metrics.track('visit', isJ() ? { j: 1 } : undefined);
      sync.run(); // 동기화 코드를 연결했으면 다른 기기에서 바꾼 목록을 받는다
      vaults.resume();
      drawCmpTab();
    }
    let parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
    // 동기화 링크: 코드가 방문 기록에 남지 않게 주소를 관심단지로 바꾸고 연결한다
    if (parts[0] === 'sync') {
      history.replaceState(history.state, '', '#/watch');
      linkFromUrl(parts[1]);
      parts = ['watch'];
    }
    const view = parts[0];
    // 단지 찾기는 매매·전세를 주소에 둔다 (뒤로 가기·새로고침). 조건과 금액은 주소에 넣지 않는다
    if (view === 'find') {
      if (parts[1] !== 'sale' && parts[1] !== 'jeonse') history.replaceState(history.state, '', `#/find/${state.deal}`);
      else if (parts[1] !== state.deal) setDeal(parts[1]);
    }
    const group = view === 'g' && parts[1] ? parts[1] : '서울'; // 개요에서 보는 지역 묶음. 상단 탭은 '시세' 하나다
    const tab = view === 'watch' ? 'watch'
      : view === 'privacy' ? null
      : view === 'me' ? 'me'
      : view === 'find' ? 'find'
      : view === 'score' ? 'score'
      : view === 'compare' ? 'compare'
      : view === 'policy' ? 'policy'
      : 'home';
    document.querySelectorAll('#tabs a').forEach((a) => { const on = a.dataset.tab === tab; a.classList.toggle('on', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); });
    // 화면 종류만 기록 (기간·테마·매매/전세 보기를 바꿔 다시 그려도 같은 화면으로 센다. 집계는 기기 수 기준)
    const j = isJ() && view !== 'privacy' ? { j: 1 } : undefined;
    // 정책 타임라인은 측정 행동 종류(infra/functions/metrics)에 아직 없어 보내지 않는다.
    // 내 조건(재무 프로필)과 단지 찾기·내 점수·후보 비교는 쓰는지 여부도 보내지 않는다 (로드맵 22번)
    if (!state.keepView && !state.dealSwitch && view !== 'policy' && view !== 'me' && view !== 'find' && view !== 'score' && view !== 'compare') metrics.track(view === 'r' ? 'view_region' : view === 'a' ? 'view_apt' : view === 'watch' ? 'view_watch' : view === 'privacy' ? 'view_privacy' : 'view_overview', view === 'watch' ? { n: watch.list().length, ...j } : j);
    state.dealSwitch = false;
    if (view === 'r') await viewRegion(parts[1], id);
    else if (view === 'a') await viewApt(parts[1], parts.slice(2).join('/'), id);
    else if (view === 'watch') await viewWatch(id);
    else if (view === 'privacy') viewPrivacy();
    else if (view === 'policy') await viewPolicy(parts[1], id);
    else if (view === 'me') await viewProfile(parts.slice(1));
    else if (view === 'find') await viewFind(id);
    else if (view === 'score') await viewScore(id);
    else if (view === 'compare') await viewCompare(parts.slice(1), id);
    else await viewOverview(group, id, !view);
  } catch (e) {
    if (!isStale(id)) app.innerHTML = failCard(e instanceof TypeError && /fetch|load|network/i.test(e.message) ? '자료를 불러오지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.' : e.message);
  }
  if (!isStale(id)) { setTitle(); restoreScroll(); }
  state.keepView = false; // 화면이 showLoading 전에 실패해도 다음 화면에 넘어가지 않게
  if (!isStale(id)) document.body.classList.remove('busy');
}
const regionOf = (code) => state.meta.regions.find((r) => r.code === code);
function requireRegion(code) {
  const r = regionOf(code);
  if (!r) throw new Error('찾을 수 없는 지역이에요. 시세 화면에서 지역을 골라 주세요.');
  return r;
}
// 브라우저 탭 제목: 화면의 제목을 앞에 둔다. 첫 화면은 원래 제목 그대로
const BASE_TITLE = document.title;
function setTitle() {
  const h = location.hash.replace(/^#\/?$/, '') && app.querySelector('h1')?.cloneNode(true);
  if (h) h.querySelectorAll('button, .phase, .tag').forEach((x) => x.remove());
  const name = h ? h.textContent.replace(/\s+/g, ' ').trim() : '';
  document.title = name ? `${name} · homeTrend` : BASE_TITLE;
}
// 뒤로·앞으로 가면 보던 위치로 돌아간다. 방문 기록마다 번호를 붙이고, 그 번호로 위치와 펼친 목록을 적어 둔다 (이 탭의 sessionStorage에만)
const VISIT_KEY = 'homeTrend.visits';
const visits = (() => { try { return JSON.parse(sessionStorage.getItem(VISIT_KEY)) || {}; } catch (_) { return {}; } })();
let scrollBack = null; // 되살릴 위치. 되살리기 전에는 스크롤을 적지 않는다
history.scrollRestoration = 'manual';
const visit = () => (visits[history.state?.ht] ||= {});
function enterEntry() {
  if (!history.state?.ht) history.replaceState({ ht: `v${Date.now()}` }, '');
  scrollBack = visit().y || null;
}
function restoreScroll() {
  if (scrollBack != null) window.scrollTo(0, scrollBack);
  scrollBack = null;
}
window.addEventListener('scroll', () => { if (scrollBack == null) visit().y = Math.round(window.scrollY); }, { passive: true });
// 불러오는 사이에 직접 움직였으면 되돌리지 않는다
const SCROLL_KEYS = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ', 'Tab'];
for (const ev of ['wheel', 'touchmove', 'keydown']) window.addEventListener(ev, (e) => { if (ev !== 'keydown' || SCROLL_KEYS.includes(e.key)) scrollBack = null; }, { passive: true });
window.addEventListener('pagehide', () => { try { sessionStorage.setItem(VISIT_KEY, JSON.stringify(Object.fromEntries(Object.entries(visits).slice(-50)))); } catch (_) { /* 저장 불가 */ } });
window.addEventListener('hashchange', () => { enterEntry(); window.scrollTo(0, 0); route(); });

// ---------- 테마: 자동(시스템) / 라이트 / 다크 ----------
// 차트 색은 그릴 때 CSS 변수에서 읽으므로 테마가 바뀌면 화면을 다시 그린다
document.getElementById('skip').addEventListener('click', () => app.focus()); // 주소의 #은 화면 이동에 써서 링크 대신 버튼으로 둔다
const THEMES = [['auto', 'monitor', '자동'], ['light', 'sun', '라이트'], ['dark', 'moon', '다크']];
const darkMq = matchMedia('(prefers-color-scheme: dark)');
function getTheme() { try { return localStorage.getItem('homeTrend.theme') || 'auto'; } catch (_) { return 'auto'; } }
function applyTheme() {
  const t = getTheme();
  document.documentElement.dataset.theme = t === 'auto' ? (darkMq.matches ? 'dark' : 'light') : t;
  document.querySelector('meta[name="theme-color"]').content = css('--surface');
  const [, mark, label] = THEMES.find((x) => x[0] === t) || THEMES[0];
  const b = document.getElementById('theme');
  b.innerHTML = `${icon(mark)}${label}`;
  b.title = `테마: ${label} (누르면 바뀜)`;
  b.setAttribute('aria-label', b.title);
}
document.getElementById('theme').addEventListener('click', () => {
  const i = THEMES.findIndex((x) => x[0] === getTheme());
  try { localStorage.setItem('homeTrend.theme', THEMES[(i + 1) % THEMES.length][0]); } catch (_) { /* 저장 불가 */ }
  applyTheme();
  route();
});
darkMq.addEventListener('change', () => { if (getTheme() === 'auto') { applyTheme(); route(); } });
applyTheme();

// ---------- 보기 설정 (상단): 면적 단위·테마·지역 바로가기. 바깥을 누르거나 Esc, 화면 이동으로 닫는다 ----------
const optsBox = document.getElementById('opts');
document.addEventListener('click', (e) => { if (!optsBox.contains(e.target)) optsBox.open = false; });
optsBox.addEventListener('keydown', (e) => { if (e.key === 'Escape' && optsBox.open) { optsBox.open = false; optsBox.querySelector('summary').focus(); } });
window.addEventListener('hashchange', () => { optsBox.open = false; });
app.addEventListener('click', (e) => { const b = e.target.closest('[data-feed-more]'); if (b) { b.parentNode.classList.add('all'); b.parentNode.querySelector('.extra').focus(); b.remove(); } });
// 긴 표는 앞부분만 보이고 단추로 나머지를 편다 (.clip은 style.css)
app.addEventListener('click', (e) => { const b = e.target.closest('[data-unclip]'); if (b) { b.closest('.clip').classList.remove('clip'); b.remove(); } });

// ---------- 전체 검색 (상단): 지역 이름 + 모든 지역의 단지 ----------
// 목록은 처음 검색창을 누를 때 한 번 받는다 (정적 사이트: 빌드 때 만든 data/search.json)
const getSearch = () => (state.search ||= api(STATIC ? 'data/search.json' : '/api/search').then(async (idx) => {
  // v1 검색 목록에는 주소가 없다. 별칭이 있는 지역만 원본으로 확인해 중복을 없앤다.
  await Promise.all(Object.entries(idx.regions).map(async ([code, entries]) => {
    if (!entries.some(([dong, apt, , jibun]) => jibun === undefined && window.ComplexAliases.some((a) => a.code === code && a.dong === dong && a.names.includes(apt)))) return;
    try { idx.regions[code] = A.searchEntries((await getRaw(code, 36)).trades); } catch (_) { /* 원본 조회 실패 시 기존 검색 결과 유지 */ }
  }));
  return idx;
}).catch((e) => { state.search = null; throw e; }));
const norm = (s) => String(s).toLowerCase().replace(/\s+/g, '');
function searchFlat(idx) {
  return state.meta.regions.flatMap((r) => {
    const entries = idx.regions[r.code] || [];
    const grouped = new Map();
    for (const [dong, name, cnt, jibun] of entries) {
      const key = A.aptKey(A.normalizeRows(r.code, [{ dong, apt: name, jibun }])[0]);
      const apt = key.slice(dong.length + 1);
      const old = grouped.get(key);
      if (old) { old.cnt += cnt; continue; }
      grouped.set(key, { r, dong, apt, cnt, na: norm(A.apartmentNames(r.code, dong, apt, jibun).join(' ')), nd: norm(dong) });
    }
    return [...grouped.values()];
  });
}
// 지역 → 단지명이 검색어로 시작 → 단지명에 포함 → 동 이름에 포함 순, 같으면 거래 많은 순
function searchMatch(flat, q) {
  const n = norm(q);
  if (!n) return [];
  const regs = state.meta.regions.filter((r) => norm(r.name).includes(n)).slice(0, 5).map((r) => ({ r }));
  const apts = [];
  for (const e of flat) {
    const at = e.na.indexOf(n);
    if (at < 0 && !e.nd.includes(n)) continue;
    apts.push({ ...e, score: at === 0 ? 0 : at > 0 ? 1 : 2 });
  }
  apts.sort((x, y) => x.score - y.score || y.cnt - x.cnt);
  return [...regs, ...apts.slice(0, 30)];
}
function highlight(text, q) {
  const i = text.toLowerCase().indexOf(q.trim().toLowerCase());
  if (!q.trim() || i < 0) return esc(text);
  return `${esc(text.slice(0, i))}<mark>${esc(text.slice(i, i + q.trim().length))}</mark>${esc(text.slice(i + q.trim().length))}`;
}
(function bindSearch() {
  const box = document.getElementById('gsearch'), input = document.getElementById('gq'), list = document.getElementById('gsList');
  // open: 사용자가 결과창을 열어 둔 상태. 목록 로딩·meta 도착으로 다시 그릴 때 닫은 창을 열지 않게 따로 둔다
  let flat = null, items = [], sel = 0, partial = false, failed = false, loading = false, open = false;
  const href = (it) => (it.apt ? `#/a/${it.r.code}/${encodeURIComponent(`${it.dong}|${it.apt}`)}` : `#/r/${it.r.code}`);
  const close = () => { open = false; list.hidden = true; };
  const draw = () => {
    const q = input.value;
    list.hidden = !open || !q.trim();
    if (list.hidden) return;
    if (!state.meta) { // 첫 화면을 불러오기 전 (모바일에서 흔함)
      items = [];
      list.innerHTML = '<div class="gs-msg muted">불러오는 중…</div>';
      return;
    }
    items = searchMatch(flat || [], q);
    sel = Math.min(sel, Math.max(0, items.length - 1));
    list.innerHTML = (items.length
      ? items.map((it, i) => `<a class="gs-item${i === sel ? ' on' : ''}" href="${href(it)}" data-i="${i}">${it.apt
        ? `<b>${highlight(it.apt, q)}</b><span class="muted">${esc(it.r.name)} ${highlight(it.dong, q)} · 거래 ${it.cnt}건</span>`
        : `<b>${highlight(it.r.name, q)}</b><span class="muted">지역 · ${esc(it.r.group)}</span>`}</a>`).join('')
      : '<div class="gs-msg">찾는 단지가 없어요</div>')
      + (!flat ? `<div class="gs-msg muted">${failed ? '단지 목록을 불러오지 못했어요. 지역은 바로 선택할 수 있어요.' : '단지 목록 불러오는 중…'}</div>` : '')
      + (partial ? '<div class="gs-msg muted">로컬 서버에선 받아 둔 지역의 단지만 검색돼요</div>' : '');
    list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  };
  // 단지 목록 받기. 첫 화면 전이면 meta가 온 뒤(ht:meta) 다시 불린다
  const load = () => {
    if (flat || loading || !state.meta) return;
    loading = true; failed = false;
    getSearch().then((idx) => { flat = searchFlat(idx); partial = !!idx.partial; }, () => { failed = true; })
      .finally(() => { loading = false; draw(); });
  };
  input.addEventListener('focus', () => { open = true; load(); draw(); });
  input.addEventListener('input', () => { open = true; sel = 0; load(); draw(); });
  document.addEventListener('ht:meta', () => { if (open) { load(); draw(); } });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length) sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      open = true; draw();
    } else if (e.key === 'Enter' && items[sel] && !list.hidden) {
      metrics.track('search', { k: items[sel].apt ? 'apt' : 'region' });
      location.hash = href(items[sel]);
      input.value = ''; close(); input.blur();
    } else if (e.key === 'Escape') { close(); input.blur(); }
  });
  list.addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    metrics.track('search', { k: items[a.dataset.i]?.apt ? 'apt' : 'region' });
    input.value = ''; close();
  });
  document.addEventListener('click', (e) => { if (!box.contains(e.target)) close(); });
  // '/' 키로 검색창으로
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) { e.preventDefault(); input.focus(); }
  });
}());

// ---------- 개요: 지역별 비교 ----------
const hasMissing = (code) => (state.meta?.missing || []).some((m) => m.startsWith(`${code}/`));
const rentMissing = (code) => !!state.meta?.partial?.rentMissing?.includes(code); // 이번 달 전월세를 못 받은 지역
const tradeMissing = (code) => (state.meta?.missing || []).some((m) => m.startsWith(`${code}/trade/`)) || !!state.meta?.partial?.missing.includes(code);
const CANDIDATE_MAX = { '3개월 가격 흐름': 25, '12개월 가격 흐름': 25, '장기 기준 대비 거래량': 30, '36개월 중위 대비 거래량': 30, '전세가율': 20 };
const candidateCell = (r) => {
  const c = hasMissing(r.code) ? null : r.ind?.candidate;
  if (!c) return '<span class="muted">–</span>';
  const max = (f) => f.max ?? CANDIDATE_MAX[f.name]; // 배점(max)이 없는 예전 빌드 파일
  return `<details class="cand"><summary>${c.score}/100</summary>${c.factors.map((f) => `<small>${esc(f.name)} ${f.points}${max(f) ? `/${max(f)}` : '점'}</small>`).join('')}</details>`;
};
function forecastFor(code, horizon) {
  const data = state.forecasts;
  if (!data || data.version !== 2 || data.source !== 'live' || (state.meta.source || state.meta.mode) !== 'live' || hasMissing(code)) return null;
  if (state.meta.yms && state.meta.yms[state.meta.yms.length - 2] !== data.asOf) return null;
  return data.regions?.[code]?.[horizon] || null;
}
function forecastCell(r, horizon) {
  const f = forecastFor(r.code, horizon);
  if (f?.status !== 'available') return '<span class="muted" title="검증 기준 미달·표본 부족·수집 누락 시 예측을 보류해요">보류</span>';
  return `<span title="${fmtYm(f.asOf)} → ${fmtYm(f.targetYm)} · 오차 참고 범위 ${fmtPct(f.lower)} ~ ${fmtPct(f.upper)}">${delta(f.change)}<br><small class="muted">${fmtPct(f.lower)} ~ ${fmtPct(f.upper)}</small></span>`;
}
function forecastNote() {
  const data = state.forecasts;
  if (!data) return '단기 예측 데이터를 확인하고 있어요.';
  if (data.status === 'unavailable') return '단기 예측 데이터를 불러오지 못했어요. 잠시 뒤 새로고침해 주세요.';
  if (data.source !== 'live' || (state.meta.source || state.meta.mode) !== 'live') return '실거래 데이터와 검증 결과가 있을 때 단기 예측을 표시해요. 데모에서는 표시하지 않아요.';
  if (state.meta.yms && state.meta.yms[state.meta.yms.length - 2] !== data.asOf) return '예측 기준월이 현재 데이터와 달라 수치를 표시하지 않아요.';
  if (data.version !== 2) return '예측 데이터가 갱신되면 표시해요.';
  const available = Object.values(data.validation || {}).filter((v) => v.status === 'passed');
  return available.length ? `${fmtYm(data.asOf)} 기준월 이후 3·6개월의 구성 보정 평당가(3개월 이동평균) 변화를 검증하며, 통과한 기간·지역의 예측만 표시해요. 범위는 과거 오차를 참고한 값이며 향후 포함 확률을 보장하지 않아요.` : '현재 검증 기준을 통과한 단기 예측이 없어 수치를 보류해요.';
}
function forecastReason(code, horizon) {
  const f = forecastFor(code, horizon);
  if (hasMissing(code)) return '수집 누락이 있어 예측을 보류해요.';
  if (f?.reason === 'regional_validation_failed') return '이 지역에서는 가격 유지 기준보다 오차가 작지 않아 보류해요.';
  if (f?.reason === 'validation_failed') return state.forecasts.validation[horizon]?.intervalCoverage < 0.7
    ? '오차 범위 검증을 통과하지 못해 예측을 보류해요.' : '가격 유지 기준과 비교한 검증을 통과하지 못해 보류해요.';
  return '실거래 이력과 검증 결과가 충분할 때 표시해요.';
}
function forecastCard(code, brokerOnly) {
  const horizons = [3, 6];
  return `<section class="card" id="shortForecast"><h2>${icon('trending-up')}단기 가격 예측 (실험)</h2><p class="muted">${esc(forecastNote())}</p>${brokerOnly
    ? '<p class="muted">단기 예측은 전체 거래 기준에서만 표시돼요.</p>'
    : `<div class="kpis">${horizons.map((h) => {
      const f = forecastFor(code, h);
      return f?.status === 'available' ? `<div class="kpi"><div class="label">${h}개월 뒤 · ${fmtYm(f.targetYm)}</div><div class="value num">${delta(f.change)}</div><div class="hint">오차 참고 범위 ${fmtPct(f.lower)} ~ ${fmtPct(f.upper)}</div><div class="hint">지역 평균 오차 ${(f.regionalMae * 100).toFixed(1)}%p (낙관적일 수 있음)</div></div>` : `<div class="kpi"><div class="label">${h}개월 뒤</div><div class="value muted">예측 보류</div><div class="hint">${esc(forecastReason(code, h))}</div></div>`;
    }).join('')}</div>`}<details><summary>검증 기준과 한계</summary>${brokerOnly ? '' : horizons.map((h) => {
      const f = forecastFor(code, h);
      return f?.status === 'available' ? `<p>${h}개월 예측: 지역 평균 오차 ${(f.regionalMae * 100).toFixed(1)}%p (${f.regionalSamples}개 기준월), 전체 검증 평균 오차 ${(f.validation.mae * 100).toFixed(1)}%p (${f.validation.sampleCount}개 지역·시점). 범위는 ${fmtYm(f.intervalStart)}~${fmtYm(f.intervalEnd)}의 ${f.intervalSamples}개 지역·시점으로 정했어요.</p>` : '';
    }).join('')}<p>과거 결과가 확인된 표본만 학습에 사용하고, 모델 선택 기간과 최종 검증 기간을 나눠요. 최종 6개 기준월·200개 지역·시점 이상에서 가격 유지 기준보다 평균 오차가 5% 이상 작고, 오차 범위의 실제 포함률이 70% 이상일 때 표시해요. 각 지역도 가격 유지 기준보다 오차가 작아야 해요. 지역별 통과 판정과 지역 평균 오차는 같은 6개 기준월에서 계산하므로, 통과 지역의 오차가 낙관적으로 보일 수 있어요.</p><p>과거 신고일·정정·취소 이력이 없어 당시 공개된 정보만의 검증은 아니에요. 인접 월과 지역은 독립 표본이 아니며, 공급·금리·교통·정비사업과 향후 정책 변화는 반영하지 않았어요. 단지별 매매가나 급등 확률을 뜻하지 않아요.</p></details></section>`;
}
const regionLikes = {
  list() { try { const v = JSON.parse(localStorage.getItem('homeTrend.regionLikes')); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch (_) { return []; } },
  has(code) { return this.list().includes(code); },
  save(list, quiet) { try { localStorage.setItem('homeTrend.regionLikes', JSON.stringify(list)); } catch (_) {} if (!quiet) sync.schedule(); },
  toggle(code) { const list = this.list(); this.save(list.includes(code) ? list.filter((x) => x !== code) : [...list, code]); },
};
function initRegionJump() {
  const select = document.getElementById('regionJump');
  select.innerHTML = '<option value="">지역 바로가기</option>' + ['서울', '경기'].map((group) => `<optgroup label="${group}">${state.meta.regions.filter((r) => r.group === group).sort((a, b) => a.name.localeCompare(b.name, 'ko')).map((r) => `<option value="${r.code}">${esc(r.name)}</option>`).join('')}</optgroup>`).join('');
  select.onchange = () => { if (select.value) location.hash = `#/r/${select.value}`; select.value = ''; };
}
const OV_COLS = [
  ['name', '지역', (r) => r.name, (r) => `<button class="star ${r.liked ? 'on' : ''}" data-like-region="${r.code}" aria-label="${esc(r.name)} 좋아요" aria-pressed="${!!r.liked}">${icon('heart')}</button> <a href="#/r/${r.code}">${esc(r.name)}</a>`],
  ['current', '평당가 (3개월 평균)', (r) => r.ind?.current, (r) => fmtMan(r.ind?.current)],
  ['eq84', '84㎡(34평형) 환산', (r) => r.ind?.current, (r) => (r.ind?.current ? fmtEok(Math.round(r.ind.current * 84 / PYEONG / 100) * 100) : '–')],
  ['chg3m', '3개월', (r) => r.ind?.chg3m, (r) => heat(r.ind?.chg3m, 'chg3m')],
  ['chg12m', '12개월', (r) => r.ind?.chg12m, (r) => heat(r.ind?.chg12m, 'chg12m')],
  ['fromPeak', '5년 고점 대비', (r) => r.ind?.fromPeak, (r) => (r.ind ? `${delta(r.ind.fromPeak)} <span class="muted">${fmtYm(r.ind.peakYm)}</span>` : '–')],
  ['volVsAvg', '거래량 (36개월 중위 대비)', (r) => r.ind?.volVsAvg, (r) => (r.ind ? `${r.ind.volRecent}건/월 ${delta(r.ind.volVsAvg, 0)}` : '–')],
  ['newHighShare', '신고가 비율', (r) => r.ind?.newHighShare, (r) => fmtPct(r.ind?.newHighShare, 0)],
  ['jeonseRatio', '전세가율', (r) => r.ind?.jeonseRatio, (r) => fmtPct(r.ind?.jeonseRatio, 0)],
  ['weekly4w', '주간지수 4주 (부동산원)', (r) => rebInd(r.code)?.weekly?.chg4w, (r) => { const w = rebInd(r.code)?.weekly; return w ? `<span title="1주 ${fmtPct(w.chg1w, 2)}">${delta(w.chg4w, 2)}</span><br><small class="muted">${fmtDate(w.date)} 주</small>` : '<span class="muted">–</span>'; }],
  ['outside', '외지인 매입 (3개월)', (r) => rebInd(r.code)?.buyers?.outsideShare, (r) => outsideCell(rebInd(r.code)?.buyers)],
  ['phase', '국면', (r) => r.ind?.phase?.id, (r) => (r.error ? `<span class="err" title="${esc(r.error)}">오류</span>` : r.ind ? phaseChip(r.ind.phase) : '<span class="muted">불러오는 중…</span>')],
  ['candidate', '최근 상승·거래 신호 (실험)', (r) => hasMissing(r.code) ? null : r.ind?.candidate?.score, candidateCell],
  ['forecast3', '3개월 예측 (실험)', null, (r) => forecastCell(r, 3)],
  ['forecast6', '6개월 예측 (실험)', null, (r) => forecastCell(r, 6)],
  ['spark', '24개월 추이', null, (r) => (r.series ? sparkline(r.series.slice(-24).map((s) => s.ma)) : '')],
];
// 전세 보기의 지역 표: 전세 거래로 계산한 지표(ind.jeonse)와 부동산원 주간 전세지수.
// 신고가 비율·외지인 매입·국면·신호 점수·예측은 매매 기준이라 뺀다
const jInd = (r) => r.ind?.jeonse;
const OV_J_COLS = [
  OV_COLS[0],
  ['current', '평당 전세가 (3개월 평균)', (r) => jInd(r)?.current, (r) => (r.error ? `<span class="err" title="${esc(r.error)}">오류</span>` : r.ind ? fmtMan(jInd(r)?.current) : '<span class="muted">불러오는 중…</span>')],
  ['eq84', '84㎡(34평형) 환산', (r) => jInd(r)?.current, (r) => (jInd(r)?.current ? fmtEok(Math.round(jInd(r).current * 84 / PYEONG / 100) * 100) : '–')],
  ['chg3m', '3개월', (r) => jInd(r)?.chg3m, (r) => heat(jInd(r)?.chg3m, 'chg3m')],
  ['chg12m', '12개월', (r) => jInd(r)?.chg12m, (r) => heat(jInd(r)?.chg12m, 'chg12m')],
  ['fromPeak', '5년 고점 대비', (r) => jInd(r)?.fromPeak, (r) => (jInd(r) ? `${delta(jInd(r).fromPeak)} <span class="muted">${fmtYm(jInd(r).peakYm)}</span>` : '–')],
  ['volVsAvg', '전세 거래량 (36개월 중위 대비)', (r) => jInd(r)?.volVsAvg, (r) => (jInd(r) ? `${jInd(r).volRecent}건/월 ${delta(jInd(r).volVsAvg, 0)}` : '–')],
  OV_COLS.find(([k]) => k === 'jeonseRatio'),
  ['weekly4w', '주간 전세지수 4주 (부동산원)', (r) => rebInd(r.code)?.weekly?.jeonseChg4w, (r) => { const w = rebInd(r.code)?.weekly; return w?.jeonseChg4w != null ? `<span title="${w.jeonseChg1w != null ? `1주 ${fmtPct(w.jeonseChg1w, 2)}` : ''}">${delta(w.jeonseChg4w, 2)}</span><br><small class="muted">${fmtDate(w.date)} 주</small>` : '<span class="muted">–</span>'; }],
  ['spark', '24개월 추이', null, (r) => (r.series ? sparkline(r.series.slice(-24).map((s) => s.jeonseMa)) : '')],
];

// 지역 표는 기본 열만 먼저 보이고 나머지는 '분석 보기'로 연다 (로드맵 18번). 고른 보기는 이 브라우저가 기억한다
const OV_BASIC = ['name', 'current', 'chg3m', 'chg12m', 'volVsAvg', 'jeonseRatio', 'phase', 'spark'];
const ovFull = {
  on: (() => { try { return localStorage.getItem('homeTrend.ovFull') === '1'; } catch (_) { return false; } })(),
  set(on) { this.on = on; try { on ? localStorage.setItem('homeTrend.ovFull', '1') : localStorage.removeItem('homeTrend.ovFull'); } catch (_) { /* 저장 불가: 이번 방문에만 */ } },
};

// 외지인(다른 시·구 거주자) 매입 비중과 장기 평균(36개월) 대비 차이(%p)
function outsideCell(b) {
  if (b?.outsideShare == null) return '<span class="muted">–</span>';
  const d = b.outsideLong == null ? null : Math.round((b.outsideShare - b.outsideLong) * 1000) / 10;
  const diff = d == null ? '' : `<br><small class="${d > 0 ? 'up' : d < 0 ? 'down' : 'muted'}">${d > 0 ? '+' : ''}${d.toFixed(1)}%p</small>`;
  return `<span title="${fmtYm(b.ym)}까지 3개월 ${b.count3m.toLocaleString()}건 · 장기 평균 ${fmtPct(b.outsideLong, 0)}">${fmtPct(b.outsideShare, 0)}${diff}</span>`;
}
// 개요 상단: 부동산원 주간지수로 본 서울·경기 최근 흐름 (실거래보다 빠름)
function rebLead(group) {
  const w = state.reb?.groups?.[group]?.ind?.weekly;
  if (!w) return '';
  // delta(x, 2)가 0.00%로 표시하는 범위만 보합으로 본다
  const word = (x) => (x == null ? '–' : Math.abs(x) * 100 < 0.005 ? '보합' : delta(x, 2));
  const [c4, c1] = isJ() ? [w.jeonseChg4w, w.jeonseChg1w] : [w.chg4w, w.chg1w];
  return `한국부동산원 주간 ${dealName()}지수 ${fmtDate(w.date)} 주 · <span class="nw">최근 4주 ${word(c4)}</span> · <span class="nw">지난주 ${word(c1)}</span> ${tip('한국부동산원이 매주 표본 아파트의 시세를 조사해 낸 지수예요. 실거래가 아니라 조사 가격이라 실거래 지표와 다를 수 있지만, 신고를 기다리지 않아 1~2개월 더 빨리 흐름을 보여줘요.')}`;
}

function sortRows(rows, cols, [key, dir]) {
  const col = cols.find((c) => c[0] === key);
  if (!col || !col[2]) return rows;
  return [...rows].sort((a, b) => {
    const x = col[2](a), y = col[2](b);
    if (x == null) return 1;
    if (y == null) return -1;
    return (typeof x === 'string' ? x.localeCompare(y, 'ko') : x - y) * dir;
  });
}
function tableHead(cols, sortKey, [key, dir]) {
  return `<tr>${cols.map(([k, label, getter], i) => `<th class="${i === 0 ? 'l' : ''} ${k === key ? 'sorted' + (dir > 0 ? ' asc' : '') : ''}" data-sort="${getter ? k : ''}" data-table="${sortKey}">${label}</th>`).join('')}</tr>`;
}
// 모바일에선 표 머리 대신 정렬 선택 상자를 쓴다 (표는 카드 목록으로 바뀜)
const plain = (html) => html.replace(/<[^>]+>/g, '');
function sortSelect(cols, sortKey, [key]) {
  return `<label class="m-sort muted">정렬 <select data-table="${sortKey}">${cols.filter((c) => c[2]).map(([k, label]) => `<option value="${k}" ${k === key ? 'selected' : ''}>${plain(label)}</option>`).join('')}</select></label>`;
}
const cells = (cols, r, isLeft) => cols.map(([k, label, , f], i) => `<td class="${isLeft(i) ? 'l' : ''}" data-k="${k}" data-label="${esc(plain(label))}" data-short="${esc(plain(label).replace(/ \(.+\)/, ''))}">${f(r)}</td>`).join('');
function bindSort(root, sortKey, rerender) {
  root.querySelectorAll(`select[data-table="${sortKey}"]`).forEach((s) => s.addEventListener('change', () => {
    state.sort[sortKey] = [s.value, ['name', 'apt', 'dong', 'fromPeak'].includes(s.value) ? 1 : -1];
    rerender();
  }));
  root.querySelectorAll(`th[data-table="${sortKey}"]`).forEach((th) => th.addEventListener('click', () => {
    const k = th.dataset.sort;
    if (!k) return;
    const [cur, dir] = state.sort[sortKey];
    // 이름·하락폭은 오름차순(가나다, 많이 빠진 순)부터, 나머지는 큰 값부터
    const firstDir = ['name', 'apt', 'dong', 'fromPeak'].includes(k) ? 1 : -1;
    state.sort[sortKey] = [k, cur === k ? -dir : firstDir];
    rerender();
  }));
}

// ---------- 첫 화면: 오늘 새로 확인한 거래 (data/changes.json) ----------
// 새로 확인된 거래 = 이번 데이터 갱신에서 처음 확인된 거래. 계약일·신고일과 다르다
const FEED_ROWS = 5, FEED_REGIONS = 6;
const FEED_HELP = '이 날 데이터 갱신에서 처음 확인된 매매 거래예요. 신고일과는 다를 수 있고, 계약일이 지난 거래가 늦게 신고되면 여기에 들어와요. 삭제는 지난 갱신에 있던 거래가 사라진 것으로, 해제·정정을 구분하지 않아요. 해제·정정은 최근 12개월 매매만 다시 확인해요. 이번 달 계약도 신고되는 대로 보여 주지만, 신고가 진행 중이라 지역 지표·차트에는 다음 달부터 반영해요. 급등은 이미 신고된 거래와 공개 지수 기준이며 앞으로의 가격을 뜻하지 않아요.';
const flagTags = (x) => `${isPartialDate(x.date) ? ` ${partialTag}` : ''}${x.flags?.includes('surge') ? ` <span class="tag high">${surgeName(x.basis)}</span>` : x.flags?.includes('highPrice') ? ' <span class="tag">높은 가격</span>' : ''}${x.flags?.includes('high') ? ' <span class="tag high">신고가</span>' : ''}${x.direct ? ' <span class="tag">직거래</span>' : ''}`;
const aptLink = (x) => `<a href="#/a/${x.code}/${encodeURIComponent(x.key)}">${esc(x.name)}</a>`;
const regionShort = (code) => (regionOf(code)?.name || code).replace(/ \(.+\)/, '');
const phaseLabel = (id) => (A.PHASES[id] ? phaseTitle({ id, ...A.PHASES[id] }) : '');
function eventLine(x) {
  const region = `<a href="#/r/${x.code}">${esc(regionShort(x.code))}</a>`;
  if (x.type === 'surge') return `<span class="up">${surgeName(x.basis)}</span> ${region} ${aptLink(x)} ${fmtArea(x.area)} — ${fmtEok(x.price)} (${fmtDate(x.date)}) · ${surgeBasis(x.basis)}`;
  if (x.type === 'regionSurge') {
    const b = x.basis, why = [b.weekly && `주간 매매지수 2주 연속 ${b.weekly.map((c) => delta(c, 2)).join('·')} (${md(b.week)} 기준)`, b.chg3m != null && `3개월 평당가 ${delta(b.chg3m)} (${fmtYm(b.ym)} 완성월까지)`].filter(Boolean);
    return `<span class="up">지역 급등</span> ${region} — ${why.join(', ')}`;
  }
  if (x.type === 'phase') return `<span>국면 변화</span> ${region} — ${esc(phaseLabel(x.from))} → <b>${esc(phaseLabel(x.to))}</b>`;
  return '';
}

async function renderFeed(group, id, mine) { // mine: 위에 내 후보가 있으면 관심단지 안내 줄을 뺀다
  const el = document.getElementById('feed');
  const c = await getChanges();
  if (isStale(id) || !el || !c) return;
  const codes = new Set(state.meta.regions.filter((r) => r.group === group).map((r) => r.code));
  const items = c.items.filter((x) => codes.has(x.code));
  const news = items.filter((x) => x.type === 'new' && !x.bulk);
  const dels = items.filter((x) => x.type === 'del');
  const events = items.filter((x) => ['surge', 'regionSurge', 'phase'].includes(x.type));
  const regs = [...codes].map((code) => ({ code, ...c.regions[code] }));
  const pols = c.items.filter((x) => x.type === 'policy' && x.regions.some((r) => r === 'all' || r === group || codes.has(r)));
  const polList = pols.length ? `<ul class="changes">${pols.map((x) => `<li><span>새 정책</span> <a href="#/policy">${esc(x.title)}</a> <span class="muted">${esc(x.category)} · ${fullDate(x.announced)} 발표</span></li>`).join('')}</ul>` : '';
  // 빌드·배포가 밀려 마지막 갱신이 오늘(KST)이 아니면 그 날짜로 부른다
  const isToday = c.date === new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const day = isToday ? '오늘은' : `${md(c.date)}에는`;
  const head = `<div class="row"><h2>${icon('bell')}${isToday ? '오늘' : md(c.date)} 새로 확인한 거래 ${tip(FEED_HELP)}</h2><span class="spacer"></span><span class="muted" style="font-size:var(--fs-sm)">${md(c.date)} 갱신</span></div>`;
  if (c.status === 'bootstrap' && !items.length) {
    el.innerHTML = `<div class="card feed">${head}<p class="muted">거래 이력을 쌓기 시작했어요. 다음 데이터 갱신부터 새로 확인된 거래를 보여 드려요.</p></div>`;
    return;
  }
  const notes = [];
  const failed = regs.filter((r) => r.failed);
  if (failed.length) notes.push(`${failed.length <= 3 ? failed.map((r) => esc(regionShort(r.code))).join('·') : `${failed.length}개 지역`}은 일부 달을 받지 못해 그 달은 비교하지 않았어요`);
  if (news.some((x) => isPartialDate(x.date))) notes.push(`'이번 달 · 신고 진행 중' 거래는 지역 지표·차트에는 다음 달부터 반영돼요`);
  const opened = [...new Set(regs.flatMap((r) => r.opened || []))];
  if (opened.length) notes.push(`${opened.map((ym) => `${+ym.slice(4)}월`).join('·')} 거래가 처음 반영돼 한꺼번에 들어왔어요`);
  // 관심단지 중 아직 확인하지 않은 새 거래 (관심단지 화면과 같은 기준: 마지막 확인 빌드 뒤).
  // 피드 파일은 지역마다 일부 거래만 담으므로 건수 대신 있는지만 알린다
  const watched = watch.list();
  const mineNew = news.some((x) => watched.some((w) => w.code === x.code && w.key === x.key && x.b > (w.checked ?? state.meta.buildNo) && (!w.area || A.areaKey(x.area) === w.area)));
  const watchLine = mineNew && !mine ? `<p><a href="#/watch">관심단지에 새로 확인된 거래가 있어요 →</a></p>` : '';
  const foot = notes.length ? `<p class="muted" style="font-size:var(--fs-ui);margin:8px 0 0">${notes.join(' · ')}</p>` : '';
  // 건수는 지역별 집계로 센다 (피드 파일의 거래 목록은 지역마다 눈에 띄는 거래와 최근 계약 일부만 담는다)
  const total = regs.reduce((n, r) => n + (r.added || 0), 0);
  if (!total && !dels.length && !events.length) {
    // 변화가 없으면 마지막으로 새 거래가 확인된 날과 가장 최근 계약일을 보여 준다 (지역 흐름은 아래 요약 문장)
    const lastDay = regs.map((r) => r.lastAdded?.d).filter(Boolean).sort().pop();
    const lastN = lastDay ? regs.filter((r) => r.lastAdded?.d === lastDay).reduce((n, r) => n + r.lastAdded.n, 0) : 0;
    const lastTrade = regs.map((r) => r.lastTrade).filter(Boolean).sort().pop();
    el.innerHTML = `<div class="card feed">${head}<p class="muted">${day} ${esc(group)}에서 새로 확인된 거래가 없어요.${lastDay ? ` 마지막으로 새 거래가 확인된 날은 ${md(lastDay)}(${lastN.toLocaleString()}건)이고,` : ''}${lastTrade ? ` 가장 최근 계약일은 ${md(lastTrade)}예요.` : ''}</p>${polList}${watchLine}${foot}</div>`;
    return;
  }
  const highs = news.filter((x) => x.flags?.includes('high')).length;
  const top = regs.filter((r) => r.added).sort((a, b) => b.added - a.added);
  // 눈에 띄는 거래(급등·신고가·높은 가격) 먼저, 그다음 최근 계약 순
  const rank = (x) => (x.flags?.includes('surge') ? 3 : 0) + (x.flags?.includes('high') ? 2 : 0) + (x.flags?.includes('highPrice') ? 1 : 0);
  const sorted = news.slice().sort((a, b) => rank(b) - rank(a) || b.date.localeCompare(a.date) || b.price - a.price);
  const row = (x) => `<li class="deal"><span class="deal-name">${aptLink(x)}${flagTags(x)}</span><b class="num">${fmtEok(x.price)}</b><span class="deal-sub muted">${esc(regionShort(x.code))} · ${fmtArea(x.area, true)} ${x.floor}층 · ${fmtDate(x.date)} 계약</span></li>`;
  // 국면 변화와 급등 근거는 건수만 먼저 보이고 펼쳐서 읽는다. 지역 급등은 드물어 바로 보인다
  const wide = events.filter((x) => x.type === 'regionSurge'), phases = events.filter((x) => x.type === 'phase'), surges = events.filter((x) => x.type === 'surge');
  const lines = (xs) => `<ul class="changes">${xs.map((x) => `<li>${eventLine(x)}</li>`).join('')}</ul>`;
  const surgeNote = `<p class="muted" style="font-size:var(--fs-ui);margin:4px 0 0">급등: ${SURGE_NOTE}</p>`;
  el.innerHTML = `<div class="card feed">${head}
    <p>${esc(group)}에서 새로 확인된 매매 <b class="num">${total.toLocaleString()}건</b>${highs ? ` · <span class="up">신고가 ${highs}건</span>` : ''}${dels.length ? ` · 삭제 ${dels.length}건` : ''}</p>
    ${top.length ? `<p class="feed-regions">${top.map((r, i) => `<a${i < FEED_REGIONS ? '' : ' class="extra"'} href="#/r/${r.code}">${esc(regionShort(r.code))} <span class="num">${r.added}</span></a>`).join('')}${top.length > FEED_REGIONS ? `<button type="button" data-feed-more>외 ${top.length - FEED_REGIONS}곳</button>` : ''}</p>` : ''}
    ${watchLine}
    ${polList}
    ${wide.length ? lines(wide) + surgeNote : ''}
    ${sorted.length ? `<ul class="changes deals">${sorted.slice(0, FEED_ROWS).map(row).join('')}</ul>` : ''}
    ${sorted.length > FEED_ROWS || dels.length ? `<details><summary>${sorted.length > FEED_ROWS ? `거래 더 보기` : ''}${sorted.length > FEED_ROWS && dels.length ? ' · ' : ''}${dels.length ? `삭제된 거래 ${dels.length}건` : ''}</summary>
      ${sorted.length > FEED_ROWS ? `<ul class="changes deals">${sorted.slice(FEED_ROWS).map(row).join('')}${total > sorted.length ? `<li class="muted">지역마다 최근 계약 일부만 보여요. 나머지 ${(total - sorted.length).toLocaleString()}건은 지역 화면에서 보세요</li>` : ''}</ul>` : ''}
      ${dels.length ? `<ul class="changes muted">${dels.slice(0, 100).map((x) => `<li>${esc(regionShort(x.code))} ${aptLink(x)} · <s>${tradeLine(x)}</s></li>`).join('')}</ul>` : ''}
    </details>` : ''}
    ${phases.length ? `<details><summary>국면이 바뀐 지역 ${phases.length}곳</summary>${lines(phases)}</details>` : ''}
    ${surges.length ? `<details><summary>급등으로 본 근거 ${surges.length}건</summary>${lines(surges)}${surgeNote}</details>` : ''}
    ${foot}
  </div>`;
}

// ---------- 첫 방문 안내: 검색 → 단지 선택 → 관심 평형 저장 → 요약 확인 ----------
// 관심단지가 하나도 없을 때 개요 위에 보여 준다. 닫으면 이 브라우저에서는 다시 띄우지 않는다
const guide = {
  off() { try { return localStorage.getItem('homeTrend.guideOff') === '1'; } catch (_) { return false; } },
  close() { try { localStorage.setItem('homeTrend.guideOff', '1'); } catch (_) { /* 저장 불가 */ } },
};
function guideSteps() {
  return `<ol class="steps">
    <li><b>단지 검색</b><span>아파트 이름이나 동네 이름으로 찾아요. <button type="button" class="btn primary" data-guide-search>검색하기</button></span></li>
    <li><b>평형 고르고 별표로 저장</b><span>단지 화면에서 전용면적을 고르고 별표를 눌러요. 고를 수 있는 면적은 실제 거래가 있었던 면적이에요.</span></li>
    <li><b>관심단지에서 확인</b><span>저장한 평형의 시세와 새로 확인된 거래·신고가를 한 화면에서 봐요. 데이터는 매일 갱신돼요.</span></li>
  </ol>
  <p class="muted" style="font-size:var(--fs-ui);margin:8px 0 0">가입·로그인 없이 이 브라우저에 저장돼요.</p>`;
}
// 안내 안의 '검색하기': 상단 검색창으로
function bindGuideSearch(root) {
  root.querySelector('[data-guide-search]')?.addEventListener('click', () => {
    metrics.track('guide', { k: 'search' });
    window.scrollTo(0, 0);
    document.getElementById('gq').focus();
  });
}
function renderGuide() {
  const el = document.getElementById('guide');
  if (!el || watch.list().length || guide.off()) return;
  el.innerHTML = `<section class="card guide guide-line">
    <p><b>처음이라면</b> 볼 단지를 별표로 저장해 보세요. 관심단지에서 시세와 새 거래를 모아 봐요.</p>
    <button type="button" class="btn primary" data-guide-search>단지 검색</button><button type="button" class="pop-x" data-guide-close aria-label="안내 닫기">${icon('x')}</button>
  </section>`;
  bindGuideSearch(el);
  el.querySelector('[data-guide-close]').addEventListener('click', () => {
    guide.close();
    metrics.track('guide', { k: 'close' });
    el.innerHTML = '';
  });
  metrics.track('guide', { k: 'show' });
}

// ---------- 첫 화면 맨 위: 내 후보 (로드맵 15번) ----------
// 후보 비교에 담은 단지와 관심단지를 한 목록으로 모은다. 둘 다 없는 방문자에게는 그리지 않는다
const MINE_ROWS = 6; // 펼치지 않고 보여 줄 단지 수. 시장 요약이 너무 아래로 밀리지 않게
function mineList() {
  const { band, items } = cmpStore.get();
  const all = new Map();
  for (const x of items) {
    const key = A.canonicalKey(x.code, x.key, state.complexes?.[x.code]);
    all.set(`${x.code}:${key}`, { code: x.code, key, name: key.split('|').slice(1).join('|'), area: x.area || undefined, band, cmp: true });
  }
  // 둘 다에 있으면 관심단지 화면과 숫자가 같게 관심 평형을 따른다 (비교에서 고른 평형은 쓰지 않는다)
  for (const w of watch.list()) {
    const id = `${w.code}:${w.key}`;
    all.set(id, { ...w, area: w.area, cmp: all.has(id), watched: true });
  }
  return [...all.values()].filter((x) => regionOf(x.code));
}
const mineTags = (x) => `${x.cmp ? '<span class="tag">비교</span>' : ''}${x.watched ? '<span class="tag">관심</span>' : ''}`;
// 전세 보기: 관심단지 화면과 같은 기준 (고른 평형, 없으면 전세가 가장 많은 평형의 최근 3건 중간값)
function mineJeonse(x, d) {
  const all = d.rents.filter(inMarket), n = (a) => all.filter((t) => A.areaKey(t.area) === a).length;
  const usable = d.areas.filter((a) => !a.partialOnly && n(a.area));
  const main = usable.find((a) => a.area === x.area) || usable.sort((a, b) => n(b.area) - n(a.area))[0];
  if (!main) return null;
  const rows = all.filter((t) => A.areaKey(t.area) === main.area);
  return { area: main.area, price: median(rows.slice(-3).map((t) => t.deposit)), max: Math.max(...rows.map((t) => t.deposit)), last: rows[rows.length - 1] };
}
async function renderMine(id) {
  const el = document.getElementById('mine');
  if (!el) return;
  const draw = (state.mineDraw = (state.mineDraw || 0) + 1);
  const gone = () => isStale(id) || draw !== state.mineDraw; // 다른 화면으로 갔거나 동기화로 목록이 바뀌어 다시 그림
  const list = mineList(), ids = (l) => l.map((x) => `${x.code}:${x.key}`).join();
  if (!list.length) { el.innerHTML = ''; return; }
  const J = isJ(), no = state.meta.buildNo;
  const nCmp = list.filter((x) => x.cmp).length, nWatch = list.filter((x) => x.watched).length;
  const row = (x, i) => `<li><a href="#/a/${x.code}/${encodeURIComponent(x.key)}" data-mine="${i}"><span class="mine-top"><b>${esc(x.name)}</b></span><span class="mine-sub muted">${esc(regionShort(x.code))} · 불러오는 중…</span></a></li>`;
  el.innerHTML = `<section class="card mine">
    <div class="row"><h1>내 후보 ${tip(`후보 비교에 담은 단지와 관심단지예요. 가격은 고른 평형(고르지 않았으면 주력 평형)의 최근 ${J ? '전세' : '매매'} 3건 중간값이라, 최근 6개월로 계산하는 후보 비교 화면과 다를 수 있어요.${J || !no ? '' : " '새로 확인'은 관심단지에서 지난번 확인한 뒤 처음 확인된 거래예요."}`)}</h1><span class="spacer"></span>
      <span class="mine-links">${nWatch ? `<a href="#/watch">관심단지 ${nWatch}곳 →</a>` : ''}${nCmp ? `<a href="#/compare">후보 비교 ${nCmp}곳 →</a>` : ''}</span></div>
    <ul class="mine-list">${list.slice(0, MINE_ROWS).map(row).join('')}</ul>
    ${list.length > MINE_ROWS ? `<details><summary>${list.length - MINE_ROWS}곳 더 보기<span id="mineMore"></span></summary><ul class="mine-list">${list.slice(MINE_ROWS).map((x, i) => row(x, i + MINE_ROWS)).join('')}</ul></details>` : ''}
  </section>`;
  const freshOf = new Map(); // 새로 확인된 거래가 있는 관심단지의 순번 → 거래 수
  // 새 거래가 있음을 한 번 알린다. 동기화 등으로 같은 내용을 다시 그릴 때는 보내지 않는다
  const report = () => {
    const p = { b: buildId(), c: freshOf.size, t: [...freshOf.values()].reduce((a, b) => a + b, 0) };
    if (!p.c || metrics.off() || state.mineReported === JSON.stringify(p)) return;
    state.mineReported = JSON.stringify(p);
    metrics.track('watch_change_available', p);
  };
  el.querySelector('.mine').addEventListener('click', (e) => {
    const a = e.target.closest('[data-mine]');
    if (!a) return;
    const i = +a.dataset.mine, x = list[i];
    if (freshOf.has(i)) { report(); metrics.track('watch_change_open', { b: buildId(), t: freshOf.get(i) }); } // 다른 지역을 받는 중에 눌러도 '있음'이 먼저 가게
    if (a.dataset.area) state.aptArea = { ...(state.aptArea || {}), [`${x.code}:${x.key}`]: (x.watched && x.area) || a.dataset.area }; // 여기서 본 평형으로 단지 화면을 연다. 관심 평형에 이번 달 거래만 있으면 관심단지 화면처럼 관심 평형으로 연다
  });
  const fill = (x, i, d, recent) => {
    const a = el.querySelector(`[data-mine="${i}"]`);
    const since = x.checked ?? no;
    const events = x.watched && !J ? watchEvents(x, recent, since) : {};
    const put = (badges, price, sub) => { a.innerHTML = `<span class="mine-top"><b>${esc(x.name)}</b>${badges}<span class="spacer"></span>${price ? `<b class="num">${fmtEok(price)}</b>` : ''}</span><span class="mine-sub muted">${esc(regionShort(x.code))}${sub} ${mineTags(x)}</span>`; };
    if (d.error) { put(watchBadges(events), null, ` · ${esc(d.error)}`); return; }
    if (J) {
      const s = mineJeonse(x, d);
      if (s) a.dataset.area = s.area;
      put('', s?.price, s ? ` · ${fmtArea(s.area)} 전세 · 최근 계약 ${fmtDate(s.last.date)} · <span class="nw">최고 보증금 대비 ${delta(s.price / s.max - 1)}</span>` : ` · ${noJeonse(d)}`);
      return;
    }
    // 비교에 면적 없이 담은 단지는 비교하는 면적대에서 가장 많이 거래된 평형으로 본다
    const inBand = !x.watched && !x.area && d.areas.find((z) => !z.partialOnly && z.count > 0 && window.Finder.bandOf(Number(z.area)) === x.band);
    const s = watchSale(inBand ? { ...x, area: inBand.area } : x, d, since);
    if (x.watched && s.fresh.length) freshOf.set(i, s.fresh.length);
    a.dataset.area = s.main.area;
    put(x.watched ? watchBadges({ ...s, ...events }) : '', s.recentPrice, ` · ${fmtArea(s.main.area)} · 최근 계약 ${fmtDate(s.last.date)} · <span class="nw">최고가 대비 ${delta(s.recentPrice / s.main.maxPrice - 1)}</span>`);
  };
  // 지역 파일이 커서 두 곳씩, 위에 보이는 단지의 지역부터 받는다
  const codes = [...new Set(list.map((x) => x.code))];
  const recentP = nWatch && !J ? getRecent() : null;
  await Promise.all([0, 1].map(async () => {
    while (codes.length) {
      const code = codes.shift();
      await Promise.all(list.map(async (x, i) => {
        if (x.code !== code) return;
        let d;
        try { d = await getApt(x.code, x.key, 36, J); } catch (e) { d = { error: e.message }; }
        const recent = await recentP;
        if (gone()) return;
        // 예전 이름으로 저장된 단지는 지역 데이터를 받아야 대표 이름을 안다 → 달라졌으면 채우기 전에 합친 목록으로 다시 그린다
        if (ids(mineList()) !== ids(list)) { renderMine(id); return; }
        try { fill(x, i, d, recent); } catch (e) { fill(x, i, { error: e.message }, recent); }
      }));
      if (gone()) return;
    }
  }));
  if (gone()) return;
  const hidden = [...freshOf.keys()].filter((i) => i >= MINE_ROWS).length;
  if (hidden) document.getElementById('mineMore').innerHTML = ` <span class="tag new">새로 확인 ${hidden}곳</span>`;
  report();
}
// 동기화로 목록이 바뀜: 내 후보만 다시 그린다. 후보가 처음 생기거나 모두 없어졌으면 순서와 안내도 달라지므로 화면 전체를 다시 그린다
function redrawMine() {
  if (state.mineShown === mineList().length > 0) { renderMine(state.routeId); return; }
  state.dealSwitch = true; // 같은 화면을 다시 그리는 것이라 화면 조회로 세지 않는다
  route();
}

// home: 주소 없이 연 첫 화면. 내 후보가 있으면 내 후보 → 시장 요약 → 새 거래 순서로 보여 준다
async function viewOverview(group, id, home) {
  const mine = home && mineList().length > 0;
  if (home) state.mineShown = mine;
  const J = isJ();
  const I = (r) => (J ? jInd(r) : r.ind); // 가격·거래량 지표 (전세 보기는 전세 거래로 계산한 값)
  const allCols = J ? OV_J_COLS : OV_COLS, sortKey = J ? 'overviewJ' : 'overview';
  const colsNow = () => (ovFull.on ? allCols : allCols.filter(([k]) => OV_BASIC.includes(k)));
  const regions = state.meta.regions.filter((r) => r.group === group);
  // 지난번에 실패한 지역은 다시 시도
  regions.forEach((r) => { if (state.overview[r.code]?.error) delete state.overview[r.code]; });
  const h = mine ? 'h2' : 'h1';
  app.innerHTML = `${home ? '<div id="mine"></div>' : ''}
    <div class="row ov-head"><${h} class="ov-title">${esc(group)} ${J ? '전세' : '시세'} 트렌드 ${tip(J
      ? '전세 실거래 평당 보증금의 3개월 이동평균 기준 (단지 구성 보정, 신고 진행 중인 지난달·같은 날 몰린 일괄 계약 제외). 월세·반전세는 넣지 않아요. 거래량은 최근 3개월 월평균 전세 계약 수를 과거 36개월 월 계약 수의 중위값과 비교해요. 전세가율은 평당 전세가 ÷ 평당 매매가예요.'
      : '실거래 평당가의 3개월 이동평균 기준 (단지 구성 보정, 신고 진행 중인 지난달·통매각 같은 일괄 거래 제외). 거래량은 최근 3개월 월평균 거래 수를 과거 36개월 월 거래 수의 중위값과 비교해요. 신고가 비율은 최근 3개월 거래 중 같은 단지·평형의 이전 최고가를 넘은 거래 비중으로, 시장이 달아오르면 가장 먼저 올라가요.')}</${h}><span class="spacer"></span>
      <nav class="seg" aria-label="지역 묶음">${['서울', '경기'].map((g) => `<a href="#/g/${g}" ${g === group ? 'class="on" aria-current="true"' : ''}>${g}</a>`).join('')}</nav></div>
    <div id="ovLead"></div><p class="muted ov-reb" id="rebLead"></p>
    <div id="guide"></div>
    <div class="card" id="idxCard"></div>
    ${J ? `<p class="muted">${SALE_ONLY_NOTE}</p>` : '<div id="feed"></div>'}
    <div class="card" id="ovCard"><div class="row"><h2>${icon('table-2')}지역별 지표</h2><span class="muted" id="ovBasis" style="font-size:var(--fs-sm)"></span><span class="spacer"></span><div class="seg" id="ovView" role="group" aria-label="표에 보일 항목"><button type="button" data-full="">기본 보기</button><button type="button" data-full="1">분석 보기</button></div></div>
      <div class="region-filter"><input id="regionQuery" type="search" placeholder="구·시 찾기" aria-label="구·시 찾기">
        <label><input type="checkbox" id="likedRegions"> 좋아요만 ${tip('하트를 누른 지역만 보여요. 좋아요는 이 브라우저에 저장돼요. 단지는 별표를 눌러 관심단지로 저장할 수 있어요.')}</label>
        <details><summary>지역 골라 보기</summary><div class="region-options">${regions.slice().sort((a, b) => a.name.localeCompare(b.name, 'ko')).map((r) => `<label><input type="checkbox" name="regionCode" value="${r.code}">${esc(r.name)}</label>`).join('')}</div></details>
        <button id="resetRegions" hidden>필터 초기화</button><span class="spacer"></span><span id="ovSort"></span></div>
      ${J ? '' : `<p class="muted" id="forecastNote" hidden></p>
    <details hidden class="candidate-note"><summary>최근 상승·거래 신호 (실험) — 계산 기준</summary><p>3개월 가격 흐름 25점 · 12개월 가격 흐름 25점 · 36개월 중위 대비 거래량 30점 · 전세가율 20점, 100점 만점으로 현재 관측 지표를 비교해요. 점수가 높을수록 최근 가격 상승과 거래 증가가 뚜렷하다는 뜻이에요. 표의 점수를 누르면 항목별 점수가 보여요. 5년 후 급등 확률이나 예상 수익률은 아니고, 장기 예측 성능은 아직 검증하지 못했어요.</p><p>완성월 36개월 이상, 거래가 있는 달 30개월 이상, 최근 월평균 거래 10건 이상일 때 표시해요. 수집 누락이 있는 지역은 점수를 표시하지 않아요. 공급·교통·정비사업은 아직 반영하지 않았어요.</p></details>`}
      <div class="table-wrap mcards" id="ovTable"><table><thead></thead><tbody></tbody></table></div></div>
    ${J ? '' : `<div class="card">
      <div class="row" style="margin-bottom:8px"><h2>${icon('chart-scatter')}국면 지도 <small>가격 변화와 거래량</small> ${tip('가로는 거래량(최근 3개월 월평균 ÷ 36개월 월 거래량 중위값), 세로는 3개월 가격 변화예요. 회색 띠(거래량 ±15%, 가격 ±1.5%) 안은 그 축이 평년 수준이라 방향을 붙이지 않아요. 벌집순환 국면 이름(①~⑥)은 거래량이 띠 밖에 있을 때만 붙여요. 점에 마우스를 올리면 6개월 전 → 3개월 전 → 지금 이동 경로가 보이고, 누르면 지역 화면으로 가요. 빈 원이 시작점, 화살표가 지금이에요. ‘모든 지역 최근 이동 방향’을 켜면 지역마다 3개월 전 → 지금 움직임을 화살표로 보여줘요. 가격 변화가 커졌으면 빨강, 작아졌으면 파랑이에요.')}</h2><span class="spacer"></span><label class="muted" style="font-size:var(--fs-sm)"><input type="checkbox" id="trail" ${state.trail ? 'checked' : ''}> 모든 지역 최근 이동 방향</label></div>
      <div class="chart-box tall"><canvas id="phaseMap"></canvas></div>
      <p class="muted trail-legend" id="trailLegend" ${state.trail ? '' : 'hidden'}>선은 3개월 전 → 지금. 빈 원이 3개월 전(시작), 화살표가 가리키는 점이 지금이에요. <span class="up">빨강</span>은 가격 변화가 커진 지역, <span class="down">파랑</span>은 작아진 지역이에요.</p>
    </div>`}
    <div id="macro"></div>`;
  if (home) renderMine(id);
  if (!mine) renderGuide(); // 비교 후보만 담은 사람에게도 첫 방문 안내는 띄우지 않는다
  renderMacro(id);
  if (!J) renderFeed(group, id, mine);

  const rows = regions.map((r) => ({ ...r, ...(state.overview[r.code] || {}) }));
  const thead = app.querySelector('#ovTable thead'), tbody = app.querySelector('#ovTable tbody');
  const visibleRows = () => {
    const query = norm(document.getElementById('regionQuery').value);
    const selected = [...app.querySelectorAll('input[name="regionCode"]:checked')].map((x) => x.value);
    const liked = new Set(regionLikes.list());
    return rows.map((r) => ({ ...r, liked: liked.has(r.code) })).filter((r) => norm(r.name).includes(query) && (!document.getElementById('likedRegions').checked || liked.has(r.code)) && (!selected.length || selected.includes(r.code)));
  };
  const render = () => {
    const rows = visibleRows(), cols = colsNow();
    // 숨긴 열로 정렬된 채 두지 않는다. 보기는 매매·전세가 함께 쓰고 정렬은 따로라, 바꿀 때가 아니라 그릴 때 본다
    if (!cols.some(([k]) => k === state.sort[sortKey][0])) state.sort[sortKey] = ['chg3m', -1];
    app.querySelectorAll('#ovView button').forEach((b) => { const on = !!b.dataset.full === ovFull.on; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    document.getElementById('ovTable').classList.toggle('compact', !ovFull.on); // 모바일 기본 보기는 핵심 숫자 셋과, 정렬한 항목만 보인다 (style.css)
    document.getElementById('ovTable').dataset.by = state.sort[sortKey][0];
    app.querySelector('#ovView [data-full="1"]').title = `${allCols.filter(([k]) => !OV_BASIC.includes(k)).map(([, label]) => label.replace(/ \(.+\)/, '')).join(', ')}도 보여요`;
    document.getElementById('resetRegions').hidden = !document.getElementById('regionQuery').value && !app.querySelector('#likedRegions:checked, input[name="regionCode"]:checked');
    if (!J) {
      const note = document.getElementById('forecastNote');
      note.textContent = forecastNote();
      note.hidden = app.querySelector('.candidate-note').hidden = !ovFull.on; // 예측·신호 점수 열이 보일 때만 설명한다
    }
    drawIndex(group, regions, id);
    document.getElementById('rebLead').innerHTML = rebLead(group);
    thead.innerHTML = tableHead(cols, sortKey, state.sort[sortKey]);
    document.getElementById('ovSort').innerHTML = sortSelect(cols, sortKey, state.sort[sortKey]);
    tbody.innerHTML = sortRows(rows, cols, state.sort[sortKey])
      .map((r) => `<tr class="link" data-href="#/r/${r.code}">${cells(cols, r, (i) => i === 0)}</tr>`).join('');
    bindSort(app, sortKey, render);
    // 요약 네 칸: 3개월 새 오른·내린 지역 수, 가장 많이 오른 곳, 거래가 많아진 곳.
    // 지역이 하나씩 들어올 때마다 숫자가 바뀌면 오류처럼 보이므로, 다 불러온 뒤에 한 번만 정한다
    const lead = document.getElementById('ovLead');
    if (!rows.length) { lead.textContent = '조건에 맞는 지역이 없어요. 필터를 바꾸거나 초기화해 주세요.'; return; }
    const pending = rows.filter((r) => !r.ind && !r.error).length;
    if (pending) {
      const done = rows.length - pending;
      lead.innerHTML = `<span class="muted">${esc(group)} ${rows.length}개 지역의 실거래를 불러오는 중이에요 · ${done}/${rows.length}</span><span class="lead-progress"><i style="width:${(done / rows.length) * 100}%"></i></span>`;
      return;
    }
    const ok = rows.filter((r) => I(r)?.chg3m != null);
    // 빠진 지역은 3곳까지 이름으로, 그보다 많으면 개수로 밝힌다
    const failed = rows.filter((r) => r.error), thin = rows.filter((r) => r.ind && I(r)?.chg3m == null);
    const who = (rs) => (rs.length <= 3 ? `${rs.map((r) => esc(r.name)).join('·')}${topic(rs[rs.length - 1].name)}` : `${rs.length}곳은`);
    const notes = [failed.length ? `${who(failed)} 불러오지 못해 빼고 계산했어요` : '', thin.length ? `${who(thin)} 거래가 적어 뺐어요` : ''].filter(Boolean);
    const note = notes.length ? ` <span class="muted">(${notes.join(' · ')})</span>` : '';
    if (!ok.length) {
      lead.innerHTML = `<span class="err">지역 데이터를 불러오지 못했어요. 잠시 뒤 새로고침해 주세요.</span>${note}`;
      return;
    }
    const up = ok.filter((r) => I(r).chg3m > 0.003).length, down = ok.filter((r) => I(r).chg3m < -0.003).length;
    const best = ok.reduce((a, b) => (I(b).chg3m > I(a).chg3m ? b : a));
    const hot = ok.filter((r) => I(r).volVsAvg > 0.2).length;
    // 기준 시점: 실거래 지표는 신고가 끝난 달(완성월)까지, 주간지수는 조사 주
    const ym = ok.map((r) => I(r).currentYm).filter(Boolean).sort().pop();
    const week = ok.map((r) => rebInd(r.code)?.weekly?.date).filter(Boolean).sort().pop();
    const basis = document.getElementById('ovBasis');
    if (basis) basis.textContent = `${fmtYm(ym)}까지 (신고가 끝난 달)${week ? ` · 주간지수 ${fmtDate(week)}` : ''}`;
    const cell = (label, value, hint, cls = '') => `<div${cls ? ` class="${cls}"` : ''}><dt>${label}</dt><dd><b class="num">${value}</b><small>${hint}</small></dd></div>`;
    lead.innerHTML = `<p class="sum-basis muted">${esc(group)} ${ok.length}개 지역의 ${J ? '전세가' : '평당가'} 변화예요. ${fmtYm(ym)}까지 3개월 기준이에요.${note}</p>
      <dl class="sum">${cell('오른 지역', `<span class="${up ? 'up' : ''}">${up}곳</span>`, `${ok.length}곳 중`, up ? 'tone-up' : '')}${cell('내린 지역', `<span class="${down ? 'down' : ''}">${down}곳</span>`, `${ok.length}곳 중`, down ? 'tone-down' : '')}${cell(I(best).chg3m > 0 ? '가장 많이 오른 곳' : '가장 덜 내린 곳', `<a href="#/r/${best.code}">${esc(regionShort(best.code))}</a>`, delta(I(best).chg3m))}${cell(J ? '전세 거래가 많아진 곳' : '거래가 많아진 곳', `${hot}곳`, '36개월 중위보다 20% 넘게')}</dl>`;
  };
  tbody.addEventListener('click', (e) => { const like = e.target.closest('[data-like-region]'); if (like) { regionLikes.toggle(like.dataset.likeRegion); render(); refreshMap(); return; } if (e.target.closest('details.cand')) return; const tr = e.target.closest('tr[data-href]'); if (tr) location.hash = tr.dataset.href; });

  app.querySelectorAll('#ovView button').forEach((b) => b.addEventListener('click', () => {
    ovFull.set(!!b.dataset.full);
    render();
  }));
  indexCard(group, regions, id);

  const mapEl = document.getElementById('phaseMap'), map = mapEl && phaseMap(mapEl); // 국면 지도는 매매 보기에만
  const refreshMap = () => {
    if (!map) return;
    const pts = visibleRows().filter((r) => r.ind?.chg3m != null && r.ind?.volVsAvg != null)
      .map((r) => ({ x: r.ind.volVsAvg * 100, y: r.ind.chg3m * 100, label: r.name.replace(/ \(.+\)/, ''), code: r.code, phase: r.ind.phase,
        trail: (r.ind.trail || []).map((t) => ({ x: t.volVsAvg * 100, y: t.chg3m * 100, ym: t.ym })) }));
    map.data.datasets[0].data = pts;
    map.data.datasets[1].data = pts.flatMap((p) => p.trail); // 마우스를 올렸을 때 그리는 6개월 전 위치까지 축 범위에 넣어 경로가 잘리지 않게 (#54)
    map.update('none');
  };
  document.getElementById('trail')?.addEventListener('change', (e) => { state.trail = e.target.checked; document.getElementById('trailLegend').hidden = !state.trail; refreshMap(); });
  for (const el of app.querySelectorAll('#regionQuery, #likedRegions, input[name="regionCode"]')) el.addEventListener(el.id === 'regionQuery' ? 'input' : 'change', () => { render(); refreshMap(); });
  document.getElementById('resetRegions').addEventListener('click', () => { document.getElementById('regionQuery').value = ''; document.getElementById('likedRegions').checked = false; app.querySelectorAll('input[name="regionCode"]').forEach((x) => { x.checked = false; }); render(); refreshMap(); });
  render(); refreshMap();
  getForecasts().then(() => { if (!isStale(id)) render(); });
  getReb().then(() => { if (!isStale(id)) render(); });

  let i = 0;
  const todo = rows.filter((r) => !r.ind && !r.error);
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (i < todo.length) {
      const r = todo[i++];
      try {
        const d = await getOverview(r.code);
        state.overview[r.code] = { ind: d.indicators, series: d.series };
      } catch (e) {
        state.overview[r.code] = { error: e.message };
      }
      Object.assign(r, state.overview[r.code]);
      if (isStale(id)) return; // 다른 화면으로 이동함
      render(); refreshMap();
    }
  }));
}

// ---------- 지역 비교: 시작점 = 100 (로드맵 18번) ----------
// 평당가 차트는 '어디가 더 비싼가', 이 차트는 '어디가 더 빨리 변했나'에 답한다. 개요 파일의 24개월 이동평균만 쓴다
const IDX_MAX = 4;
const IDX_MONTHS = [[6, '6개월'], [12, '12개월'], [0, '전체']];
// 고르지 않았으면 좋아요한 지역 → 내 후보가 있는 지역 → 이 탭에서 3개월 동안 가장 많이 오른 3곳
function idxCodes(regions) {
  if (state.idx.codes) return state.idx.codes;
  const mine = [...new Set([...regionLikes.list(), ...mineList().map((x) => x.code)])].filter(regionOf);
  if (mine.length) return mine.slice(0, IDX_MAX);
  const chg = (r) => { const ind = state.overview[r.code]?.ind; return (isJ() ? ind?.jeonse : ind)?.chg3m; };
  if (regions.some((r) => !state.overview[r.code])) return []; // 순위는 다 불러온 뒤에 정한다
  return regions.filter((r) => chg(r) != null).sort((a, b) => chg(b) - chg(a)).slice(0, 3).map((r) => r.code);
}
// 색은 지역을 따라간다: 하나를 빼도 남은 지역의 색은 그대로 둔다
function idxSlots(codes) {
  const slots = state.idx.slots;
  [...slots.keys()].forEach((c) => { if (!codes.includes(c)) slots.delete(c); });
  codes.forEach((c) => { if (!slots.has(c)) slots.set(c, [1, 2, 3, 4].find((n) => ![...slots.values()].includes(n))); });
  return slots;
}
// 마지막 달은 신고 진행 중이라 뺀다
const idxPoints = (code) => ({ code, points: (state.overview[code]?.series || []).slice(0, -1).map((r) => ({ ym: r.ym, v: isJ() ? r.jeonseMa : r.ma })) });
function destroyIndexChart() {
  if (!state.idx.chart) return;
  if (state.charts.includes(state.idx.chart)) { state.idx.chart.destroy(); state.charts = state.charts.filter((c) => c !== state.idx.chart); }
  state.idx.chart = null;
}
function indexCard(group, regions, id) {
  const L = dealName(), J = isJ(), box = document.getElementById('idxCard');
  state.idx.drawn = null;
  state.idx.chart = null;
  idxCodes(regions).forEach((c) => { if (state.overview[c]?.error) delete state.overview[c]; }); // 지난번에 실패한 다른 탭 지역도 다시 받는다
  box.innerHTML = `<div class="row"><h2>${icon('chart-line')}지역별 ${J ? '전세가' : '가격'} 흐름 비교 ${tip(`평당 ${L}가(3개월 이동평균, 단지 구성 보정)로 그려요. 가격 수준이 아니라 변한 정도를 견주는 차트라, 어느 지역이 더 비싼지는 아래 표에서 보세요. 신고 진행 중인 달은 빼요.`)}</h2><span class="spacer"></span>
      <div class="seg" id="idxMonths" role="group" aria-label="비교 기간">${IDX_MONTHS.map(([m, l]) => `<button type="button" data-m="${m}">${l}</button>`).join('')}</div></div>
    <div id="idxBody"></div>
    <div class="row idx-pick"><div class="chips" id="idxChips"></div>
      <select id="idxAdd" aria-label="비교할 지역 더하기"></select></div>
    <span class="sr-only" id="idxStatus" role="status"></span>`;
  const change = (codes) => { state.idx.codes = codes; drawIndex(group, regions, id); };
  box.addEventListener('click', (e) => {
    const m = e.target.closest('#idxMonths button'), del = e.target.closest('[data-idx-del]');
    if (m) { state.idx.months = Number(m.dataset.m); drawIndex(group, regions, id); }
    if (del) change(idxCodes(regions).filter((c) => c !== del.dataset.idxDel));
    if (e.target.closest('#idxReset')) change(null);
  });
  document.getElementById('idxAdd').addEventListener('change', (e) => { if (e.target.value) change([...idxCodes(regions), e.target.value].slice(0, IDX_MAX)); });
  drawIndex(group, regions, id);
}
function drawIndex(group, regions, id) {
  const body = document.getElementById('idxBody');
  if (isStale(id) || !body) return;
  const codes = idxCodes(regions);
  state.idx.redraw = () => drawIndex(group, regions, id); // 늦게 온 응답은 지금 열려 있는 화면에 그린다
  // 다른 탭(서울·경기)의 지역은 여기서 따로 받는다. 이 탭의 지역은 개요 화면이 받고 있다
  codes.filter((c) => !state.overview[c] && !regions.some((r) => r.code === c)).forEach((c) => {
    const asked = (state.idx.asked ||= new Set());
    if (asked.has(c)) return;
    asked.add(c);
    getOverview(c).then((d) => { state.overview[c] = { ind: d.indicators, series: d.series }; }, (e) => { state.overview[c] = { error: e.message }; })
      .then(() => { asked.delete(c); state.idx.redraw(); });
  });
  const all = regions.every((r) => state.overview[r.code]);
  const sig = JSON.stringify([codes, state.idx.months, !!state.idx.codes, all, codes.map((c) => (state.overview[c] ? (state.overview[c].error ? 2 : 1) : 0))]);
  if (state.idx.drawn === sig) return; // 지역이 하나 들어올 때마다 다시 그리지 않는다
  state.idx.drawn = sig;

  const slots = idxSlots(codes);
  document.querySelectorAll('#idxMonths button').forEach((b) => { const on = Number(b.dataset.m) === state.idx.months; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  const res = A.rebase(codes.filter((c) => state.overview[c]?.series).map(idxPoints), state.idx.months);
  const last = (c) => res.lines.find((l) => l.code === c)?.values.at(-1);
  const color = (c) => css(`--series-${slots.get(c)}`);
  document.getElementById('idxChips').innerHTML = codes.map((c) => `<button type="button" class="on" data-idx-del="${c}" aria-label="${esc(regionShort(c))} 빼기" title="눌러서 빼기"><i style="background:${color(c)}"></i>${esc(regionShort(c))} ${last(c) != null ? delta(last(c) / 100 - 1) : ''} ${icon('x')}</button>`).join('')
    + (state.idx.codes ? '<button type="button" class="on" id="idxReset">처음 지역으로</button>' : '');
  const add = document.getElementById('idxAdd');
  add.disabled = codes.length >= IDX_MAX;
  add.innerHTML = `<option value="">${add.disabled ? `${IDX_MAX}곳까지예요` : '+ 지역 더하기'}</option>` + ['서울', '경기'].map((g) => `<optgroup label="${g}">${state.meta.regions.filter((r) => r.group === g && !codes.includes(r.code)).sort((a, b) => a.name.localeCompare(b.name, 'ko')).map((r) => `<option value="${r.code}">${esc(r.name)}</option>`).join('')}</optgroup>`).join('');

  destroyIndexChart();
  const failed = codes.filter((c) => state.overview[c]?.error), waiting = codes.some((c) => !state.overview[c]) || (!codes.length && !state.idx.codes && !all);
  const say = (t) => { const el = document.getElementById('idxStatus'); if (el.textContent !== t) el.textContent = t; }; // 화면을 읽어 주는 기기에 바뀐 상태를 알린다
  if (res.yms.length < 2) {
    body.innerHTML = `<p class="muted">${waiting ? '불러오는 중…' : !codes.length ? '비교할 지역을 더해 주세요.' : failed.length === codes.length ? '지역 자료를 불러오지 못했어요. 잠시 뒤 새로고침해 주세요.' : '고른 지역에 함께 견줄 수 있는 달이 없어요. 기간을 늘리거나 다른 지역을 골라 주세요.'}</p>`;
    say(body.textContent);
    return;
  }
  say('지역 비교 차트를 그렸어요.');
  const mid = all ? A.rebaseMedian(regions.filter((r) => state.overview[r.code].series).map((r) => idxPoints(r.code)), res.yms) : null;
  const midName = `${group} 중간값`;
  const names = (cs) => cs.map((c) => esc(regionShort(c))).join('·');
  const picked = state.idx.codes || regionLikes.list().length || mineList().length; // 직접 골랐거나 내 지역에서 온 것
  body.innerHTML = `<div class="chart-box"><canvas id="idxChart" role="img" aria-label="${esc(`${fmtYm(res.yms[0])}을 100으로 본 ${res.lines.map((l) => `${regionShort(l.code)} ${l.values.at(-1)}`).join(', ')}`)}"></canvas></div>
    ${fold(`${fmtYm(res.yms[0])} 가격을 100으로 맞췄어요. 110이면 10% 오른 거예요.`, `${mid ? `점선은 ${group} ${mid.n}개 지역의 중간값(${delta(mid.values.at(-1) / 100 - 1)})이에요.` : ''}${picked ? '' : ` 최근 3개월 변화율이 높은 ${codes.length}곳을 먼저 보여 줘요.`}`)}
    ${failed.length || res.skipped.length ? `<p class="muted tv-note">${[failed.length ? `${names(failed)}: 불러오지 못했어요. 새로고침해 주세요.` : '', res.skipped.length ? `${names(res.skipped)}: 자료가 모자라 뺐어요.` : ''].filter(Boolean).join(' ')}</p>` : ''}`;
  const muted = css('--muted');
  const name = (c) => regionShort(c);
  const lines = res.lines.map((l) => ({ label: name(l.code), data: l.values, borderColor: color(l.code), backgroundColor: color(l.code), borderWidth: 2, pointRadius: 0, tension: 0.25, spanGaps: true }));
  if (mid) lines.push({ label: midName, data: mid.values, borderColor: muted, backgroundColor: muted, borderWidth: 2, borderDash: [5, 4], pointRadius: 0, tension: 0.25, spanGaps: true });
  state.idx.chart = makeChart(document.getElementById('idxChart'), {
    type: 'line',
    data: { labels: res.yms.map(fmtYm), datasets: lines },
    options: {
      layout: { padding: { right: 14 + Math.max(...lines.map((l) => l.label.length)) * 12 } },
      interaction: { mode: 'index', intersect: false },
      scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 6, maxRotation: 0 } }, y: { grid: { color: (c) => css(c.tick.value === 100 ? '--axis' : '--grid') }, ticks: { precision: 0 } } },
      plugins: { tooltip: { callbacks: { label: (c) => ` ${c.dataset.label} ${c.raw == null ? '–' : `${c.raw.toFixed(1)} (${c.raw >= 100 ? '+' : ''}${(c.raw - 100).toFixed(1)}%)`}` } } },
    },
    plugins: [endLabels],
  });
}

// ---------- 금리·심리 (전국) ----------
async function renderMacro(id) {
  const m = await getMacro();
  const box = document.getElementById('macro');
  if (isStale(id) || !box || !m?.series?.length) return;
  const by = Object.fromEntries(m.series.map((x) => [x.id, x]));
  // 최근 36개월, 계열마다 빠진 달은 null
  const yms = state.meta.yms.slice(-36);
  const vals = (x) => { const mp = new Map(x?.points || []); return yms.map((ym) => mp.get(ym) ?? null); };
  const last = (x) => x?.points?.[x.points.length - 1];
  const ago = (x, n) => x?.points?.[x.points.length - 1 - n]?.[1];
  const chgPt = (x, n = 3, unit = '%p') => {
    const [, v] = last(x) || [], p = ago(x, n);
    if (v == null || p == null) return '';
    const d = Math.round((v - p) * 100) / 100;
    return d ? `<span class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d)}${unit}</span>` : '<span class="muted">변화 없음</span>';
  };
  const rates = ['baseRate', 'mortgageRate', 'jeonseLoanRate'].map((k) => by[k]).filter((x) => x?.points.length);
  const csi = by.housingCsi?.points.length ? by.housingCsi : null;
  const colors = rates.map((_, i) => css(`--series-${i + 1}`));
  box.innerHTML = `
    <div class="card">
      <h2>${icon('percent')}금리 · 주택가격 전망 심리 (전국) ${tip('한국은행 통계. 금리는 매수 여력, 주택가격전망 CSI는 1년 뒤 집값이 오를 거라 보는 가구가 많을수록 100보다 커요. 금리가 내리고 CSI가 100을 넘어 오르면 매수세가 붙기 쉬워요.')}</h2>
      ${m.missing?.length ? `<p class="muted" style="margin:-8px 0 12px;font-size:var(--fs-ui)">못 받은 지표: ${esc(m.missing.join(', '))}</p>` : ''}
      <div class="kpis">
        ${rates.map((x) => `<div class="kpi"><div class="label">${esc(x.name)}</div><div class="value num">${last(x)[1].toFixed(2)}%</div><div class="hint">${fmtYm(last(x)[0])} · 3개월 전 대비 ${chgPt(x)}</div></div>`).join('')}
        ${csi ? `<div class="kpi"><div class="label">주택가격전망 CSI</div><div class="value num">${last(csi)[1]}</div><div class="hint">${fmtYm(last(csi)[0])} · 3개월 전 대비 ${chgPt(csi, 3, '')}</div></div>` : ''}
      </div>
      <div class="grid2">
        ${rates.length ? `<div><h3>금리 (연 %)</h3>${legend(rates.map((x, i) => [esc(x.name), colors[i]]))}<div class="chart-box short"><canvas id="rates"></canvas></div></div>` : '<div></div>'}
        ${csi ? `<div><h3>주택가격전망 CSI</h3>${legend([['주택가격전망 CSI', css('--series-1')], ['기준선 100', css('--muted')]])}<div class="chart-box short"><canvas id="csi"></canvas></div></div>` : ''}
      </div>
    </div>`;
  const labels = yms.map(fmtYm);
  const line = (label, data, color, extra = {}) => ({ label, data, borderColor: color, backgroundColor: color, borderWidth: 2, pointRadius: 0, stepped: false, spanGaps: true, ...extra });
  const base = (fmt) => ({
    interaction: { mode: 'index', intersect: false },
    scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 6, maxRotation: 0 } }, y: { ticks: { callback: fmt } } },
    plugins: { tooltip: { filter: (i) => i.dataset.endLabel !== false, callbacks: { label: (c) => ` ${c.dataset.label} ${fmt(c.raw)}` } } },
  });
  if (rates.length) {
    makeChart(document.getElementById('rates'), {
      type: 'line',
      data: { labels, datasets: rates.map((x, i) => line(x.name, vals(x), colors[i], x.id === 'baseRate' ? { stepped: 'before' } : {})) },
      options: { ...base((v) => `${Number(v).toFixed(2)}%`), layout: { padding: { right: 110 } } },
      plugins: [endLabels],
    });
  }
  if (csi) {
    makeChart(document.getElementById('csi'), {
      type: 'line',
      data: { labels, datasets: [
        line('주택가격전망 CSI', vals(csi), css('--series-1')),
        line('기준선', yms.map(() => 100), css('--muted'), { borderWidth: 1.5, borderDash: [4, 4], endLabel: false }),
      ] },
      options: base((v) => `${Math.round(v)}`),
    });
  }
}

// 국면 지도 이동선 색: 전체 보기에선 3개월 전보다 가격 변화가 커졌으면 빨강, 작아졌으면 파랑. 아니면 기본 색 (#54)
const trailColor = (p) => (state.trail && p.trail?.length ? css(p.y >= p.trail.at(-1).y ? '--up' : '--down') : css('--series-1'));
// 툴팁이 이동선·화살표를 가리지 않게, 지난 위치들이 있는 쪽의 반대편에 띄운다. 옆에 자리가 없으면 위·아래로 (#54)
const trailTipSide = (ctx) => {
  const c = ctx.chart, p = c.data.datasets[0].data.find((d) => d.code === c.$hover);
  if (!p?.trail?.length) return {};
  const { x, y } = c.scales, a = c.chartArea, cx = x.getPixelForValue(p.x), cy = y.getPixelForValue(p.y);
  const dx = p.trail.reduce((s, t) => s + x.getPixelForValue(t.x) - cx, 0), dy = p.trail.reduce((s, t) => s + y.getPixelForValue(t.y) - cy, 0);
  const room = 200; // 툴팁 너비 + 여유
  if (Math.abs(dx) >= Math.abs(dy)) {
    if (dx > 0 && cx - room > a.left) return { xAlign: 'right' };
    if (dx <= 0 && cx + room < a.right) return { xAlign: 'left' };
  }
  // 위·아래도 그 방향에 툴팁이 들어갈 자리가 있을 때만 고른다. 모자라면 Chart.js가 툴팁을 캔버스 안으로 밀어
  // 지금 점을 덮으므로, 반대쪽에 자리가 있으면 그쪽, 둘 다 없으면 자동 배치로 둔다
  const h = (ctx.tooltip?.height || 50) + 12; // 툴팁 높이 + 화살꼬리·여백
  const fits = { bottom: cy - h >= 0, top: cy + h <= c.height }; // yAlign 'bottom'은 점 위, 'top'은 점 아래
  const want = dy < 0 ? 'top' : 'bottom', other = want === 'top' ? 'bottom' : 'top';
  if (fits[want]) return { yAlign: want };
  if (fits[other]) return { yAlign: other };
  return {};
};
function phaseMap(canvas) {
  const quadrants = {
    id: 'quadrants',
    beforeDatasetsDraw(c) {
      const { ctx, chartArea: a, scales: { x, y } } = c;
      ctx.save();
      const x0 = x.getPixelForValue(0), y0 = y.getPixelForValue(0);
      // 가격이 오른 위쪽은 옅은 빨강, 내린 아래쪽은 옅은 파랑으로 깔아 국면 경계(0)가 한눈에 보이게
      ctx.fillStyle = alpha(css('--up'), 0.04); ctx.fillRect(a.left, a.top, a.right - a.left, y0 - a.top);
      ctx.fillStyle = alpha(css('--down'), 0.04); ctx.fillRect(a.left, y0, a.right - a.left, a.bottom - y0);
      // 국면 경계 십자선: 격자보다 진하게
      ctx.strokeStyle = css('--muted'); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x0, a.top); ctx.lineTo(x0, a.bottom); ctx.moveTo(a.left, y0); ctx.lineTo(a.right, y0); ctx.stroke();
      // 중립 구간: 거래량 ±15%(세로 띠)·가격 ±1.5%(가로 띠) 안은 그 축의 방향을 보지 않는다 (lib/analyze.js phaseOf)
      const [vx1, vx2, py1, py2] = [x.getPixelForValue(-15), x.getPixelForValue(15), y.getPixelForValue(1.5), y.getPixelForValue(-1.5)];
      ctx.fillStyle = alpha(css('--muted'), 0.08);
      const band = (l, t, r, b) => { [l, t, r, b] = [Math.max(a.left, l), Math.max(a.top, t), Math.min(a.right, r), Math.min(a.bottom, b)]; if (r > l && b > t) ctx.fillRect(l, t, r - l, b - t); };
      band(vx1, a.top, vx2, a.bottom);
      band(a.left, py1, a.right, py2);
      ctx.fillStyle = css('--muted'); ctx.font = `12px ${Chart.defaults.font.family}`;
      // 축이 데이터에 맞춰 잘리므로, 중립 구간 밖이 화면에 충분히 보이는 사분면에만 이름을 쓴다
      const wide = (px) => px > 160, tall = (px) => px > 40;
      const [right, left, top, bottom] = [wide(a.right - vx2), wide(vx1 - a.left), tall(py1 - a.top), tall(a.bottom - py2)];
      ctx.textAlign = 'right';
      if (right && top) ctx.fillText('① 회복기 · 가격↑ 거래↑', a.right - 8, a.top + 16);
      if (right && bottom) ctx.fillText('⑤ 불황기 · 가격↓ 거래↑', a.right - 8, a.bottom - 8);
      ctx.textAlign = 'left';
      if (left && top) ctx.fillText('② 호황기 · 가격↑ 거래↓', a.left + 8, a.top + 16);
      if (left && bottom) ctx.fillText('④ 침체기 · 가격↓ 거래↓', a.left + 8, a.bottom - 8);
      ctx.restore();
      // 이동 경로. 마우스를 올린 지역은 6개월 전 → 3개월 전 → 지금 전체를, 전체 보기는 25개 선이 엉키지 않게
      // 최근 구간(3개월 전 → 지금)만 화살표로. 오래된 구간일수록 옅고 가늘게, 강조 중엔 나머지를 흐리게.
      // 시작점은 빈 원(크게), 중간은 작은 점, 끝점은 지역 점 + 화살표로 모양을 달리해 방향이 읽히게 한다 (#54)
      ctx.save();
      ctx.beginPath(); ctx.rect(a.left, a.top, a.right - a.left, a.bottom - a.top); ctx.clip();
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      const hover = c.$hover;
      c.$marks = []; // 화살표·시작점 자리. 이름표가 이 위를 덮지 않게 afterDatasetsDraw에서 피한다
      const mark = (mx, my, r) => c.$marks.push([mx - r, my - r, mx + r, my + r]);
      const paths = c.data.datasets[0].data.filter((p) => p.trail?.length && (state.trail || p.code === hover));
      paths.sort((p, q) => (p.code === hover) - (q.code === hover)); // 강조할 지역은 맨 위에
      for (const p of paths) {
        const one = p.code === hover, dim = hover != null && !one;
        const trail = one ? p.trail : p.trail.slice(-1);
        const color = trailColor(p);
        const px = [...trail, p].map((t) => [x.getPixelForValue(t.x), y.getPixelForValue(t.y)]);
        const n = px.length - 1;
        let head = null;
        for (let i = 0; i < n; i++) {
          const k = (i + 1) / n; // 1에 가까울수록 최근 구간 (전체 보기의 한 구간은 1)
          let [x1, y1] = px[i], [x2, y2] = px[i + 1];
          const len = Math.hypot(x2 - x1, y2 - y1);
          if (i === n - 1) { // 마지막 구간은 지금 점(반지름 5, 마우스를 올리면 7 + 테두리 2) 앞에서 멈추고 화살표
            const gap = one ? 11 : 9;
            if (len < gap + 10) continue;
            const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
            x2 -= ux * gap; y2 -= uy * gap;
            head = [x2, y2, ux, uy];
          }
          // 화살표 머리 밑까지만 선을 그어 뾰족한 끝이 뭉개지지 않게
          const [ex, ey] = head && i === n - 1 ? [x2 - head[2] * 6, y2 - head[3] * 6] : [x2, y2];
          if (one) {
            ctx.globalAlpha = 0.35 + 0.6 * k;
            ctx.lineWidth = 1.5 + k;
            ctx.strokeStyle = color;
          } else {
            // 전체 보기: 3개월 전 쪽은 옅게 시작해 지금 쪽으로 진해져서, 긴 꼬리가 겹쳐도 방향과 끝점이 먼저 읽힌다
            const g = ctx.createLinearGradient(x1, y1, x2, y2);
            g.addColorStop(0, withAlpha(color, 0.25)); g.addColorStop(1, withAlpha(color, 0.9));
            ctx.globalAlpha = dim ? 0.3 : 1;
            ctx.lineWidth = 2;
            ctx.strokeStyle = g;
          }
          ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(ex, ey); ctx.stroke();
        }
        ctx.globalAlpha = dim ? 0.3 : 1;
        if (head) { // 끝점: 화살표
          const [tx, ty, ux, uy] = head, s1 = 10, w = s1 * 0.55;
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(tx - ux * s1 - uy * w, ty - uy * s1 + ux * w);
          ctx.lineTo(tx - ux * s1 + uy * w, ty - uy * s1 - ux * w);
          ctx.closePath(); ctx.fillStyle = color; ctx.fill();
          mark(tx - ux * 5, ty - uy * 5, 7);
        }
        // 시작점: 배경색을 채운 큰 빈 원, 중간 위치: 작은 점. 강조한 지역은 시점도 쓴다 (배경색 테두리로 선 위에서도 읽히게)
        ctx.font = `12px ${Chart.defaults.font.family}`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
        trail.forEach((t, i) => {
          const [cx, cy] = px[i], start = i === 0;
          if (start) mark(cx, cy, 6);
          ctx.beginPath(); ctx.arc(cx, cy, start ? 4.5 : 2.5, 0, 7);
          if (start) { ctx.fillStyle = css('--surface'); ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = color; ctx.stroke(); }
          else { ctx.fillStyle = color; ctx.fill(); }
          if (!one) return;
          const label = `${fmtYm(t.ym)}${start ? ' 시작' : ''}`;
          ctx.lineWidth = 3; ctx.strokeStyle = css('--surface'); ctx.strokeText(label, cx, cy - 7);
          ctx.fillStyle = css('--ink-2'); ctx.fillText(label, cx, cy - 7);
        });
      }
      ctx.restore();
    },
    // 이름표는 겹치지 않는 자리(오른쪽→왼쪽→위→아래)에만 놓고, 자리가 없으면 생략 (툴팁으로 확인)
    afterDatasetsDraw(c) {
      const { ctx, chartArea: a } = c;
      ctx.save();
      ctx.fillStyle = css('--ink-2'); ctx.font = `12px ${Chart.defaults.font.family}`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      const pts = c.getDatasetMeta(0).data;
      const R = 6, H = 14;
      const taken = [...pts.map((p) => [p.x - R, p.y - R, p.x + R, p.y + R]), ...(c.$marks || [])];
      const hit = (b) => b[0] < a.left || b[2] > a.right || b[1] < a.top || b[3] > a.bottom
        || taken.some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1]);
      pts.forEach((p, i) => {
        const text = c.data.datasets[0].data[i].label;
        const w = ctx.measureText(text).width;
        const spots = [[p.x + 8, p.y], [p.x - 8 - w, p.y], [p.x - w / 2, p.y - 13], [p.x - w / 2, p.y + 13]];
        const spot = spots.find(([x, y]) => !hit([x, y - H / 2, x + w, y + H / 2]));
        if (!spot) return;
        taken.push([spot[0], spot[1] - H / 2, spot[0] + w, spot[1] + H / 2]);
        // 이동선이 이름표를 지나가도 읽히게 배경색 테두리를 먼저 그린다 (#54)
        ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.strokeStyle = css('--surface');
        ctx.strokeText(text, spot[0], spot[1]);
        ctx.fillText(text, spot[0], spot[1]);
      });
      ctx.restore();
    },
  };
  // 데이터 범위에 맞추되 0(국면 경계)은 항상 보이게, 양끝에 여백
  const fit = (step, minSpan) => (s) => {
    const lo = Math.min(0, s.min), hi = Math.max(0, s.max);
    const pad = Math.max((hi - lo) * 0.08, minSpan / 2);
    s.min = Math.floor((lo - pad) / step) * step;
    s.max = Math.ceil((hi + pad) / step) * step;
  };
  return makeChart(canvas, {
    type: 'scatter',
    data: { datasets: [
      { data: [], pointRadius: 5, pointHoverRadius: 7, backgroundColor: (c) => (c.raw ? trailColor(c.raw) : css('--series-1')), borderColor: css('--surface'), borderWidth: 2 },
      // 경로의 과거 위치 (축 범위 계산에도 포함)
      { data: [], pointRadius: 0, pointHoverRadius: 0 }, // 점은 그리지 않는다 (경로는 플러그인이 그림)
    ] },
    options: {
      scales: {
        x: { title: { display: true, text: '거래량 (최근 3개월 월평균 vs 36개월 중위, %)' }, grid: { display: false }, afterDataLimits: fit(5, 10) },
        y: { title: { display: true, text: '가격 변화 (3개월, %)' }, afterDataLimits: fit(1, 2) },
      },
      onClick: (e, els) => { if (els[0]?.datasetIndex === 0) location.hash = `#/r/${e.chart.data.datasets[0].data[els[0].index].code}`; },
      onHover: (e, els) => {
        const el = els.find((x) => x.datasetIndex === 0);
        e.native.target.style.cursor = el ? 'pointer' : 'default';
        const code = el ? e.chart.data.datasets[0].data[el.index].code : null;
        if (code !== e.chart.$hover) { e.chart.$hover = code; e.chart.draw(); }
      },
      plugins: { tooltip: { xAlign: (c) => trailTipSide(c).xAlign, yAlign: (c) => trailTipSide(c).yAlign, filter: (i) => i.datasetIndex === 0, callbacks: { label: (c) => [`${c.raw.label} · ${c.raw.phase ? phaseTitle(c.raw.phase) : ''}`, `가격 ${c.raw.y >= 0 ? '+' : ''}${c.raw.y.toFixed(1)}% · 거래량 ${c.raw.x >= 0 ? '+' : ''}${c.raw.x.toFixed(0)}%`] } } },
    },
    plugins: [quadrants],
  });
}

// ---------- 지역 상세 ----------
const BULK_HINT = '10건 이상 — 임대주택 통매각 같은 일괄 거래로 보고 시세·거래량에서 뺐어요';
const APT_COLS = [
  ['apt', '단지', (r) => r.apt, (r) => `${esc(r.apt)}${r.bulk ? ` <span class="tag" title="같은 날 직거래 ${BULK_HINT}">일괄 ${r.bulk}건 제외</span>` : ''}<small class="m-only muted">${esc(r.dong)}${r.built ? ` · ${r.built}년` : ''}</small>`],
  ['dong', '동', (r) => r.dong, (r) => esc(r.dong)],
  ['built', '준공', (r) => r.built, (r) => r.built || '–'],
  ['count12m', '최근 1년 거래', (r) => r.count12m, (r) => `${r.count12m}건${r.partialCount ? ` <span class="muted" title="${PARTIAL_HELP}">(이번 달 ${r.partialCount}건 포함)</span>` : ''}`],
  ['mainArea', '주력 평형', (r) => r.mainArea, (r) => (r.mainArea ? fmtArea(r.mainArea, true) : '–')],
  ['ppy', '평당가', (r) => r.ppy, (r) => fmtMan(r.ppy)],
  ['recentPrice', '최근 시세', (r) => r.recentPrice, (r) => fmtEok(r.recentPrice)],
  ['peakPrice', '기간 내 최고가', (r) => r.peakPrice, (r) => (r.peakPrice ? `${fmtEok(r.peakPrice)} <span class="muted">${r.peakDate.slice(2, 7).replace('-', '.')}</span>` : '–')],
  ['fromPeak', '최고가 대비', (r) => r.fromPeak, (r) => delta(r.fromPeak)],
  ['lastDate', '최근 거래일', (r) => r.lastDate, (r) => `${r.lastDate.slice(2).replace(/-/g, '.')}${r.lastPartial ? ` ${partialTag}` : ''}`],
];
// 전세 보기의 단지 목록: 같은 칸을 보증금으로 (A.apartmentList(전세, 'deposit'))
const APT_J_COLS = [
  ['apt', '단지', (r) => r.apt, (r) => `${esc(r.apt)}<small class="m-only muted">${esc(r.dong)}${r.built ? ` · ${r.built}년` : ''}</small>`],
  ...APT_COLS.filter(([k]) => k === 'dong' || k === 'built'),
  ['count12m', '최근 1년 전세', (r) => r.count12m, (r) => `${r.count12m}건`],
  APT_COLS.find(([k]) => k === 'mainArea'),
  ['ppy', '평당 전세가', (r) => r.ppy, (r) => fmtMan(r.ppy)],
  ['recentPrice', '최근 전세가', (r) => r.recentPrice, (r) => fmtEok(r.recentPrice)],
  ['peakPrice', '기간 내 최고 보증금', (r) => r.peakPrice, (r) => (r.peakPrice ? `${fmtEok(r.peakPrice)} <span class="muted">${r.peakDate.slice(2, 7).replace('-', '.')}</span>` : '–')],
  APT_COLS.find(([k]) => k === 'fromPeak'),
  ['lastDate', '최근 계약일', (r) => r.lastDate, (r) => r.lastDate.slice(2).replace(/-/g, '.')],
];

function monthsSeg(cur, opts) {
  return `<div class="seg" id="months">${opts.map(([m, l]) => `<button data-m="${m}" class="${m === cur ? 'on' : ''}">${l}</button>`).join('')}</div>`;
}
function getMonths(view, opts, def) {
  let v = null;
  try { v = Number(sessionStorage.getItem(`homeTrend.months.${view}`)); } catch (_) { /* 저장소 사용 불가 */ }
  return opts.some(([m]) => m === v) ? v : def;
}
function bindMonths(view, onPick) {
  app.querySelectorAll('#months button').forEach((b) => b.addEventListener('click', () => {
    if (b.classList.contains('on')) return;
    try { sessionStorage.setItem(`homeTrend.months.${view}`, b.dataset.m); } catch (_) { /* 무시 */ }
    onPick?.(Number(b.dataset.m));
    b.parentNode.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    state.keepView = true; // 다시 그릴 때 현재 화면을 지우지 않고 흐리게 유지
    route();
  }));
}
// 매매/전세 보기: 상단에서 고르고 이 브라우저에 기억한다. 기본은 매매(지금까지의 화면)
// 전세 보기는 전세 거래로 계산한 시세·거래량만 보여 주고, 매매로만 정의한 것(국면·신고가·새로 확인된 거래·후보 점수·예측)은 숨긴다
function getDeal() { try { return localStorage.getItem('homeTrend.deal') === 'jeonse' ? 'jeonse' : 'sale'; } catch (_) { return 'sale'; } }
const isJ = () => state.deal === 'jeonse';
const dealName = () => (isJ() ? '전세' : '매매');
const SALE_ONLY_NOTE = '새로 확인된 거래·신고가·급등 표시와 국면·예측은 아직 매매만 다뤄요. 위에서 매매로 바꾸면 볼 수 있어요.';
function setDeal(d) {
  state.deal = d;
  try { localStorage.setItem('homeTrend.deal', d); } catch (_) { /* 저장 불가: 이번 방문에만 */ }
  paintDeal();
}
const paintDeal = () => document.querySelectorAll('#deal button').forEach((b) => {
  b.classList.toggle('on', b.dataset.d === state.deal);
  b.setAttribute('aria-pressed', String(b.dataset.d === state.deal));
});
function initDeal() {
  state.deal = getDeal();
  const seg = document.getElementById('deal');
  paintDeal();
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-d]');
    if (!b || b.dataset.d === state.deal) return;
    setDeal(b.dataset.d);
    metrics.track('deal', { k: state.deal });
    if (location.hash.startsWith('#/find')) { location.hash = `#/find/${state.deal}`; return; } // 주소가 바뀌면 화면을 다시 그린다
    if (!state.meta) return; // 첫 화면을 그리는 중이면 그 화면이 바뀐 보기로 그린다
    state.dealSwitch = true;
    route();
  });
}
// 면적 단위: ㎡ / 평. 바꾸면 지금 화면을 다시 그린다 (측정 이벤트는 보내지 않는다: 서버의 행동 종류 허용 목록에 없음)
function initUnit() {
  try { state.unit = localStorage.getItem('homeTrend.unit') === 'py' ? 'py' : 'm2'; } catch (_) { state.unit = 'm2'; }
  const seg = document.getElementById('unit');
  const paint = () => seg.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('on', b.dataset.u === state.unit);
    b.setAttribute('aria-pressed', String(b.dataset.u === state.unit));
    b.title = b.dataset.u === 'py' ? `면적을 평으로 보기. ${AREA_NOTE}` : '면적을 ㎡(전용면적)로 보기';
  });
  paint();
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-u]');
    if (!b || b.dataset.u === state.unit) return;
    state.unit = b.dataset.u;
    try { localStorage.setItem('homeTrend.unit', state.unit); } catch (_) { /* 저장 불가: 이번 방문에만 */ }
    paint();
    if (!state.meta) return;
    state.dealSwitch = true; // 같은 화면을 다시 그리는 것이라 화면 조회로 세지 않는다
    route();
  });
}
// 거래 유형: 전체 / 중개거래만 (직거래 제외). 화면을 옮겨도 유지
function getKind() { try { return sessionStorage.getItem('homeTrend.kind') || 'all'; } catch (_) { return 'all'; } }
function kindSeg(brokerOnly) {
  return `<div class="seg" id="kind" title="직거래에는 가족 간 거래처럼 시세와 동떨어진 거래가 섞일 수 있어요">${[['all', '전체 거래'], ['broker', '중개거래만']].map(([k, l]) => `<button data-k="${k}" class="${(k === 'broker') === brokerOnly ? 'on' : ''}">${l}</button>`).join('')}</div>`;
}
function bindKind() {
  app.querySelectorAll('#kind button').forEach((b) => b.addEventListener('click', () => {
    if (b.classList.contains('on')) return;
    try { sessionStorage.setItem('homeTrend.kind', b.dataset.k); } catch (_) { /* 무시 */ }
    b.parentNode.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    state.keepView = true;
    route();
  }));
}
// 데이터를 기다리는 동안: 기간 변경이면 현재 화면을 흐리게, 아니면 로딩 문구
function showLoading(html) {
  document.body.classList.add('busy');
  if (state.keepView) state.keepView = false;
  else app.innerHTML = html;
}
const APT_ROWS = 20, APT_ROWS_MORE = 50; // 지역 화면의 단지 목록: 처음 보이는 수와 더 볼 때 늘어나는 수
const CLIP_ROWS = 10; // style.css의 .clip과 같은 수
const moreRows = (n) => (n > CLIP_ROWS ? `<button type="button" class="btn more" data-unclip>${n - CLIP_ROWS}건 더 보기</button>` : '');
const REGION_MONTHS = [[36, '3년'], [60, '5년'], [120, '10년']];
const APT_MONTHS = [[36, '3년'], [60, '5년'], [120, '10년'], [192, '16년']];

// 전세 보기의 지역 머리: 전세 거래로 계산한 지표(ind.jeonse)와 전세가율
function regionJeonseTop(ind) {
  const j = ind.jeonse || {};
  return `<p class="muted">${SALE_ONLY_NOTE}</p>
    <div class="kpis">
      <div class="kpi"><div class="label">평당 전세가 ${tip('평당 전세가 = 전용면적 기준 전세 보증금 ÷ 평 (중위값). 이동평균은 거래된 단지 구성이 달라 생기는 착시를 보정한 값이고, 최근 지표는 신고가 끝난 달까지로 계산해요. 월세·반전세와 같은 날 한 단지에 몰린 일괄 계약, 공공임대로 보이는 계약은 빼요.')}</div><div class="value num">${fmtMan(j.current)}</div><div class="hint">${fmtYm(j.currentYm)} 기준 · ${isPy() ? '34평형(84㎡)' : '84㎡'} 환산 ${j.current ? fmtEok(Math.round(j.current * 84 / PYEONG / 100) * 100) : '–'}</div></div>
      <div class="kpi${tone(j.chg3m)}"><div class="label">3개월 변화</div><div class="value num">${delta(j.chg3m)}</div><div class="hint">12개월 ${delta(j.chg12m)}</div></div>
      <div class="kpi${tone(j.fromPeak)}"><div class="label">기간 내 고점 대비</div><div class="value num">${delta(j.fromPeak)}</div><div class="hint">고점 ${fmtYm(j.peakYm)} · ${fmtMan(j.peak)}${j.lowYm ? `<br>이후 저점 ${fmtYm(j.lowYm)} · ${fmtMan(j.low)} 대비 ${delta(j.fromLow)}` : ''}</div></div>
      <div class="kpi"><div class="label">월 전세 거래 (최근 3개월)</div><div class="value num">${j.volRecent ?? '–'}건</div><div class="hint">${volBase(j)} 대비 ${delta(j.volVsAvg, 0)} · 직전 3개월 ${delta(j.volChg, 0)}</div></div>
      <div class="kpi"><div class="label">전세가율 (최근 6개월)</div><div class="value num">${fmtPct(ind.jeonseRatio, 0)}</div><div class="hint">평당 전세가 ÷ 평당 매매가 · 매매 ${fmtMan(ind.current)}</div></div>
      ${ind.lease?.ratio != null ? `<div class="kpi"><div class="label">신규 계약만 본 전세가율 ${tip(`${LEASE_HELP} 신규 계약만의 평당 전세가를 같은 기간 평당 매매가로 나눴어요.`)}</div><div class="value num">${fmtPct(ind.lease.ratio, 0)}</div><div class="hint">최근 6개월 신규 ${ind.lease.fresh.toLocaleString()} · 갱신 ${ind.lease.renew.toLocaleString()} · 구분 없음 ${ind.lease.unknown.toLocaleString()}건</div></div>` : ''}
    </div>`;
}

// ---------- 전세 신규·갱신 (로드맵 17번) ----------
const LEASE_NAMES = { fresh: '신규', renew: '갱신', unknown: '구분 없음' };
const LEASE_HELP = '신규는 새로 맺은 계약, 갱신은 살던 집을 이어서 계약한 거예요. 갱신요구권을 쓰면 이전 보증금에서 5%까지만 올릴 수 있어서 갱신 보증금은 지금 새로 구하는 전세보다 낮을 수 있어요. 2021년 6월 임대차 신고제부터 채워지는 값이고, 그 전 계약과 구분이 신고되지 않은 계약은 \'구분 없음\'이에요.';
const LEASE_TH = '<th class="l">계약</th>';
// 갱신이면 이전 보증금과 견준 변화까지. 이전 계약에 월세가 있었으면 이전 보증금이 없다
const leaseText = (t) => {
  if (!t.lease) return '<span class="muted">구분 없음</span>';
  if (t.lease === '신규') return '신규';
  return `갱신${t.renewRight ? ' <span class="muted">(요구권)</span>' : ''}${t.prev ? ` <span class="muted">${fmtEok(t.prev)}에서</span> ${t.deposit === t.prev ? '그대로' : delta(t.deposit / t.prev - 1)}` : ''}`;
};
const leaseCell = (t) => `<td class="l lease">${t.pub ? '<span class="tag off">공공임대로 보임</span> ' : t.bulk ? '<span class="tag off">일괄 계약</span> ' : ''}${leaseText(t)}</td>`;

// ---------- 시세에서 뺀 전세 (로드맵 37번) ----------
// 공공임대로 보이는 계약(pub)과 같은 날 몰린 일괄 계약(bulk)은 목록에 표시를 붙여 두고 시세·차트·전세가율에서 뺀다
const inMarket = (t) => !t.bulk && !t.pub;
const offRow = (t) => (inMarket(t) ? '' : ' class="muted"');
const PUB_RULE = '실거래 자료에는 공공임대 표시가 없어 보증금으로 짐작해요. 같은 단지·면적에서 4억 5,006만원처럼 딱 떨어지지 않는 보증금이 앞뒤 2년 안에 똑같이 또 나오면 공공임대로 봐요. 이런 계약이 대부분이고 매매가 거의 없는 단지는 모든 계약을 공공임대로 봐요. 그래서 공공임대가 일부 남아 있거나 일반 전세가 빠질 수 있어요.';
// '공공임대로 보이는 계약 3건과 같은 날 10건 이상 몰린 계약 12건'
function offCount(rows) {
  const pub = rows.filter((t) => t.pub).length, bulk = rows.filter((t) => t.bulk && !t.pub).length;
  return [pub && `공공임대로 보이는 계약 ${pub.toLocaleString()}건`, bulk && `같은 날 10건 이상 몰린 계약 ${bulk.toLocaleString()}건`].filter(Boolean).join('과 ');
}
const offNote = (rows) => { const c = offCount(rows); return c ? `<p class="muted tv-note">${c}은 시세에서 뺐어요. ${rows.some((t) => t.pub) ? tip(PUB_RULE) : ''}</p>` : ''; };
// 시세로 볼 전세가 없는 까닭
const noJeonse = (d) => (d.rents.length ? `최근 3년 전세가 ${offCount(d.rents)}뿐이라 시세를 계산하지 않았어요` : '최근 3년 전세 거래가 없어요');
// '신규 2 · 갱신 1'
const leaseMix = (rows) => Object.entries(LEASE_NAMES).map(([id, name]) => [name, rows.filter((t) => A.leaseOf(t) === id).length]).filter(([, n]) => n).map(([name, n]) => `${name} ${n}`).join(' · ');

// 단지 한 면적의 최근 전세를 신규·갱신으로 나눈 카드
function leaseCard(sum, area) {
  if (!sum.n) return '';
  const { fresh, renew, unknown } = sum.groups, few = sum.sale.n < 3;
  const lead = !fresh.n && !renew.n
    ? `최근 ${sum.months}개월 계약 ${sum.n}건에는 신규·갱신 구분이 없어요.`
    : sum.gap == null
    ? `최근 ${sum.months}개월에 신규 ${fresh.n}건, 갱신 ${renew.n}건이에요. ${fresh.n && renew.n ? '한쪽이 3건보다 적어 차이는 계산하지 않았어요.' : ''}`
    : Math.abs(sum.gap) < 0.01
      ? '신규와 갱신 보증금이 거의 같아요.'
      : `신규 계약 보증금이 갱신보다 ${fmtEok(Math.abs(fresh.median - renew.median))} (${pctSpan(sum.gap, 0)}) ${sum.gap > 0 ? '높아요' : '낮아요'}.`;
  const raise = sum.raise == null ? '' : ` 갱신은 이전 보증금${Math.abs(sum.raise) < 0.001 ? '을 보통 그대로 뒀어요' : `에서 보통 ${pctSpan(sum.raise)} ${sum.raise > 0 ? '올렸어요' : '내렸어요'}`}(중간값).`;
  const line = (id, g) => (g.n ? `<tr><td class="l"><b>${LEASE_NAMES[id]}</b></td><td>${g.n}건</td>
      <td>${g.median != null ? `<b>${fmtEok(g.median)}</b>` : `<span class="muted">${g.rows.map((t) => fmtEok(t.deposit)).join(', ')}</span>`}</td>
      <td>${g.median == null ? '–' : g.min === g.max ? fmtEok(g.min) : `${fmtEok(g.min)}~${fmtEok(g.max)}`}</td>
      <td>${g.ratio != null ? fmtPct(g.ratio, 0) : '–'}</td><td>${g.last.slice(2).replace(/-/g, '.')}</td></tr>` : '');
  return `<div class="card table-wrap" id="leaseCard"><h2>${icon('file-text')}신규·갱신 계약 비교 <span class="muted" style="font-size:var(--fs-sm);font-weight:400">${fmtArea(area)} · 최근 ${sum.months}개월</span> ${tip(LEASE_HELP)}</h2>
    <p class="lease-lead">${lead}${raise}</p>
    <table><thead><tr><th class="l">계약</th><th>건수</th><th>중간값</th><th>범위</th><th>전세가율</th><th>마지막 계약</th></tr></thead><tbody>${line('fresh', fresh)}${line('renew', renew)}${line('unknown', unknown)}</tbody></table>
    <p class="muted" style="font-size:var(--fs-ui);margin:8px 0 0">${few
      ? `같은 기간 매매가 ${sum.sale.n}건뿐이라 전세가율은 계산하지 않았어요.`
      : `전세가율은 같은 기간 매매 ${sum.sale.n}건의 중간값 ${fmtEok(sum.sale.median)}(직거래 제외, 마지막 ${sum.sale.last.slice(2).replace(/-/g, '.')})과 견준 값이에요.`} 이번 달에 신고된 계약도 들어 있어요. 3건이 안 되면 중간값 대신 보증금을 그대로 적어요.</p></div>`;
}

async function viewRegion(code, id) {
  const region = requireRegion(code);
  const opts = monthOpts(REGION_MONTHS);
  const months = getMonths(`region.${code}`, opts, Math.min(60, state.meta.months || 60));
  const J = isJ();
  const brokerOnly = !J && getKind() === 'broker'; // 직거래 구분은 매매에만 있다
  showLoading(`<div class="crumb"><a href="#/g/${esc(region.group)}">${esc(region.group)}</a> ›</div><h1>${esc(region.name)}</h1>${skeleton(`실거래 ${months}개월치 불러오는 중… (처음 보는 기간은 국토부 API 호출로 30초 정도 걸릴 수 있어요)`)}`);
  const [d] = await Promise.all([getRegion(code, months, brokerOnly, J), getForecasts(), getPolicies()]);
  if (isStale(id)) return;
  destroyCharts();
  const ind = d.indicators;
  const s = d.series;
  const L = dealName();
  const pols = policyFor(code);
  app.innerHTML = `
    <div class="crumb"><a href="#/g/${esc(region.group)}">${esc(region.group)}</a> ›</div>
    <div class="row"><h1>${esc(region.name)}</h1><span class="spacer"></span>${J ? '' : kindSeg(brokerOnly)}${monthsSeg(months, opts)}</div>
    ${J ? regionJeonseTop(ind) + '<div id="supplyCard"></div><div id="devCard"></div>' : `${ind.phase ? `<p class="phase-note ${phaseTone(ind.phase)}"><b>${esc(phaseTitle(ind.phase))}</b> <span class="muted">${esc(ind.phase.desc)}</span> ${tip(PHASE_RULE)}<br>${esc(ind.phase.note)} (${fmtYm(ind.currentYm)}까지 3개월 기준)</p>` : ''}
    <div class="kpis">
      <div class="kpi"><div class="label">평당 매매가 ${tip('평당가 = 전용면적 기준 거래가 ÷ 평 (중위값). 이동평균은 거래된 단지 구성이 달라 생기는 착시를 보정한 값이고, 최근 지표는 신고가 끝난 달까지로 계산해요. 통매각 같은 일괄 거래는 빼고 계산해요.')}</div><div class="value num">${fmtMan(ind.current)}</div><div class="hint">${fmtYm(ind.currentYm)} 기준 · ${isPy() ? '34평형(84㎡)' : '84㎡'} 환산 ${ind.current ? fmtEok(Math.round(ind.current * 84 / PYEONG / 100) * 100) : '–'}</div></div>
      <div class="kpi${tone(ind.chg3m)}"><div class="label">3개월 변화</div><div class="value num">${delta(ind.chg3m)}</div><div class="hint">12개월 ${delta(ind.chg12m)}</div></div>
      <div class="kpi${tone(ind.fromPeak)}"><div class="label">기간 내 고점 대비</div><div class="value num">${delta(ind.fromPeak)}</div><div class="hint">고점 ${fmtYm(ind.peakYm)} · ${fmtMan(ind.peak)}${ind.lowYm ? `<br>이후 저점 ${fmtYm(ind.lowYm)} · ${fmtMan(ind.low)} 대비 ${delta(ind.fromLow)}` : ''}</div></div>
      <div class="kpi"><div class="label">월 거래량 (최근 3개월)</div><div class="value num">${ind.volRecent ?? '–'}건</div><div class="hint">${volBase(ind)} 대비 ${delta(ind.volVsAvg, 0)} · 직전 3개월 ${delta(ind.volChg, 0)}${brokerOnly ? '' : ` · 직거래 ${fmtPct(ind.directShare, 0)}`}</div></div>
      <div class="kpi"><div class="label">전세가율 (최근 6개월)</div><div class="value num">${fmtPct(ind.jeonseRatio, 0)}</div><div class="hint">평당 전세가 ÷ 평당 매매가${d.pubCount ? '<br>공공임대로 보이는 전세 제외' : ''}</div></div>
      <div class="kpi"><div class="label">신고가 비율 (최근 3개월)</div><div class="value num">${fmtPct(ind.newHighShare, 0)}</div><div class="hint">직전 거래보다 ${ind.upShare != null ? `오름 ${fmtPct(ind.upShare, 0)} · 내림 ${fmtPct(ind.downShare, 0)}` : '–'}</div></div>
    </div>`}
    <div class="card">
      <div class="tv-head">
        <div class="tv-label">평당 ${L}가 <span class="muted">3개월 이동평균 · 구성 보정 · 만원/3.3㎡</span> ${tip(J
          ? `전세 보증금 ÷ 평의 월 중위값이에요. 아래 칸은 월별 전세 계약 수이고, 점선은 ${volBase(ind.jeonse)}(신고가 끝난 달 기준)예요. 마지막 달(옅은 막대)은 신고 진행 중이라 덜 잡혀요. 같은 날 한 단지에 몰린 일괄 계약과 공공임대로 보이는 계약은 뺐어요. 휠·핀치로 확대하고 끌어서 이동할 수 있어요.`
          : `아래 칸은 월별 매매 거래량이고, 점선은 ${volBase(ind)}(신고가 끝난 달 기준)예요. 마지막 달(옅은 막대)은 신고 진행 중이라 덜 잡혀요. 노란 막대는 통매각 같은 일괄 거래로 지표 계산에서 뺐어요. 휠·핀치로 확대하고 끌어서 이동할 수 있어요.`)}</div>
        <div class="tv-value num" id="pvValue"></div>
        <div class="tv-sub num" id="pvSub"></div>
      </div>
      <div class="row tv-ctrl">
        ${rangeSeg('pvRange', s.length)}
        <span class="spacer"></span>
        <div class="chips" id="pvToggle">
          <span class="chip-static"><i id="pvSwatch"></i>${L} 3개월 이동평균</span>
          <button data-s="median" class="${state.pv.median ? 'on' : ''}" title="눌러서 켜고 끄기"><i class="dot" style="background:${css('--series-1-soft')}"></i>${L} 월 중위값</button>
          ${J ? '' : `<button data-s="jeonse" class="${state.pv.jeonse ? 'on' : ''}" title="눌러서 켜고 끄기"><i style="background:${css('--series-2')}"></i>전세 3개월 이동평균</button>`}
          ${pols.length ? policyChip(state.pv.policy) : ''}
        </div>
      </div>
      <div class="tv-box" id="pv"></div>
      ${fold(`막대는 월별 ${L} 거래량, 점선은 ${volBase(J ? ind.jeonse : ind)} ${(J ? ind.jeonse : ind).volLong ?? '–'}건이에요.`, `${!J && s.some((r) => r.bulk) ? '노란 막대는 일괄 거래라 지표에서 뺐어요. ' : ''}휠이나 두 손가락으로 확대할 수 있어요.${pols.length ? policyNote(code) : ''}`)}
      ${STATIC && s.length < months ? `<p class="muted tv-note">과거 자료를 며칠에 나눠 받는 중이라 지금은 ${fmtYm(s[0].ym)}부터 있어요.</p>` : ''}
    </div>
    <div class="card">
      <div class="row" style="margin-bottom:8px"><h2>${icon('building-2')}단지별 시세</h2><span class="spacer"></span><span id="aptSort"></span><input type="search" id="q" placeholder="단지명·동 검색" aria-label="이 지역에서 단지명·동 검색"></div>
      <div id="aptPartialNote" hidden>${fold('시세는 지난달까지의 거래로 계산해요.', '평당가·최근 시세·최고가는 신고가 끝난 지난달까지의 거래로 계산해요. 최근 1년 거래와 최근 거래일에는 이번 달(신고 진행 중) 거래도 들어 있어요.')}</div>
      ${J && d.pubCount ? `<p class="muted" style="font-size:var(--fs-ui);margin:8px 0">공공임대로 보이는 계약 ${d.pubCount.toLocaleString()}건은 시세에서 뺐어요.${d.pubApts ? ` 시세로 볼 계약이 없는 단지 ${d.pubApts}곳은 목록에 없어요.` : ''} ${tip(PUB_RULE)}</p>` : ''}
      <div class="table-wrap mcards compact" id="aptTable"><table><thead></thead><tbody></tbody></table></div>
      <button type="button" class="btn more" id="aptMore" hidden></button>
    </div>
    <div class="${J ? '' : 'grid2'}">
      ${J ? '' : `<div class="card">
        <h2>${icon('thermometer')}거래 온도 ${tip('같은 단지·평형의 이전 거래와 비교한 비율 (3개월 이동평균). 신고가·상승 비율이 오르면 과열, 하락 비율이 상승 비율을 넘으면 꺾이는 신호예요.')}</h2>
        ${legend([['신고가', css('--up')], ['직전보다 오름', css('--series-2')], ['직전보다 내림', css('--down')]])}
        <div class="chart-box short"><canvas id="heat"></canvas></div>
      </div>`}
      <div class="card">
        <h2>${icon('percent')}전세가율 추이 ${tip('평당 전세가 ÷ 평당 매매가 (3개월 이동평균). 공공임대로 보이는 전세는 빼고 계산해요. 오르면 매매가와 전세가의 갭이 좁아져 갭투자 수요가 들어오기 쉬워요.')}</h2>
        ${legend([['전세가율', css('--series-2')]])}
        <div class="chart-box short"><canvas id="jr"></canvas></div>
      </div>
    </div>
    <div id="rebCards"></div>
    ${J ? '' : '<div id="supplyCard"></div><div id="devCard"></div>'}
    ${J ? '' : forecastCard(code, brokerOnly)}`;
  bindMonths(`region.${code}`);
  bindKind();

  if (J) priceVolumeChart(jeonseView(s), ind.jeonse, L, pols);
  else priceVolumeChart(s, ind, '매매', pols);

  const roll3 = (xs) => xs.map((_, i) => { const w = xs.slice(Math.max(0, i - 2), i + 1).filter((v) => v != null); return w.length === 3 ? w.reduce((a, b) => a + b) / 3 : null; });
  const done = s.slice(0, -1); // 신고 진행 중인 마지막 달 제외
  const pctAxis = { ticks: { callback: (v) => `${Math.round(v * 100)}%` } };
  const lineDs = (label, data, color) => ({ label, data, borderColor: color, borderWidth: 2, pointRadius: 0, tension: 0.25, spanGaps: true });
  const lineOpts = { interaction: { mode: 'index', intersect: false }, scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 6, maxRotation: 0 } }, y: pctAxis },
    plugins: { tooltip: { callbacks: { label: (c) => ` ${c.dataset.label} ${fmtPct(c.raw, 0)}` } } } };
  if (!J) makeChart(document.getElementById('heat'), {
    type: 'line',
    data: { labels: done.map((r) => fmtYm(r.ym)), datasets: [
      lineDs('신고가', roll3(done.map((r) => r.newHigh)), css('--up')),
      lineDs('직전보다 오름', roll3(done.map((r) => r.upShare)), css('--series-2')),
      lineDs('직전보다 내림', roll3(done.map((r) => r.downShare)), css('--down')),
    ] },
    options: lineOpts,
  });
  makeChart(document.getElementById('jr'), {
    type: 'line',
    data: { labels: done.map((r) => fmtYm(r.ym)), datasets: [lineDs('전세가율', done.map((r) => (r.ma && r.jeonseMa ? r.jeonseMa / r.ma : null)), css('--series-2'))] },
    options: lineOpts,
  });

  // 부동산원 지표는 선택 사항이라 실거래 화면을 먼저 그리고, 받아지면 카드만 덧붙인다
  getReb().then(() => {
    const box = document.getElementById('rebCards');
    if (isStale(id) || !box) return;
    box.innerHTML = rebCards(code, region);
    rebCharts(code, region, lineDs, lineOpts);
  });
  // 입주 예정 물량도 선택 사항이라 받아지면 카드만 채운다
  getSupply().then(() => { if (!isStale(id)) supplyCard(code, region); });
  Promise.all([getDevelopments(), getRenewal()]).then(([dev, rn]) => { if (!isStale(id)) devCard(code, region, dev, rn); });

  const thead = app.querySelector('#aptTable thead'), tbody = app.querySelector('#aptTable tbody'), q = document.getElementById('q'), more = document.getElementById('aptMore');
  const kept = visit(); // 뒤로 돌아왔을 때 펼친 만큼과 검색어를 되살린다
  let shown = kept.rows || APT_ROWS;
  q.value = kept.q || '';
  let watched = new Set();
  const cols = [...(J ? APT_J_COLS : APT_COLS), ['star', '', null, (r) => `<button class="star ${watched.has(r.key) ? 'on' : ''}" data-key="${esc(r.key)}" aria-pressed="${watched.has(r.key)}" aria-label="${esc(r.apt)} 관심단지에 저장" title="관심단지에 저장 (이 브라우저에)">${icon('star')}</button>`]];
  const render = () => {
    watched = new Set(watch.list().filter((w) => w.code === code).map((w) => w.key));
    const term = q.value.trim();
    const rows = d.apartments.filter((r) => !term || A.apartmentNames(code, r.dong, r.apt, r.jibun).some((n) => norm(n).includes(norm(term))) || norm(r.dong).includes(norm(term)));
    thead.innerHTML = tableHead(cols, 'apts', state.sort.apts);
    document.getElementById('aptSort').innerHTML = sortSelect(cols, 'apts', state.sort.apts);
    document.getElementById('aptTable').dataset.by = state.sort.apts[0]; // 모바일 목록은 핵심 숫자 셋과, 정렬한 항목만 보인다 (style.css)
    more.hidden = rows.length <= shown;
    more.textContent = `단지 더 보기 (${Math.min(shown, rows.length)} / ${rows.length.toLocaleString()})`;
    tbody.innerHTML = (rows.length ? sortRows(rows, cols, state.sort.apts).slice(0, shown) : [])
      .map((r) => `<tr class="link" data-href="#/a/${code}/${encodeURIComponent(r.key)}">${cells(cols, r, (i) => i < 2)}</tr>`).join('');
    document.getElementById('aptPartialNote').hidden = !d.apartments.some((r) => r.partialCount);
    bindSort(app, 'apts', render);
  };
  q.addEventListener('input', () => { shown = kept.rows = APT_ROWS; kept.q = q.value; render(); });
  more.addEventListener('click', () => { shown = kept.rows = shown + APT_ROWS_MORE; render(); });
  tbody.addEventListener('click', (e) => {
    const star = e.target.closest('.star');
    if (star) {
      const a = d.apartments.find((x) => x.key === star.dataset.key);
      const on = watch.toggle({ code, key: a.key, name: a.apt, jibun: a.jibun, region: region.name });
      star.classList.toggle('on', on);
      star.setAttribute('aria-pressed', on);
      return;
    }
    const tr = e.target.closest('tr[data-href]');
    if (tr) location.hash = tr.dataset.href;
  });
  render();
}

// ---------- 지역 상세: 입주 예정 물량 (로드맵 20번, 자료는 lib/supply.js) ----------
// 한국부동산원·부동산R114의 반기 추정치. 기준일과 '추정치'를 함께 적고, 가격과의 인과는 말하지 않는다.
// 사업유형(분양·임대·분양임대)은 전세 시장에서 의미가 달라 그대로 보이고 켜고 끌 수 있게 한다
// 한 단지가 분양·임대 행으로 나뉘어 있고, 주소(지번 0-0을 여러 단지가 공유)와 이름(유형마다 다름)으로 같은 단지를 가릴 수 없어
// 단지 수가 아니라 공급 항목(행) 수로 센다 (PR #50 리뷰)
const SUPPLY_TYPES = [['분양', '--series-1'], ['임대', '--series-2'], ['분양임대', '--series-4']];
const supplyYm = (ym) => (ym.endsWith('-00') ? `${ym.slice(2, 4)}년 중 (월 미정)` : `${ym.slice(2, 4)}.${ym.slice(5)}`);
function supplyCard(code, region) {
  const box = document.getElementById('supplyCard'), sp = state.supply;
  const list = sp?.regions?.[code];
  if (!box || !list) return;
  const off = (state.supplyOff ||= new Set());
  state.supplyChart = null; // 이전 화면의 차트는 destroyCharts()가 이미 지웠다
  // 막대 가로축: 이번 달부터 자료의 마지막 달까지 (모든 지역 공통, 비어 있는 달도 0으로 보인다)
  const last = Object.values(sp.regions).flat().map((x) => x.ym).filter((ym) => !ym.endsWith('-00')).sort().pop() || sp.from;
  const yms = [];
  for (let y = +sp.from.slice(0, 4), m = +sp.from.slice(5); `${y}-${String(m).padStart(2, '0')}` <= last; m === 12 ? (y++, m = 1) : m++) yms.push(`${y}-${String(m).padStart(2, '0')}`);
  const asOf = `${sp.asOf.slice(0, 4)}년 ${+sp.asOf.slice(5, 7)}월 말`;
  const note = `한국부동산원과 부동산R114가 주택건설실적·입주자모집공고·정비사업 추진실적으로 추정한 30세대 이상 공동주택의 입주 예정 물량이에요 (${asOf} 기준, 반기마다 갱신). 기준일 뒤의 공사 중단·일정 변경·후분양은 반영되지 않아 실제와 다를 수 있어요. 이번 달 이전에 예정됐던 단지는 이미 입주했거나 미뤄졌을 수 있어 뺐어요. 기존 아파트 세대수와 견준 비율은 '내 점수' 화면의 공급 부담에서 볼 수 있어요. 같은 단지라도 분양·임대가 나뉘면 공급 항목이 따로 적혀 있어요. 주소와 이름으로는 같은 단지인지 가릴 수 없어 단지 수 대신 항목 수를 보여 줘요.`;
  const render = () => {
    const rows = list.filter((x) => !off.has(x.type));
    const units = rows.reduce((a, x) => a + x.units, 0);
    const name = esc(region.name.replace(/ \(.+\)/, ''));
    destroySupplyChart();
    box.innerHTML = `<div class="card">
      <h2>${icon('house')}입주 예정 물량 <span class="muted">추정치 · ${asOf} 기준</span> ${tip(note)}</h2>
      ${list.length ? `<p class="muted" style="margin:-8px 0 8px;font-size:var(--fs-sm)">${fmtYm(sp.from.replace('-', ''))}~${fmtYm(last.replace('-', ''))} ${name}에 <b class="num">${units.toLocaleString()}세대</b> 입주 예정 (공급 항목 ${rows.length.toLocaleString()}건)${off.size ? ` (${[...off].join('·')} 제외)` : ''}</p>
      <div class="chips" id="supplyToggle" style="margin-bottom:8px">${SUPPLY_TYPES.filter(([t]) => list.some((x) => x.type === t)).map(([t, c]) => `<button data-t="${t}" class="${off.has(t) ? '' : 'on'}" title="눌러서 켜고 끄기"><i style="background:${css(c)}"></i>${t} ${list.filter((x) => x.type === t).reduce((a, x) => a + x.units, 0).toLocaleString()}세대</button>`).join('')}</div>
      <div class="chart-box short"><canvas id="supplyChart"></canvas></div>
      ${rows.some((x) => x.ym.endsWith('-00')) ? `<p class="muted tv-note">입주 월이 정해지지 않은 ${rows.filter((x) => x.ym.endsWith('-00')).reduce((a, x) => a + x.units, 0).toLocaleString()}세대는 막대에 넣지 않고 아래 목록에만 있어요.</p>` : ''}
      ${rows.length ? `<div class="table-wrap" style="margin-top:12px"><table><thead><tr><th class="l">입주 예정</th><th class="l">단지 (공급 항목)</th><th class="l">위치</th><th class="l">유형</th><th>세대수</th></tr></thead><tbody>
        ${rows.map((x) => `<tr><td>${supplyYm(x.ym)}</td><td class="l">${esc(x.name)}</td><td class="l">${esc(x.loc)}</td><td class="l">${esc(x.type)}</td><td>${x.units.toLocaleString()}</td></tr>`).join('')}
      </tbody></table></div>` : ''}` : `<p class="muted">이 자료 기준으로 ${fmtYm(sp.from.replace('-', ''))} 이후 ${name}의 입주 예정 단지(30세대 이상)는 없어요.</p>`}
      <p class="muted tv-note">출처: <a href="${esc(sp.source)}" target="_blank" rel="noopener">한국부동산원 입주예정물량정보</a> (공공데이터포털, ${fmtDate(sp.updated)} 수정) · 확정 물량이 아닌 추정치예요</p>
    </div>`;
    box.querySelectorAll('#supplyToggle button').forEach((b) => b.addEventListener('click', () => {
      if (off.has(b.dataset.t)) off.delete(b.dataset.t); else off.add(b.dataset.t);
      render();
    }));
    const el = document.getElementById('supplyChart');
    if (!el) return;
    state.supplyChart = makeChart(el, {
      type: 'bar',
      data: { labels: yms.map((ym) => supplyYm(ym)), datasets: SUPPLY_TYPES.filter(([t]) => !off.has(t)).map(([t, c]) => ({
        label: t, backgroundColor: css(c), borderRadius: 2,
        data: yms.map((ym) => rows.filter((x) => x.ym === ym && x.type === t).reduce((a, x) => a + x.units, 0) || null),
      })) },
      options: {
        interaction: { mode: 'index', intersect: false },
        scales: { x: { stacked: true, grid: { display: false }, ticks: { maxTicksLimit: 8, maxRotation: 0 } }, y: { stacked: true, beginAtZero: true, ticks: { precision: 0, callback: (v) => Number(v).toLocaleString() } } },
        plugins: { tooltip: { callbacks: {
          label: (c) => (c.raw ? ` ${c.dataset.label} ${c.raw.toLocaleString()}세대` : null),
          footer: (items) => { const t = items.reduce((a, c) => a + (c.raw || 0), 0); return t ? `합계 ${t.toLocaleString()}세대` : ''; },
        } } },
      },
    });
  };
  render();
}
// 유형을 켜고 끌 때 이 카드의 차트만 다시 그린다 (다른 차트는 그대로)
function destroySupplyChart() {
  if (!state.supplyChart) return;
  state.supplyChart.destroy();
  state.charts = state.charts.filter((c) => c !== state.supplyChart);
  state.supplyChart = null;
}

// ---------- 호재: 지역 카드와 단지의 가까운 역·호재 (로드맵 25번, 자료는 lib/developments.js·lib/nearby.js) ----------
// 단계·날짜·원문만 보여 준다. 가격에 미칠 영향은 해석하지 않는다
const DEV_NOTE = '공식 발표와 보도에서 확인한 단계·예정일과 원문이에요. 예정일은 자주 바뀌고, 모든 사업을 담지는 않았어요. 가격에 미칠 영향은 해석하지 않아요.';
const DEV_STAGES = ['착공', '계획 확정', '구상', '개통·준공'];
// 원문이 적은 만큼만: 2031 → 2031년, 2027-H1 → 2027년 상반기, 2028-08 → 2028년 8월
function devDate(d) {
  if (!d) return '미정';
  const [y, m, day] = d.split('-');
  return `${y}년${!m ? '' : m[0] === 'H' ? ` ${m === 'H1' ? '상반기' : '하반기'}` : ` ${+m}월${day ? ` ${+day}일` : ''}`}`;
}
const todayKst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
function devDue(p) {
  if (p.dates.done) return `${devDate(p.dates.done)} ${esc(p.dueWhat)}`;
  if (!p.dates.due) return `${esc(p.dueWhat)} 예정일 미정`;
  return `${esc(p.dueWhat)} 예정 ${devDate(p.dates.due)}${p.dueEnd < todayKst() ? ' <span class="tag high">예정일 지남</span>' : ''}`;
}
const devDelay = (p) => (p.delays ? ` <span class="tag">예정일 ${p.delays}번 늦어짐</span>` : '');
const devOf = (dev, code) => dev.items.filter((p) => policyApplies(p, code)).sort((a, b) => DEV_STAGES.indexOf(a.stage) - DEV_STAGES.indexOf(b.stage) || (a.dueEnd || '9999').localeCompare(b.dueEnd || '9999') || a.id.localeCompare(b.id));
const outLink = (url, label) => `<a href="${esc(url)}" target="_blank" rel="noopener">${label}</a>`;

// 서울 재개발·재건축 (data/renewal.json, 서울시 분기 자료). 단계 이름은 파일의 표기를 풀어 쓴다
const RENEWAL_STAGES = { 착공: '착공', 관리처분: '관리처분인가', 사업시행: '사업시행인가', 건축심의: '건축심의', 조합설립: '조합설립인가', 추진위: '추진위원회', 구역지정: '구역지정' };
const renewalAsOf = (rn) => `${devDate(rn.asOf)} 말`;
const RENEWAL_NOTE = '서울시가 분기마다 내는 정비사업 추진현황을 그대로 옮겼어요. 날짜는 그 단계에 처음 이른 날로 적힌 것이고, 그 뒤에 바뀐 단계는 다음 자료가 나올 때 반영돼요. 세대수는 임대를 포함한 계획이고 바뀔 수 있어요. 가격에 미칠 영향은 해석하지 않아요.';
function renewalTable(rows, dist) {
  const homes = (n) => (n ? n.toLocaleString() : '–');
  return `<div class="table-wrap mcards"><table><thead><tr><th class="l">구역</th>${dist ? '<th>직선거리</th>' : ''}<th class="l">단계</th><th class="l">종류</th><th>기존 → 계획 세대수</th></tr></thead><tbody>
    ${rows.map(({ item: p, own, m }) => `<tr><td class="l" data-label="구역"><b>${esc(p.name)}</b>${own ? ' <span class="tag new">이 단지 지번</span>' : ''}${p.dong ? ` <span class="muted">${esc(p.dong)}</span>` : ''}</td>${dist ? `<td class="num" data-label="직선거리">${own ? '–' : m === null ? '<span class="muted">위치 모름</span>' : window.Nearby.fmtDistance(m)}</td>` : ''}<td class="l" data-label="단계">${esc(RENEWAL_STAGES[p.stage])}${p.on ? ` <span class="muted num">${esc(p.on.slice(0, 7).replace('-', '.'))}</span>` : ''}</td><td class="l" data-label="종류">${esc(p.type)}${p.public ? ' <span class="tag">공공</span>' : ''}</td><td class="num" data-label="기존 → 계획 세대수">${homes(p.homes)} → ${homes(p.planned)}</td></tr>`).join('')}
  </tbody></table></div>`;
}
function renewalRegion(code, region, rn) {
  if (region.group !== '서울') return '<p class="muted tv-note">재개발·재건축은 서울 자료만 있어요</p>';
  if (!rn) return '<p class="muted tv-note">재개발·재건축 자료를 불러오지 못했어요</p>';
  const list = rn.items.filter((p) => p.code === code);
  if (!list.length) return '';
  const by = Object.keys(RENEWAL_STAGES).map((s) => [s, list.filter((p) => p.stage === s).length]).filter(([, n]) => n);
  return `<h3>재개발·재건축 <span class="muted">${list.length}곳</span> ${tip(RENEWAL_NOTE)}</h3>
    <p>${by.map(([s, n]) => `${RENEWAL_STAGES[s]} <b class="num">${n}</b>`).join(' · ')}</p>
    <details class="renewal"><summary>구역별로 보기</summary>${renewalTable(list.map((item) => ({ item })), false)}</details>
    <p class="muted tv-note">${renewalAsOf(rn)} 기준 · ${outLink(rn.source, '서울시 정비사업 추진현황')}</p>`;
}

function devCard(code, region, dev, rn) {
  const box = document.getElementById('devCard');
  if (!box) return;
  const renewal = renewalRegion(code, region, rn);
  if (!dev) { // 한쪽을 못 받아도 받은 쪽은 보인다
    if (rn && renewal) box.innerHTML = `<div class="card"><h2>${icon('train-front')}호재</h2><p class="muted">교통·택지 자료를 불러오지 못했어요.</p>${renewal}</div>`;
    return;
  }
  const list = devOf(dev, code);
  box.innerHTML = `<div class="card">
    <h2>${icon('train-front')}호재 <span class="muted">교통·택지·업무지구 ${list.length}건</span> ${tip(DEV_NOTE)}</h2>
    ${list.length ? `<ul class="devs">${list.map((p) => `<li>
      <div><span class="tag">${esc(p.kind)}</span> <b>${esc(p.name)}</b> <span class="tag new">${esc(p.stage)}</span>${devDelay(p)}</div>
      <div class="num">${devDue(p)}${p.dates.started ? ` <span class="muted">· 착공 ${devDate(p.dates.started)}</span>` : ''}</div>
      <p>${esc(p.summary)}</p>
      ${p.history.length ? `<p class="muted">예정일 변경: ${p.history.map((h) => `${devDate(h.from)} → ${devDate(h.to)} (${outLink(h.source, `${devDate(h.on)} 확인`)})`).join(' · ')}</p>` : ''}
      ${p.unlocated.length ? `<p class="muted">위치 자료가 없어 단지와의 거리 계산에서 빠진 곳: ${p.unlocated.map(esc).join(', ')}</p>` : ''}
      ${outLink(p.source, '원문 보기')}
    </li>`).join('')}</ul>` : `<p class="muted">${esc(region.name.replace(/ \(.+\)/, ''))}에 정리해 둔 사업이 아직 없어요. 호재가 없다는 뜻은 아니에요.</p>`}
    <p class="muted tv-note">${fullDate(dev.updated)} 확인</p>
    ${renewal}
  </div>`;
}

// 단지 지번이 대표 지번인 곳, 같은 동, 1km 안의 재개발·재건축. 단지 위치를 몰라도 지번과 동으로는 찾는다
const RENEWAL_ROWS = 8;
function renewalNear(code, apt, at, rn) {
  if (!rn) return '';
  const all = window.Nearby.nearRenewals({ code, dong: apt.dong, jibun: apt.jibun, at }, rn.items);
  if (!all.length) return '';
  return `<h3>재개발·재건축 <span class="muted">같은 동이나 ${window.Nearby.RENEWAL_M / 1000}km 안 ${all.length}곳</span> ${tip(`${RENEWAL_NOTE} 거리는 구역의 대표 지번까지예요.`)}</h3>
    ${renewalTable(all.slice(0, RENEWAL_ROWS), all.some((x) => x.m !== null && !x.own))}
    <p class="muted tv-note">${renewalAsOf(rn)} 기준 · ${outLink(rn.source, '서울시 정비사업 추진현황')}${all.length > RENEWAL_ROWS ? ` · ${RENEWAL_ROWS}곳만 보여요` : ''}. 여러 지번에 걸친 사업은 이 단지가 들어 있어도 표시가 없을 수 있어요.</p>`;
}

function nearbyCard(code, key, apt, dev, st, co, rn) {
  const box = document.getElementById('nearbyCard');
  if (!box) return;
  const at = co && Object.hasOwn(co.apts, key) ? co.apts[key] : null;
  const renewal = renewalNear(code, apt, at, rn);
  if (!dev || !st || !co) { // 재개발·재건축은 지번과 동으로 찾으므로 다른 자료를 못 받아도 보인다
    if (renewal) box.innerHTML = `<div class="card"><h2>${icon('train-front')}가까운 역·호재</h2><p class="muted" style="margin:0">역·호재 자료를 불러오지 못했어요.</p>${renewal}</div>`;
    return;
  }
  const link = `<a href="#/r/${code}">${esc(regionShort(code))} 호재 전체 보기</a>`;
  if (!at) {
    box.innerHTML = `<div class="card"><h2>${icon('train-front')}가까운 역·호재</h2><p class="muted" style="margin:0">이 단지는 위치 자료가 없어 거리를 계산하지 못했어요. ${link}</p>${renewal}</div>`;
    return;
  }
  const N = window.Nearby;
  const stations = N.nearStations(at, st.items), devs = N.nearDevelopments(at, dev.items);
  const noPoint = devOf(dev, code).filter((p) => !p.points.length || p.unlocated.length);
  box.innerHTML = `<div class="card">
    <h2>${icon('train-front')}가까운 역·호재 ${tip(`단지 중심에서 역·지구 중심까지의 직선거리예요. 실제 걷는 거리는 더 길어요. 철도는 ${N.radiusOf('철도') / 1000}km, 택지·업무지구는 ${N.radiusOf('택지') / 1000}km 안만 보여요. ${DEV_NOTE}`)}</h2>
    <p class="near-st">지금 있는 역: ${stations.map((s) => `<b>${esc(s.name.endsWith('역') ? s.name : `${s.name}역`)}</b> <span class="num">${N.fmtDistance(s.m)}</span>`).join(' · ')}</p>
    ${devs.length ? `<div class="table-wrap mcards"><table><thead><tr><th class="l">사업</th><th class="l">가까운 지점</th><th>직선거리</th><th class="l">단계</th><th class="l">예정</th></tr></thead><tbody>
      ${devs.map(({ item: p, name, m }) => `<tr><td class="l" data-label="사업"><b>${esc(p.name)}</b> ${outLink(p.source, '원문')}</td><td class="l" data-label="가까운 지점">${esc(name)}</td><td class="num" data-label="직선거리">${N.fmtDistance(m)}</td><td class="l" data-label="단계">${esc(p.stage)}</td><td class="l" data-label="예정">${devDue(p)}${devDelay(p)}</td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted">위치를 아는 호재 중에는 반경 안에 있는 것이 없어요.</p>'}
    ${noPoint.length ? fold(`위치 자료가 없어 거리 계산에서 빠진 사업이 ${noPoint.length}건 있어요.`, `일부나 전부 빠진 사업: ${noPoint.map((p) => esc(p.name)).join(', ')}`) : ''}
    <p class="muted tv-note">새로 짓는 역은 위치 자료가 없어 빠질 수 있어요. ${link} · 위치 자료 ${outLink('https://www.openstreetmap.org/copyright', '© OpenStreetMap contributors')}, ${outLink('https://docs.overturemaps.org/attribution/', 'Overture Maps')}</p>
    ${renewal}
  </div>`;
}

// ---------- 단지 상세: 공시가격과 보유세 (로드맵 32번, 계산은 lib/holding.js) ----------
const OFFICIAL_SITE = 'https://www.realtyprice.kr/';
const fmtTax = (v) => (v > 0 && v < 1 ? '1만 원 미만' : `${fmtMan(v)} 원`);
// 보유세는 집을 가진 사람이 내는 돈이라 매매 보기에만 둔다. price: 이 면적의 최근 시세(만원), 없으면 null
function holdingCard(of, apt, area, price) {
  const box = document.getElementById('holdingCard');
  if (!box) return;
  const H = window.Holding, title = `<h2>${icon('receipt')}공시가격과 보유세</h2>`;
  if (!of) { box.innerHTML = `<div class="card">${title}<p class="muted" style="margin:0">공시가격 자료를 불러오지 못했어요. 새로고침하면 다시 받아요.</p></div>`; return; }
  const x = H.find(of.places, apt.dong, apt.jibun, area);
  if (!x) {
    box.innerHTML = `<div class="card">${title}<p class="muted" style="margin:0">${fmtArea(area)}의 ${of.year}년 공시가격을 찾지 못했어요. 새로 지었거나 지번이 바뀐 단지는 빠질 수 있어요. ${outLink(OFFICIAL_SITE, '공시가격 알리미에서 찾아보기')}</p></div>`;
    return;
  }
  const t = H.tax(x.mid, x.prev);
  const rows = [
    ['재산세', t.property, x.mid <= H.RULES.property.specialMax ? '1주택자 특례세율' : '공시가격이 9억 원을 넘어 일반 세율'],
    ['재산세 도시지역분', t.urban, '도시에 있는 집에 더해요'],
    ['지방교육세', t.education, '재산세의 20%'],
    ...(t.comprehensive ? [['종합부동산세', t.comprehensive, '공시가격이 12억 원을 넘는 만큼'], ['농어촌특별세', t.rural, '종합부동산세의 20%']] : []),
  ];
  box.innerHTML = `<div class="card">${title}
    <div class="kpis hold-kpis">
      <div class="kpi"><div class="label">한 해 보유세 (1주택 단독명의)</div><div class="value num">약 ${fmtMan(t.total)} 원</div><div class="hint">한 달에 약 ${fmtMan(t.total / 12)} 원${price ? ` · 최근 시세의 ${fmtPct(t.total / price, 2)}` : ''}</div></div>
      <div class="kpi"><div class="label">${of.year}년 공시가격 (중간값)</div><div class="value num">${fmtEok(x.mid)}</div><div class="hint">${x.min < x.max ? `${fmtEok(x.min)} ~ ${fmtEok(x.max)} · ` : ''}${x.n.toLocaleString()}세대${x.prev ? `<br>지난해보다 ${delta(x.mid / x.prev - 1)}` : ''}</div></div>
      ${price ? `<div class="kpi"><div class="label">최근 시세 대비 공시가격</div><div class="value num">${fmtPct(x.mid / price, 0)}</div><div class="hint">정부는 1월 1일 시세의 평균 69%로 매겨요</div></div>` : ''}
    </div>
    <details class="hold-more"><summary>세금 나눠 보기</summary>
      <table><thead><tr><th class="l">세금</th><th>금액</th><th class="l">기준</th></tr></thead><tbody>${rows.map(([l, v, why]) => `<tr><td class="l">${l}</td><td class="num">${fmtTax(v)}</td><td class="l muted">${why}</td></tr>`).join('')}</tbody></table>
      <ul class="pf-notes muted">
        ${x.prev ? '' : '<li>같은 집의 지난해 공시가격을 찾지 못해, 세금이 한꺼번에 오르지 않게 막는 상한을 넣지 못했어요. 실제 세금은 더 적을 수 있어요.</li>'}
        <li>건물값으로 매기는 지역자원시설세, 나이나 보유 기간에 따른 종합부동산세 할인, 지역별 감면은 넣지 않았어요.</li>
        <li>2023년까지 재산세가 나온 집은 한 해에 오르는 세금을 더 좁게 막는 규정이 2028년까지 남아 있어요. 재작년 공시가격까지 필요해 넣지 못했고, 실제 세금은 이보다 적을 수 있어요.</li>
        ${t.comprehensive ? '<li>부부 공동명의면 종합부동산세가 줄거나 없을 수 있어요.</li>' : ''}
        <li>세금 규칙은 ${fmtDate(H.RULES.asOf)}에 ${outLink(H.RULES.sources.property, '지방세법 시행령')}과 ${outLink(H.RULES.sources.comprehensive, '종합부동산세법')} 원문으로 확인했어요.</li>
      </ul></details>
    ${fold(`집 한 채를 혼자 이름으로 갖고 직접 산다고 보고 ${of.year}년 규칙으로 계산한 참고값이에요.`, `공시가격은 ${of.year}년 1월 1일 기준이고 층과 동에 따라 달라요. ${of.year + 1}년 세금은 공시가격과 규칙이 정해지지 않아 계산하지 않았어요. 자료 ${outLink(of.source, '국토교통부 주택 공시가격')}`)}
  </div>`;
}

// ---------- 단지 상세: 관리비(일부 항목)와 주차 (로드맵 38번, 자료는 lib/fees.js) ----------
const KAPT_SITE = 'https://www.k-apt.go.kr/';
const FEE_LACK = '청소비, 경비비, 승강기·수선 비용, 장기수선충당금';
const ymDot = (s) => s.replace('-', '.');
const feeMan = (won, area) => manOr(window.Fees.month(won, area));
// 사는 사람이 내는 돈이라 매매·전세 보기에 모두 둔다. data가 null이면 받지 못한 것, data.apts가 null이면 자료가 없는 지역
function feeCard(data, apt, names, area) {
  const box = document.getElementById('feeCard');
  if (!box) return;
  const F = window.Fees, x = data && F.find(data.apts, apt.dong, names), kapt = outLink(KAPT_SITE, 'K-apt에서 찾아보기');
  const title = (t) => `<h2>${icon(t === '주차' ? 'car' : 'coins')}${t}</h2>`, line = (html) => `<p class="muted" style="margin:0">${html}</p>`;
  if (!data) { box.innerHTML = `<div class="card">${title('관리비와 주차')}${line('관리비와 주차 자료를 불러오지 못했어요. 새로고침하면 다시 받아요.')}</div>`; return; }
  if (!data.apts) { box.innerHTML = `<div class="card">${title('관리비와 주차')}${line(`경기도 단지는 아직 자료가 없어요. ${kapt}`)}</div>`; return; }
  if (!x) { box.innerHTML = `<div class="card">${title('관리비와 주차')}${line(`서울시 자료에서 이 단지를 확실하게 찾지 못했어요. 작은 단지는 관리비를 공개하지 않는 곳이 많아요. ${kapt}`)}</div>`; return; }
  const f = x.fee, mid = F.typical(data, x), use = f && f.items.join('·');
  const season = f && Math.abs(F.month(f.winter - f.summer, area)) >= 1;
  box.innerHTML = `<div class="card">${title(f ? '관리비 일부와 주차' : '주차')}
    <div class="kpis hold-kpis">
      ${f ? `<div class="kpi"><div class="label">관리비 일부 (한 달, ${fmtArea(area)})</div><div class="value num">약 ${feeMan(f.total, area)} 원</div><div class="hint">전용 1㎡에 ${f.total.toLocaleString()}원${mid ? `<br>서울 ${x.heat} 단지 중간은 약 ${feeMan(mid, area)} 원` : ''}</div></div>
      <div class="kpi"><div class="label">그중 ${use} 요금</div><div class="value num">약 ${feeMan(f.use, area)} 원</div><div class="hint">${season ? `여름 약 ${feeMan(f.summer, area)} 원<br>겨울 약 ${feeMan(f.winter, area)} 원` : '여름과 겨울이 비슷해요'}</div></div>` : ''}
      <div class="kpi"><div class="label">세대당 주차</div><div class="value num">${x.cars ? `${x.perHome.toFixed(2)}대` : '자료 없음'}</div><div class="hint">${x.cars ? `${x.homes.toLocaleString()}세대에 ${x.cars.toLocaleString()}대` : '적힌 주차 대수가 없거나 믿기 어려워요'}</div></div>
    </div>
    ${f ? `<p class="tv-note" style="margin:0"><b>실제 고지서는 이보다 더 나와요.</b> ${FEE_LACK} 등은 서울시 파일에 없어서 빠졌어요.${x.heatId === 1 && !f.items.includes('가스') ? ' 개별난방이라 가스비도 따로 내요.' : ''}${F.noHeat(x) ? ` ${x.heat}인데 난방비도 자료에 없어요.` : ''}</p>
    <details class="hold-more"><summary>어떻게 계산했나요?</summary>
      <ul class="pf-notes muted">
        <li>${ymDot(data.from)}~${ymDot(data.to)} 열두 달 평균이에요. 여름은 6~8월, 겨울은 12~2월이에요. 금액이 평소와 크게 다른 달은 잘못 적힌 것으로 보고 뺐어요.</li>
        <li>단지 전체가 낸 돈을 전용면적으로 나눠 이 면적만큼 곱했어요. 우리 집이 쓴 만큼 나오는 요금은 집마다 달라요.</li>
        <li>${use} 요금을 뺀 약 ${feeMan(f.run, area)} 원은 관리사무소 급여와 보험료, 통신비 같은 운영비예요.</li>
        <li>빠진 항목이 많아 한 달 부담에는 더하지 않았어요. 전체 관리비는 ${outLink(KAPT_SITE, 'K-apt')}에서 볼 수 있어요.</li>
      </ul></details>` : `<p class="muted tv-note" style="margin:0">관리비는 열두 달 가운데 공개한 달이 적거나 금액이 믿기 어려워 보여 주지 않아요. ${kapt}</p>`}
    <p class="muted tv-note">자료 ${f ? `${outLink(data.source.fees, '서울시 공동주택 관리비')} · ` : ''}${outLink(data.source.apts, '서울시 공동주택 아파트 정보')} (${fmtDate(data.updated)})</p>
  </div>`;
}

// ---------- 단지 상세: 부르는 값이 비싼지 보기 (로드맵 33번, 계산은 lib/asking.js) ----------
// 넣은 가격과 층은 이번 방문 동안 메모리에만 둔다(주소·저장소·측정에 넣지 않는다)
const askInput = new Map();
const getAsking = (code) => ((state.asking ||= {})[code] ||= getRaw(code, 36)
  .then((d) => window.Asking.prepare([...d.trades, ...d.partial], A.kstToday()))
  .catch((e) => { delete state.asking[code]; throw e; }));
// 넣은 글자 → { price, floor, priceErr, floorErr }. 빈 칸은 null. mid: 단위를 잘못 넣었는지 볼 때 쓰는 어림값
function readAsking(raw, mid) {
  const clean = (s) => String(s ?? '').replace(/[,\s]/g, '');
  const p = clean(raw.price), f = clean(raw.floor).replace(/층$/, '');
  const out = { price: null, floor: null, priceErr: '', floorErr: '' };
  if (f) { if (/^\d{1,2}$/.test(f) && Number(f) > 0) out.floor = Number(f); else out.floorErr = '1~99 숫자로 넣어 주세요.'; }
  if (p) {
    const n = /^\d+$/.test(p) ? Number(p) : NaN;
    if (!(n > 0)) out.priceErr = '숫자로 넣어 주세요. 10억이면 100000이에요.';
    else if (mid && (n < mid * 0.05 || n > mid * 20)) out.priceErr = `만원 단위로 넣어 주세요. 10억이면 100000이에요. 지금은 ${fmtEok(n)} 원이에요.`;
    else out.price = n;
  }
  return out;
}
async function askingCard(code, key, area, id) {
  const box = document.getElementById('askCard');
  if (!box) return;
  const S = window.Asking, title = `<h2>${icon('tag')}부르는 값이 비싼가요?</h2>`;
  const stale = () => isStale(id) || !box.isConnected;
  let ctx;
  try { ctx = await getAsking(code); } catch (_) {
    if (!stale()) box.innerHTML = `<div class="card">${title}<p class="muted" style="margin:0">거래 자료를 불러오지 못했어요. 새로고침하면 다시 받아요.</p></div>`;
    return;
  }
  if (stale()) return;
  const base = S.estimate(ctx, key, area);
  if (base.why) {
    box.innerHTML = `<div class="card">${title}<p class="muted" style="margin:0">${base.why === 'few'
      ? `${fmtArea(area)}는 최근 1년 거래가 ${base.n ? `${base.n}건뿐이에요` : '없어요'}. ${S.RULES.min}건부터 견줄 수 있으니 거래가 더 많은 면적을 골라 보세요.`
      : '이 지역은 최근 거래가 적어 얼마나 맞는지 확인할 수 없었어요. 그래서 비교하지 않아요.'} 직거래는 빼고 세요.</p></div>`;
    return;
  }
  const inputKey = `${code}:${key}:${area}`;
  const saved = askInput.get(inputKey) || { price: '', floor: '' };
  box.innerHTML = `<div class="card ask">${title}
    <form class="ask-form" autocomplete="off" novalidate>
      <label class="pf-field" for="askPrice"><span>매물 가격</span>
        <span class="pf-input"><input type="text" inputmode="numeric" id="askPrice" name="price" value="${esc(saved.price)}" placeholder="예: ${base.mid.toLocaleString()}" aria-describedby="askPriceHint"><em>만원</em></span>
        <small id="askPriceHint"></small></label>
      <label class="pf-field ask-floor" for="askFloor"><span>층 (선택)</span>
        <span class="pf-input"><input type="text" inputmode="numeric" id="askFloor" name="floor" value="${esc(saved.floor)}" placeholder="예: 12" aria-describedby="askFloorHint"><em>층</em></span>
        <small id="askFloorHint"></small></label>
    </form>
    <div class="ask-out"></div>
    <p class="sr-only" role="status"></p>
    <details class="hold-more"><summary>어떻게 견줬나요?</summary><div class="ask-why"></div></details></div>`;
  const form = box.querySelector('form'), status = box.querySelector('[role="status"]');
  const hint = (name, err, text) => {
    const el = form.elements[name], out = box.querySelector(`#${el.id}Hint`);
    out.textContent = err || text; out.className = err ? 'err' : 'muted';
    el.setAttribute('aria-invalid', err ? 'true' : 'false');
  };
  const draw = () => {
    const raw = { price: form.elements.price.value, floor: form.elements.floor.value };
    askInput.set(inputKey, raw);
    const x = readAsking(raw, base.mid), e = S.estimate(ctx, key, area, x.floor), j = x.price && !x.floorErr && S.judge(x.price, e); // 층을 잘못 넣었으면 엉뚱한 층으로 판정하지 않는다
    hint('price', x.priceErr, x.price ? fmtEok(x.price) : '');
    hint('floor', x.floorErr, '');
    const pct = j && Math.abs(j.diff) >= 0.005 ? `어림값보다 ${fmtPct(Math.abs(j.diff), 0)} ${j.diff > 0 ? '높아요' : '낮아요'}` : '어림값과 거의 같아요';
    const head = !j ? `${x.floor ? `${x.floor}층은` : '요즘'} ${fmtEok(e.mid)}쯤이에요`
      : { high: '최근 거래보다 비싼 편이에요', low: '최근 거래보다 싼 편이에요', mid: '최근 거래 범위 안이에요' }[j.id];
    const body = x.floorErr ? '층을 고치면 그 층 값으로 견줘요. 지금은 10~15층으로 어림했어요.' : !j ? '최근 거래를 오늘 값으로 옮겨 어림했어요. 매물 가격을 넣으면 비싼지 견줘요.'
      : `${pct}.${j.id === 'low' ? ' 수리 상태, 세입자, 급매인지 등 싼 이유를 중개사에게 물어보세요.' : j.id === 'high' ? ' 수리 상태나 향처럼 비싼 이유가 있는지 물어보세요.' : x.price > (e.mid + e.hi) / 2 ? ' 범위 안에서는 비싼 쪽이에요.' : x.price < (e.mid + e.lo) / 2 ? ' 범위 안에서는 싼 쪽이에요.' : ''}`;
    // 막대: 어림 범위와 매물 가격이 모두 들어오게 양쪽에 여유를 둔다
    const lo = Math.min(e.lo, x.price || e.lo), hi = Math.max(e.hi, x.price || e.hi), pad = (hi - lo) * 0.12 || 1;
    const at = (v) => `${(((v - lo + pad) / (hi - lo + pad * 2)) * 100).toFixed(2)}%`;
    box.querySelector('.ask-out').innerHTML = `<div class="ask-result ${j ? { high: 'tone-up', low: 'tone-down', mid: 'tone-flat' }[j.id] : ''}"><p class="ask-head">${head}</p><p class="ask-body">${body}</p>${e.age >= 120 ? `<p class="ask-body">마지막 거래가 ${Math.floor(e.age / 30)}개월 전이라 더 빗나갈 수 있어요.</p>` : ''}</div>
      <div class="ask-bar" aria-hidden="true"><span class="ask-range" style="left:${at(e.lo)};right:calc(100% - ${at(e.hi)})"></span><span class="ask-mid" style="left:${at(e.mid)}"></span>${j ? `<span class="ask-mark" style="left:${at(x.price)}"></span>` : ''}</div>
      <dl class="ask-key"><div><dt><i class="ask-range"></i>어림 범위</dt><dd class="num">${fmtEok(e.lo)} ~ ${fmtEok(e.hi)}</dd></div><div><dt><i class="ask-mid"></i>어림값</dt><dd class="num">${fmtEok(e.mid)}</dd></div>${j ? `<div><dt><i class="ask-mark"></i>매물</dt><dd class="num">${fmtEok(x.price)}</dd></div>` : ''}</dl>`;
    box.querySelector('.ask-why').innerHTML = `<div class="table-wrap"><table><thead><tr><th class="l">계약일</th><th>층</th><th>거래가</th><th>오늘${x.floor ? ` ${x.floor}층` : ''} 값으로</th></tr></thead><tbody>${e.used.map((r) => `<tr><td class="l">${r.date.slice(2).replace(/-/g, '.')}</td><td>${r.floor}</td><td>${fmtEok(r.price)}</td><td>${fmtEok(r.now)}</td></tr>`).join('')}</tbody></table></div>
      <ul class="pf-notes muted">
        <li>최근 ${e.months}개월 거래 ${e.n}건 가운데 마지막 ${e.used.length}건을 썼어요. 계약한 뒤 지역 가격이 움직인 만큼과 층 차이를 더하거나 뺐어요.${x.floor ? '' : ' 층을 넣지 않으면 10~15층으로 봐요.'}</li>
        <li>같은 방법으로 이 지역의 지난 거래 ${e.test.n.toLocaleString()}건을 맞혀 보니 열에 여덟이 이 범위 안이었어요.</li>
        <li>향, 동 위치, 수리 상태는 자료에 없어 넣지 못했어요. 시장이 갑자기 꺾이거나 뛸 때는 많이 빗나갈 수 있어요.</li>
        <li>넣은 가격과 층은 저장하거나 보내지 않아요.</li></ul>`;
    return j ? `${head}. ${pct}.` : `${head}.`;
  };
  let timer;
  form.addEventListener('input', () => { const t = draw(); clearTimeout(timer); timer = setTimeout(() => { status.textContent = t; }, 700); }); // 글자마다 읽지 않게 멈춘 뒤에 알린다
  form.addEventListener('submit', (ev) => { ev.preventDefault(); form.querySelector('[aria-invalid="true"]')?.focus(); });
  draw();
}

// ---------- 지역 상세: 한국부동산원 주간지수·매입자 거주지 ----------
// 전세 보기: 주간 전세지수만 보이고, 매매 기준인 외지인 매입 비중은 뺀다
function rebCards(code, region) {
  const r = state.reb?.regions?.[code];
  if (!r) return '';
  const w = r.ind?.weekly, b = r.ind?.buyers, J = isJ();
  const gg = region.group === '경기';
  return `<div class="grid2">
      ${r.weekly?.dates.length ? `<div class="card">
        <h2>${icon('activity')}주간 아파트 ${J ? '전세' : '가격'}지수 (한국부동산원) ${tip('한국부동산원이 매주 표본 아파트 시세를 조사한 지수예요 (2026.07.06 = 100). 실거래가 아니라 조사 가격이라 위 실거래 평당가와 다를 수 있지만, 신고를 기다리지 않아 최근 흐름을 더 빨리 보여줘요.')}</h2>
        <p class="muted" style="margin:-8px 0 8px;font-size:var(--fs-sm)">${fmtDate(w?.date)} 주 · ${J
          ? `전세 1주 ${delta(w?.jeonseChg1w, 2)} · 4주 ${delta(w?.jeonseChg4w, 2)} · 12주 ${delta(w?.jeonseChg12w, 2)}`
          : `매매 1주 ${delta(w?.chg1w, 2)} · 4주 ${delta(w?.chg4w, 2)} · 12주 ${delta(w?.chg12w, 2)} · 전세 4주 ${delta(w?.jeonseChg4w, 2)}`}</p>
        ${J ? '' : legend([['매매', css('--series-1')], ['전세', css('--series-2')]])}
        <div class="chart-box short"><canvas id="rebWeekly"></canvas></div>
      </div>` : '<div></div>'}
      ${r.buyers?.yms.length && !J ? `<div class="card">
        <h2>${icon('users')}외지인 매입 비중 ${tip(`이 지역 아파트를 산 사람 중 다른 시·구에 사는 사람의 비중이에요 (한국부동산원 매입자 거주지별 거래, 3개월 이동 합계). 장기 평균보다 높아지면 외부 수요(투자·갈아타기)가 몰리고 있다는 뜻이에요.${gg ? ' 서울 거주자 비중도 함께 보여줘요.' : ''}`)}</h2>
        <p class="muted" style="margin:-8px 0 8px;font-size:var(--fs-sm)">${fmtYm(b?.ym)}까지 3개월 ${fmtPct(b?.outsideShare, 0)}${b?.outsideLong != null ? ` · 장기 평균 ${fmtPct(b.outsideLong, 0)}` : ''}${gg && b?.seoulShare != null ? ` · 서울 거주자 ${fmtPct(b.seoulShare, 0)}` : ''}</p>
        ${legend([['외지인', css('--series-4')], ...(gg ? [['서울 거주자', css('--series-1')]] : [])])}
        <div class="chart-box short"><canvas id="rebBuyers"></canvas></div>
      </div>` : '<div></div>'}
    </div>`;
}
function rebCharts(code, region, lineDs, lineOpts) {
  const r = state.reb?.regions?.[code];
  const wEl = document.getElementById('rebWeekly'), bEl = document.getElementById('rebBuyers');
  if (wEl) {
    makeChart(wEl, {
      type: 'line',
      data: { labels: r.weekly.dates.map(fmtDate), datasets: [...(isJ() ? [] : [lineDs('매매', r.weekly.sale, css('--series-1'))]), lineDs('전세', r.weekly.jeonse, css('--series-2'))] },
      options: { ...lineOpts, scales: { ...lineOpts.scales, y: { ticks: { callback: (v) => Number(v).toFixed(0) } } },
        plugins: { tooltip: { callbacks: { label: (c) => ` ${c.dataset.label} ${c.raw == null ? '–' : c.raw.toFixed(2)}` } } } },
    });
  }
  if (bEl) {
    const b = r.buyers;
    // 3개월 이동 합계 비중 (월별 건수가 적은 지역의 출렁임을 줄인다)
    const roll = (key) => b.yms.map((_, i) => {
      if (i < 2) return null;
      const t = b.total.slice(i - 2, i + 1).reduce((a, x) => a + (x || 0), 0);
      const v = key === 'outside' ? t - b.local.slice(i - 2, i + 1).reduce((a, x) => a + (x || 0), 0) : b[key].slice(i - 2, i + 1).reduce((a, x) => a + (x || 0), 0);
      return t ? v / t : null;
    });
    const n = Math.min(b.yms.length, 36);
    const ds = [lineDs('외지인', roll('outside').slice(-n), css('--series-4'))];
    if (region.group === '경기') ds.push(lineDs('서울 거주자', roll('seoul').slice(-n), css('--series-1')));
    makeChart(bEl, { type: 'line', data: { labels: b.yms.slice(-n).map(fmtYm), datasets: ds }, options: lineOpts });
  }
}

// ---------- 단지 상세 ----------
// 단지 차트의 예산선 (로드맵 18번): '단지 찾기'에 직접 넣은 예산, 없으면 내 조건으로 구한 최대 매수 가능가.
// near: 거래 가격과 너무 멀면(최저의 70% 아래, 최고의 130% 위) 선을 그리지 않는다. 넣으면 거래 점이 한쪽에 눌린다
function aptBudget(code, area, trades, macro) {
  const { s, canCalc, myMax } = budgetContext(macro);
  const typed = findStore.get().budget, price = typed ?? myMax(code, Number(area) > 85);
  if (!trades.length) return null;
  // 값이 없을 때는 왜 없는지에 맞는 안내를 한다 (다 넣었는데 '넣으면 보여 줘요'라고 하지 않게)
  if (!price) return { why: s.empty || (s.supported && s.funds == null) ? 'empty' : canCalc ? 'low' : 'scope' };
  const ps = trades.map((t) => t.price);
  return { price, typed: !!typed, name: typed ? '내 예산' : '내 가능가', noIncome: !typed && canCalc && s.income == null, near: price >= Math.min(...ps) * 0.7 && price <= Math.max(...ps) * 1.3 };
}
const BUDGET_WHY = {
  empty: '<a href="#/me">내 조건</a>에 자금과 소득을 넣으면 살 수 있는 가격을 차트에 선으로 보여 줘요. <a href="#/find/sale">단지 찾기</a>에 예산을 직접 넣어도 돼요.',
  low: '<a href="#/me">내 조건</a>의 자금으로는 살 수 있는 가격이 나오지 않아 예산선을 그리지 않았어요.',
  scope: '예산선은 집이 없는 사람이 직접 살 집을 살 때만 계산해요. <a href="#/me">내 조건</a>의 주택 수와 실거주를 확인하거나, <a href="#/find/sale">단지 찾기</a>에 예산을 직접 넣어 주세요.',
};
const budgetText = (b) => (!b ? '' : `<p class="muted tv-note${b.why ? '' : ' budget-text'}"${b.why || state.ap.budget ? '' : ' hidden'}>${b.why ? BUDGET_WHY[b.why] : `${b.typed ? `${b.name} ${fmtEok(b.price)}은 <a href="#/find/sale">단지 찾기</a>에 직접 넣은 값이에요.` : `${b.name} ${fmtEok(b.price)}은 <a href="#/me">내 조건</a>으로 계산한 최대 매수 가능가예요 (단지 찾기처럼 1천만 원 단위로 내림).${b.noIncome ? ' 소득이 비어 있어 소득 기준(DSR)을 빼고 계산했어요.' : ''} 참고값이에요.`}${b.near ? '' : ' 이 단지 거래 가격과 차이가 커서 차트에는 선을 그리지 않았어요.'}`}</p>`);
const halfChip = (color) => `<button data-s="band" class="${state.ap.band ? 'on' : ''}" title="눌러서 켜고 끄기"><i class="band" style="background:${css(color)}"></i>최근 거래의 가운데 50%</button>`;
const halfText = (h, L) => `지난달까지 ${h.months}개월 동안 ${L} ${h.n}건의 가운데 50%는 <b>${h.lo === h.hi ? fmtEok(h.lo) : `${fmtEok(h.lo)} ~ ${fmtEok(h.hi)}`}</b>예요${L === '매매' ? ' (직거래 제외, 1~3층 포함)' : ' (신규·갱신과 1~3층 모두 포함)'}.`;
const AREA_ROWS = 6; // 거래가 많은 순으로 먼저 보일 면적 수. 고른 면적과 관심 평형은 늘 보인다
async function viewApt(code, key, id) {
  const region = requireRegion(code);
  const opts = monthOpts(APT_MONTHS);
  const monthView = `apt.${code}.${key}`;
  // 관심단지에 기억한 조회 기간이 이 탭의 선택보다 먼저다. 다른 기기에서 바꾼 기간도 반영되고, 이 화면에서 고르면 함께 바뀐다(setMonths)
  const savedMonths = watch.get(code, key)?.months;
  const months = opts.some(([m]) => m === savedMonths) ? savedMonths : getMonths(monthView, opts, 36);
  showLoading(`<div class="crumb"><a href="#/r/${code}">${esc(region.name)}</a> ›</div>${skeleton('불러오는 중… (처음 보는 기간은 30초 정도 걸릴 수 있어요)')}`);
  const J = isJ();
  const [d, macro] = await Promise.all([getApt(code, key, months, J), J ? null : getMacro(), getPolicies()]);
  if (isStale(id)) return;
  const pols = policyFor(code);
  destroyCharts();
  const { apt } = d;
  key = apt.key;
  const areaKey = `${code}:${key}`; // 다른 구에 같은 동·단지명이 있을 수 있어 지역 코드까지 포함
  // 평형별 전세 건수. 전세 보기는 전세가 많은 평형부터 보이고, 이번 달 매매만 있는 평형은 뺀다 (이번 달 전세가 있으면 둔다).
  // 매매 보기는 이번 달 전세만 있는 평형(jeonseOnly)을 뺀다
  const jCount = new Map();
  const jOff = new Map(); // 시세에서 뺀 전세만 세어, 그런 계약만 있는 평형의 단추에 적는다
  d.rents.filter((t) => !inMarket(t)).forEach((t) => jOff.set(A.areaKey(t.area), (jOff.get(A.areaKey(t.area)) || 0) + 1));
  d.rents.filter(inMarket).forEach((t) => jCount.set(A.areaKey(t.area), (jCount.get(A.areaKey(t.area)) || 0) + 1));
  const jCur = new Map(); // 평형별 이번 달(신고 진행 중) 전세 건수. 순서는 지난달까지의 건수가 먼저이고, 같으면 이번 달 건수로
  d.partialRents.filter(A.isJeonse).forEach((t) => jCur.set(A.areaKey(t.area), (jCur.get(A.areaKey(t.area)) || 0) + 1));
  const areas = J
    ? d.areas.filter((a) => !a.partialOnly || jCur.get(a.area)).sort((a, b) => (jCount.get(b.area) || 0) - (jCount.get(a.area) || 0) || (jCur.get(b.area) || 0) - (jCur.get(a.area) || 0))
    : d.areas.filter((a) => !a.jeonseOnly);
  // 이번 방문에서 고른 평형 → 저장한 관심 평형 → 주력 평형(전세 보기는 전세가 가장 많은 평형) 순
  const has = (a) => areas.some((x) => x.area === a);
  let areaSel = [state.aptArea?.[areaKey], watch.get(code, key)?.area].find(has) || areas[0].area;

  // 네이버는 통합검색의 부동산 박스(매물 수·호가)가 가장 확실하고, 호갱노노는 단지명 검색을 URL로 받는다.
  // KB·국토부는 검색어를 URL로 넘길 수 없어 클릭할 때 단지명을 복사해 붙여넣게 한다
  const regionName = region.name.replace(/ \(.+\)/, '');
  const naverQ = encodeURIComponent(`${regionName} ${apt.name} 아파트`);
  const hogangQ = encodeURIComponent(apt.name);
  const areaHelp = `조회 기간에 매매 또는 전세 거래가 있는 전용면적이에요. 거래가 없던 면적은 고를 수 없고, 조회 기간을 늘리면 더 오래전에 거래된 면적도 보여요. 원본 면적을 소수 둘째 자리까지 구분해요.${!J && d.areas.some((a) => a.partialCount) ? ' 매매 건수는 지난달까지이고, 이번 달(신고 진행 중) 거래는 따로 세요.' : ''}${J && jCur.size ? ' 전세 건수는 지난달까지이고, 이번 달(신고 진행 중) 전세는 따로 셉니다.' : ''}`;
  app.innerHTML = `
    <div class="crumb"><a href="#/g/${esc(region.group)}">${esc(region.group)}</a> › <a href="#/r/${code}">${esc(region.name)}</a> ›</div>
    <div class="row">
      <h1>${esc(apt.name)}</h1>
      <button class="star ${watch.has(code, key) ? 'on' : ''}" id="star" title="관심단지에 저장 (지금 고른 평형을 관심 평형으로, 이 브라우저에 저장)" aria-label="관심단지에 저장" aria-pressed="${watch.has(code, key)}">${icon('star')}</button>
      ${cmpButton(code, key, areaSel)}
      <span class="muted">${esc(apt.dong)} ${esc(apt.jibun)} · ${apt.built || '–'}년 준공</span>
      <span class="spacer"></span>${monthsSeg(months, opts)}
    </div>
    <p class="links">현재 매물·호가 확인 →
      <a href="https://search.naver.com/search.naver?query=${naverQ}" target="_blank" rel="noopener">네이버부동산</a>
      <a href="https://hogangnono.com/search?q=${hogangQ}" target="_blank" rel="noopener">호갱노노</a>
      <a href="https://kbland.kr/" target="_blank" rel="noopener" class="copy-name" title="단지명이 복사돼요. 검색창에 붙여넣으세요">KB부동산</a>
      <a href="https://rt.molit.go.kr/" target="_blank" rel="noopener" class="copy-name" title="단지명이 복사돼요. 검색창에 붙여넣으세요">국토부 실거래가</a>
      <span class="muted" id="copied" style="font-size:var(--fs-sm)"></span>
    </p>
    <div class="row" style="margin-bottom:16px"><span class="muted">전용면적 ${tip(areaHelp)}</span><div class="seg" id="areas">${areas.map((a, i) => `<button data-a="${a.area}" class="${a.area === areaSel ? 'on' : ''}${areas.length > AREA_ROWS + 1 && i >= AREA_ROWS ? ' extra' : ''}">${fmtArea(a.area, true)} <span class="muted">(${J ? `${!jCount.get(a.area) && jOff.get(a.area) ? `시세에서 뺀 전세 ${jOff.get(a.area)}건` : `전세 ${jCount.get(a.area) || 0}건`}${jCur.get(a.area) ? ` · 이번 달 ${jCur.get(a.area)}건` : ''}` : a.partialOnly ? `이번 달 ${a.partialCount}건 · 신고 진행 중` : `매매 ${a.count}건${a.partialCount ? ` · 이번 달 ${a.partialCount}건` : ''}`})</span></button>`).join('')}${areas.length > AREA_ROWS + 1 ? `<button type="button" id="areaMore"></button>` : ''}</div>${isPy() ? ` ${tip(AREA_NOTE)}` : ''}</div>
    <p class="watch-note" id="watchNote"></p>
    ${A.apartmentNames(code, apt.dong, apt.name, apt.jibun).length > 1 ? `<p class="muted">원본 명칭: ${esc(A.apartmentNames(code, apt.dong, apt.name, apt.jibun).filter((n) => n !== apt.name).join(', '))}</p>` : ''}
    <div id="areaView"></div><div id="holdingCard"></div><div id="feeCard"></div><div id="nearbyCard"></div><div id="syncHeld"></div>${memoCard(code, key, '임장 메모', true)}`;
  renderHeld();
  Promise.all([getDevelopments(), getStations(), getCoords(code), getRenewal()]).then(([dev, st, co, rn]) => { if (!isStale(id)) nearbyCard(code, key, apt, dev, st, co, rn); });
  bindMonths(monthView, (m) => watch.setMonths(code, key, m));
  app.querySelectorAll('.copy-name').forEach((a) => a.addEventListener('click', () => {
    navigator.clipboard?.writeText(apt.name).then(() => {
      document.getElementById('copied').textContent = `'${apt.name}' 복사됨 — 검색창에 붙여넣으세요`;
    }, () => {});
  }));
  watch.markChecked(code, key, state.meta.buildNo); // 단지 화면을 열면 새로 확인된 거래 표시를 지운다
  // 관심 평형 안내: 저장 전에는 ★가 지금 고른 평형으로 저장된다고, 저장 뒤에는 관심 평형과 요약 화면 링크를 보여 준다
  const note = document.getElementById('watchNote');
  const renderWatch = () => {
    const w = watch.get(code, key);
    const starEl = document.getElementById('star');
    starEl.classList.toggle('on', !!w);
    starEl.setAttribute('aria-pressed', !!w);
    app.querySelector('.cmp-add').dataset.area = areaSel;
    document.querySelectorAll('#areas [data-a]').forEach((x) => x.classList.toggle('saved', !!w && x.dataset.a === w.area));
    // 고른 면적과 관심 평형은 늘 보이므로, 단추에는 실제로 숨은 수를 적는다
    const moreAreas = document.getElementById('areaMore');
    if (moreAreas) { const n = document.querySelectorAll('#areas .extra:not(.on):not(.saved)').length; moreAreas.hidden = !n; moreAreas.textContent = `다른 면적 ${n}개`; }
    const sel = `<b>${fmtArea(areaSel)}</b>`;
    const toWatch = '<a href="#/watch">관심단지에서 요약 보기 →</a>';
    note.innerHTML = !w
      ? `별표를 누르면 ${sel}를 관심 평형으로 이 브라우저에 저장해요.`
      : w.area === areaSel
        ? `<span class="star on" aria-hidden="true">${icon('star')}</span> 관심 평형 ${sel}로 저장했어요. ${toWatch}`
        : `<span class="star on" aria-hidden="true">${icon('star')}</span> ${w.area ? `관심 평형은 <b>${fmtArea(w.area)}</b>예요` : '관심 평형을 고르지 않아 주력 평형으로 요약해요'}. <button type="button" class="btn" id="setArea">${fmtArea(areaSel)}${isPy() ? '을' : '를'} 관심 평형으로</button> ${toWatch}`;
    document.getElementById('setArea')?.addEventListener('click', () => { watch.setArea(code, key, areaSel); renderWatch(); });
  };
  document.getElementById('areaMore')?.addEventListener('click', (e) => { document.getElementById('areas').classList.add('all'); e.currentTarget.remove(); });
  document.getElementById('star').addEventListener('click', () => {
    watch.toggle({ code, key, name: apt.name, jibun: apt.jibun, region: region.name, area: areaSel, months });
    renderWatch();
  });
  document.querySelectorAll('#areas [data-a]').forEach((b) => b.addEventListener('click', () => {
    areaSel = b.dataset.a;
    state.aptArea = { ...(state.aptArea || {}), [areaKey]: areaSel };
    document.querySelectorAll('#areas [data-a]').forEach((x) => x.classList.toggle('on', x === b));
    renderWatch();
    renderArea();
  }));
  renderWatch();

  // 공시가격은 화면을 그린 뒤에 받는다. 그사이 면적을 바꿨으면 바꾼 면적으로 그린다
  function renderHolding() {
    getOfficial(code).then((of) => {
      if (isStale(id)) return;
      const ts = d.trades.filter((t) => !t.bulk && A.areaKey(t.area) === areaSel);
      holdingCard(of, apt, areaSel, ts.length ? median(ts.slice(-3).map((t) => t.price)) : null);
    });
  }
  const feeNames = [...new Set([apt.name, ...A.apartmentNames(code, apt.dong, apt.name, apt.jibun)])];
  const renderFees = () => getFees(code).then((x) => { if (!isStale(id)) feeCard(x, apt, feeNames, areaSel); });
  function renderArea() {
    destroyCharts();
    const sel = d.areas.find((a) => a.area === areaSel);
    renderFees();
    if (J) { renderJeonseArea(sel); return; }
    renderHolding();
    // 이번 달에만 거래가 있는 평형: 시세·차트 없이 신고 진행 중인 거래와 전세만 보여 준다
    if (sel.partialOnly) {
      const cur = d.partial.filter((t) => A.areaKey(t.area) === areaSel);
      const jeonse = d.rents.filter((t) => A.areaKey(t.area) === areaSel && t.monthly === 0);
      document.getElementById('areaView').innerHTML = `
        <p class="card muted">이 평형은 이번 달(신고 진행 중) 매매만 있어요. ${PARTIAL_HELP}</p>
        <div class="grid2">
          <div class="card table-wrap"><h2>${icon('clipboard-list')}최근 매매</h2><table><thead><tr><th class="l">계약일</th><th>층</th><th>거래가</th><th>평당가</th><th class="l">유형</th></tr></thead><tbody>
            ${cur.slice().reverse().map((t) => `<tr${t.bulk ? ' class="muted"' : ''}><td class="l">${t.date.slice(2).replace(/-/g, '.')}</td><td>${t.floor}</td><td>${fmtEok(t.price)}</td><td>${fmtMan(t.price / (t.area / PYEONG))}</td><td class="l muted">${partialTag} ${esc(t.kind)}${t.bulk ? ` · <span class="tag" title="같은 날 직거래 ${BULK_HINT}">일괄</span>` : ''}</td></tr>`).join('')}
          </tbody></table></div>
          <div class="card table-wrap"><h2>${icon('key-round')}최근 전세</h2><table><thead><tr><th class="l">계약일</th><th>층</th><th>보증금</th>${LEASE_TH}<th class="l">원본 명칭</th></tr></thead><tbody>
            ${jeonse.slice(-25).reverse().map((t) => `<tr${offRow(t)}><td class="l">${t.date.slice(2).replace(/-/g, '.')}</td><td>${t.floor}</td><td>${fmtEok(t.deposit)}</td>${leaseCell(t)}<td class="l muted">${esc(t.sourceApt || t.apt)}</td></tr>`).join('') || '<tr><td class="l muted" colspan="5">전세 거래 없음</td></tr>'}
          </tbody></table></div>
        </div>`;
      return;
    }
    const ind = sel.indicators;
    const all = d.trades.filter((t) => A.areaKey(t.area) === areaSel);
    const trades = all.filter((t) => !t.bulk);
    const jAll = d.rents.filter((t) => A.areaKey(t.area) === areaSel), jeonse = jAll.filter(inMarket); // jAll: 목록용, jeonse: 시세용
    const recent = median(trades.slice(-3).map((t) => t.price));
    const max = trades.length ? trades.reduce((a, b) => (b.price > a.price ? b : a)) : null;
    const last = trades[trades.length - 1];
    const jRecent = median(jeonse.slice(-5).map((t) => t.deposit));
    // '내 조건으로 계산'에 넘길 전세 시세. 3건이 안 되면 넘기지 않고 직접 넣게 한다
    const jCalc = jeonse.length >= 3 ? `/${Math.round(jRecent)}/${Math.min(5, jeonse.length)}/${jeonse[jeonse.length - 1].date}` : '/0/0/-';
    const cur = d.partial.filter((t) => A.areaKey(t.area) === areaSel); // 이번 달(신고 진행 중): 목록에만
    const half = A.middleHalf(trades, sel.series.map((r) => r.ym));
    const budget = aptBudget(code, areaSel, trades, macro);
    const srcName = jAll.slice(-25).some((t) => (t.sourceApt || t.apt) !== apt.name); // 원본 명칭은 화면의 이름과 다를 때만

    document.getElementById('areaView').innerHTML = `
      <div class="kpis">
        <div class="kpi"><div class="label">최근 시세 (최근 3건 중위)</div><div class="value num">${fmtEok(recent)}</div><div class="hint">마지막 ${last ? `${last.date.slice(2).replace(/-/g, '.')} · ${last.floor}층 ${fmtEok(last.price)}` : '해당 기간 매매 거래 없음'}${recent ? ` · <a href="#/me/${code}/${Math.round(recent)}/${areaSel}${jCalc}/${encodeURIComponent([apt.dong, apt.jibun || '', apt.name].join('|'))}">내 조건으로 계산</a>` : ''}</div></div>
        <div class="kpi"><div class="label">기간 내 최고가</div><div class="value num">${fmtEok(max?.price)}</div><div class="hint">${max ? `${max.date.slice(2).replace(/-/g, '.')} · ${max.floor}층` : '해당 기간 매매 거래 없음'}</div></div>
        <div class="kpi${tone(recent && max ? recent / max.price - 1 : null)}"><div class="label">최고가 대비</div><div class="value num">${delta(recent && max ? recent / max.price - 1 : null)}</div><div class="hint">6개월 이동평균 3개월 변화 ${delta(ind.chg3m)}</div></div>
        <div class="kpi"><div class="label">전세 시세</div><div class="value num">${fmtEok(jRecent)}</div><div class="hint">전세가율 ${fmtPct(ind.jeonseRatio, 0)} · 갭 ${jRecent && recent ? fmtEok(recent - jRecent) : '–'}${jeonse.length ? `<br>최근 ${Math.min(5, jeonse.length)}건: ${leaseMix(jeonse.slice(-5))}` : jAll.length ? '<br>공공임대로 보이거나 한꺼번에 맺은 계약뿐이에요' : ''}${jeonse.length >= 3 ? `<br><a href="#/me/jeonse/${Math.round(jRecent)}/${areaSel}/${Math.min(5, jeonse.length)}/${jeonse[jeonse.length - 1].date}">전세로 계산</a>` : ''}</div></div>
        ${ind.phase ? `<div class="kpi"><div class="label">단지 국면</div><div class="value" style="font-size:var(--fs-body);margin-top:6px">${phaseChip(ind.phase)}</div><div class="hint">거래가 적은 단지는 지역 국면도 함께 보세요</div></div>` : ''}
      </div>
      <div id="askCard"><div class="card ask-wait"><h2>${icon('tag')}부르는 값이 비싼가요?</h2><p class="muted">최근 거래와 견주는 중…</p></div></div>
      <div class="card">
        <div class="tv-head">
          <div class="tv-label">${fmtArea(areaSel)} 매매가 <span class="muted">6개월 이동평균</span> ${tip('점 하나가 실거래 1건이고, 빨간 테두리는 신고가(같은 평형 이전 최고가를 넘은 거래)예요. 점을 누르면 그 거래의 상세 정보가 나오고, 카드에서 기준으로 잡으면 다른 거래·시점의 등락률을 보여줘요. 월봉은 그 달 첫 거래→마지막 거래가 몸통, 최저~최고가 꼬리예요 (전세 월봉은 오른 달은 채움, 내린 달은 속 빈 막대). 아래 칸은 월별 매매 건수. 1~3층을 끄면 점·월봉·건수에서만 빠지고 이동평균은 그대로예요.')}</div>
          <div class="tv-value num" id="apValue"></div>
          <div class="tv-sub num" id="apSub"></div>
        </div>
        <div class="row tv-ctrl">
          ${rangeSeg('apRange', sel.series.length)}
          <div class="seg" id="apMode">${[['dots', '실거래'], ['candle', '월봉']].map(([m, l]) => `<button data-m="${m}" class="${state.ap.mode === m ? 'on' : ''}">${l}</button>`).join('')}</div>
          <span class="spacer"></span>
          <div class="chips" id="apToggle">
            <span class="chip-static"><i id="apSwatch"></i>매매 6개월 이동평균</span>
            <span class="chip-static"><i class="dot" style="background:${css('--series-1')}"></i><span id="apKind">${state.ap.mode === 'dots' ? '매매 실거래' : '매매 월봉'}</span></span>
            <button data-s="jeonse" class="${state.ap.jeonse ? 'on' : ''}" title="눌러서 켜고 끄기"><i class="dot" style="background:${css('--series-2')}"></i><span id="apJKind">${state.ap.mode === 'dots' ? '전세 실거래·이동평균' : '전세 월봉·이동평균'}</span></button>
            <button data-s="low" class="${state.ap.low ? 'on' : ''}" title="저층(1~3층·지하)은 시세보다 낮게 거래되는 경우가 많아요. 눌러서 켜고 끄기">1~3층 포함</button>
            ${half ? halfChip('--series-1') : ''}
            ${budget?.price ? `<button data-s="budget" class="${state.ap.budget ? 'on' : ''}" title="눌러서 켜고 끄기 (아래 금액도 함께 숨겨요)"><i class="dash"></i>${budget.name}</button>` : ''}
            ${pols.length ? policyChip(state.ap.policy) : ''}
          </div>
        </div>
        <div class="tv-stage"><div class="tv-box" id="ap"></div><div class="tv-pop" id="apPop" hidden></div></div>
        ${half ? `<p class="tv-note">${halfText(half, '매매')}${budget?.price ? `<span class="budget-text"${state.ap.budget ? '' : ' hidden'}> 이 가운데 ${budget.name} ${fmtEok(budget.price)} 이하로 체결된 거래는 <b>${half.prices.filter((p) => p <= budget.price).length}건</b>이에요.</span>` : ''} <span class="muted">지난 거래이고 지금 나온 매물이 아니에요.</span></p>` : ''}
        ${budgetText(budget)}
        ${fold(`점이나 월봉을 누르면 상세 정보가 나와요.${cur.length ? ` 이번 달 거래 ${cur.length}건은 넣지 않았어요.` : ''}`, `<span class="up">빨간 테두리</span>는 신고가예요.${cur.length ? ' 이번 달 거래는 신고가 끝나지 않아 차트와 시세에서 빼고, 아래 최근 매매에만 표시해요.' : ''}${pols.length ? policyNote(code) : ''}`)}
      </div>
      <div class="grid2">
        <div class="card table-wrap clip"><h2>${icon('clipboard-list')}최근 매매</h2>${cur.length ? fold('이번 달 거래는 아직 시세에 넣지 않아요.', PARTIAL_HELP) : ''}<table><thead><tr><th class="l">계약일</th><th>층</th><th>거래가</th><th>평당가</th><th class="l">유형</th></tr></thead><tbody>
          ${[...all.slice(-25), ...cur].reverse().map((t) => `<tr${t.bulk ? ' class="muted"' : ''}><td class="l">${t.date.slice(2).replace(/-/g, '.')}</td><td>${t.floor}</td><td>${fmtEok(t.price)}</td><td>${fmtMan(t.price / (t.area / PYEONG))}</td><td class="l muted">${t.partial ? `${partialTag} ` : ''}${esc(t.kind)}${t.sourceApt && t.sourceApt !== apt.name ? ` · ${esc(t.sourceApt)}` : ''}${t.bulk ? ` · <span class="tag" title="같은 날 직거래 ${BULK_HINT}">일괄</span>` : ''}</td></tr>`).join('')}
        </tbody></table>${moreRows(Math.min(all.length, 25) + cur.length)}</div>
        <div class="card table-wrap clip"><h2>${icon('key-round')}최근 전세</h2>${offNote(jAll)}<table><thead><tr><th class="l">계약일</th><th>층</th><th>보증금</th>${LEASE_TH}${srcName ? '<th class="l">원본 명칭</th>' : ''}</tr></thead><tbody>
          ${jAll.slice(-25).reverse().map((t) => `<tr${offRow(t)}><td class="l">${t.date.slice(2).replace(/-/g, '.')}</td><td>${t.floor}</td><td>${fmtEok(t.deposit)}</td>${leaseCell(t)}${srcName ? `<td class="l muted">${esc(t.sourceApt || t.apt)}</td>` : ''}</tr>`).join('') || '<tr><td class="l muted" colspan="5">전세 거래 없음</td></tr>'}
        </tbody></table>${moreRows(Math.min(jAll.length, 25))}</div>
      </div>`;
    askingCard(code, key, areaSel, id);

    aptChart(sel, trades, jeonse, '매매', pols, { half, budget });
  }
  // 전세 보기: 이 평형의 전세 시세·차트·최근 전세만. 매매는 전세가율·갭 계산에만 쓴다
  function renderJeonseArea(sel) {
    const el = document.getElementById('areaView');
    const jAll = d.rents.filter((t) => A.areaKey(t.area) === areaSel), jeonse = jAll.filter(inMarket); // jAll: 목록용, jeonse: 시세용
    const cur = d.partialRents.filter((t) => A.areaKey(t.area) === areaSel); // 이번 달(신고 진행 중): 목록과 신규·갱신 비교에만
    const inArea = (t) => inMarket(t) && A.areaKey(t.area) === areaSel;
    const lease = A.leaseSummary(
      [...d.rents, ...d.partialRents].filter(inArea),
      [...d.trades, ...d.partial].filter((t) => inArea(t) && t.kind !== '직거래'));
    if (!jeonse.length) {
      const rows = [...jAll.slice(-40), ...cur];
      el.innerHTML = rows.length
        ? `${jAll.length ? `<div class="card"><h2>${icon('info')}시세를 계산하지 않았어요</h2><p>이 평형의 전세는 ${offCount(jAll)}뿐이에요. ${jAll.some((t) => t.pub) ? '공공임대는 입주 자격을 따지고 보증금을 시세와 다르게 정해서, 새로 구하는 전세와 견주기 어려워요.' : '한꺼번에 맺은 계약은 보증금을 시세와 다르게 정했을 수 있어요.'}</p>${jAll.some((t) => t.pub) ? `<details class="find-notes muted"><summary>어떻게 골랐나요?</summary><p>${PUB_RULE}</p></details>` : ''}<p class="muted">${areas.some((a) => jCount.get(a.area)) ? '다른 평형은 시세를 볼 수 있어요. ' : ''}지금까지 맺은 계약은 아래에 있어요.</p></div>` : `<p class="card muted">이 평형은 이번 달(신고 진행 중) 전세 ${cur.length}건만 있어요. ${PARTIAL_HELP}</p>`}
          ${leaseCard(lease, areaSel)}
          <div class="card table-wrap clip"><h2>${icon('key-round')}최근 전세</h2><table><thead><tr><th class="l">계약일</th><th>층</th><th>보증금</th>${LEASE_TH}<th>평당 전세가</th><th class="l">원본 명칭</th></tr></thead><tbody>
            ${rows.reverse().map((t) => `<tr${offRow(t)}><td class="l">${t.date.slice(2).replace(/-/g, '.')}</td><td>${t.floor}</td><td>${fmtEok(t.deposit)}</td>${leaseCell(t)}<td>${fmtMan(t.deposit / (t.area / PYEONG))}</td><td class="l muted">${t.partial ? `${partialTag} ` : ''}${esc(t.sourceApt || t.apt)}</td></tr>`).join('')}
          </tbody></table>${moreRows(rows.length)}</div>`
        : `<p class="card muted">이 평형은 조회 기간에 전세 거래가 없어요. 다른 평형을 고르거나 조회 기간을 늘려 보세요. 위에서 매매로 바꾸면 매매 거래를 볼 수 있어요.</p>`;
      return;
    }
    const ind = sel.indicators, jind = A.jeonseIndicators(sel.series);
    const sales = d.trades.filter((t) => !t.bulk && A.areaKey(t.area) === areaSel);
    const recent = median(jeonse.slice(-3).map((t) => t.deposit));
    const sRecent = median(sales.slice(-3).map((t) => t.price));
    const max = jeonse.reduce((a, b) => (b.deposit > a.deposit ? b : a));
    const last = jeonse[jeonse.length - 1];
    const dd = (date) => date.slice(2).replace(/-/g, '.');
    const half = A.middleHalf(jeonse.map((t) => ({ ...t, price: t.deposit })), sel.series.map((r) => r.ym));
    el.innerHTML = `
      <p class="muted">${SALE_ONLY_NOTE}</p>
      <div class="kpis">
        <div class="kpi"><div class="label">최근 전세 (최근 3건 중위)</div><div class="value num">${fmtEok(recent)}</div><div class="hint">마지막 ${dd(last.date)} · ${last.floor}층 ${fmtEok(last.deposit)}<br>${leaseMix(jeonse.slice(-3))} · <a href="#/me/jeonse/${Math.round(recent)}/${areaSel}/${Math.min(3, jeonse.length)}/${last.date}">전세로 계산</a></div></div>
        <div class="kpi"><div class="label">기간 내 최고 보증금</div><div class="value num">${fmtEok(max.deposit)}</div><div class="hint">${dd(max.date)} · ${max.floor}층</div></div>
        <div class="kpi${tone(recent / max.deposit - 1)}"><div class="label">최고 보증금 대비</div><div class="value num">${delta(recent / max.deposit - 1)}</div><div class="hint">6개월 이동평균 3개월 변화 ${delta(jind.chg3m)}</div></div>
        <div class="kpi"><div class="label">전세가율</div><div class="value num">${fmtPct(ind.jeonseRatio, 0)}</div><div class="hint">매매 최근 3건 중위 ${fmtEok(sRecent)} · 갭 ${recent && sRecent ? fmtEok(sRecent - recent) : '–'}</div></div>
      </div>
      ${leaseCard(lease, areaSel)}
      <div class="card">
        <div class="tv-head">
          <div class="tv-label">${fmtArea(areaSel)} 전세가 <span class="muted">6개월 이동평균</span> ${tip('점 하나가 전세 실거래 1건이에요. 점을 누르면 그 거래의 상세 정보가 나오고, 카드에서 기준으로 잡으면 다른 거래·시점의 등락률을 보여줘요. 월봉은 그 달 첫 거래→마지막 거래가 몸통, 최저~최고가 꼬리예요. 아래 칸은 월별 전세 건수. 신규만·갱신만을 고르거나 1~3층을 끄면 점·월봉·건수에서만 빠지고 이동평균은 그대로예요.')}</div>
          <div class="tv-value num" id="apValue"></div>
          <div class="tv-sub num" id="apSub"></div>
        </div>
        <div class="row tv-ctrl">
          ${rangeSeg('apRange', sel.series.length)}
          <div class="seg" id="apMode">${[['dots', '실거래'], ['candle', '월봉']].map(([m, l]) => `<button data-m="${m}" class="${state.ap.mode === m ? 'on' : ''}">${l}</button>`).join('')}</div>
          <div class="seg" id="apLease" role="group" aria-label="차트에 보일 계약">${[['all', '모든 계약'], ['fresh', '신규만'], ['renew', '갱신만']].map(([m, l]) => `<button data-m="${m}" class="${(state.ap.lease || 'all') === m ? 'on' : ''}">${l}</button>`).join('')}</div>
          <span class="spacer"></span>
          <div class="chips" id="apToggle">
            <span class="chip-static"><i id="apSwatch"></i>전세 6개월 이동평균</span>
            <span class="chip-static"><i class="dot" style="background:${css('--series-2')}"></i><span id="apKind">${state.ap.mode === 'dots' ? '전세 실거래' : '전세 월봉'}</span></span>
            <button data-s="low" class="${state.ap.low ? 'on' : ''}" title="저층(1~3층·지하)은 시세보다 낮게 거래되는 경우가 많아요. 눌러서 켜고 끄기">1~3층 포함</button>
            ${half ? halfChip('--series-2') : ''}
            ${pols.length ? policyChip(state.ap.policy) : ''}
          </div>
        </div>
        <div class="tv-stage"><div class="tv-box" id="ap"></div><div class="tv-pop" id="apPop" hidden></div></div>
        ${half ? `<p class="tv-note">${halfText(half, '전세')}</p>` : ''}
        ${fold(`점이나 월봉을 누르면 상세 정보가 나와요.${cur.length ? ` 이번 달 전세 ${cur.length}건은 넣지 않았어요.` : ''}`, `${cur.length ? '이번 달 전세는 신고가 끝나지 않아 차트와 시세에서 빼고, 아래 최근 전세에만 표시해요.' : ''}${pols.length ? policyNote(code) : ''}`)}
      </div>
      <div class="card table-wrap clip"><h2>${icon('key-round')}최근 전세</h2>${rentMissing(code) ? '<p class="muted" style="font-size:var(--fs-ui)">이번 달 전세를 이번 갱신에서 받지 못해 지난달까지만 보여요.</p>' : ''}${offNote(jAll)}<table><thead><tr><th class="l">계약일</th><th>층</th><th>보증금</th>${LEASE_TH}<th>평당 전세가</th><th class="l">원본 명칭</th></tr></thead><tbody>
        ${[...jAll.slice(-40), ...cur].reverse().map((t) => `<tr${offRow(t)}><td class="l">${dd(t.date)}</td><td>${t.floor}</td><td>${fmtEok(t.deposit)}</td>${leaseCell(t)}<td>${fmtMan(t.deposit / (t.area / PYEONG))}</td><td class="l muted">${t.partial ? `${partialTag} ` : ''}${esc(t.sourceApt || t.apt)}</td></tr>`).join('')}
      </tbody></table>${moreRows(Math.min(jAll.length, 40) + cur.length)}</div>`;
    // 전세 거래를 차트의 주 시리즈로: 보증금을 price 자리에, 전세 이동평균을 ma 자리에
    aptChart({ ...sel, series: sel.series.map((r) => ({ ...r, ma: r.jeonseMa, jeonseMa: null })) }, jeonse.map((t) => ({ ...t, price: t.deposit })), [], '전세', pols, { half });
  }
  renderArea();
  if (!J) state.redrawBudget = () => { if (!isStale(id)) renderArea(); }; // 다른 기기의 내 조건을 받으면 예산선도 바꾼다
}

// ---------- 개인정보처리방침 ----------
const PRIVACY_UPDATED = '2026-12-29';
function viewPrivacy() {
  const on = metrics.available();
  app.innerHTML = `<article class="card prose">
    <h1>개인정보처리방침</h1>
    <p class="muted">시행일 ${PRIVACY_UPDATED}</p>
    <p>homeTrend는 회원가입·로그인 없이 쓰는 사이트예요. 이름·전화번호·이메일을 받지 않고, 쿠키나 외부 분석 도구(구글 애널리틱스 등)를 쓰지 않아요.
    사이트를 더 쓸모 있게 고치려고, 어떤 화면이 쓰이고 다시 찾아오는지를 아래 범위에서만 직접 측정해요.</p>

    <h2>브라우저에만 저장하는 것</h2>
    <ul>
      <li>관심단지(★)와 관심 평형, 좋아요한 지역(♥) — 동기화 코드를 만들거나 연결하지 않으면 서버로 보내지 않아요(아래).</li>
      <li>테마, 화면 설정(매매/전세 보기, 지역 표의 기본·분석 보기, 첫 방문 안내를 닫았는지 포함), 관심단지별 마지막 확인 시점 — 서버로 보내지 않아요.</li>
      <li>'내 조건' 화면에 넣은 재무 정보(현금·보증금·소득·순자산·기존 대출·주택 수·가구 정보·희망 대출 조건)와 전세 계산에 넣은 보증금·금리·나이 구분 — 평문은 서버로 보내지 않고 측정에도 넣지 않아요. 그 화면을 썼는지도 측정하지 않아요. '다른 기기와 맞추기'를 켰을 때만 암호화한 값을 보내요(아래). '모두 지우기'나 브라우저 사이트 데이터 삭제로 지워요.</li>
      <li>'단지 찾기' 화면에 넣은 예산·전세 보증금·면적대·지역 — 이 브라우저에서만 계산하고 서버로 보내지 않아요. 이 화면을 썼는지도 측정하지 않아요. '내 조건'의 '모두 지우기'로 함께 지워요.</li>
      <li>'내 점수' 화면의 가중치와 점수 기록(날짜·가중치·지역과 단지의 점수) — 이 브라우저에서만 계산해요. 가중치는 '다른 기기와 맞추기'를 켰을 때만 암호화해 보내고(아래), 기록은 보내지 않아요. 이 화면을 썼는지도 측정하지 않아요. 기록은 그 화면에서 하나씩 지울 수 있어요.</li>
      <li>'후보 비교'에 담은 단지와 면적 — 이 브라우저에 두고 서버로 보내지 않아요. 비교 화면 주소에는 단지와 면적만 들어가고 재무 숫자와 메모는 넣지 않아요. 이 화면을 썼는지도 측정하지 않아요.</li>
      <li>단지별 임장 메모와 체크리스트 — 평문은 서버로 보내지 않고 측정에도 넣지 않아요. '다른 기기와 맞추기'를 켰을 때만 암호화해 보내요(아래). 메모마다 '메모 지우기'로 지워요.</li>
      <li>'다른 기기와 맞추기'의 암호화 키 — 비밀번호로 만든 키를 꺼낼 수 없는 형태로 이 브라우저(IndexedDB)에 둬요. 비밀번호 자체는 저장하지 않아요. '이 기기에서 잊기'로 지워요.</li>
      <li>무작위 기기 ID와 첫 방문 시각 — 측정에 써요(아래).</li>
    </ul>

    <h2>동기화 코드를 쓸 때 서버에 저장하는 것</h2>
    <p>관심단지 화면에서 동기화 코드를 만들거나 다른 기기의 코드로 연결한 경우에만 저장해요.</p>
    <ul>
      <li><b>관심 목록</b>: 관심단지(단지 이름·지번·지역, 관심 평형, 단지 화면 조회 기간)와 좋아요한 지역, 항목별 변경 순번, 지운 항목의 삭제 표시(90일 보관 뒤 삭제), 만든·고친 시각.</li>
      <li><b>암호화한 내 조건·점수 가중치·임장 메모</b>: '내 조건' 화면에서 비밀번호를 정한 경우에만, 이 브라우저에서 비밀번호로 암호화(PBKDF2-SHA256 60만 회 + AES-GCM 256)한 값과 키를 만드는 데 쓴 무작위 값(salt)·반복 횟수를 저장해요. 비밀번호와 암호화하기 전 값은 보내지 않아서 서버·운영자·코드를 아는 사람은 내용을 볼 수 없어요. 비밀번호를 잊으면 서버의 값은 누구도 열 수 없어요. 다만 임장 메모는 어느 단지(지역 코드·동·단지 이름)의 메모인지가 암호화되지 않은 채 함께 저장돼요.</li>
      <li><b>동기화 코드</b>: 무작위로 만든 128비트 값이에요. 서버에는 코드 원문이 아니라 해시(SHA-256)만 저장하고, 코드는 주소가 아닌 요청 본문으로만 받아요. 측정용 기기 ID와 연결하지 않아요.</li>
      <li>코드나 링크를 아는 사람은 누구나 목록을 보고 고칠 수 있어요. 공유에 주의하고, 알려졌다면 재발급하세요. 재발급하면 이전 코드는 바로 무효가 돼요.</li>
      <li><b>보관과 삭제</b>: 1년간 어느 기기에서도 열지 않으면 코드와 목록을 자동으로 지워요. 관심단지 화면의 '코드 관리 → 서버에서 삭제'로 바로 지울 수도 있어요.</li>
    </ul>

    <h2>측정을 위해 보내는 것</h2>
    <ul>
      <li><b>무작위 기기 ID</b>: 이 브라우저에서 처음 만든 임의의 값이에요. 사람이나 기기 정보와 연결되지 않고, 다른 브라우저·기기와 공유되지 않아요.</li>
      <li><b>행동 종류</b>: 방문, 화면 종류(개요·지역·단지·관심단지), 검색 결과 선택(지역인지 단지인지만), 관심단지 추가·삭제와 개수, 관심 평형을 골랐는지 여부(어떤 평형인지는 보내지 않아요), 첫 방문 안내를 보거나 닫거나 검색을 시작했는지, 관심단지의 새 거래 유무·건수와 확인 여부, 동기화 코드 만들기·연결·재발급·삭제·해제와 충돌 여부(코드는 보내지 않아요), 매매/전세 보기를 바꿨는지와 전세 보기에서 본 화면인지.</li>
      <li><b>첫 방문 시각, 모바일 여부</b>, 서버가 받은 시각, 측정 방식 버전.</li>
    </ul>

    <h2>보내지 않는 것</h2>
    <ul>
      <li>측정 기록에는 검색어, 어떤 지역·단지를 봤거나 저장했는지(관심 목록 내용)를 담지 않아요.</li>
      <li>이름·연락처·이메일, 쿠키, 브라우저 지문.</li>
      <li>IP 주소: 과도한 요청을 막는 판정에만 잠깐 쓰고 저장하지 않아요.</li>
    </ul>

    <h2>보관 기간</h2>
    <ul>
      <li>행동 기록과 날짜별 요약: 받은 날부터 90일 뒤 자동 삭제.</li>
      <li>기기별 요약(첫 방문·관심단지 저장·재방문 날짜): 마지막 방문부터 90일 뒤 자동 삭제.</li>
      <li>날짜별 합계(예: "10월 15일 방문 기기 120대")는 기기를 알아볼 수 없는 숫자라서 계속 보관해요.</li>
    </ul>

    <h2>처리 장소</h2>
    <p>측정 기록과 동기화 목록은 Amazon Web Services 서울 리전(ap-northeast-2)의 운영자 계정에 저장돼요. 사이트 파일은 GitHub Pages로 제공되며, GitHub이 접속 기록을 따로 처리할 수 있어요(<a href="https://docs.github.com/ko/site-policy/privacy-policies/github-general-privacy-statement" target="_blank" rel="noopener">GitHub 개인정보처리방침</a>).</p>

    <h2>측정 끄기와 기록 삭제</h2>
    ${on ? `<p>측정을 끄면 이 브라우저는 더 이상 아무것도 보내지 않아요. 기록 삭제는 서버에 있는 이 기기의 기록을 바로 지우고 기기 ID를 새로 만들어요.</p>
    <div class="row" style="gap:8px;flex-wrap:wrap">
      <button type="button" class="btn" id="metricsToggle"></button>
      <button type="button" class="btn" id="metricsDelete">이 기기 기록 삭제</button>
    </div>
    <p class="muted" id="metricsMsg" role="status" style="font-size:var(--fs-ui)"></p>` : '<p>지금 이 사이트(또는 이 브라우저)에서는 측정이 켜져 있지 않아 보내는 기록이 없어요. 브라우저 저장소를 지우면 기기 ID도 함께 지워져요.</p>'}
    <p>브라우저 설정에서 이 사이트의 저장 데이터를 지우면 관심단지와 함께 기기 ID·동기화 코드도 지워져요. 이 경우 서버의 기록은 위 보관 기간이 지나면 삭제돼요. 동기화 코드를 다른 곳에 적어 두었다면 그 코드로 목록을 다시 받을 수 있어요.</p>

    <h2>문의</h2>
    <p><a href="https://github.com/Thirdsense3/homeTrend/issues" target="_blank" rel="noopener">GitHub 이슈</a>로 알려 주세요. 측정·동기화 항목이나 보관 기간이 바뀌면 이 페이지와 시행일을 먼저 고쳐요.</p>
  </article>`;
  if (!on) return;
  const toggle = document.getElementById('metricsToggle'), msg = document.getElementById('metricsMsg');
  const draw = () => { toggle.textContent = metrics.off() ? '측정 다시 켜기' : '이 브라우저에서 측정 끄기'; };
  draw();
  toggle.addEventListener('click', () => {
    metrics.setOff(!metrics.off());
    draw();
    msg.textContent = metrics.off() ? '측정을 껐어요. 이 브라우저는 더 이상 기록을 보내지 않아요.' : '측정을 다시 켰어요.';
  });
  document.getElementById('metricsDelete').addEventListener('click', async (e) => {
    e.target.disabled = true;
    msg.textContent = '삭제하는 중…';
    try {
      await metrics.remove();
      msg.textContent = '이 기기의 서버 기록을 지웠어요.' + (metrics.off() ? '' : ' 측정이 켜져 있으면 다음 방문부터 새 기기 ID로 기록돼요.');
    } catch (err) {
      msg.textContent = `삭제하지 못했어요 (${err.message}). 잠시 뒤 다시 시도해 주세요.`;
    }
    e.target.disabled = false;
  });
}

// ---------- 정책 타임라인 (로드맵 9번, 자료 형식은 lib/policies.js) ----------
// 발표일·시행일과 원문만 보여 준다. 가격 변화의 원인으로 해석하지 않는다
const POLICY_CATEGORIES = ['대출', '규제지역', '토지거래허가', '세제', '공급'];
const POLICY_NOTE = '요약은 참고용이에요. 정확한 조건은 원문에서 확인하세요. 발표 뒤의 가격 변화가 정책 때문이라는 뜻은 아니에요.';
// 이 지역에 해당하는 정책 (lib/policies.js appliesTo와 같은 규칙)
const policyApplies = (p, code) => p.regions.some((x) => x === 'all' || x === regionOf(code)?.group || x === code);
const policyFor = (code) => (state.policies?.items || []).filter((p) => policyApplies(p, code));
// 대상 지역 이름. 지역 코드가 많으면 몇 곳만 적는다
function policyRegions(p) {
  const names = p.regions.map((x) => (x === 'all' ? '전국' : regionOf(x) ? regionShort(x) : x));
  return names.length > 6 ? `${names.slice(0, 5).join('·')} 외 ${names.length - 5}곳` : names.join('·');
}
const fullDate = (d) => d.replace(/-/g, '.');

async function viewPolicy(code, id) {
  const region = code ? requireRegion(code) : null;
  showLoading(`<h1>정책 타임라인</h1>${skeleton()}`);
  const data = await getPolicies();
  if (isStale(id)) return;
  if (!data) { app.innerHTML = failCard('정책 자료를 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.', '정책 타임라인'); return; }
  const all = (region ? policyFor(code) : data.items).slice().sort((a, b) => b.announced.localeCompare(a.announced) || a.id.localeCompare(b.id));
  // 내 지역: 좋아요한 지역과 관심단지·비교 후보가 있는 지역 (로드맵 18번). 지역을 고른 화면에는 필요 없다
  const mineNow = () => (region ? [] : [...new Set([...regionLikes.list(), ...mineList().map((x) => x.code)])].filter(regionOf));
  const cats = POLICY_CATEGORIES.filter((c) => all.some((p) => p.category === c));
  app.innerHTML = `
    ${region ? `<div class="crumb"><a href="#/r/${code}">${esc(region.name)}</a> ›</div>` : ''}
    <div class="row"><h1>${region ? `${esc(regionShort(code))} 정책 타임라인` : '정책 타임라인'}</h1><span class="spacer"></span>
      <select id="polRegion" aria-label="지역 고르기"><option value="">전체 지역</option>${state.meta.regions.map((r) => `<option value="${r.code}" ${r.code === code ? 'selected' : ''}>${esc(r.group)} ${esc(r.name)}</option>`).join('')}</select>
    </div>
    <p class="lead">부동산 정책의 발표일과 원문을 날짜순으로 모았어요.</p>
    <div class="row" style="margin-bottom:12px"><div class="seg" id="polCat"><button data-c="" class="on">전체</button>${cats.map((c) => `<button data-c="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      <span id="polMineBox"></span></div>
    <div class="card"><ol class="timeline" id="polList"></ol></div>
    <p class="muted pf-fine">${POLICY_NOTE} 마지막 수정 ${fullDate(data.updated)} · 지역·단지 차트의 <span class="pol-mark">▼</span>는 발표한 달이에요. 해제·변경된 정책도 지우지 않고 남겨요. 빠졌거나 틀린 내용은 <a href="https://github.com/Thirdsense3/homeTrend/issues" target="_blank" rel="noopener">GitHub 이슈</a>로 알려 주세요.</p>`;
  const render = (cat) => {
    const mine = mineNow();
    document.getElementById('polMineBox').innerHTML = mine.length ? `<label class="muted"><input type="checkbox" id="polMine" ${state.polMine ? 'checked' : ''}> 내 지역만 (${mine.length > 4 ? `${mine.slice(0, 3).map((c) => esc(regionShort(c))).join('·')} 외 ${mine.length - 3}곳` : mine.map((c) => esc(regionShort(c))).join('·')})</label>` : '';
    const list = all.filter((p) => (!cat || p.category === cat) && (!mine.length || !state.polMine || mine.some((c) => policyApplies(p, c))));
    let year = '';
    document.getElementById('polList').innerHTML = list.map((p) => {
      const y = p.announced.slice(0, 4), head = y !== year ? `<li class="tl-year">${y}</li>` : '';
      year = y;
      return `${head}<li class="tl-item">
        <div class="tl-date num">${fullDate(p.announced).slice(5)}</div>
        <div class="tl-body">
          <div class="tl-tags"><span class="tag">${esc(p.category)}</span>${p.ended ? ' <span class="tag">종료</span>' : ''}</div>
          <b class="tl-title">${esc(p.title)}</b>
          <p class="muted tl-meta">${[`발표 ${fullDate(p.announced)}`, p.effective && `시행 ${fullDate(p.effective)}`, p.ended && `종료 ${fullDate(p.ended)}`, `대상 ${esc(policyRegions(p))}`].filter(Boolean).join(' · ')}</p>
          <p class="tl-sum" id="sum-${esc(p.id)}">${esc(p.summary)}</p>
          <div class="tl-links"><button type="button" aria-expanded="false" aria-controls="sum-${esc(p.id)}" hidden>자세히</button><a href="${esc(p.source)}" target="_blank" rel="noopener">원문 보기</a></div>
        </div>
      </li>`;
    }).join('') || '<li class="muted">해당하는 정책이 없어요.</li>';
    fit();
  };
  // 긴 설명은 두 줄만 보인다. 넘치는 것에만 '자세히'를 붙이고, 창 너비가 바뀌면 다시 잰다
  const polList = document.getElementById('polList');
  const fit = () => polList.querySelectorAll('.tl-sum:not(.open)').forEach((p) => { p.nextElementSibling.firstElementChild.hidden = p.scrollHeight <= p.clientHeight + 1; });
  polList.addEventListener('click', (e) => {
    const b = e.target.closest('.tl-links button');
    if (!b) return;
    const open = b.closest('.tl-body').querySelector('.tl-sum').classList.toggle('open');
    b.textContent = open ? '접기' : '자세히';
    b.setAttribute('aria-expanded', String(open));
  });
  new ResizeObserver(fit).observe(polList);
  app.querySelectorAll('#polCat button').forEach((btn) => btn.addEventListener('click', () => {
    app.querySelectorAll('#polCat button').forEach((x) => x.classList.toggle('on', x === btn));
    render(btn.dataset.c);
  }));
  const again = () => render(app.querySelector('#polCat .on').dataset.c);
  document.getElementById('polMineBox').addEventListener('change', (e) => { state.polMine = e.target.checked; again(); document.getElementById('polMine')?.focus(); });
  state.redrawPolicy = () => { if (!isStale(id)) again(); }; // 다른 기기의 관심 목록을 받으면 다시 거른다
  document.getElementById('polRegion').addEventListener('change', (e) => { location.hash = e.target.value ? `#/policy/${e.target.value}` : '#/policy'; });
  render('');
}

// ---------- 관심단지 ----------
// 이번 달(신고 진행 중) 거래 표시. 시세·차트·지표에는 넣지 않고 목록에서만 이 표시와 함께 보여 준다
const PARTIAL_HELP = '이번 달 계약은 신고 기한(계약 후 30일)이 남아 거래가 계속 늘어나요. 그래서 시세·차트·지역 지표에는 넣지 않고, 다음 달부터 반영해요.';
const partialTag = `<span class="tag partial" title="${PARTIAL_HELP}">이번 달 · 신고 진행 중</span>`;
const isPartialDate = (date) => !!state.meta?.partial && date.slice(0, 4) + date.slice(5, 7) === state.meta.partial.ym;
// 빌드 번호 → 그 빌드의 날짜 (meta.builds). 0이나 모르는 번호는 null
const buildDate = (no) => state.meta?.builds?.[no] || null;
const md = (d) => (d ? `${+d.slice(5, 7)}/${+d.slice(8, 10)}` : '–'); // 2026-10-05 → 10/5
const tradeLine = (t) => `${fmtDate(t.date)} · ${fmtArea(t.area, true)} ${t.floor}층 · <b class="num">${fmtEok(t.price)}</b>`;
const SURGE_NOTE = '과거 거래 기준이며 앞으로의 가격을 뜻하지 않아요';
// 급등 판정 근거. 높은 거래가 2건 미만이면 직전 최고가를 넘은 1건으로 판정한 것이라 그 사실을 앞에 적는다 (lib/changes.js surgeTest).
// 2026-11 기준 변경 뒤로는 1건 급등이 새로 생기지 않지만, 최근 30일 변화 목록에 남은 예전 항목을 위해 둔다
const surgeOne = (b) => b && b.count < 2;
const surgeBasis = (b) => (surgeOne(b)
  ? `기준 거래 ${b.n}건 대비 높은 거래 ${b.count}건 · 중위값 ${fmtEok(b.median)} 대비 ${delta(b.rise)}${b.max ? ` · 직전 6개월 최고가 ${fmtEok(b.max)} 넘음` : ''}`
  : `직전 6개월 중위값 ${fmtEok(b.median)} 대비 ${delta(b.rise)} · 기준 거래 ${b.n}건 · 최근 60일 높은 거래 ${b.count}건`);
const surgeName = (b) => (surgeOne(b) ? '급등 (1건)' : '급등');

// ---------- 동기화 코드 화면 (관심단지 화면: 위에 확인 대기 변경, 아래에 코드 카드) ----------
const QR_SRC = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js';
const syncLink = (code) => `${location.origin}${location.pathname}#/sync/${code}`;
const fmtTime = (ms) => { const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
// 서버 주소가 없으면(측정·동기화 서버를 쓰지 않는 배포, 로컬 서버) 동기화 화면을 그리지 않는다
const syncSlots = () => (sync.available() ? ['<div id="syncHeld"></div>', '<section class="card sync" id="sync"></section>'] : ['', '']);

// 동기화 링크(#/sync/<코드>)로 들어옴: 주소에서 코드를 지운 뒤 연결한다
async function linkFromUrl(input) {
  const code = normalizeSyncCode(input);
  const c = sync.conf();
  if (!sync.available()) sync.notice = '지금은 동기화를 쓸 수 없어요. 목록은 이 브라우저에만 저장돼요.';
  else if (!code) sync.notice = '링크의 동기화 코드 형식이 맞지 않아요. 링크를 다시 복사해 열어 주세요.';
  else if (c?.code === code) sync.notice = '이미 이 코드로 동기화하고 있어요.';
  else if (c && !confirm('이 기기는 다른 동기화 코드에 연결돼 있어요. 링크의 코드로 바꿀까요? 지금 코드의 목록은 서버에 그대로 남아요.')) return;
  else {
    // 상태만 바꾸고 알리지 않는다 (알리면 카드가 먼저 다시 그려지며 안내를 써 버린다). 아래 route()가 다시 그린다
    sync.status = 'syncing';
    try {
      await sync.link(code);
      sync.notice = '연결했어요. 이제 이 기기에서도 같은 목록을 봐요.';
      sync.status = 'ok';
    } catch (e) {
      sync.notice = `연결하지 못했어요: ${e.message}`;
      sync.status = e.status ? '' : 'error';
    }
  }
  if (location.hash.startsWith('#/watch')) route();
}

function renderSync() {
  renderHeld();
  const el = document.getElementById('sync');
  if (!el) return;
  const c = sync.conf();
  el.dataset.code = c?.code || '';
  const notice = sync.notice ? `<p class="sync-notice" role="status">${esc(sync.notice)}</p>` : '';
  sync.notice = '';
  el.innerHTML = !c
    ? `<h2>${icon('refresh-cw')}다른 기기에서도 보기</h2>${notice}
      <p class="muted">동기화 코드를 만들면 관심단지(관심 평형·조회 기간 포함)와 좋아요한 지역을 서버에 저장하고, 링크나 QR로 휴대폰·다른 브라우저를 연결해요. 가입·로그인은 필요 없어요. 만들지 않으면 지금처럼 이 브라우저에만 저장돼요.</p>
      <div class="row sync-row"><button type="button" class="btn" data-sync="create">동기화 코드 만들기</button></div>
      <form class="row sync-row" id="syncForm"><input type="text" id="syncInput" placeholder="다른 기기에서 받은 코드" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="동기화 코드"><button class="btn">연결</button></form>
      <p class="muted sync-msg" id="syncMsg" role="status"></p>`
    : `<div class="row"><h2>${icon('refresh-cw')}다른 기기에서도 보기</h2><span class="tag new">동기화 켜짐</span></div>${notice}
      <p>다른 기기에서 아래 링크를 열거나 QR을 찍으면 같은 목록을 봐요. 어느 기기에서 바꿔도 서로 맞춰져요.</p>
      <div class="sync-code num" aria-label="동기화 코드">${fmtCode(c.code)}</div>
      <div class="row sync-row"><button type="button" class="btn" data-sync="copy">링크 복사</button><button type="button" class="btn" data-sync="qr">QR 보기</button><button type="button" class="btn" data-sync="now">지금 동기화</button></div>
      <div class="sync-qr" id="syncQr" hidden></div>
      <p class="sync-warn">코드나 링크를 아는 사람은 누구나 이 목록을 보고 고칠 수 있어요. 공개된 곳에 올리지 말고, 다른 사람이 알게 됐다면 재발급하세요.</p>
      <p class="muted sync-msg" id="syncStatus"></p>
      <p class="muted sync-msg" id="syncMsg" role="status"></p>
      <details><summary>코드 관리</summary>
        <div class="row sync-row"><button type="button" class="btn" data-sync="rotate">코드 재발급</button><span class="muted">새 코드를 만들고 지금 코드는 바로 무효가 돼요. 다른 기기는 새 링크로 다시 연결해야 해요.</span></div>
        <div class="row sync-row"><button type="button" class="btn" data-sync="unlink">이 기기 연결 해제</button><span class="muted">목록은 이 브라우저에 남고, 서버와 다른 기기는 그대로예요.</span></div>
        <div class="row sync-row"><button type="button" class="btn" data-sync="delete">서버에서 삭제</button><span class="muted">서버의 목록과 코드를 바로 지워요. 이 브라우저 목록은 남아요. 1년간 어느 기기에서도 열지 않으면 자동으로 지워져요.</span></div>
      </details>`;
  drawSyncStatus();
  const msg = document.getElementById('syncMsg');
  el.onclick = async (e) => {
    const b = e.target.closest('[data-sync]');
    if (!b) return;
    const act = b.dataset.sync;
    if (act === 'copy') {
      const link = syncLink(sync.conf().code);
      navigator.clipboard?.writeText(link).then(() => { msg.textContent = '링크를 복사했어요. 다른 기기에서 열어 주세요.'; }, () => { msg.textContent = link; });
      return;
    }
    if (act === 'qr') {
      const box = document.getElementById('syncQr');
      box.hidden = !box.hidden;
      b.textContent = box.hidden ? 'QR 보기' : 'QR 닫기';
      if (!box.hidden && !box.innerHTML) showQr(box, syncLink(sync.conf().code)).catch((err) => { box.hidden = true; msg.textContent = err.message; });
      return;
    }
    if (act === 'rotate' && !confirm('코드를 재발급할까요? 지금 코드와 링크는 바로 무효가 되고, 다른 기기는 새 링크로 다시 연결해야 해요.')) return;
    if (act === 'delete' && !confirm('서버의 목록과 코드를 지울까요? 이 브라우저 목록은 남지만, 이 코드로 연결한 다른 기기는 더 이상 맞춰지지 않아요.')) return;
    b.disabled = true;
    msg.textContent = '처리하는 중…';
    try {
      if (act === 'create') await sync.create();
      else if (act === 'now') { await sync.run(); msg.textContent = ''; b.disabled = false; return; }
      else if (act === 'rotate') { await sync.rotate(); sync.notice = '새 코드를 만들었어요. 다른 기기는 새 링크로 다시 연결해 주세요.'; }
      else if (act === 'unlink') { sync.unlink(); sync.notice = '이 기기의 연결을 해제했어요. 목록은 이 브라우저에 그대로 있어요.'; }
      else if (act === 'delete') { await sync.remove(); sync.notice = '서버의 목록과 코드를 지웠어요. 이 브라우저 목록은 그대로예요.'; }
      renderSync();
    } catch (err) {
      msg.textContent = `하지 못했어요 (${err.message}). 잠시 뒤 다시 시도해 주세요.`;
      b.disabled = false;
    }
  };
  document.getElementById('syncForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    msg.textContent = '연결하는 중…';
    try {
      await sync.link(document.getElementById('syncInput').value);
      sync.notice = '연결했어요. 이제 이 기기에서도 같은 목록을 봐요.';
      route();
    } catch (err) {
      msg.textContent = `연결하지 못했어요: ${err.message}`;
      btn.disabled = false;
    }
  });
}
function drawSyncStatus() {
  const el = document.getElementById('syncStatus');
  const c = sync.conf();
  if (!el || !c) return;
  const n = sync.pending(c).length;
  el.textContent = sync.status === 'syncing' ? '동기화하는 중…'
    : sync.status === 'error' ? `서버에 연결하지 못했어요. 목록은 이 브라우저에 저장돼 있고, 다음에 다시 맞춰요${n ? ` (보내지 못한 변경 ${n}건)` : ''}.`
    : `마지막 동기화 ${c.at ? fmtTime(c.at) : '–'}${n ? ` · 보낼 변경 ${n}건` : ''}`;
}
// 연결 상태가 바뀌면 카드를 다시 그리고, 아니면 상태 줄만 고친다 (입력 중인 코드를 지우지 않게)
document.addEventListener('ht:sync', () => {
  const el = document.getElementById('sync');
  if (el && el.dataset.code !== (sync.conf()?.code || '')) renderSync();
  else { drawSyncStatus(); renderHeld(); }
});
// 다른 기기에서 바꾼 목록: 화면으로 돌아올 때 받는다 (1분에 한 번까지). 떠날 때 보낼 게 남았으면 바로 보낸다
document.addEventListener('visibilitychange', () => {
  const c = sync.conf();
  if (!c || !sync.available()) return;
  if (document.visibilityState !== 'visible') memoStore.flush();
  if (document.visibilityState === 'visible' ? Date.now() - sync.lastRun > 60000 : sync.pending(c).length) sync.run();
});
// 오프라인에서 저장한 변경은 네트워크가 돌아오면 보낸다
window.addEventListener('online', () => { if (sync.status === 'error') sync.run(); });
async function showQr(box, text) {
  if (!window.qrcode) {
    await new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = QR_SRC;
      s.onload = ok;
      s.onerror = () => no(new Error('QR 도구를 불러오지 못했어요. 링크 복사를 써 주세요.'));
      document.head.append(s);
    });
  }
  const q = window.qrcode(0, 'M');
  q.addData(text);
  q.make();
  box.innerHTML = q.createSvgTag({ cellSize: 4, margin: 4, scalable: true, title: '동기화 링크 QR 코드' });
}

// 확인을 기다리는 이 기기 변경 (충돌, 오래 동기화하지 않음, 연결할 때 이 기기에만 있던 항목)
const HELD_TEXT = {
  conflict: '다른 기기에서 먼저 바뀐 항목이 있어 서버 값을 보여 주고 있어요. 이 기기에서 한 변경을 다시 적용할까요?',
  stale: '이 기기는 오래 동기화하지 않아 서버 목록을 먼저 받았어요. 그동안 이 기기에서만 한 변경을 적용할까요?',
  link: '이 기기에 있던 목록 중 동기화 목록에 없거나 다른 항목이에요. 동기화 목록에 합칠까요?',
  vault: '이 기기에 입력해 둔 내 조건, 점수 가중치나 임장 메모가 다른 기기에서 저장한 값과 달라요. 지금은 다른 기기 값을 보여 주고 있어요. 이 기기 값으로 바꿀까요?',
};
function renderHeld() {
  const el = document.getElementById('syncHeld');
  if (!el) return;
  const h = sync.conf() && sync.held();
  if (!h) { el.innerHTML = ''; return; }
  const local = sync.local();
  const line = (x) => {
    const act = !x.v ? '삭제' : !local.has(x.id) ? '추가' : x.v.area && x.v.area !== local.get(x.id).area ? `관심 평형 ${fmtArea(x.v.area)}${isPy() ? '으로' : '로'} 변경` : '변경';
    return `<li>${icon(x.id.startsWith('r:') ? 'heart' : x.id.startsWith('x:') ? 'lock' : 'star')} ${esc(x.name)} — ${act}</li>`;
  };
  const [yes, no] = h.reason === 'link' ? ['합치기', '합치지 않기'] : h.reason === 'vault' ? ['이 기기 값으로 바꾸기', '다른 기기 값 유지'] : ['다시 적용', '서버 값 유지'];
  el.innerHTML = `<section class="card sync-held">
    <p style="margin:0"><b>${HELD_TEXT[h.reason] || HELD_TEXT.conflict}</b></p>
    <ul class="changes">${h.changes.slice(0, 8).map(line).join('')}${h.changes.length > 8 ? `<li class="muted">외 ${h.changes.length - 8}건</li>` : ''}</ul>
    <div class="pf-compare" id="heldCompare"></div>
    ${h.changes.every((x) => sync.canApply(x)) ? '' : `<p class="sync-warn">${icon('lock')} 표시한 값은 지금과 다른 비밀번호로 잠겨 있어 적용해도 보내지 않아요. <a href="#/me">내 조건</a>에서 비밀번호를 넣어 맞춘 뒤 적용하거나, 서버 값을 유지해 주세요.</p>`}
    <div class="row sync-row"><button type="button" class="btn" data-held="apply">${yes}</button><button type="button" class="btn" data-held="discard">${no}</button></div>
  </section>`;
  el.querySelector('[data-held="apply"]').addEventListener('click', () => { sync.applyHeld(); route(); });
  el.querySelector('[data-held="discard"]').addEventListener('click', () => { sync.discardHeld(); renderHeld(); });
  compareHeld(h);
}
// 기다리는 변경에 내 조건이 있으면 두 값을 열어 나란히 보여 준다 (서버는 볼 수 없어 이 브라우저에서 연다)
async function compareHeld(h) {
  const box = document.getElementById('heldCompare');
  if (!box) return;
  const parts = [await compareHeldProfile(h), await compareHeldWeights(h), await compareHeldMemos(h)].join('');
  if (box.isConnected) box.innerHTML = parts;
}
const heldTitles = (h) => [h.reason === 'vault' ? '이 기기에서 입력한 값' : '이 기기에서 한 변경', '지금 보이는 값 (다른 기기)'];
async function compareHeldWeights(h) {
  const x = h.changes.find((c) => c.id === WEIGHTS_ID);
  if (!x) return '';
  await vaultKey.load();
  let mine = null;
  try { mine = x.v && weightVault.fits(x.v) ? window.Score.normalizeWeights(await window.Vault.open(vaultKey.key.key, WEIGHTS_ID, x.v)) : null; } catch (_) { /* 열 수 없음 */ }
  const [a, b] = heldTitles(h);
  const col = (title, w) => `<div><b>${title} · 점수 가중치</b>${w ? `<ul><li>저장 ${fmtLocalTime(w.updated)}</li><li>${window.Score.ITEMS.map((i) => `${i.name} ${w[i.id]}`).join(' · ')}</li></ul>` : '<p class="muted">비밀번호를 넣어야 볼 수 있어요.</p>'}</div>`;
  return col(a, mine) + col(b, weightStore.get());
}
async function compareHeldMemos(h) {
  const list = h.changes.filter((c) => isMemoId(c.id)).slice(0, 4);
  if (!list.length) return '';
  await vaultKey.load();
  const [a, b] = heldTitles(h);
  const col = (id, title, m, none) => `<div><b>${title} · ${esc(sealedName(id))}</b>${!m ? `<p class="muted">${none}</p>` : window.Memo.isEmpty(m) ? '<p class="muted">메모 없음</p>' : `<ul><li>저장 ${fmtLocalTime(m.updated)}</li>${m.checks.filter(window.Memo.filled).map((c) => `<li>${memoCheckText(c)}</li>`).join('')}</ul>${m.note.trim() ? `<p class="memo-text">${esc(m.note)}</p>` : ''}`}</div>`;
  const out = [];
  for (const { id, v } of list) {
    let mine = v ? null : window.Memo.normalize(null);
    try { if (v && profileVault.fits(v)) mine = window.Memo.normalize(await window.Vault.open(vaultKey.key.key, id, v)); } catch (_) { /* 열 수 없음 */ }
    out.push(col(id, a, mine, '비밀번호를 넣어야 볼 수 있어요.'), col(id, b, memoStore.get(id), ''));
  }
  return out.join('');
}
async function compareHeldProfile(h) {
  const x = h.changes.find((c) => c.id === VAULT_ID);
  if (!x) return '';
  await vaultKey.load();
  const V = profileVault;
  let mine = null;
  try { mine = x.v && V.fits(x.v) ? window.Profile.normalize(await window.Vault.open(V.key.key, VAULT_ID, x.v)) : null; } catch (_) { /* 열 수 없음 */ }
  const now = profileStore.get();
  const col = (title, p) => {
    if (!p) return `<div><b>${title}</b><p class="muted">비밀번호를 넣어야 볼 수 있어요.</p></div>`;
    const s = window.Profile.summary(p);
    return `<div><b>${title}</b><ul>
      <li>저장 ${fmtLocalTime(p.updated)}</li>
      <li>쓸 수 있는 자금 ${s.funds == null ? '–' : fmtEok(s.funds)}</li>
      <li>넣은 연소득 ${s.income == null ? '–' : fmtEok(s.income)}</li>
      <li>기존 대출 ${s.debt ? fmtEok(s.debt) : '없음'} · 주택 ${p.homes ?? '–'}채</li></ul></div>`;
  };
  const [a, b] = heldTitles(h);
  return col(a, mine) + col(b, now);
}

// 관심단지 한 곳의 매매 요약 (관심단지 화면과 첫 화면의 '내 후보'가 같이 쓴다). d: getApt 결과, since: 마지막으로 확인한 빌드
const inWatchArea = (w) => (t) => !w.area || A.areaKey(t.area) === w.area; // 관심 평형을 저장했으면 변화는 그 평형만 센다
function watchSale(w, d, since) {
  const no = state.meta.buildNo, inArea = inWatchArea(w);
  // 관심 평형이 최근 3년 매매에 없으면(전세만 있거나 이번 달에만 있거나 오래전 거래만 있음) 주력 평형으로 요약한다
  const picked = w.area && d.areas.find((a) => a.area === w.area && !a.partialOnly && a.count > 0);
  const main = picked || d.areas[0];
  const tr = d.trades.filter((t) => !t.bulk && A.areaKey(t.area) === main.area);
  const recentPrice = median(tr.slice(-3).map((t) => t.price));
  // 이번 달(신고 진행 중) 거래는 시세·지표에는 넣지 않지만 새로 확인된 거래와 신고가 비교에는 넣는다
  const withCur = [...d.trades, ...d.partial].filter((t) => !t.bulk);
  // 새로 확인된 거래: 마지막으로 확인한 빌드 뒤에 처음 확인된 거래. 확인 기록이 없으면 지금 빌드부터 센다
  const isFresh = (t) => no && t.firstSeen > since;
  const fresh = withCur.filter((t) => isFresh(t) && inArea(t)).sort((a, b) => b.date.localeCompare(a.date));
  const otherFresh = withCur.filter((t) => isFresh(t) && !inArea(t)).length;
  // 신고가: 같은 평형에서 확인 시점까지 본 거래의 최고가를 넘은 새 거래. 이전 거래가 없는 평형은 세지 않는다.
  // 이 지역 매매 수집에 실패한 달이 있으면 이전 최고가가 빠졌을 수 있어 판정하지 않는다 (빌드의 tradeChanges와 같은 기준)
  const complete = !tradeMissing(w.code);
  const isHigh = (t) => {
    if (!complete) return false;
    const prior = withCur.filter((o) => !isFresh(o) && A.areaKey(o.area) === A.areaKey(t.area)).map((o) => o.price);
    return prior.length && t.price > Math.max(...prior);
  };
  // 최근 계약도 요약한 평형 기준 (그 평형 거래가 모두 일괄 거래면 단지 전체)
  const sameArea = withCur.filter((t) => A.areaKey(t.area) === main.area);
  const last = (sameArea.length ? sameArea : withCur).reduce((a, b) => (b.date > a.date ? b : a));
  return { picked, main, recentPrice, fresh, otherFresh, complete, isHigh, high: fresh.filter(isHigh), sameArea, last };
}
// 사라진 거래(해제·정정)와 급등은 최근 30일 변화 목록에서 찾는다
function watchEvents(w, recent, since) {
  const mine = (recent?.items || []).filter((x) => x.code === w.code && x.key === w.key && x.b > since && inWatchArea(w)(x));
  return { gone: mine.filter((x) => x.type === 'del').sort((a, b) => b.date.localeCompare(a.date)), surge: mine.filter((x) => x.type === 'surge') };
}
const watchBadges = ({ fresh = [], high = [], gone = [], surge = [] }) => `${fresh.length ? `<span class="tag new">새로 확인 ${fresh.length}건</span>` : ''}${high.length ? `<span class="tag high">신고가 ${high.length}건</span>` : ''}${surge.length ? `<span class="tag high">${surgeName(surge[0].basis)}</span>` : ''}${gone.length ? `<span class="tag">삭제 ${gone.length}건</span>` : ''}`;

async function viewWatch(id) {
  const saved = watch.list();
  const no = state.meta.buildNo;
  let recent = null;
  if (saved.length) {
    showLoading(skeleton('관심단지를 확인하는 중…'));
    [recent] = await Promise.all([getRecent(), ...[...new Set(saved.map((w) => w.code))].map((code) => getRaw(code, 36).catch(() => null))]);
    if (isStale(id)) return;
  }
  const list = watch.list();
  if (!list.length) {
    const [held, card] = syncSlots();
    app.innerHTML = `<h1>관심단지</h1>${held}<section class="card guide"><p style="margin:0 0 4px">아직 관심단지가 없어요. 이렇게 저장해 보세요.</p>${guideSteps()}</section>${card}`;
    bindGuideSearch(app);
    renderSync();
    return;
  }
  const help = no
    ? "저장한 관심 평형(고르지 않았으면 주력 평형) 기준이에요. 지난번 확인한 뒤의 데이터 갱신에서 처음 확인된 실거래를 '새로 확인'으로 표시해요. 계약일이 지난 거래가 늦게 신고돼도 잡혀요. 단지를 눌러 상세를 보면 확인한 것으로 바뀌어요. '이번 달 · 신고 진행 중' 거래는 새로 확인된 거래로는 보여 주지만, 시세·차트에는 다음 달부터 반영해요."
    : '저장한 관심 평형(고르지 않았으면 주력 평형) 기준이에요. 눌러서 상세를 볼 수 있어요.';
  const J = isJ();
  const [held, card] = syncSlots();
  app.innerHTML = `<div class="row"><h1>관심단지 ${tip(J ? '저장한 관심 평형(고르지 않았거나 그 평형에 전세가 없으면 전세가 가장 많은 평형)의 전세 시세예요. 눌러서 상세를 볼 수 있어요.' : help)}</h1><span class="spacer"></span>${no ? `<span class="muted" style="font-size:var(--fs-sm)">${md(buildDate(no))} 갱신</span>${J ? '' : '<button type="button" class="btn" id="checkAll" hidden>모두 확인</button>'}` : ''}</div>
    ${J ? `<p class="muted">${SALE_ONLY_NOTE}</p>` : ''}
    ${held}<div class="watch-grid">${list.map((w, i) => `
    <div class="card" data-href="#/a/${w.code}/${encodeURIComponent(w.key)}" data-i="${i}" id="w${i}">
      <div class="row"><b>${esc(w.name)}</b><span class="spacer"></span><span class="muted">${esc(w.region)}</span></div>
      <div class="muted">불러오는 중…</div>
    </div>`).join('')}</div>
    ${list.length > 1 ? `<div class="card" style="margin-top:16px">
      <div class="row" style="margin-bottom:8px"><h2>${icon('chart-line')}단지 비교 — 관심 평형</h2><span class="spacer"></span>
        <div class="seg" id="cmpMode"><button data-m="ppy" class="on">${J ? '평당 전세가' : '평당가'}</button><button data-m="idx">상승률 (3년 전 = 100)</button></div></div>
      <p class="muted" style="margin:0 0 8px;font-size:var(--fs-ui)">${J ? '전세 ' : ''}6개월 이동평균 · 평형이 달라도 비교할 수 있게 평당가로 맞췄어요${list.length > CMP_MAX ? ` · 처음 ${CMP_MAX}개 단지만 보여요` : ''}</p>
      <div id="cmpLegend"></div>
      <div class="chart-box"><canvas id="cmp"></canvas></div>
    </div>` : ''}${card}`;
  renderSync();
  app.querySelector('.watch-grid').addEventListener('click', (e) => {
    const c = e.target.closest('[data-href]');
    if (!c) return;
    if (c.dataset.fresh) metrics.track('watch_change_open', { b: buildId(), t: +c.dataset.fresh });
    const w = list[+c.dataset.i];
    watch.markChecked(w.code, w.key, no);
    location.hash = c.dataset.href;
  });
  document.getElementById('checkAll')?.addEventListener('click', () => { watch.markChecked(null, null, no); route(); });
  const cmp = [];
  const changed = []; // 새로 확인된 거래가 있는 단지의 거래 수 (측정: 개수만 보낸다)
  await Promise.all(list.map(async (w, i) => {
    const el = document.getElementById(`w${i}`);
    const since = w.checked ?? no;
    const { gone, surge } = watchEvents(w, recent, since); // 남은 거래가 없는 단지도 삭제 내역은 보여 준다
    const goneLines = [
      ...gone.slice(0, 2).map((x) => `<li class="muted"><s>${tradeLine(x)}</s> 삭제</li>`),
      gone.length > 2 ? `<li class="muted">삭제 외 ${gone.length - 2}건</li>` : '',
    ];
    const checkedLine = no && buildDate(since) ? `마지막 확인 ${md(buildDate(since))}` : '';
    let d;
    try {
      d = await getApt(w.code, w.key, 36, J);
    } catch (e) {
      if (isStale(id)) return;
      if (!gone.length || J) { el.querySelector(':scope > .muted').textContent = `오류: ${e.message}`; return; }
      document.getElementById('checkAll')?.removeAttribute('hidden');
      el.innerHTML = `
        <div class="row"><b>${esc(w.name)}</b><span class="tag">삭제 ${gone.length}건</span><span class="spacer"></span><span class="muted">${esc(w.region)}</span></div>
        <div class="muted" style="margin-top:8px">${esc(e.message)}</div>
        <ul class="changes">${goneLines.join('')}</ul>
        ${checkedLine ? `<div class="muted" style="font-size:var(--fs-sm);margin-top:6px">${checkedLine}</div>` : ''}`;
      return;
    }
    try {
      if (isStale(id)) return;
      if (J) { jeonseCard(w, i, el, d); return; }
      const { picked, main, recentPrice, fresh, otherFresh, complete, isHigh, high, sameArea, last } = watchSale(w, d, since);
      const badges = watchBadges({ fresh, high, gone, surge });
      if (fresh.length) { el.dataset.fresh = fresh.length; changed.push(fresh.length); }
      if (fresh.length || otherFresh || gone.length) document.getElementById('checkAll')?.removeAttribute('hidden');
      const lines = [
        ...fresh.slice(0, 3).map((t) => `<li>${tradeLine(t)}${isHigh(t) ? ' <span class="tag high">신고가</span>' : ''}${t.kind === '직거래' ? ' <span class="tag">직거래</span>' : ''}${t.partial ? ` ${partialTag}` : ''}</li>`),
        fresh.length > 3 ? `<li class="muted">외 ${fresh.length - 3}건</li>` : '',
        ...surge.slice(0, 1).map((x) => `<li><span class="up">${surgeName(x.basis)}</span> ${fmtArea(x.area)} · ${surgeBasis(x.basis)} <span class="muted">(${SURGE_NOTE})</span></li>`),
        ...goneLines,
        fresh.length && !complete ? '<li class="muted">일부 달의 매매를 받지 못해 신고가는 판정하지 않았어요</li>' : '',
        otherFresh ? `<li class="muted">다른 평형에서 새로 확인 ${otherFresh}건</li>` : '',
      ].filter(Boolean);
      if (i < CMP_MAX) cmp[i] = { name: w.name, series: main.series.map((r) => ({ ym: r.ym, v: r.ma == null ? null : r.ma / (Number(main.area) / PYEONG) })) };
      el.innerHTML = `
        <div class="row"><b>${esc(w.name)}</b>${badges}<span class="spacer"></span><span class="muted">${esc(w.region)}</span></div>
        <div class="row" style="margin-top:8px"><span class="num" style="font-size:var(--fs-num);font-weight:700">${fmtEok(recentPrice)}</span><span class="muted">${fmtArea(main.area)} ${picked ? '관심 평형' : '주력 평형'}</span><span class="spacer"></span>${sparkline(main.series.map((s) => s.ma), 100, 28)}</div>
        ${w.area && !picked ? `<div class="muted" style="font-size:var(--fs-ui)">관심 평형 ${fmtArea(w.area)}은 최근 3년 매매가 없어 주력 평형으로 보여요</div>` : ''}
        <div class="row" style="font-size:var(--fs-sm);margin-top:6px">최고가 대비 ${delta(recentPrice / main.maxPrice - 1)} · 전세가율 ${fmtPct(main.indicators.jeonseRatio, 0)}</div>
        <div style="margin-top:6px">${phaseChip(main.indicators.phase)}</div>
        ${lines.length ? `<ul class="changes">${lines.join('')}</ul>` : ''}
        <div class="muted" style="font-size:var(--fs-sm);margin-top:6px">${sameArea.length ? `${fmtArea(main.area)} ` : ''}최근 계약 ${fmtDate(last.date)}${last.partial ? ' (이번 달 · 신고 진행 중)' : ''}${checkedLine ? ` · ${checkedLine}` : ''}${no && !lines.length ? ' · 새로 확인된 거래 없음' : ''}</div>`;
    } catch (e) {
      if (!isStale(id)) el.querySelector(':scope > .muted').textContent = `오류: ${e.message}`;
    }
  }));
  // 전세 보기 카드: 관심 평형(그 평형에 최근 3년 전세가 없으면 전세가 가장 많은 평형)의 전세 시세.
  // 새로 확인된 거래·신고가·급등·삭제는 매매로만 판정하므로 보여 주지 않는다 (측정의 변화 유무도 보내지 않는다)
  function jeonseCard(w, i, el, d) {
    const jAll = d.rents.filter(inMarket);
    const jn = (area) => jAll.filter((t) => A.areaKey(t.area) === area).length;
    const usable = d.areas.filter((a) => !a.partialOnly && jn(a.area));
    const picked = w.area && usable.find((a) => a.area === w.area);
    const main = picked || usable.sort((a, b) => jn(b.area) - jn(a.area))[0];
    if (!main) {
      el.innerHTML = `<div class="row"><b>${esc(w.name)}</b><span class="spacer"></span><span class="muted">${esc(w.region)}</span></div>
        <div class="muted" style="margin-top:8px">${noJeonse(d)}</div>`;
      return;
    }
    const jr = jAll.filter((t) => A.areaKey(t.area) === main.area);
    const recentJ = median(jr.slice(-3).map((t) => t.deposit));
    const maxJ = Math.max(...jr.map((t) => t.deposit));
    const last = jr[jr.length - 1];
    if (i < CMP_MAX) cmp[i] = { name: w.name, series: main.series.map((r) => ({ ym: r.ym, v: r.jeonseMa == null ? null : r.jeonseMa / (Number(main.area) / PYEONG) })) };
    el.innerHTML = `
      <div class="row"><b>${esc(w.name)}</b><span class="spacer"></span><span class="muted">${esc(w.region)}</span></div>
      <div class="row" style="margin-top:8px"><span class="num" style="font-size:var(--fs-num);font-weight:700">${fmtEok(recentJ)}</span><span class="muted">${fmtArea(main.area)} ${picked ? '관심 평형' : '전세 주력 평형'} 전세</span><span class="spacer"></span>${sparkline(main.series.map((s) => s.jeonseMa), 100, 28)}</div>
      ${w.area && !picked ? `<div class="muted" style="font-size:var(--fs-ui)">관심 평형 ${fmtArea(w.area)}은 최근 3년 시세로 볼 전세가 없어 전세가 가장 많은 평형으로 보여요</div>` : ''}
      <div class="row" style="font-size:var(--fs-sm);margin-top:6px">최고 보증금 대비 ${delta(recentJ / maxJ - 1)} · 전세가율 ${fmtPct(main.indicators.jeonseRatio, 0)}</div>
      <div class="muted" style="font-size:var(--fs-sm);margin-top:6px">${fmtArea(main.area)} 최근 전세 계약 ${fmtDate(last.date)} · 최근 3년 ${jr.length}건</div>`;
  }
  if (isStale(id)) return;
  if (changed.length) metrics.track('watch_change_available', { b: buildId(), c: changed.length, t: changed.reduce((a, b) => a + b, 0) });
  if (list.length < 2) return;
  compareChart(cmp.filter(Boolean));
}

// 관심단지 비교: 단지마다 범주 색을 순서대로 고정 (최대 6개)
const CMP_MAX = 6;
function compareChart(items) {
  const canvas = document.getElementById('cmp');
  if (!canvas || items.length < 2) return;
  const colors = items.map((_, i) => css(`--series-${i + 1}`));
  document.getElementById('cmpLegend').innerHTML = legend(items.map((it, i) => [esc(it.name), colors[i]]));
  const yms = items[0].series.map((r) => r.ym);
  const data = (mode) => items.map((it) => {
    const base = it.series.find((r) => r.v != null)?.v;
    return it.series.map((r) => (r.v == null ? null : mode === 'idx' ? (r.v / base) * 100 : r.v));
  });
  let mode = 'ppy';
  const chart = makeChart(canvas, {
    type: 'line',
    data: { labels: yms.map(fmtYm), datasets: items.map((it, i) => ({ label: it.name, data: data(mode)[i], borderColor: colors[i], backgroundColor: colors[i], borderWidth: 2, pointRadius: 0, tension: 0.25, spanGaps: true })) },
    options: {
      layout: { padding: { right: Math.min(160, 12 + Math.max(...items.map((it) => it.name.length)) * 12) } },
      interaction: { mode: 'index', intersect: false },
      scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8, maxRotation: 0 } }, y: { ticks: { callback: (v) => (mode === 'idx' ? v : fmtMan(v)) } } },
      plugins: { tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${c.raw == null ? '–' : mode === 'idx' ? c.raw.toFixed(1) : fmtMan(c.raw)}` } } },
    },
    plugins: [endLabels],
  });
  app.querySelectorAll('#cmpMode button').forEach((b) => b.addEventListener('click', () => {
    mode = b.dataset.m;
    app.querySelectorAll('#cmpMode button').forEach((x) => x.classList.toggle('on', x === b));
    data(mode).forEach((d, i) => { chart.data.datasets[i].data = d; });
    chart.update('none');
  }));
}

// 내 재무 프로필 (로드맵 22번). 평문은 이 기기 브라우저에만 저장한다. 서버에는 비밀번호로 암호화한 상자만 보낸다(profileVault). 측정에는 보내지 않는다
const PROFILE_KEY = 'homeTrend.profile';
// 저장 시각(ISO, UTC) → 이 기기 시간대의 26.12.10 09:05
const fmtLocalTime = (iso) => {
  const t = new Date(iso || NaN);
  if (Number.isNaN(+t)) return '–';
  const z = (n) => String(n).padStart(2, '0');
  return `${String(t.getFullYear()).slice(2)}.${z(t.getMonth() + 1)}.${z(t.getDate())} ${z(t.getHours())}:${z(t.getMinutes())}`;
};
const pfSame = (a, b) => JSON.stringify({ ...window.Profile.normalize(a), updated: null }) === JSON.stringify({ ...window.Profile.normalize(b), updated: null });
const profileStore = {
  get() {
    let p;
    try { p = window.Profile.normalize(JSON.parse(localStorage.getItem(PROFILE_KEY))); } catch (_) { return window.Profile.normalize(null); }
    // 예전에는 이 답을 전세 계산 칸에서 받았다. 아직 여기서 답하지 않았으면 그 답을 쓴다
    if (p.depositNet != null) return p;
    try { return JSON.parse(localStorage.getItem('homeTrend.jeonse'))?.net === true ? { ...p, depositNet: true } : p; } catch (_) { return p; }
  },
  // 입력이 실제로 바뀌었을 때만 저장 시각을 바꾸고 암호화해 보낸다
  set(p) {
    if (pfSame(p, this.get()) && localStorage.getItem(PROFILE_KEY)) return true;
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify({ ...window.Profile.normalize(p), updated: new Date().toISOString() })); } catch (_) { return false; }
    profileVault.seal();
    return true;
  },
  // 다른 기기에서 받은 값: 저장 시각을 그대로 두고, 다시 암호화하지 않는다
  put(p) { try { localStorage.setItem(PROFILE_KEY, JSON.stringify(window.Profile.normalize(p))); return true; } catch (_) { return false; } },
  // 마지막으로 맞춘 사본(vaultBase의 평문)도 연결·잠금 상태와 관계없이 지운다. 동기화가 켜져 있으면 빈 내 조건을 암호화해 다른 기기도 지운다.
  // 기준 상자(암호문)는 남겨 지운 값을 충돌 없이 보낸다
  clear() {
    try { localStorage.removeItem(PROFILE_KEY); } catch (_) { /* 저장 불가 */ }
    const at = profileVault.base()?.box || null;
    profileVault.setBase(at ? { p: null, box: at } : null);
    profileVault.seal(at);
  },
};

// 이 기기의 암호화 키 (IndexedDB homeTrend/keys). 키는 내보낼 수 없는 CryptoKey라 값 자체를 꺼낼 수 없다
const keyStore = {
  db: null,
  open() {
    return (this.db ||= new Promise((ok, no) => {
      const r = indexedDB.open('homeTrend', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('keys');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    }).catch((e) => { this.db = null; throw e; }));
  },
  async run(mode, fn) {
    const db = await this.open();
    return new Promise((ok, no) => {
      const tx = db.transaction('keys', mode);
      const req = fn(tx.objectStore('keys'));
      tx.oncomplete = () => ok(req.result);
      tx.onerror = tx.onabort = () => no(tx.error);
    });
  },
  get(k) { return this.run('readonly', (s) => s.get(k)); },
  put(k, v) { return this.run('readwrite', (s) => s.put(v, k)); },
  del(k) { return this.run('readwrite', (s) => s.delete(k)); },
};

// 내 점수 가중치 (로드맵 26번). 내 조건처럼 이 브라우저에 두고, 암호화 동기화를 켜면 암호문만 보낸다
const WEIGHTS_KEY = 'homeTrend.weights';
const wtSame = (a, b) => JSON.stringify({ ...window.Score.normalizeWeights(a), updated: null }) === JSON.stringify({ ...window.Score.normalizeWeights(b), updated: null });
const weightStore = {
  get() { try { return window.Score.normalizeWeights(JSON.parse(localStorage.getItem(WEIGHTS_KEY))); } catch (_) { return window.Score.normalizeWeights(null); } },
  saved() { try { return !!localStorage.getItem(WEIGHTS_KEY); } catch (_) { return false; } },
  set(w) {
    if (wtSame(w, this.get()) && this.saved()) return true;
    try { localStorage.setItem(WEIGHTS_KEY, JSON.stringify(window.Score.normalizeWeights({ ...w, updated: new Date().toISOString() }))); } catch (_) { return false; }
    weightVault.seal();
    return true;
  },
  put(w) { try { localStorage.setItem(WEIGHTS_KEY, JSON.stringify(window.Score.normalizeWeights(w))); return true; } catch (_) { return false; } },
};

// 내 조건·가중치·임장 메모 암호화 동기화 (로드맵 22번 2단계, 26번, 27번). 동기화 코드의 x:profile·x:weights·x:memo:<지역>:<단지 키> 항목에 암호문 상자만 둔다
// - 키(vaultKey, 모든 항목이 같이 쓴다): 비밀번호 + 상자의 salt·반복 횟수 → PBKDF2 → AES-GCM. 기기마다 비밀번호를 한 번 넣으면 IndexedDB에 키를 둔다
// - base { p, box }: 이 기기 값이 마지막으로 맞춰진 상자(box)와 그 내용(p). 암호화해 보냈거나 받아서 열 때 바뀐다
// - 입력할 때마다 그 값과 그때의 base.box를 함께 기록해 암호화한다(seal). 암호화가 끝났을 때 지금 상자가 그 상자이거나
//   이 기기가 만든 상자면 보낸다. 다른 기기의 상자로 바뀌었으면 받은 상자를 두고 이 입력을 충돌로 보류한다(가장 최근 입력이 남는다).
//   실행할 때가 아니라 입력할 때 기준을 잡아야, 암호화를 기다리는 동안 받은 상자를 기준으로 착각해 덮어쓰지 않는다
// - 받은 값과 지금 값이 다르고 지금 값이 base.p와도 다르면 이 기기에서 따로 입력한 값이라 '이 기기 값으로 바꾸기'를 묻는다(sync.hold 'vault')
// - locked: 서버 상자를 이 기기 키로 열 수 없음(비밀번호를 아직 넣지 않았거나 다른 기기에서 바꿈). 이때는 암호화해 보내지 않는다
const VAULT_ID = 'x:profile';
const WEIGHTS_ID = 'x:weights';
const boxId = (b) => (b && typeof b.ct === 'string' ? b.ct : null);
const vaultKey = {
  key: null, // { key: CryptoKey, salt, it, from: 이 기기에서 비밀번호를 바꿨으면 바꾸기 전 상자의 salt }
  memoryOnly: false, // IndexedDB에 둘 수 없어 이번 방문에만 기억
  loading: null,
  chain: Promise.resolve(), // 두 항목의 암호화·복호화를 차례로 한다 (비밀번호를 바꾸는 동안 옛 키로 만들지 않게)
  error: '',
  load() {
    return (this.loading ||= (async () => {
      try { const r = await keyStore.get('vault'); if (r?.key && r.salt && r.it) this.key = r; } catch (_) { /* IndexedDB 없음 */ }
    })());
  },
  async remember(k) {
    this.key = k;
    this.memoryOnly = false;
    try { await keyStore.put('vault', k); } catch (_) { this.memoryOnly = true; }
  },
  emit() { document.dispatchEvent(new Event('ht:vault')); },
  run(fn) {
    this.chain = this.chain.then(fn).catch((e) => { this.error = e.message; this.emit(); });
    return this.chain;
  },
};
// id: 동기화 항목, bases: 기준을 두는 곳 { get, set }, store: { get, put }, same·normalize: 값 비교와 정리,
// isEmpty: 이 기기에서 입력한 적이 없는 값, onValue: 받은 값을 화면에 바로 반영한다
// removable: 항목 자체를 지울 수 있다(임장 메모). 다른 기기가 지우면 이 기기에서도 지운다. 내 조건·가중치는 빈 값을 암호화해 보낸다
function makeVault({ id, bases, store, same, normalize, isEmpty, onValue, removable = false }) {
  return {
    id, store, isEmpty, removable,
    own: new Set(), // 이번 방문에 이 기기가 만들어 쓴 상자 (암호문으로 구별)
    get key() { return vaultKey.key; },
    set key(k) { vaultKey.key = k; },
    get chain() { return vaultKey.chain; },
    box() { return sealed.get(id); },
    fits(box) { return !!vaultKey.key && !!box && box.salt === vaultKey.key.salt && box.it === vaultKey.key.it; },
    locked() { const b = this.box(); return !!b && !this.fits(b); },
    base() { const b = bases.get(); return b && typeof b === 'object' && 'p' in b ? b : null; },
    setBase(b) { bases.set(b); },
    encrypt(p) { return window.Vault.seal(vaultKey.key.key, vaultKey.key, id, p); },
    // 지금 값을 암호화해 보낸다. 값과 기준 상자는 부른 때(입력한 때) 잡는다. expect: 기준 상자를 따로 정할 때(모두 지우기)
    seal(expect) {
      const code = sync.conf()?.code;
      const p = store.get();
      const at = expect !== undefined ? expect : this.base()?.box || null;
      return vaultKey.run(async () => {
        await vaultKey.load();
        // 연결 전 입력은 연결할 때(onConnected) 보낸다. 다른 항목이라도 잠겨 있으면 이 기기 키가 그 코드의 비밀번호가 아니므로 보내지 않는다
        const ready = () => !!code && sync.conf()?.code === code && !!vaultKey.key && !vaults.locked();
        if (!ready()) return;
        const base = this.base();
        if (this.box() && base?.p && same(p, base.p)) return; // 맞춰진 값과 같다 (새 IV로 다시 만들면 괜히 바뀐 것처럼 보인다)
        const next = await this.encrypt(p);
        if (removable && !vaults.room(id, next.ct.length)) throw new Error('임장 메모가 많아 동기화할 수 있는 크기를 넘었어요. 이 메모는 이 브라우저에만 저장했어요');
        if (ready()) this.keep(next, p, at); // 암호화하는 동안 다른 코드로 바꿨거나 다른 기기가 비밀번호를 바꿨으면 버린다. 입력은 이 브라우저에 있고 잠금을 풀 때 맞춘다
      });
    },
    // 지금 상자가 기준 상자이거나, 이 기기가 만든 상자이거나, 서버에 상자가 없으면 쓴다.
    // 아니면 그사이 다른 기기의 상자를 받은 것: 받은 상자를 그대로 두고 이 값은 충돌로 보류한다(같은 항목의 이전 보류를 바꾼다)
    keep(next, p, at) {
      const cur = this.box();
      if (cur && boxId(cur) !== boxId(at) && !this.own.has(boxId(cur))) {
        sync.hold('conflict', [{ id, v: next }], sync.conf());
        vaultKey.emit();
        return false;
      }
      this.own.add(boxId(next));
      sealed.set(id, next);
      // 저장 공간이 모자라 상자를 쓰지 못했는데 기준만 바꾸면, 다음에 '다른 기기가 지운 것'으로 잘못 본다
      if (boxId(this.box()) !== boxId(next)) throw new Error('이 브라우저의 저장 공간이 부족해 암호화한 값을 저장하지 못했어요');
      this.setBase({ p, box: next });
      return true;
    },
    // 항목 지우기 (removable). 평문은 바로 지우고, 지웠다는 표시(기준 { p: null, box: 지우기 전 상자 })를 남긴다.
    // 표시는 서버 상자를 지울 때까지 남아서, 그 전에 화면을 닫았거나 잠겨 있었어도 다음에 열거나 비밀번호를 넣을 때 이어서 지운다(bury·absorb)
    remove() {
      const at = this.base()?.box || null;
      store.put(normalize(null));
      this.setBase(at || this.box() ? { p: null, box: at } : null);
      return vaultKey.run(() => this.bury());
    },
    // 지웠다는 표시가 남아 있고 그 뒤 새로 쓰지 않았다
    dead() { const b = this.base(); return removable && !!b && b.p === null && isEmpty(store.get()); },
    // 기준 상자와 같을 때만 지운다. 다른 기기가 그사이 고쳤으면 그 값을 보여 주고 확인을 받는다
    async bury() {
      await vaultKey.load();
      if (!this.dead() || !sync.conf() || !vaultKey.key || vaults.locked()) return;
      const cur = this.box();
      if (cur && boxId(cur) !== boxId(this.base().box) && !this.own.has(boxId(cur))) { this.absorb(); return; }
      if (cur) sealed.set(id, null);
      this.setBase(null);
    },
    // 서버에서 받은 상자를 연다
    absorb() {
      return vaultKey.run(async () => {
        await vaultKey.load();
        const box = this.box();
        if (!box) {
          if (!removable) return;
          // 다른 기기가 지웠다. 이 기기에서 따로 고친 값(기준과 다름)은 남긴다
          const b = this.base();
          if (b?.p && same(store.get(), b.p)) { store.put(normalize(null)); onValue(); }
          this.setBase(null);
          return;
        }
        if (!this.fits(box)) return vaultKey.emit(); // 비밀번호가 필요하다
        let got;
        try { got = normalize(await window.Vault.open(vaultKey.key.key, id, box)); } catch (_) {
          // 메모 하나가 깨졌다고 다른 항목까지 잠그지 않는다
          if (removable) vaultKey.error = `${sealedName(id)}: 받은 값을 열지 못했어요`; else vaultKey.key = null;
          return vaultKey.emit();
        }
        const current = () => boxId(this.box()) === boxId(box); // 여는 동안 연결을 끊거나 다른 상자를 받았으면 이 값은 버린다
        if (!current()) return;
        const mine = store.get();
        const base = this.base();
        if (this.dead()) {
          if (boxId(base.box) === boxId(box)) return this.bury();
          sync.hold('conflict', [{ id, v: null }], sync.conf());
        }
        if (!same(got, mine)) {
          // 이 기기에서 따로 입력한 값(마지막으로 맞춘 값과 다름): 다른 기기 값을 보여 주고, 이 기기 값으로 바꿀지 묻는다.
          // 이미 보류 중인 이 기기 값이 있으면 그것을 그대로 둔다. 아직 암호화를 기다리는 입력은 그 seal이 충돌로 보류한다
          const pending = sync.held()?.changes.some((c) => c.id === id);
          if (!pending && !isEmpty(mine) && !(base?.p && same(mine, base.p))) {
            const v = await this.encrypt(mine);
            if (!current()) return;
            if (!same(store.get(), mine)) { this.absorb(); return; } // 암호화하는 동안 또 입력했다: 다시 판정
            sync.hold('vault', [{ id, v }], sync.conf());
          }
          store.put(got);
          onValue();
        }
        this.setBase({ p: got, box });
        vaultKey.emit();
      });
    },
  };
}
// 기준을 항목마다 localStorage 키 하나에 둔다
const baseAt = (k) => ({
  get() { try { return JSON.parse(localStorage.getItem(k)); } catch (_) { return null; } },
  set(b) { try { if (b) localStorage.setItem(k, JSON.stringify(b)); else localStorage.removeItem(k); } catch (_) { /* 저장 불가 */ } },
});
const redraw = (views) => () => { if (views.test(location.hash)) route(); }; // 이 값으로 계산하는 화면
const redrawProfile = redraw(/^#\/(me|find|score|compare)(\/|$)/);
const profileVault = makeVault({ id: VAULT_ID, bases: baseAt('homeTrend.vaultBase'), store: profileStore, same: pfSame, normalize: (v) => window.Profile.normalize(v), isEmpty: (p) => window.Profile.isEmpty(p), onValue: () => { redrawProfile(); state.redrawBudget?.(); } });
const weightVault = makeVault({ id: WEIGHTS_ID, bases: baseAt('homeTrend.weightsBase'), store: weightStore, same: wtSame, normalize: (v) => window.Score.normalizeWeights(v), isEmpty: () => !weightStore.saved(), onValue: redraw(/^#\/(score|compare)(\/|$)/) });

// 임장 메모 (로드맵 27번, 형식은 lib/memo.js). homeTrend.memos에 { 'x:memo:<지역>:<단지 키>': 메모 }로 두고, 항목마다 암호문 상자 하나를 맞춘다
const MEMO_KEY = 'homeTrend.memos';
const memoId = (code, key) => `x:memo:${code}:${key}`;
const MEMO_ID = /^x:memo:(\d{5}):([^|]+\|.+)$/; // 서버가 받는 형식 (sync.mjs parseId)
const isMemoId = (id) => MEMO_ID.test(id) && id.length <= 160 && id.length - 'x:memo:00000:'.length <= 120;
const memoMap = (k) => ({
  all() { try { const v = JSON.parse(localStorage.getItem(k)); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch (_) { return {}; } },
  set(id, x) {
    const v = this.all();
    if (x) v[id] = x; else delete v[id];
    try { if (Object.keys(v).length) localStorage.setItem(k, JSON.stringify(v)); else localStorage.removeItem(k); return true; } catch (_) { return false; }
  },
});
const memoRows = memoMap(MEMO_KEY);
const memoBases = memoMap('homeTrend.memoBase');
const memoChanged = () => document.dispatchEvent(new Event('ht:memo'));
const memoStore = {
  timers: new Map(),
  get(id) { const v = memoRows.all(); return window.Memo.normalize(Object.hasOwn(v, id) ? v[id] : null); },
  put(id, m) { const v = window.Memo.normalize(m); return memoRows.set(id, window.Memo.isEmpty(v) ? null : v); },
  // 최근에 고친 순
  list() {
    return Object.entries(memoRows.all()).filter(([id]) => isMemoId(id)).map(([id, m]) => { const [, code, key] = MEMO_ID.exec(id); return { id, code, key, memo: window.Memo.normalize(m) }; })
      .sort((a, b) => (b.memo.updated || '').localeCompare(a.memo.updated || ''));
  },
  // 입력할 때마다 이 브라우저에 바로 저장하고, 암호화는 잠시 모아서 한다. 다 지우면 항목을 지운다
  save(id, m) {
    if (window.Memo.same(m, this.get(id))) return true;
    if (window.Memo.isEmpty(window.Memo.normalize(m))) { this.remove(id); return true; }
    if (!this.put(id, { ...m, updated: new Date().toISOString() })) return false;
    clearTimeout(this.timers.get(id));
    if (isMemoId(id)) this.timers.set(id, setTimeout(() => this.flush(id), 600));
    return true;
  },
  flush(id) {
    for (const k of id ? [id] : [...this.timers.keys()]) {
      if (!this.timers.has(k)) continue;
      clearTimeout(this.timers.get(k));
      this.timers.delete(k);
      memoVaults.of(k).seal();
    }
  },
  remove(id) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    return memoVaults.of(id).remove();
  },
};
const memoVaults = {
  cache: new Map(), // 이번 방문에 만든 상자 기록(own)을 지키려고 다시 만들지 않는다
  of(id) {
    if (!this.cache.has(id)) {
      this.cache.set(id, makeVault({
        id, removable: true, onValue: memoChanged,
        bases: { get: () => { const v = memoBases.all(); return Object.hasOwn(v, id) ? v[id] : null; }, set: (b) => memoBases.set(id, b) },
        store: { get: () => memoStore.get(id), put: (m) => memoStore.put(id, m) },
        same: (a, b) => window.Memo.same(a, b), normalize: (v) => window.Memo.normalize(v), isEmpty: (m) => window.Memo.isEmpty(m),
      }));
    }
    return this.cache.get(id);
  },
  // 이 기기에 있거나, 서버에서 받았거나, 확인을 기다리는 메모
  all() {
    const ids = [...this.cache.keys(), ...Object.keys(memoRows.all()), ...Object.keys(memoBases.all()), ...Object.keys(sealed.read()), ...(sync.held()?.changes || []).map((c) => c.id)];
    return [...new Set(ids)].filter(isMemoId).map((id) => this.of(id));
  },
};
const SEALED_TOTAL = 184 * 1024; // 코드 하나의 암호문 합계 (서버 상한 MAX_SECRET_TOTAL 192KB보다 조금 작게). 넘으면 요청 전체가 거부된다
const vaults = {
  get all() { return [profileVault, weightVault, ...memoVaults.all()]; },
  known: (id) => id === VAULT_ID || id === WEIGHTS_ID || isMemoId(id),
  locked() { return Object.entries(sealed.read()).some(([id, b]) => this.known(id) && !profileVault.fits(b)); }, // 키는 모든 항목이 같이 쓴다
  // 이 항목의 상자를 n글자로 바꿔도 서버 상한 안인지
  room(id, n) { return Object.entries(sealed.read()).reduce((a, [k, b]) => a + (k === id ? 0 : b?.ct?.length || 0), n) <= SEALED_TOTAL; },
  // 비밀번호의 기준이 되는 상자. 비밀번호를 정하거나 바꾸면 내 조건 상자는 늘 새로 만들므로 그 키가 지금 비밀번호다
  anchor() { return profileVault.box() ? profileVault : weightVault; },
  // 기다리는 암호문을 보내도 되는지: 기준 상자와 같은 키이거나, 이 기기가 바로 그 키에서 비밀번호를 바꾼 새 키일 때
  usable(box) {
    const a = this.anchor().box(), k = vaultKey.key;
    return !a || (a.salt === box.salt && a.it === box.it) || (!!k?.from && box.salt === k.salt && a.salt === k.from);
  },
  // 확인을 기다리는 암호문을 새 키(to)로 다시 만든다. open(상자): 시도할 옛 키 목록. 열 수 없는 것은 그대로 둔다
  async resealHeld(to, open) {
    const done = new Map();
    for (const { id, v: box } of sync.held()?.changes || []) {
      if (!box || !this.known(id) || (box.salt === to.salt && box.it === to.it)) continue;
      for (const k of await open(box)) {
        try { done.set(boxId(box), await window.Vault.seal(to.key, to, id, await window.Vault.open(k, id, box))); break; } catch (_) { /* 다음 키 */ }
      }
    }
    return () => { // 바꾸는 순간의 목록에 적용한다
      const h = sync.held();
      if (h && done.size) sync.write(sync.HELD, { ...h, changes: h.changes.map((c) => ({ ...c, v: done.get(boxId(c.v)) || c.v })) });
    };
  },
  // 처음 정하기·바꾸기: 새 salt로 키를 만들고 지금 이 기기 값으로 서버 상자를 바꾼다(다른 기기는 새 비밀번호를 넣어야 한다)
  // 기준은 누른 때 보이던 상자다('비밀번호를 잊었어요'는 그 상자를 덮어쓴다). 새 상자를 모두 만든 뒤 한꺼번에 바꾸고,
  // 그동안 다른 기기의 상자를 받았으면 아무것도 바꾸지 않고 다시 하게 한다
  // 가중치는 고친 적도 서버 상자도 없으면 보내지 않는다. 이 기기에 없는 메모의 상자는 새 비밀번호로 열 수 없으므로 지운다
  async setPassword(pw) {
    const code = sync.conf()?.code;
    const at = new Map(this.all.map((v) => [v, v.box()]));
    const salt = window.Vault.newSalt();
    const it = window.Vault.ITER;
    const key = await window.Vault.deriveKey(pw, salt, it);
    let error = null;
    await vaultKey.run(async () => {
      try {
        await vaultKey.load();
        const old = vaultKey.key;
        const next = { key, salt, it, from: this.anchor().box()?.salt || null };
        const made = [], gone = [];
        let size = 0;
        for (const v of this.all) {
          if (v === weightVault && !v.box() && !weightStore.saved()) continue;
          const p = v.store.get();
          if (v.removable && v.isEmpty(p)) { if (v.box()) gone.push(v); continue; }
          const box = await window.Vault.seal(key, next, v.id, p);
          size += box.ct.length;
          if (v.removable && size > SEALED_TOTAL) { size -= box.ct.length; if (v.box()) gone.push(v); continue; } // 넘치는 메모는 이 브라우저에만 둔다
          made.push([v, p, box]);
        }
        const commitHeld = await this.resealHeld(next, () => (old ? [old.key] : []));
        const moved = (v) => { const cur = v.box(); return cur ? boxId(cur) !== boxId(at.get(v)) && !v.own.has(boxId(cur)) : !!at.get(v); }; // 다른 기기가 지운 것도 바뀐 것이다
        if (sync.conf()?.code !== code || this.all.some(moved)) throw new Error('그사이 다른 기기의 변경을 받아 비밀번호를 바꾸지 않았어요. 다시 해 주세요');
        const saved = vaultKey.remember(next); // 키는 바로 바뀌고 IndexedDB 저장만 기다린다
        for (const v of gone) { sealed.set(v.id, null); v.setBase(null); } // 먼저 지워 자리를 만든다
        // 그동안 이 기기에서 고친 값은 뒤에 기다리는 seal이 새 키로 다시 보낸다. 지운 메모는 되살리지 않는다
        for (const [v, p, box] of made) { if (v.dead()) { sealed.set(v.id, null); v.setBase(null); } else v.keep(box, p, v.box()); }
        commitHeld();
        await saved;
      } catch (e) { error = e; }
      vaultKey.emit();
    });
    if (error) throw error;
  },
  // 다른 기기에서 정한 비밀번호 넣기: 기준 상자(anchor)가 열리면 그 키를 기억하고 값을 받는다
  // 다른 상자가 그 키와 맞지 않으면(예전 화면을 연 기기가 한쪽만 다시 암호화함) 옛 키나 같은 비밀번호로 열어 기준 키로 다시 만든다
  // 기준 상자가 이미 이 기기 키로 열리면 키는 그대로 둔다. 가중치만 예전 비밀번호로 잠겼을 때 비밀번호가 되돌아가지 않게
  async unlock(pw) {
    await vaultKey.load();
    const old = vaultKey.key;
    const memo = new Map();
    const derive = (box) => { const id = `${box.salt}|${box.it}`; if (!memo.has(id)) memo.set(id, window.Vault.deriveKey(pw, box.salt, box.it)); return memo.get(id); };
    const target = this.anchor().locked() ? this.anchor() : this.all.find((v) => v.locked());
    if (!target) throw new Error('받은 암호문이 없어요');
    const lockedBox = target.box();
    const key = await derive(lockedBox);
    try { await window.Vault.open(key, target.id, lockedBox); } catch (_) { throw new Error('비밀번호가 맞지 않아요'); }
    if (target === this.anchor()) await vaultKey.remember({ key, salt: lockedBox.salt, it: lockedBox.it });
    const keysFor = async (box) => [old?.key, await derive(box)].filter(Boolean);
    (await this.resealHeld(vaultKey.key, keysFor))();
    for (const v of this.all) {
      const box = v.box();
      if (box && !v.fits(box)) {
        for (const k of await keysFor(box)) {
          let p;
          try { p = await window.Vault.open(k, v.id, box); } catch (_) { continue; }
          const again = await v.encrypt(p);
          if (boxId(v.box()) === boxId(box)) {
            if (v.dead() && boxId(v.base().box) === boxId(box)) v.setBase({ p: null, box: again }); // 내용이 그대로면 지웠다는 표시도 이어 간다
            v.own.add(boxId(again));
            sealed.set(v.id, again);
          }
          break;
        }
      }
      await v.absorb();
    }
    for (const v of memoVaults.all()) if (v.dead()) await vaultKey.run(() => v.bury()); // 뒤의 상자가 아직 잠겨 있어 위에서 지우지 못한 메모
    for (const v of this.all) if (!v.box() && !v.isEmpty(v.store.get())) await v.seal(null); // 이 기기에만 있던 값
  },
  async forget() {
    vaultKey.key = null;
    try { await keyStore.del('vault'); } catch (_) { /* IndexedDB 없음 */ }
    this.all.forEach((v) => { if (!v.dead()) v.setBase(null); });
    vaultKey.emit();
  },
  // 암호화하기 전에 화면을 닫아 보내지 못한 메모와 끝내지 못한 지우기를 이어서 한다 (사이트를 열 때 한 번)
  async resume() {
    await vaultKey.load();
    if (!sync.conf() || !vaultKey.key || this.locked()) return;
    for (const v of memoVaults.all()) if (v.dead()) vaultKey.run(() => v.bury());
    for (const { id, memo } of memoStore.list()) {
      const v = memoVaults.of(id), b = v.base();
      if (!(b?.p && window.Memo.same(b.p, memo))) v.seal();
    }
  },
};
sync.usable = (id, box) => vaults.usable(box);
sync.onDropped = () => vaults.all.forEach((v) => { v.setBase(null); v.own.clear(); });
sync.onRotated = () => { if (profileVault.box()) profileVault.seal(); if (weightStore.saved()) weightVault.seal(); memoStore.list().forEach((m) => memoVaults.of(m.id).seal()); };
sync.onSealed = (ids) => { for (const id of ids) (id === VAULT_ID ? profileVault : id === WEIGHTS_ID ? weightVault : isMemoId(id) ? memoVaults.of(id) : null)?.absorb(); };
// 코드를 만들었거나, 연결한 코드에 아직 값이 없을 때만 올린다(있으면 absorb가 받아서 맞춘다)
sync.onConnected = () => {
  if (!profileVault.box()) profileVault.seal(null);
  if (!weightVault.box() && weightStore.saved()) weightVault.seal(null);
  for (const { id } of memoStore.list()) if (!memoVaults.of(id).box()) memoVaults.of(id).seal(null);
};
// 설명 버튼이 입력칸보다 앞에 있어서, for로 이어 주지 않으면 이름표가 버튼에 붙는다
const pfMoney = (name, label, v, hint = '') => `<label class="pf-field" for="pf-${name}"><span>${label}${hint ? ` ${tip(hint)}` : ''}</span>
  <span class="pf-input"><input type="text" inputmode="numeric" id="pf-${name}" name="${name}" value="${esc(v ?? '')}" placeholder="0" autocomplete="off"><em>만원</em></span>
  <small class="muted" data-eok="${name}">${window.Profile.normalize({ cash: v }).cash ? fmtEok(window.Profile.normalize({ cash: v }).cash) : ''}</small></label>`;
const pfCheck = (name, label, on, hint = '') => `<label class="pf-check"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}> ${label}${hint ? ` ${tip(hint)}` : ''}</label>`;
const pfSelect = (name, label, cur, opts) => `<label class="pf-field"><span>${label}</span><select name="${name}">${opts.map(([v, l]) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
const pfCount = (name, label, v) => pfSelect(name, label, v ?? '', [['', '선택'], ...[0, 1, 2, 3, 4].map((n) => [n, `${n}${n === 4 ? '+' : ''}`])]);

async function viewProfile([preCode, prePrice, preArea, preJeonse, preN, preDate, prePlace] = []) {
  const Pf = window.Profile;
  const Ln = window.Loan;
  let p = profileStore.get();
  let rows = p.loans.map((l) => ({ ...l }));
  const loanRow = (l, i) => `<div class="pf-loan" data-i="${i}">
    ${pfSelect(`loan.${i}.kind`, '종류', l.kind, Object.entries(Pf.LOAN_KINDS))}
    ${pfMoney(`loan.${i}.balance`, '잔액', l.balance)}
    <label class="pf-field"><span>금리</span><span class="pf-input"><input type="text" inputmode="decimal" name="loan.${i}.rate" value="${esc(l.rate ?? '')}" placeholder="0.0" autocomplete="off"><em>%</em></span></label>
    ${pfMoney(`loan.${i}.monthly`, '월 상환액', l.monthly, '이자와 원금을 합쳐 매달 내는 돈이에요. 소득 대비 상환 비율에 써요.')}
    <button type="button" class="btn pf-del" data-del="${i}" aria-label="이 대출 지우기">지우기</button>
  </div>`;
  // 보증금과 전세대출 잔액을 모두 넣었을 때만 묻는다
  const netHtml = () => (Pf.summary(p).askNet ? pfSelect('depositNet', '위 보증금에 전세대출이 들어 있나요?', p.depositNet === true ? 'yes' : 'no', [['no', '들어 있어요 (갚을 돈을 빼고 계산)'], ['yes', '대출을 빼고 넣었어요']]) : '');
  const form = () => `
    <section class="pf-sec"><h3>가진 돈</h3><div class="pf-grid">
      ${pfMoney('cash', '바로 쓸 수 있는 현금', p.cash, '예금·적금·주식처럼 계약금·잔금에 쓸 수 있는 돈이에요.')}
      ${pfMoney('deposit', '돌려받을 전세 보증금', p.deposit, '지금 사는 집에서 돌려받을 보증금 전액이에요. 전세대출이 있으면 아래 ‘지금 갚고 있는 대출’에 잔액을 넣어 주세요. 갚을 돈을 빼고 계산해요.')}
      <div id="pfNet">${netHtml()}</div>
    </div></section>
    <section class="pf-sec"><h3>소득</h3><div class="pf-grid">
      ${pfMoney('income', '본인 연소득 (세전)', p.income, '대출 심사에서 보는 소득이에요. 근로소득은 원천징수영수증의 총급여를 넣어요.')}
      ${pfMoney('spouseIncome', '배우자 연소득 (세전)', p.spouseIncome)}
    </div><details class="pf-more" ${[p.incomePrev, p.incomePrev2, p.spousePrev, p.spousePrev2].some((v) => v != null) ? 'open' : ''}><summary>소득이 한 해 사이 ${Ln.RULES.incomeReview.avg2}% 넘게 늘었나요? 지난 소득도 넣어 주세요</summary>
      <p class="muted pf-lead">${fmtDate(Ln.RULES.incomeReview.from)}부터 은행은 크게 늘어난 소득을 그대로 인정하지 않고 2~3년 평균으로 봐요(금융감독원 예고안). 위에 2026년 소득을 넣었다면 한 해 전은 2025년, 두 해 전은 2024년이에요.</p>
      <div class="pf-grid">
      ${pfMoney('incomePrev', '본인, 한 해 전 연소득', p.incomePrev)}
      ${pfMoney('incomePrev2', '본인, 두 해 전 연소득', p.incomePrev2)}
      ${pfMoney('spousePrev', '배우자, 한 해 전 연소득', p.spousePrev, '배우자 소득을 합산할 때만 써요.')}
      ${pfMoney('spousePrev2', '배우자, 두 해 전 연소득', p.spousePrev2)}
    </div></details>${pfCheck('joint', '대출 심사에 배우자 소득 합산', p.joint, '배우자의 소득과 대출을 함께 봐요. 합산하려면 배우자의 대출도 기존 대출에 넣어 주세요. 배우자가 갚는 대출이 많으면 빌릴 수 있는 돈이 오히려 줄 수도 있어요.')}</section>
    <section class="pf-sec"><div class="row"><h3>지금 갚고 있는 대출</h3><span class="spacer"></span>${rows.length < Pf.LOANS_MAX ? '<button type="button" class="btn" id="pfAddLoan">대출 추가</button>' : ''}</div>
      ${rows.length ? rows.map(loanRow).join('') : '<p class="muted" style="margin:0">없으면 비워 두세요.</p>'}</section>
    <section class="pf-sec"><h3>주택·가구</h3><div class="pf-grid">
      ${pfCount('homes', '세대가 가진 주택 수', p.homes)}
      ${pfCount('kids', '미성년 자녀 수', p.kids)}
      ${pfSelect('newlywed', '신혼가구', p.newlywed == null ? '' : p.newlywed ? 'yes' : 'no', [['', '선택'], ['yes', '혼인 7년 이내·3개월 안 결혼 예정'], ['no', '해당 없음']])}
      ${pfMoney('assets', '순자산 (부부 합산)', p.assets, '부동산·보증금·예금·자동차 등에서 빚을 뺀 금액이에요. 디딤돌·신생아 특례 대출의 자산 요건을 판정할 때만 써요.')}
    </div><div class="pf-checks">
      ${pfCheck('firstTime', '생애최초 주택 구입', p.firstTime, '세대원 모두 지금까지 주택을 가진 적이 없을 때예요. 규제지역에서 더 많이 빌릴 수 있고, 12억 이하 집은 취득세도 깎아 줘요.')}
      ${pfCheck('under40', '집을 살 때 40세 미만', p.under40, '생애최초로 사는 집의 취득세를 200만 원 대신 300만 원까지 깎아 줘요. 둘이 함께 사면 합쳐서 300만 원이에요.')}
      ${pfCheck('live', '실거주 목적', p.live, '토지거래허가구역에서는 실거주 의무가 있고, 생애최초 대출은 전입 의무가 있어요.')}
      ${pfCheck('married', '기혼', p.married)}
      ${pfCheck('newborn', '최근 2년 안 출산', p.newborn, '신생아 특례 대출 자격을 판정할 때 써요.')}
    </div></section>
    <section class="pf-sec"><h3>새로 받을 대출</h3><div class="pf-grid">
      ${pfSelect('term', '대출 기간', p.term, Pf.TERMS.map((t) => [t, `${t}년`]))}
      ${pfSelect('rateType', '금리 유형', p.rateType, Object.entries(Pf.RATE_TYPES))}
    </div></section>`;
  const summaryHtml = () => {
    const s = Pf.summary(p);
    const inc = Ln.dsrIncome(p);
    const averaged = !!inc?.active && inc.changed;
    const I = Ln.RULES.incomeReview;
    // 매매가를 넣지 않아도 보이게 계산 결과가 아니라 요약에 둔다
    const incNotes = !inc ? [] : [
      inc.noPrev && `${inc.people.filter((x) => x.noPrev).map((x) => x.who).join('·')} 소득이 한 해 사이 ${I.avg2}% 넘게 늘었다면 아래 소득 칸에 지난 소득도 넣어 주세요. ${fmtDate(I.from)}부터 은행이 인정하는 소득이 줄어 덜 빌릴 수 있어요${I.confirmed ? '' : '(금융감독원 예고안)'}.`,
      inc.need && `${inc.people.filter((x) => x.need).map((x) => x.who).join('·')} 소득이 ${I.avg3}% 넘게 늘어 두 해 전 소득도 필요해요. ${fmtDate(I.from)}부터의 소득은 2년 평균으로 봤고, 두 해 전 소득에 따라 더 줄 수 있어요.`,
      inc.gap && '소득이 없던 해는 평균에 넣지 않았어요. 휴직·복직이나 새로 취업한 경우는 은행에서 확인해야 해요.',
    ].filter(Boolean).map((text) => ({ level: 'info', text }));
    const notes = [...s.notes, ...incNotes];
    const kpi = (label, value, hint = '') => `<div class="kpi"><div class="label">${label}</div><div class="value">${value}</div>${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
    return `<div class="kpis">
      ${kpi('쓸 수 있는 돈', s.funds == null ? '–' : fmtEok(s.funds), s.repay ? `현금 + 돌려받을 보증금 − 갚을 전세대출 ${fmtEok(s.repay)}` : '현금 + 돌려받을 보증금')}
      ${kpi('대출 심사에 쓰는 연소득', inc == null ? '–' : fmtEok(Math.round(inc.now)), `${p.joint ? '배우자 합산' : '본인'}${averaged ? ` · 크게 늘어 ${inc.people.filter((x) => x.years > 1).map((x) => `${p.joint ? `${x.who} ` : ''}${x.years}년 평균`).join(', ')}으로 인정` : ''}`)}
      ${kpi('지금 갚고 있는 대출', s.debt ? fmtEok(s.debt) : s.debtYear ? '잔액 미입력' : '없음', s.debtYear ? `1년에 ${fmtEok(s.debtYear)} 갚아요${s.debtRatio == null ? '' : ` · 넣은 연소득의 ${fmtPct(s.debtRatio, 0)}`}` : '')}
    </div>
    ${notes.length ? `<ul class="pf-notes">${notes.map((n) => `<li class="${n.level}">${esc(n.text)}</li>`).join('')}</ul>` : ''}
    ${p.updated ? `<p class="muted pf-fine">마지막 저장 ${fmtLocalTime(p.updated)}</p>` : ''}`;
  };
  // 계산에 꼭 필요한 값이 비어 있으면 입력 칸을 펼쳐 두고, 다 넣었으면 접어 계산이 바로 보이게 한다
  const first = Pf.summary(p);
  const needInput = first.funds == null || first.income == null || !first.supported || first.notes.some((n) => n.level === 'need');
  app.innerHTML = `<div class="row"><h1>내 조건</h1><span class="spacer"></span><button type="button" class="btn" id="pfClear">모두 지우기</button></div>
    <p class="pf-private">이 값은 <b>이 기기의 브라우저에</b> 저장해요. 측정·공유 링크에는 넣지 않아요. 다른 기기와 맞추기를 켜면 이 브라우저에서 비밀번호로 암호화한 값만 서버로 보내요.</p>
    ${sync.available() ? '<div id="syncHeld"></div><p class="find-need" id="pfVaultHint" hidden></p>' : ''}
    <section class="card pf-mine"><h2>${icon('user-round')}1. 내 상황</h2>
      <div id="pfSummary">${summaryHtml()}</div>
      <details id="pfInputs" ${needInput ? 'open' : ''}><summary>내 상황 입력·고치기</summary>
        <form id="pfForm" autocomplete="off">${form()}</form></details></section>
    <div class="seg pf-mode" id="pfMode" role="group" aria-label="무엇을 계산할까요"><button type="button" data-m="sale">집을 살 때</button><button type="button" data-m="jeonse">전세로 살 때</button></div>
    <section class="card pf-calc" id="pfCalc"></section>
    ${sync.available() ? '<section class="card pf-vault" id="pfVault"></section>' : ''}`;
  const formEl = app.querySelector('#pfForm');
  const summaryEl = app.querySelector('#pfSummary');
  // 폼의 값 → 원래 입력(rows: 대출 줄은 비어 있어도 화면에 남긴다)과 정리한 프로필(p: 저장·계산용)
  const read = () => {
    const raw = { loans: rows.map(() => ({})), depositNet: p.depositNet }; // 묻는 칸이 잠시 없어져도 답은 남긴다
    for (const el of formEl.elements) {
      if (!el.name) continue;
      const v = el.type === 'checkbox' ? el.checked : el.value;
      const m = el.name.match(/^loan\.(\d+)\.(\w+)$/);
      if (m) raw.loans[+m[1]][m[2]] = v;
      else raw[el.name] = v;
    }
    return raw;
  };
  const save = (raw) => {
    rows = raw.loans;
    const ok = profileStore.set(raw);
    p = ok ? profileStore.get() : { ...Pf.normalize(raw), updated: null };
    summaryEl.innerHTML = summaryHtml() + (ok ? '' : '<p class="sync-warn">이 브라우저에 저장할 수 없어요(사생활 보호 모드 등). 이번 방문에만 계산에 써요.</p>');
    const net = formEl.querySelector('#pfNet');
    if (net && Pf.summary(p).askNet !== !!net.childElementCount) net.innerHTML = netHtml();
    renderCalc();
  };
  const sale = profileCalc(Ln, Pf, () => p);
  const jeonse = jeonseCalc(window.Jeonse, Pf, () => p);
  // 매매와 전세 계산은 한 자리에서 골라 본다. 고른 쪽은 이 브라우저에 기억한다
  const calc = () => (jeonse.on ? jeonse : sale);
  const renderCalc = () => calc().render();
  if (preCode === 'jeonse' && Number(prePrice) > 0) { // #/me/jeonse/<보증금>/<면적>/<건수>/<마지막 계약일>
    const n = Number(preJeonse);
    jeonse.set({
      on: true, renew: false, deposit: Math.round(Number(prePrice)), size: Number(preArea) > 85 ? 'l' : Number(preArea) <= 60 ? 's' : 'm',
      ref: Number.isInteger(n) && n > 0 && /^\d{4}-\d{2}-\d{2}$/.test(preN || '') ? { n, date: preN } : null,
    });
    history.replaceState(history.state, '', '#/me');
  } else if (preCode === 'jeonse') { // 전세 찾기에서 금액 없이 넘어온다
    jeonse.set({ on: true, renew: false });
    history.replaceState(history.state, '', '#/me');
  } else if (preCode && regionOf(preCode) && Number(prePrice) > 0) {
    // 전세 시세도 같은 단지·면적 값으로 바꾼다. 넘어온 값이 없으면 이전 단지의 값을 지운다
    const deposit = Math.round(Number(preJeonse)) || null;
    const n = Number(preN);
    jeonse.set({ on: false });
    sale.set({
      code: preCode, price: Math.round(Number(prePrice)), over85: Number(preArea) > 85, jeonse: deposit,
      jeonseRef: deposit && Number.isInteger(n) && n > 0 && /^\d{4}-\d{2}-\d{2}$/.test(preDate || '') ? { n, date: preDate } : null,
      // 보유세에 쓸 공시가격도 이 단지·면적 것으로 바꾼다. 공시가격은 계산 화면을 연 뒤에 받아 채운다
      official: null, officialRef: null, place: /^[^|]+\|[^|]*\|[^|]+$/.test(prePlace || '') && Number(preArea) > 0 ? { at: prePlace, area: preArea } : null,
    });
    history.replaceState(history.state, '', '#/me');
  }
  const calcEl = app.querySelector('#pfCalc');
  const modeEl = app.querySelector('#pfMode');
  const mountCalc = () => {
    modeEl.querySelectorAll('button').forEach((b) => { const on = (b.dataset.m === 'jeonse') === jeonse.on; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    calc().mount(calcEl);
  };
  modeEl.onclick = (e) => {
    const m = e.target.closest('button')?.dataset.m;
    if (!m || (m === 'jeonse') === jeonse.on) return;
    jeonse.set({ on: m === 'jeonse' });
    mountCalc();
  };
  for (const type of ['input', 'change']) calcEl.addEventListener(type, (e) => calc().onInput(e));
  mountCalc();
  formEl.addEventListener('input', (e) => {
    const t = e.target;
    if (t.inputMode === 'numeric') {
      const n = Pf.normalize({ cash: t.value }).cash;
      const out = formEl.querySelector(`[data-eok="${t.name}"]`);
      if (out) out.textContent = n ? fmtEok(n) : '';
    }
    save(read());
  });
  formEl.addEventListener('change', () => save(read()));
  formEl.addEventListener('submit', (e) => e.preventDefault());
  formEl.addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    const add = e.target.closest('#pfAddLoan');
    if (!del && !add) return;
    const raw = read();
    if (del) raw.loans.splice(+del.dataset.del, 1);
    else raw.loans.push({ kind: 'credit' });
    save(raw);
    formEl.innerHTML = form();
  });
  renderVault();
  renderHeld();
  app.querySelector('#pfClear').onclick = () => {
    if (!confirm(profileVault.key && sync.conf() ? '내 조건을 모두 지울까요? 암호화 동기화가 켜져 있어 다른 기기에서도 지워져요.' : '이 기기에 저장한 내 조건을 모두 지울까요?')) return;
    profileStore.clear();
    findStore.clear(); // 단지 찾기에 직접 넣은 예산도 재무 정보다
    jeonseStore.clear(); // 나이 구분이 들어 있다
    viewProfile();
  };
}

// 다른 기기와 맞추기 (로드맵 22번 2단계) 카드
function renderVault(msg = '') {
  const el = document.getElementById('pfVault');
  if (!el) return;
  const V = vaultKey;
  const pwForm = (id, label, confirm) => `<form class="row sync-row pf-pw" id="${id}">
      <input type="password" name="pw" placeholder="비밀번호 (${window.Vault.MIN_PASSWORD}자 이상)" autocomplete="${confirm ? 'new-password' : 'current-password'}" aria-label="비밀번호" required minlength="${window.Vault.MIN_PASSWORD}">
      ${confirm ? '<input type="password" name="pw2" placeholder="비밀번호 확인" autocomplete="new-password" aria-label="비밀번호 확인" required>' : ''}
      <button class="btn">${label}</button></form>`;
  const LOSS = '<p class="sync-warn">비밀번호는 서버로 보내지 않아 운영자도 찾아 줄 수 없어요. 잊으면 서버의 암호문은 열 수 없고, 각 기기에 저장된 값만 남아요. 그때는 한 기기에서 새 비밀번호를 정하면 그 기기 값으로 다시 맞춰요.</p>';
  let body;
  if (!sync.conf()) {
    body = '<p class="muted" style="margin:0">먼저 <a href="#/watch">관심단지</a> 화면에서 동기화 코드를 만들거나 다른 기기의 코드로 연결하세요. 연결하면 여기서 비밀번호를 정해 내 조건·점수 가중치·임장 메모도 맞출 수 있어요.</p>';
  } else if (!V.loading) {
    V.load().then(() => renderVault(msg));
    body = '<p class="muted" style="margin:0">확인하는 중…</p>';
  } else if (vaults.locked()) {
    body = `<p style="margin:0">${V.key && !vaults.anchor().locked() ? '점수 가중치나 임장 메모가 예전 비밀번호로 잠겨 있어요. 예전 비밀번호를 한 번 넣으면 지금 비밀번호로 맞춰요.' : V.key ? '다른 기기에서 비밀번호를 바꿨어요. 새 비밀번호를 넣어 주세요.' : '다른 기기에서 암호화해 둔 내 조건·점수 가중치·임장 메모가 있어요. 그 기기에서 정한 비밀번호를 넣으면 이 기기로 받아요.'}</p>
      ${pwForm('pfUnlock', '불러오기')}
      <details class="pf-reset"><summary>비밀번호를 잊었어요</summary>
        <p class="muted">새 비밀번호를 정하면 <b>이 기기의 내 조건·점수 가중치·임장 메모</b>로 서버 값을 바꿔요. 다른 기기는 새 비밀번호를 넣어야 하고, 서버에 있던 값은 사라져요.</p>
        ${pwForm('pfReset', '새 비밀번호로 덮어쓰기', true)}</details>`;
  } else if (V.key) {
    body = `<p style="margin:0">켜져 있어요. 내 조건, 점수 가중치나 임장 메모를 고치면 이 브라우저에서 암호화해 다른 기기와 맞춰요.${V.memoryOnly ? ' 이 브라우저는 키를 저장할 수 없어 이번 방문에만 기억해요.' : ''}</p>
      <div class="row sync-row"><button type="button" class="btn" data-vault="change">비밀번호 바꾸기</button><button type="button" class="btn" data-vault="forget">이 기기에서 잊기</button></div>
      <p class="muted" style="font-size:var(--fs-ui);margin:0">이 기기에서 잊으면 다시 비밀번호를 넣을 때까지 이 기기의 변경은 보내지 않아요. 입력한 값은 이 브라우저에 남아요.</p>
      <div id="pfChange" hidden>${pwForm('pfReset', '바꾸기', true)}<p class="muted" style="font-size:var(--fs-ui)">바꾸면 다른 기기에서도 새 비밀번호를 한 번 넣어야 해요.</p></div>`;
  } else {
    body = `<p style="margin:0">비밀번호를 정하면 내 조건·점수 가중치·임장 메모를 이 브라우저에서 암호화해 동기화 코드에 함께 둬요. 서버와 동기화 코드를 아는 사람은 암호문만 볼 수 있어요. 메모를 쓴 단지가 어디인지는 암호화하지 않아요.</p>
      ${pwForm('pfReset', '켜기', true)}${LOSS}`;
  }
  // 카드가 화면 맨 아래에 있어, 비밀번호를 넣어야 하면 위에서 알린다
  const hint = document.getElementById('pfVaultHint');
  if (hint) {
    hint.hidden = !(sync.conf() && V.loading && vaults.locked());
    hint.innerHTML = hint.hidden ? '' : '다른 기기와 맞추려면 비밀번호가 필요해요. <button type="button" class="btn">비밀번호 넣기</button>';
    const go = hint.querySelector('button');
    if (go) go.onclick = () => { el.scrollIntoView({ block: 'center' }); el.querySelector('#pfUnlock input')?.focus({ preventScroll: true }); };
  }
  el.innerHTML = `<h2>${icon('refresh-cw')}다른 기기와 맞추기</h2>${body}<p class="muted sync-msg" role="status" id="pfVaultMsg">${esc(msg || V.error)}</p>`;
  V.error = '';
  const say = (t) => { const m = el.querySelector('#pfVaultMsg'); if (m) m.textContent = t; };
  const busy = async (form, fn) => {
    const btn = form.querySelector('button');
    btn.disabled = true;
    say('암호화 키를 만드는 중… (몇 초 걸려요)');
    try { await fn(); } catch (err) { btn.disabled = false; say(err.message); }
  };
  el.querySelector('#pfUnlock')?.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(e.target, async () => { await vaults.unlock(e.target.pw.value); renderVault('불러왔어요.'); });
  });
  el.querySelector('#pfReset')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const { pw, pw2 } = e.target;
    if (pw.value.length < window.Vault.MIN_PASSWORD) return say(`비밀번호는 ${window.Vault.MIN_PASSWORD}자 이상이어야 해요.`);
    if (pw.value !== pw2.value) return say('두 비밀번호가 달라요.');
    if (vaults.locked() && !confirm('서버에 있는 내 조건·점수 가중치·임장 메모를 이 기기 값으로 바꿀까요? 서버에 있던 값은 되돌릴 수 없어요.')) return;
    busy(e.target, async () => { await vaults.setPassword(pw.value); renderVault('암호화해서 보냈어요. 다른 기기에서는 이 비밀번호를 한 번 넣으면 돼요.'); });
  });
  el.onclick = async (e) => {
    const act = e.target.closest('[data-vault]')?.dataset.vault;
    if (act === 'change') el.querySelector('#pfChange').hidden = false;
    if (act === 'forget' && confirm('이 기기에서 비밀번호(암호화 키)를 잊을까요? 입력한 내 조건·가중치·메모는 이 브라우저에 남아요.')) { await vaults.forget(); renderVault('이 기기에서 잊었어요.'); }
  };
}
document.addEventListener('ht:vault', () => { if (document.getElementById('pfVault')) renderVault(); renderHeld(); });

// 이 집, 살 수 있을까? (로드맵 23번, 예전 이름 '집값으로 계산'): 대출 가능액·필요 현금·월 부담. 입력은 이 기기 브라우저에만 둔다
const CALC_KEY = 'homeTrend.calc';
// 대출을 정한 기준. '○○ 한도에 걸림'처럼 쓴다
const BINDING = { ltv: '집값 기준 LTV', cap: '정부 규제', dsr: '소득 기준 DSR' };
function profileCalc(Ln, Pf, getProfile) {
  const read = () => { try { return JSON.parse(localStorage.getItem(CALC_KEY)) || {}; } catch (_) { return {}; } };
  let input = { code: '11680', price: null, rate: null, over85: false, other: null, repay: 'level', jeonse: null, jeonseRate: null, jeonseRef: null,
    official: null, officialRef: null, // 보유세에 쓸 공시가격(만원)과 그 출처 { name, prev }. 직접 넣은 값이면 officialRef가 null
    place: null, // 단지 화면에서 넘어와 공시가격을 아직 찾지 않은 단지 { at: '동|지번|이름', area }
    ...read() };
  let of = null, ofCode = null; // 고른 지역의 공시가격 자료와 그 지역 코드. 받지 못했으면 of가 null
  let missed = ''; // 공시가격을 찾지 못한 단지
  let rateRef = null; // 한국은행 주담대 평균 금리 [기준월, 값]
  let jRateRef = null; // 한국은행 전세자금대출 평균 금리
  let el = null;
  let drawn = ''; // 지금 그려 둔 결과
  const write = () => { try { localStorage.setItem(CALC_KEY, JSON.stringify(input)); } catch (_) { /* 저장 불가 */ } };
  // 빈 칸은 null(입력 안 함). 매매가는 양수만, 기타 비용은 0원도 받는다
  const num = (v, min = 1) => {
    const t = String(v ?? '').replace(/[,\s]/g, '');
    if (!t) return null;
    const n = Number(t);
    return Number.isFinite(n) && n >= min ? n : null;
  };
  const rate = () => input.rate ?? rateRef?.[1] ?? 4;
  const jRate = () => input.jeonseRate ?? jRateRef?.[1] ?? 4;
  const pct = (x, d = 0) => `${(x * 100).toFixed(d)}%`;
  const row = (label, v, cls = '') => `<tr class="${cls}"><td class="l">${label}</td><td>${v}</td></tr>`;

  // 한 달 몫 보유세 (로드맵 36번, 계산은 lib/holding.js). 공시가격을 모르고 지역 비율도 없으면 null
  const holdingOf = () => window.Holding.monthly({ price: input.price, official: input.official, prev: input.officialRef?.prev || 0, share: ofCode === input.code ? of?.share : null });
  function officialHint() {
    if (input.official != null) return `${fmtEok(input.official)}${input.officialRef ? ` · ${input.officialRef.name}의 ${window.Holding.RULES.year}년 공시가격` : ''}`;
    if (ofCode !== input.code) return '불러오는 중…';
    return `${missed ? `${missed}의 공시가격을 찾지 못했어요. ` : ''}${of?.share ? `비우면 이 지역 최근 거래에 맞춰 집값의 ${pct(of.share.v)}로 어림해요` : '넣으면 보유세까지 계산해요'}`;
  }
  function loadOfficial() {
    const code = input.code;
    getOfficial(code).then((d) => {
      if (input.code !== code || !el?.isConnected || !el.querySelector('[name="official"]')) return;
      of = d; ofCode = code;
      if (d && input.place) {
        const [dong, jibun, name] = input.place.at.split('|'), label = `${name} ${fmtArea(input.place.area)}`;
        const x = window.Holding.find(d.places, dong, jibun, input.place.area);
        if (!x) missed = label;
        else if (input.official == null) { input.official = x.mid; input.officialRef = { name: label, prev: x.prev }; }
        input.place = null;
        write();
      }
      const box = el.querySelector('[name="official"]');
      if (box !== document.activeElement) box.value = input.official ?? '';
      el.querySelector('[data-eok="official"]').textContent = officialHint();
      render();
    });
  }

  // 전세와 나란히 보기 (로드맵 19번). 어느 쪽이 유리하다는 결론은 내지 않는다
  function jeonseHtml(s, r, hold) {
    if (!input.jeonse) return '<p class="muted pf-sub">전세 보증금을 넣으면 같은 돈으로 전세에 살 때 매달 내는 이자를 나란히 보여 줘요.</p>';
    if (s.funds == null) return '<p class="muted pf-sub">전세와 비교하려면 위 ‘내 상황’에 가진 돈을 넣어 주세요.</p>';
    const j = Ln.jeonseCost(s.funds, input.jeonse, jRate());
    const line = (label, a, b, cls = '') => `<tr class="${cls}"><td class="l">${label}</td><td>${a}</td><td>${b}</td></tr>`;
    return `<h3 class="pf-sub">전세와 비교</h3><div class="pf-tables"><table><thead><tr><th class="l"></th><th>매수</th><th>전세</th></tr></thead><tbody>
        ${line('가격 · 보증금', fmtEok(r.price), fmtEok(j.deposit))}
        ${line('들어가는 내 돈', `${fmtEok(r.need)}${r.left < 0 ? `<div class="muted">${fmtEok(-r.left)} 부족</div>` : ''}`, fmtEok(j.own))}
        ${line('대출', fmtEok(r.loan), j.loan ? fmtEok(j.loan) : '없음')}
        ${line('첫 달 이자', fmtMan(r.interest), fmtMan(j.interest))}
        ${line('첫 달 원금 상환 <span class="muted">(내 자산으로 쌓이는 돈)</span>', fmtMan(r.principal), '–')}
        ${hold ? line('보유세 한 달 몫', `약 ${manOr(hold.month)}`, '–') : ''}
        ${line('첫 달 드는 돈', `${hold ? '약 ' : ''}${fmtMan(Math.round(r.pay) + Math.round(hold?.month || 0))}`, fmtMan(j.interest), 'bind')}
      </tbody></table></div>
      <p class="muted pf-fine">전세는 보증금에서 내 자금을 뺀 만큼 연 ${jRate()}% 전세대출을 받는다고 봤어요. 전세대출 한도와 자격은 위의 ‘전세로 살 때’에서 볼 수 있어요. ${hold ? '' : '보유세·'}수선비·전세보증보험료, 집값 변동, 내 돈의 기회비용, 지금 전세대출 말고 다른 대출의 상환은 포함하지 않았어요.</p>`;
  }

  const VERDICT = { yes: '조건 맞음', no: '조건 안 맞음', need: '입력·확인 필요' };
  function policyHtml(s) {
    const R = Ln.RULES.policyLoans;
    const mark = (ok) => (ok == null ? '?' : ok ? '○' : '✕');
    const cards = Ln.policyLoans(s.profile, { price: input.price, over85: input.over85 }).map((x) => `<div class="pf-policy">
        <div><b>${esc(x.name)}</b> <span class="tag ${x.status === 'no' ? 'high' : x.status === 'yes' ? 'new' : ''}">${VERDICT[x.status]}</span></div>
        <p>${policyWhy(x)}</p>
        ${incomeFails(x) ? `<p class="muted">${esc(x.note)}</p>` : ''}
        <details data-open="policy-${x.id}"><summary>조건 모두 보기</summary>
          <ul>${x.checks.map((c) => `<li class="${c.ok === false ? 'no' : ''}"><span aria-hidden="true">${mark(c.ok)}</span> <span><b>${esc(c.label)}</b>${c.ok === false ? ' (안 맞음)' : c.ok == null ? ' (확인 필요)' : ' (맞음)'} ${esc(c.text)}</span></li>`).join('')}</ul>${x.note && !incomeFails(x) ? `<p class="muted">${esc(x.note)}</p>` : ''}</details>
        <div class="muted">상품 최대 한도 ${esc(x.cap)} · <a href="${esc(x.url)}" target="_blank" rel="noopener">상품 안내</a></div>
      </div>`).join('');
    return `<h3 class="pf-sub">나라에서 지원하는 대출도 받을 수 있나요?</h3>
      <p class="muted pf-lead">일반 은행 대출보다 조건이 까다로운 정책대출이에요. 위 계산에는 넣지 않았고, 조건에 맞는지만 봤어요.</p>
      <div class="pf-policies">${cards}</div>
      <p class="muted pf-fine">소득은 합산 선택과 관계없이 부부 소득을 더해서 봤고, 집값은 매매가로 봤어요. 세대주·나이·신용 요건, 다른 주택담보대출이나 기금대출 이용 여부는 판정하지 않아요. 실제 대출액은 상품 최대 한도와 LTV·DTI로 정해져 더 적을 수 있어요. 순자산 기준은 오늘 새로 접수한다고 보고 골랐어요. 상품 안내를 확인한 날 ${fmtDate(R.asOf)}</p>`;
  }
  // 소득이 넘어 안 맞을 때는 평균 소득으로 될 수 있으니 소득 산정 안내를 접지 않고 보인다
  const incomeFails = (x) => !!x.note && x.checks.some((c) => c.label === '소득' && c.ok === false);
  // 판정 이유 한 줄: 안 맞는 항목이 있으면 그것만, 없으면 확인할 항목
  function policyWhy(x) {
    const names = (ok) => x.checks.filter((c) => c.ok === ok).map((c) => c.label).join('·');
    if (x.status === 'no') return `맞지 않는 조건: ${esc(names(false))}`;
    if (x.status === 'need') return `더 확인할 조건: ${esc(names(null))}`;
    return '여기서 보는 조건은 모두 맞아요.';
  }

  // 크게 늘어난 소득을 평균으로 보는 새 DSR 소득 산정 (2027-01-25부터) 안내
  function incomeNotes(r) {
    const inc = r.dsrIncome, I = Ln.RULES.incomeReview;
    if (!inc) return [];
    const draft = I.confirmed ? '' : ' 금융감독원이 예고한 안이라 확정되면서 달라질 수 있어요.';
    const from = fmtDate(I.from);
    return [
      inc.changed && !inc.active && `${from}부터 신청하면 소득을 ${fmtWon(Math.round(inc.next))}만 인정받아 ${r.nextLoan < r.loan ? `빌릴 수 있는 돈이 ${fmtWon(r.loan)}에서 ${fmtWon(r.nextLoan)}으로 줄 수 있어요` : '소득 기준 한도가 줄지만, 이 집은 다른 기준이 더 낮아 빌릴 수 있는 돈은 그대로예요'}. 그 전날까지 대출 신청이 접수됐거나 매매계약을 맺고 계약금을 냈다면 지금 기준을 써요.${draft}`,
      inc.changed && inc.active && `크게 늘어난 소득은 평균으로 계산했어요. ${from} 전에 대출 신청이 접수됐거나 매매계약을 맺고 계약금을 냈다면 예전 기준을 써서 더 빌릴 수도 있어요.${draft}`,
    ].filter(Boolean);
  }

  function result() {
    const s = Pf.summary(getProfile());
    if (s.empty) return '<p class="muted">위 ‘내 상황’에 가진 돈·소득·주택 수를 넣으면 계산해요.</p>';
    if (!s.supported) return `<p class="muted">지금은 집이 없는 사람이 직접 살 집을 살 때만 계산해요. 위 ‘내 상황’에서 주택 수와 실거주 목적을 확인해 주세요.</p>`;
    if (!input.price) return '<p class="muted">매매가를 넣거나, 단지 화면의 \'내 조건으로 계산\'으로 들어오세요.</p>';
    const opts = { price: input.price, code: input.code, rate: rate(), over85: input.over85, other: input.other, repay: input.repay };
    const r = Ln.evaluate(s, opts);
    const hold = holdingOf(), month = Math.round(r.pay) + Math.round(hold?.month || 0);
    const first = input.repay === 'principal';
    const top = Ln.maxPrice(s, opts);
    const R = Ln.RULES;
    const lim = (k, label, v, how) => row(`${label}${r.binding === k ? ' <span class="tag high">대출을 정한 기준</span>' : ''}<div class="muted">${how}</div>`, v == null ? '–' : fmtEok(Math.floor(v)), r.binding === k ? 'bind' : '');
    const t = r.tax;
    const where = esc(regionOf(input.code)?.name || '');
    const tenant = [
      r.landPermit && '토지거래허가의 실거주 유예를 받을 수도 있지만 요건을 따로 확인해야 해요. 2026-10-01 당시 임대 중인 집이어야 하고, 2027-12-31까지 신청해야 해요. 갱신계약까지 미루려면 유예 신청 전에 갱신계약을 맺고 그 계약이 2026-10-01~2027-12-31 안에 시작해야 해요. 매수자는 2026-05-12부터 계속 무주택이어야 하고, 늦어도 2029년에는 입주해야 해요.',
      r.loan > 0 && '주택담보대출의 전입 의무도 미룰 수 있는 경우가 있어요. 다주택자가 파는 아파트이고 그 집에 만기에 원금을 한꺼번에 갚는 주택담보대출(만기일시상환)이 있으며, 내가 대출신청일에 무주택이고 2026-12-31까지 매매계약(토지거래허가구역은 허가 신청)을 하면 대출 후 6개월과 2026-04-01 당시 임대차계약 종료 후 1개월 중 늦은 때까지예요.',
    ].filter(Boolean);
    const must = [
      r.landPermit && `<b>계약 전에 시·군·구청 허가가 필요해요.</b> 토지거래허가구역(${fmtDate(r.landPermit.until)}까지 지정${r.landPermit.pending ? ', 연장 여부 확인 중' : ''})이라 허가를 받아야 계약할 수 있고, ${R.landPermit.residenceYears}년 동안 직접 살아야 해요.`,
      r.loan > 0 && `<b>대출을 받으면 ${R.moveInMonths}개월 안에 이사하고 전입신고해야 해요.</b> 수도권·규제지역 주택담보대출의 원칙이고 생애최초 여부와 관계없어요.${r.landPermit ? ' 위의 허가 조건과는 별도예요.' : ''}`,
    ].filter(Boolean);
    const notes = [
      ...incomeNotes(r),
      r.incomeMissing && '소득이 없어 소득 기준(DSR)을 빼고 계산했어요. 실제로는 더 적게 빌릴 수 있어요.',
      input.repay === 'principal' && '소득 기준(DSR)은 원리금균등으로 계산했어요. 원금균등을 고르면 은행이 계산한 한도가 조금 다를 수 있어요.',
      s.repay > 0 && `가진 돈은 지금 전세대출 ${fmtWon(s.repay)}을 갚고 남는 ${fmtWon(s.funds)}으로 봤어요.`,
      s.askNet && s.keepYear < s.debtYear && '지금 전세대출은 이사하며 갚는다고 보고 소득 기준(DSR)에서 뺐어요.',
      s.keepYear > 0 && '기존 대출은 입력한 월 상환액으로 셌어요. 은행은 신용대출 등을 정해진 만기로 다시 계산해 더 크게 볼 수 있어요.',
      getProfile().term > R.maxTermYears && `수도권 주담대 만기는 ${R.maxTermYears}년까지라 ${R.maxTermYears}년으로 계산했어요.`,
    ].filter(Boolean);
    const left = r.left == null ? null : Math.round(r.left); // 화면 단위(만원)로 맞춰 '0만 원이 모자라요'가 나오지 않게 한다
    const caveat = r.incomeMissing ? ' 다만 소득을 넣지 않아 실제로는 덜 빌릴 수 있고, 그만큼 내 돈이 더 필요해요.' : '';
    const verdict = (left == null ? '위 ‘내 상황’에 가진 돈을 넣으면 충분한지 알려 드려요.'
      : left > 0 ? `가진 돈 ${fmtWon(s.funds)}에서 <b>${fmtWon(left)}</b>이 남는 계산이에요.`
        : left < 0 ? `가진 돈은 ${fmtWon(s.funds)}이라 <b class="up">${fmtWon(-left)}</b>이 모자라요.`
          : `가진 돈 ${fmtWon(s.funds)}을 모두 쓰면 딱 맞아요.`) + caveat;
    return `<p class="pf-answer">${where} ${fmtWon(r.price)} 집을 사려면 대출을 최대한(${fmtWon(r.loan)}) 받아도 내 돈 <b>${fmtWon(r.need)}</b>을 내야 해요. ${verdict}</p>
      <div class="kpis">
        <div class="kpi"><div class="label">빌릴 수 있는 돈</div><div class="value num">${fmtEok(r.loan)}</div><div class="hint">집값의 ${pct(r.loan / r.price)}</div></div>
        <div class="kpi"><div class="label">내 돈으로 낼 금액</div><div class="value num">${fmtEok(r.need)}</div><div class="hint">집값 − 대출 + 세금·중개·등기 비용 ${fmtEok(r.costs)}</div></div>
        <div class="kpi"><div class="label">${left == null || left >= 0 ? '사고 남는 돈' : '모자란 돈'}</div><div class="value num ${left < 0 ? 'up' : ''}">${left == null ? '–' : fmtEok(Math.abs(left))}</div><div class="hint">${left == null ? '가진 돈을 넣어 주세요' : `가진 돈 ${fmtEok(s.funds)} 기준`}</div></div>
        <div class="kpi"><div class="label">${first ? '첫 달 드는 돈' : '한 달 드는 돈'}</div><div class="value num">${hold ? '약 ' : ''}${fmtMan(month)}</div><div class="hint">${hold ? `대출 상환 ${fmtMan(r.pay)} + 보유세 ${manOr(hold.month)}` : `대출 상환만 (보유세 빠짐)`}${!r.loan ? '' : `<br>대출은 ${first ? `조금씩 줄어 마지막 달 ${fmtMan(r.payLast)}` : `${r.term}년 동안 같은 금액`} · 연 ${rate()}%`}</div></div>
      </div>
      ${top != null ? `<p class="pf-top">${r.incomeMissing ? '소득 기준을 빼고 계산하면, ' : ''}이 지역에서 가진 돈으로 살 수 있는 가장 비싼 집은 <b>${fmtWon(top)}</b> 정도예요. <a href="#/find/sale">이 돈으로 살 수 있는 단지 찾기 →</a></p>` : ''}
      ${must.length ? `<h3 class="pf-sub">계약 전에 꼭 알아 둘 것</h3><ul class="pf-notes pf-must">${must.map((n) => `<li>${n}</li>`).join('')}</ul>
      ${tenant.length ? `<details class="pf-more" data-open="tenant"><summary>세입자가 살고 있는 집이라면</summary><ul class="pf-notes">${tenant.map((n) => `<li>${esc(n)}</li>`).join('')}<li>이 화면은 이 요건에 맞는지 판정하지 않아요.</li></ul></details>` : ''}` : ''}
      <h3 class="pf-sub">왜 ${fmtWon(r.loan)}까지만 빌릴 수 있나요?</h3>
      <p class="muted pf-lead">${r.incomeMissing ? '소득을 넣지 않아 아래 두 가지 중 더 작은 금액으로 봤어요.' : '은행에서는 아래 세 가지 중 가장 작은 금액까지만 빌릴 수 있어요.'}</p>
      <div class="pf-tables"><table><thead><tr><th class="l">기준</th><th>빌릴 수 있는 금액</th></tr></thead><tbody>
          ${lim('ltv', '집값 기준 (LTV)', r.limits.ltv, `집값의 ${pct(r.ltvRate)}까지 빌릴 수 있어요. ${getProfile().firstTime ? '생애최초 구입' : r.regulated ? '규제지역 무주택자' : '규제지역이 아닌 수도권의 무주택자'} 비율이에요.`)}
          ${lim('cap', '정부 규제 한도', r.limits.cap, '수도권·규제지역은 집값에 따라 상한이 있어요. 15억 이하 6억, 25억 이하 4억, 그보다 비싸면 2억이에요.')}
          ${lim('dsr', '소득 기준 (DSR)', r.limits.dsr, r.incomeMissing ? '소득을 넣어 주세요.' : `1년에 갚는 돈이 소득의 ${pct(R.dsr)}를 넘으면 안 돼요. ${r.dsrIncome.active && r.dsrIncome.changed ? `소득이 크게 늘어 넣은 ${fmtWon(r.dsrIncome.typed)} 대신 평균으로 ${fmtWon(Math.round(r.dsrIncome.now))}만 인정한다고 봤어요. ` : ''}${s.keepYear ? '지금 갚는 대출을 빼면 ' : ''}새 대출로 1년에 ${fmtWon(r.dsrRoom)}까지 갚을 수 있어요.${r.stressAdd ? ` 금리가 오를 때를 대비해 실제 금리 ${rate()}%에 ${r.stressAdd.toFixed(1)}%p를 더해(스트레스 금리) ${r.term}년으로 계산해요.` : ` 금리 ${rate()}%, ${r.term}년으로 계산해요.`}`)}
        </tbody></table></div>
      <h3 class="pf-sub">내 돈 ${fmtWon(r.need)}은 어디에 쓰나요?</h3>
      <div class="pf-tables"><table><thead><tr><th class="l">항목</th><th>금액</th></tr></thead><tbody>
          ${row('집값', fmtEok(r.price))}
          ${row('대출로 내는 돈', `−${fmtEok(r.loan)}`)}
          ${row(`취득세 ${t.rate}%${t.relief ? ` <span class="muted">(생애최초 감면 −${fmtMan(t.relief)}${!getProfile().under40 && t.relief === R.firstTimeRelief.cap ? `, 40세 미만이면 −${fmtMan(Math.min(R.firstTimeRelief.capUnder40, t.tax))}` : ''})</span>` : ''}`, fmtMan(t.tax - t.relief))}
          ${row('지방교육세', fmtMan(t.edu))}
          ${t.rural ? row('농어촌특별세 (85㎡ 초과)', fmtMan(t.rural)) : ''}
          ${row(`중개 수수료 <span class="muted">(법정 최대 ${(r.broker.rate * 100).toFixed(1)}%, 부가세 별도일 수 있음)</span>`, fmtMan(r.broker.fee))}
          ${row(`등기 비용 등 <span class="muted">(법무사·채권${input.other == null ? ', 집값의 0.2%로 어림' : ''})</span>`, fmtMan(r.other))}
          ${row('내 돈으로 낼 금액', fmtEok(r.need), 'bind')}
        </tbody></table></div>
      <h3 class="pf-sub">${first ? '첫 달' : '한 달'}에 드는 ${hold ? '약 ' : ''}${fmtWon(month)}은 어떤 돈인가요?</h3>
      <div class="pf-tables"><table><thead><tr><th class="l">항목</th><th>${first ? '첫 달' : '한 달'}</th></tr></thead><tbody>
          ${row('대출 상환', fmtMan(r.pay))}
          ${row(`보유세 한 달 몫${hold ? `<div class="muted">한 해 약 ${fmtWon(Math.round(hold.tax.total))}을 12로 나눴어요. ${hold.est ? `공시가격을 집값의 ${pct(of.share.v)}인 ${fmtWon(hold.official)}으로 어림한 값이라 단지에 따라 꽤 다를 수 있어요.` : `${input.officialRef ? `${esc(input.officialRef.name)}의 ${window.Holding.RULES.year}년` : '넣은'} 공시가격 ${fmtWon(hold.official)}으로 계산했어요.`}</div>` : '<div class="muted">위에 공시가격을 넣으면 계산해요.</div>'}`, hold ? `약 ${manOr(hold.month)}` : '–')}
          ${row('합계', `${hold ? '약 ' : ''}${fmtMan(month)}`, 'bind')}
        </tbody></table></div>
      <p class="pf-lead">첫 달에는 이자 ${fmtWon(r.interest)}, 원금 ${fmtWon(r.principal)}이에요. 원금은 빚이 줄어드는 돈이에요.${r.payRatio != null ? ` 첫해에 갚는 돈은 ${s.keepYear ? '기존 대출까지 더해 ' : ''}연소득의 ${pct(r.payRatio)}예요.${hold && pct(r.payRatio + hold.tax.total / s.income) !== pct(r.payRatio) ? ` 보유세까지 더하면 ${pct(r.payRatio + hold.tax.total / s.income)}예요.` : ''}` : ''}</p>
      ${hold ? `<p class="muted pf-fine">보유세는 재산세와 종합부동산세예요. 매달 내는 돈이 아니라 해마다 6월 1일에 집을 가진 사람이 7월과 9월에 나눠 내고, 종합부동산세가 있으면 12월에도 내요. 집 한 채를 혼자 이름으로 갖고 직접 산다고 보고 ${window.Holding.RULES.year}년 규칙으로 계산했어요. 지역자원시설세는 넣지 않았고, 해마다 공시가격과 규칙에 따라 달라져요.</p>` : ''}
      ${jeonseHtml(s, r, hold)}
      ${policyHtml(s)}
      ${notes.length ? `<ul class="pf-notes">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
      <p class="muted pf-fine">입력한 가정으로 계산한 참고값이에요. 실제 한도·금리는 금융기관 심사(KB 시세·감정가, 소득 인정 방식 등)로 정해져요.
        규칙 기준일 ${fmtDate(R.asOf)} · ${Object.entries(R.sources).map(([k, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(k)}</a>`).join(' · ')}</p>`;
  }

  function render() {
    if (!el) return;
    const out = el.querySelector('#calcOut');
    if (!out) return;
    // 입력 칸을 벗어날 때(change)도 불린다. 같은 결과를 다시 그리면 그때 누른 링크·펼치기가 사라져 눌리지 않는다
    const html = result();
    if (html === drawn && out.childElementCount) return;
    drawn = html;
    // 값을 고칠 때마다 다시 그리므로 펼쳐 둔 설명은 그대로 둔다
    const open = [...out.querySelectorAll('details[open][data-open]')].map((d) => d.dataset.open);
    out.innerHTML = html;
    out.querySelectorAll('details[data-open]').forEach((d) => { d.open = open.includes(d.dataset.open); });
  }

  const jeonseHint = () => (input.jeonse ? `${fmtEok(input.jeonse)}${input.jeonseRef ? ` · 최근 전세 ${input.jeonseRef.n}건의 중간값, 마지막 ${fmtDate(input.jeonseRef.date)}` : ''}` : '전세와 비교하고 싶을 때만 넣어요');

  const onInput = (e) => {
    const t = e.target;
    if (!t.name) return;
    if (t.name === 'code') {
      if (t.value !== input.code) {
        input.code = t.value;
        missed = '';
        input.place = null;
        // 단지에서 가져온 공시가격은 다른 지역의 집에 맞지 않는다. 직접 넣은 값은 둔다
        if (input.officialRef) { input.official = null; input.officialRef = null; }
        el.querySelector('[name="official"]').value = input.official ?? '';
        el.querySelector('[data-eok="official"]').textContent = officialHint();
        loadOfficial();
      }
    } else if (t.name === 'over85') input.over85 = t.checked;
    else if (t.name === 'repay') input.repay = t.value;
    else if (t.name === 'rate' || t.name === 'jeonseRate') { const n = Number(t.value); input[t.name] = t.value.trim() && Number.isFinite(n) && n >= 0 && n <= 30 ? n : null; }
    else {
      const v = num(t.value, t.name === 'other' ? 0 : 1);
      if (t.name === 'jeonse' && v !== input.jeonse) input.jeonseRef = null; // 직접 고친 값은 실거래 중위가 아니다
      if (t.name === 'official' && v !== input.official) { input.officialRef = null; input.place = null; }
      input[t.name] = v;
      const o = el.querySelector(`[data-eok="${t.name}"]`);
      if (o) o.textContent = t.name === 'jeonse' ? jeonseHint() : t.name === 'official' ? officialHint() : input[t.name] ? fmtEok(input[t.name]) : '';
    }
    write();
    render();
  };

  function mount(target) {
    el = target;
    drawn = '';
    const regions = state.meta.regions;
    el.innerHTML = `<h2>${icon('calculator')}2. 이 집, 살 수 있을까?</h2>
      <p class="muted pf-lead">지역과 집값을 넣으면 얼마를 빌릴 수 있고 내 돈이 얼마나 필요한지 계산해요.</p>
      <div class="pf-grid">
        <label class="pf-field"><span>지역</span><select name="code">${['서울', '경기'].map((g) => `<optgroup label="${g}">${regions.filter((x) => x.group === g).map((x) => `<option value="${x.code}" ${x.code === input.code ? 'selected' : ''}>${esc(x.name)}${Ln.isRegulated(x.code) ? ' · 규제지역' : ''}</option>`).join('')}</optgroup>`).join('')}</select></label>
        <label class="pf-field"><span>집값 (매매가)</span><span class="pf-input"><input type="text" inputmode="numeric" name="price" value="${input.price ?? ''}" placeholder="0" autocomplete="off"><em>만원</em></span><small class="muted" data-eok="price">${input.price ? fmtEok(input.price) : ''}</small></label>
        <label class="pf-field"><span>비교할 전세 보증금 (선택)</span><span class="pf-input"><input type="text" inputmode="numeric" name="jeonse" value="${input.jeonse ?? ''}" placeholder="0" autocomplete="off"><em>만원</em></span><small class="muted" data-eok="jeonse">${jeonseHint()}</small></label>
        <label class="pf-field"><span>공시가격 (선택)</span><span class="pf-input"><input type="text" inputmode="numeric" name="official" value="${input.official ?? ''}" placeholder="비우면 어림" autocomplete="off" aria-describedby="officialHint"><em>만원</em></span><small class="muted" id="officialHint" data-eok="official" aria-live="polite">${esc(officialHint())}</small></label>
      </div>
      ${pfCheck('over85', '전용 85㎡보다 큰 집', input.over85, '85㎡를 넘으면 농어촌특별세가 붙고, 디딤돌 대출을 받을 수 없어요.')}
      <details class="pf-more" ${input.rate != null || input.other != null || input.jeonseRate != null || input.repay !== 'level' ? 'open' : ''}><summary>금리·상환 방식·비용 바꾸기</summary><div class="pf-grid">
        <label class="pf-field" for="pf-calc-rate"><span>대출 금리 ${tip('은행이 실제로 줄 금리예요. 비워 두면 한국은행 신규 주택담보대출 평균 금리를 써요. DSR 한도는 여기에 스트레스 금리를 더해 계산해요.')}</span><span class="pf-input"><input id="pf-calc-rate" type="text" inputmode="decimal" name="rate" value="${input.rate ?? ''}" placeholder="${rateRef ? rateRef[1] : '4'}" autocomplete="off"><em>%</em></span><small class="muted" id="rateRef">${rateRef ? `비우면 ${rateRef[1]}% (한국은행 ${fmtYm(rateRef[0])} 평균)` : ''}</small></label>
        ${pfSelect('repay', '상환 방식', input.repay, [['level', '원리금균등 (매달 같은 금액)'], ['principal', '원금균등 (갈수록 줄어듦)']])}
        <label class="pf-field"><span>등기 비용 등 (법무사·채권)</span><span class="pf-input"><input type="text" inputmode="numeric" name="other" value="${input.other ?? ''}" placeholder="어림값" autocomplete="off"><em>만원</em></span><small class="muted">비우면 집값의 0.2%</small></label>
        <label class="pf-field"><span>전세대출 금리</span><span class="pf-input"><input type="text" inputmode="decimal" name="jeonseRate" value="${input.jeonseRate ?? ''}" placeholder="4" autocomplete="off"><em>%</em></span><small class="muted" id="jRateRef"></small></label>
      </div></details>
      <div id="calcOut"></div>`;
    render();
    loadOfficial();
    getMacro().then((m) => {
      if (!el.isConnected || !el.querySelector('#calcOut')) return; // 그사이 전세 계산으로 바꿨다
      const last = (id) => m?.series?.find((x) => x.id === id)?.points?.at(-1) || null;
      const fill = (name, hint, ref) => {
        if (!ref) return;
        el.querySelector(`[name="${name}"]`).placeholder = ref[1];
        el.querySelector(hint).textContent = `비우면 ${ref[1]}% (한국은행 ${fmtYm(ref[0])} 평균)`;
      };
      rateRef = last('mortgageRate');
      jRateRef = last('jeonseLoanRate');
      fill('rate', '#rateRef', rateRef);
      fill('jeonseRate', '#jRateRef', jRateRef);
      render();
    });
  }

  return { mount, render, onInput, set(v) { input = { ...input, ...v }; write(); } };
}

// 이 전세, 들어갈 수 있을까? (로드맵 28번): 집값 없이 보증금만으로 전세대출 한도·필요한 내 돈·월 이자. 계산은 lib/jeonse.js
// 넣은 값은 이 기기 브라우저에만 둔다. 측정·주소·동기화에 넣지 않는다
const JEONSE_KEY = 'homeTrend.jeonse';
const jeonseStore = {
  get() {
    let v = null;
    try { v = JSON.parse(localStorage.getItem(JEONSE_KEY)); } catch (_) { /* 저장소 사용 불가·잘못된 값 */ }
    const num = (x, lo, hi) => (Number.isFinite(x) && x >= lo && x <= hi ? x : null);
    const ref = v?.ref;
    return {
      on: v?.on === true, // '내 조건'에서 전세 계산을 골랐는지
      net: v?.net === true ? true : null, // 예전 답 (profileStore.get이 읽는다)
      deposit: num(v?.deposit, 1, 1e7), rate: num(v?.rate, 0, 30), size: ['s', 'm', 'l'].includes(v?.size) ? v.size : 'm',
      age: Object.hasOwn(window.Jeonse.AGES, v?.age) ? v.age : null,
      renew: v?.renew === true, // 지금 집 갱신을 골랐는지
      current: num(v?.current, 1, 1e7), next: num(v?.next, 1, 1e7), // 갱신: 지금 보증금, 갱신할 보증금
      rented: typeof v?.rented === 'boolean' ? v.rented : null, // 가진 집 1채가 전세대출이 막히는 집인지 (null: 답 안 함)
      ref: Number.isInteger(ref?.n) && ref.n > 0 && /^\d{4}-\d{2}-\d{2}$/.test(ref.date || '') ? { n: ref.n, date: ref.date } : null,
    };
  },
  set(v) { try { localStorage.setItem(JEONSE_KEY, JSON.stringify(v)); } catch (_) { /* 저장 불가 */ } },
  clear() { try { localStorage.removeItem(JEONSE_KEY); } catch (_) { /* 저장 불가 */ } },
};
function jeonseCalc(Jn, Pf, getProfile) {
  let input = jeonseStore.get();
  let rateRef = null; // 한국은행 전세자금대출 평균 금리 [기준월, 값]
  let baseRef = null; // 한국은행 기준금리 [기준월, 값]. 보증금을 월세로 바꿀 때의 법정 상한에 쓴다
  let el = null;
  let drawn = '';
  let badRate = false; // 금리 칸에 숫자가 아닌 값이 있다. 다른 금리로 몰래 계산하지 않는다
  const rate = () => input.rate ?? rateRef?.[1] ?? 4;
  const row = (label, v, cls = '') => `<tr class="${cls}"><td class="l">${label}</td><td>${v}</td></tr>`;
  const kpi = (label, value, hint, cls = '') => `<div class="kpi"><div class="label">${label}</div><div class="value num ${cls}">${value}</div><div class="hint">${hint}</div></div>`;
  const VERDICT = { yes: '조건 맞음', no: '조건 안 맞음', need: '입력·확인 필요' };
  const pct = (x) => `${Math.round(x * 100) / 100}%`;

  // 은행 대출을 최대로 받아도 모자랄 때: 방법마다 이 사람의 숫자와 조건. 어느 것이 낫다고 권하지 않는다
  const isRenew = (opts) => opts.current != null;
  function waysHtml(s, opts, top) {
    const w = Jn.ways(s, { ...opts, base: baseRef?.[1] ?? null });
    if (!w) return '';
    const F = Jn.RULES.family, R = Jn.RULES.rent, cr = Jn.RULES.credit.rate, inc = s.income;
    const won = (v) => (v > 0 && v < 1 ? `${Math.round(v * 10000).toLocaleString()}원` : fmtWon(Math.round(v)));
    const share = (v) => (inc > 0 ? ` (세전 월 소득의 ${Math.round((v * 1200) / inc)}%)` : '');
    const card = (title, body, id, notes) => `<div class="pf-policy"><div><b>${title}</b></div>${body}
      <details data-open="way-${id}"><summary>조건과 주의할 점</summary><ul>${notes.map((n) => `<li><span aria-hidden="true">·</span> <span>${n}</span></li>`).join('')}</ul></details></div>`;
    const h = w.rent, c = w.credit, b = w.both;
    const rentBody = w.conv == null ? '<p>한국은행 기준금리를 불러오지 못해 월세를 계산하지 못했어요.</p>'
      : !h ? '<p>가진 돈이 적어 보증금을 낮춰도 계산이 맞지 않아요.</p>'
        : `<p>${isRenew(opts) ? `보증금은 <b>${fmtWon(h.deposit)}</b>${h.deposit > opts.current ? '까지만 올리고' : ' 그대로 두고'}` : `보증금을 <b>${fmtWon(h.deposit)}</b>으로 낮추고`} 월세를 <b>${won(h.rent)}</b>쯤 내면 지금 가진 돈으로 맞아요.</p><p>대출 이자까지 한 달에 <b>${won(h.monthly)}</b>${share(h.monthly)}이에요.</p>`;
    const creditBody = !c ? '<p>신용대출은 연소득 안에서만 받을 수 있어요. ‘내 상황’에 본인 연소득을 넣으면 계산해요.</p>'
      : c.unknown ? '<p>지금 쓰는 신용대출의 잔액이 비어 있어 얼마나 더 받을 수 있는지 알 수 없어요. ‘내 상황’에 잔액을 넣어 주세요.</p>'
      : !c.room && c.byDsr ? '<p>지금 대출만으로 소득 대비 상환액(DSR) 40%가 차서 신용대출을 더 받기 어려워요.</p>'
      : !c.room ? '<p>지금 쓰는 신용대출이 연소득만큼 있어 더 받기 어려워요.</p>'
        : !c.credit ? '<p>신용대출을 더 받아도 그 이자만큼 전세대출이 줄어서, 마련할 수 있는 돈이 늘지 않아요.</p>'
          : `<p>신용대출 <b>${fmtWon(c.credit)}</b>을 더 받으면 ${c.left >= 0 ? '모자란 돈이 채워져요.' : `<b class="up">${fmtWon(-c.left)}</b>이 남아요.`} 금리를 연 ${cr}%로 잡으면 전세대출 이자까지 한 달에 <b>${won(c.monthly)}</b>${share(c.monthly)}이에요.</p>
            ${b ? `<p>남은 돈까지 월세로 돌리면 보증금 ${fmtWon(b.deposit)}에 월세 ${won(b.rent)}이고, 이자를 더해 한 달에 <b>${won(b.monthly)}</b>${share(b.monthly)}이에요.</p>` : ''}`;
    return `<h3 class="pf-sub">모자란 ${fmtWon(w.short)}은 어떻게 마련할 수 있나요?</h3>
      <p class="muted pf-lead">은행 전세대출을 최대로 받은 다음에 쓸 수 있는 방법이에요. 여러 방법을 섞어도 돼요.</p>
      <div class="pf-policies">
        ${card('보증금 일부를 월세로 내기', rentBody, 'rent', [
    `월세는 낮춘 보증금에 ${w.conv == null ? '' : `연 ${pct(w.conv)}를 `}곱해 계산했어요. 있던 보증금을 월세로 바꿀 때 법에서 정한 상한(기준금리 + ${R.add}%p${baseRef ? `, ${fmtYm(baseRef[0])} 기준금리 ${baseRef[1]}%` : ''})이에요. ${isRenew(opts) ? '월세로 바꾸려면 집주인도 동의해야 해요.' : '새 계약의 월세는 집주인과 정하기 나름이라 더 높을 수 있어요.'}`,
    '월세는 돌려받지 못하는 돈이에요. 이자와 더한 금액을 매달 낼 수 있는지 보세요.',
  ])}
        ${card('신용대출을 함께 받기', creditBody, 'credit', [
    `한도는 사람마다 연소득 이내예요. 은행이 더 낮은 한도를 두기도 해요.${c?.used ? ` 지금 신용대출 ${fmtWon(c.used)}은 뺐어요.` : ''}`,
    `${s.profile.homes === 1 ? `집이 1채 있으면 전세대출 이자도 DSR에 들어가서, 신용대출 원금을 ${Jn.RULES.oneHome.creditYears}년에 나눠 갚는다고 보고 모든 대출이 DSR 40% 안에 드는 만큼만 계산했어요.` : '다른 빚이 많으면 소득 대비 상환액 심사(DSR)로 더 줄어요.'} 신용대출은 원금을 나눠 갚는 조건이면 매달 내는 돈이 여기 나온 이자보다 커요.`,
    '신용대출과 전세대출은 서로의 한도를 줄일 수 있어요. 함께 받을 계획이면 은행에 미리 알리고 상담하세요.',
  ])}
        ${card('부모·조부모에게 받거나 빌리기', `<p>성인은 ${F.giftYears}년 동안 모두 <b>${fmtWon(F.gift)}</b>까지 증여세 없이 받을 수 있어요. 혼인신고 전후 ${F.weddingYears}년이나 아이가 태어난 뒤 ${F.weddingYears}년 안이면 <b>${fmtWon(F.wedding)}</b>을 더 받을 수 있어요.</p>`, 'family', [
    `한도는 부모와 조부모에게 받은 돈을 모두 더해서 봐요. 부부는 각자 자기 부모에게 따로 받을 수 있어요. 혼인과 출산 공제는 합쳐서 평생 ${fmtWon(F.wedding)}이에요.`,
    `빌릴 때 이자를 내지 않으면, 연 ${F.loanRate}%로 계산한 이자가 1년에 ${fmtWon(F.loanGain)} 이상일 때 그 이자를 증여로 봐요. 무이자라면 ${fmtWon(Jn.familyLoan())}까지가 그 아래예요.`,
    '빌린 돈으로 인정받으려면 차용증을 쓰고 계좌로 갚은 기록을 남겨야 해요. 갚을 수 없는 금액이면 빌린 돈도 증여로 볼 수 있어요.',
  ])}
        ${isRenew(opts) ? card('보증금을 덜 올리기', `<p>가진 돈과 은행 전세대출로 낼 수 있는 보증금은 <b>${fmtWon(top.deposit)}</b>까지예요.${top.incomeMissing ? ' 본인 소득을 넣지 않아 소득 기준은 빠졌어요.' : ''}</p>`, 'lower', [
    `계약갱신요구권을 쓰면 집주인은 보증금을 ${pct(Jn.RULES.renew.maxUp * 100)}까지만 올릴 수 있어요. 이미 한 번 썼거나 집주인이 직접 들어와 살 때는 쓸 수 없어요.`,
    '계약갱신요구권은 계약이 끝나기 6개월 전부터 2개월 전까지 집주인에게 알려야 해요.',
  ]) : card('보증금이 더 낮은 집 보기', top?.deposit > 0 ? `<p>가진 돈과 은행 전세대출만으로 들어갈 수 있는 가장 비싼 전세는 보증금 <b>${fmtWon(top.deposit)}</b> 정도예요.${top.incomeMissing ? ' 본인 소득을 넣지 않아 소득 기준은 빠졌어요.' : ''} <a href="#/find/jeonse">전세 찾기 →</a></p>` : '<p>지금 가진 돈으로는 중개 수수료와 보증금의 내 몫을 내기 어려워요.</p>', 'lower', [
    '단지 화면에서 전세 보기로 바꾸면 평형별 최근 전세 계약을 볼 수 있어요.',
    `보증금이 ${fmtWon(Jn.RULES.bank.maxDeposit)} 이하면 보증금 반환보증이 함께 들어 있는 주택도시보증공사 대출도 쓸 수 있어요.`,
  ])}
      </div>`;
  }

  function fundsHtml(s) {
    if (s.profile.homes > 0) return `<h3 class="pf-sub">나라에서 지원하는 전세대출도 받을 수 있나요?</h3>
      <p class="muted pf-lead">버팀목 같은 지원 대출은 세대원 모두 집이 없어야 받을 수 있어서, 집이 있으면 쓸 수 없어요.</p>`;
    const maxFund = Math.max(...Object.values(Jn.RULES.funds).map((x) => Math.max(x.deposit || 0, x.depositPlus || 0)));
    if (input.deposit > maxFund) return `<h3 class="pf-sub">나라에서 지원하는 전세대출도 받을 수 있나요?</h3>
      <p class="muted pf-lead">버팀목 같은 지원 대출은 보증금이 가장 높은 상품도 ${fmtWon(maxFund)}까지라 이 전세에는 쓸 수 없어요.</p>`;
    const list = Jn.funds(s, { deposit: input.deposit, size: input.size, age: input.age });
    const names = (x, ok) => x.checks.filter((c) => c.ok === ok).map((c) => esc(c.label)).join('·');
    const why = (x) => (x.status === 'no' ? `맞지 않는 조건: ${names(x, false)}` : x.status === 'need' ? `더 확인할 조건: ${names(x, null)}` : '여기서 보는 조건은 모두 맞아요.');
    // 이 대출을 쓰면 얼마가 필요한지. 안 맞는 상품에는 적지 않는다
    const money = (x) => {
      if (x.status === 'no') return '';
      const head = `최대 <b>${fmtWon(x.limit)}</b>${x.limitPlus ? ` (신혼가구·2자녀 이상이면 ${fmtWon(x.limitPlus)})` : ''}`;
      if (!x.plan) return `<p>${head} · 기본금리 연 ${pct(x.range[0])}~${pct(x.range[1])}</p>`;
      const P = x.plan;
      return `<p>${head} · 기본금리 연 ${pct(x.rate)}<br>${P.left == null ? '' : P.left < 0 ? `한도까지 받아도 <b class="up">${fmtWon(-P.left)}</b>이 모자라요. ` : ''}${P.loan ? `${fmtWon(P.loan)}을 빌리면 한 달 이자 <b>${fmtWon(Math.round(P.interest))}</b>` : '가진 돈으로 충분해 빌리지 않아도 돼요.'}</p>`;
    };
    const order = { yes: 0, need: 1, no: 2 };
    return `<h3 class="pf-sub">나라에서 지원하는 전세대출도 받을 수 있나요?</h3>
      <p class="muted pf-lead">상품마다 소득·보증금 조건과 금리가 달라요. 은행 금리와 견주어 보세요. 위 계산과 따로, 하나만 골라 받을 때의 금액이에요.</p>
      <div class="pf-policies">${[...list].sort((a, b) => order[a.status] - order[b.status]).map((x) => `<div class="pf-policy">
        <div><b>${esc(x.name)}</b> <span class="tag ${x.status === 'no' ? 'high' : x.status === 'yes' ? 'new' : ''}">${VERDICT[x.status]}</span></div>
        <p>${why(x)}</p>${x.note && x.status !== 'no' ? `<p><b>${esc(x.note)}</b></p>` : ''}${money(x)}
        <details data-open="fund-${x.id}"><summary>조건 모두 보기</summary>
          <ul>${x.checks.map((c) => `<li class="${c.ok === false ? 'no' : ''}"><span aria-hidden="true">${c.ok == null ? '?' : c.ok ? '○' : '✕'}</span> <span><b>${esc(c.label)}</b>${c.ok === false ? ' (안 맞음)' : c.ok == null ? ' (확인 필요)' : ' (맞음)'} ${esc(c.text)}</span></li>`).join('')}</ul></details>
        <div class="muted"><a href="${esc(x.url)}" target="_blank" rel="noopener">상품 안내</a></div>
      </div>`).join('')}</div>
      <p class="muted pf-fine">소득은 합산 선택과 관계없이 부부 소득을 더해서 봤어요. 금리는 자녀 수 등에 따른 우대를 빼기 전이에요. 세대주·신용 요건은 판정하지 않아요. 보증 심사에서 소득과 빚에 따라 한도가 더 줄 수 있어요.</p>`;
  }

  const BAD_RATE = '<p class="sync-warn">금리를 0부터 30 사이 숫자로 넣어 주세요. 소수점은 쉼표가 아니라 점으로 적어요(예: 3.5).</p>';
  const sourcesHtml = () => Object.entries(Jn.RULES.sources).map(([k, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(k)}</a>`).join(' · ');

  // 대출 한도를 정한 기준 표
  function limitsHtml(s, r) {
    const p = s.profile, b = r.bank, P = r.plan, sgi = b.id === 'sgi';
    const B = Jn.RULES.bank, G = Jn.RULES.sgi;
    const lim = (k, label, v, how) => row(`${label}${b.binding === k ? ' <span class="tag high">대출을 정한 기준</span>' : ''}<div class="muted">${how}</div>`, v == null ? '–' : v === Infinity ? '제한 없음' : fmtEok(Math.floor(v)), b.binding === k ? 'bind' : '');
    const S = B.special, O = r.other;
    const who = sgi || b.one ? '' : b.who ? ` ${b.who} 우대를 적용했어요.` : ` 신혼부부(연소득 ${fmtWon(S.newlywed)} 이하)와 만 19~34세 청년가구(${fmtWon(S.youth)} 이하)는 90%예요.`;
    const renew = P.balance != null;
    return `<h3 class="pf-sub">왜 ${renew ? (P.room ? `${fmtWon(P.room)}까지만 더 빌릴 수 있나요` : '더 빌릴 수 없나요') : `${fmtWon(P.limit)}까지만 빌릴 수 있나요`}?</h3>
      <p class="muted pf-lead">${renew ? `전세대출을 모두 더해 ${fmtWon(P.limit)}까지 받을 수 있어요. 여기서 지금 대출 ${fmtWon(P.balance)}을 뺀 금액과 오른 보증금 중 작은 쪽까지 더 빌릴 수 있어요. ` : ''}${r.incomeMissing ? '넣지 않은 소득 기준을 빼고, 아래에서 가장 작은 금액으로 봤어요.' : `아래 ${b.one ? '네' : '세'} 가지 중 가장 작은 금액까지 빌릴 수 있어요.`} ${sgi ? `서울보증보험 보증을 쓰는 KB국민은행 대출의 기준이고, 은행마다 다를 수 있어요.` : '주택도시보증공사 전세안심보증의 기준이에요.'}</p>
      <div class="pf-tables"><table><thead><tr><th class="l">기준</th><th>빌릴 수 있는 금액</th></tr></thead><tbody>
        ${lim('ratio', '보증금 기준', b.limits.ratio, `보증금의 ${b.ratio * 100}%까지예요.${who}`)}
        ${lim('cap', '상품 최대 한도', b.limits.cap, b.one ? `집이 1채 있으면 수도권에서는 ${fmtWon(b.limits.cap)}까지예요. 가진 집이 어디에 있든 같아요.` : sgi ? `최대 ${fmtWon(b.limits.cap)}까지예요. 신용점수에 따라 더 낮을 수 있어요.` : `수도권은 ${fmtWon(b.limits.cap)}까지예요.${b.who ? '' : ` 신혼부부·청년가구 우대는 ${fmtWon(S.cap)}이에요.`}`)}
        ${lim('interest', '소득 기준', b.limits.interest, b.limits.interest == null ? `${sgi ? '본인 ' : ''}소득을 넣어 주세요.` : `1년 이자를 ${sgi ? '신청하는 본인 소득' : '소득'}의 ${B.interestShare * 100}%까지로 봤어요. ${b.debt.year ? `지금 갚는 대출 이자 ${fmtWon(Math.round(b.debt.year))}을 빼면 ` : ''}새 전세대출 이자로 1년에 ${fmtWon(Math.round(b.room))}까지 낼 수 있어요.${sgi ? `${p.spouseIncome > 0 ? ' 배우자 소득은 더할 수 없어요.' : ''} 상품 안내에는 ‘소득대비 금융비용부담율 40% 이내’라고만 적혀 있어, 1년 이자로 어림한 금액이에요.` : ''}`)}
        ${b.one ? lim('dsr', '소득 대비 상환액(DSR)', b.limits.dsr ?? null, b.limits.dsr == null ? '본인 소득을 넣어 주세요.' : `집이 1채 있으면 전세대출 이자도 DSR에 들어가요. 1년에 갚는 돈을 ${b.dsrIncome < p.income ? `은행이 인정하는 본인 소득 ${fmtWon(Math.round(b.dsrIncome))}` : '본인 소득'}의 ${Jn.RULES.oneHome.dsr * 100}%까지로 보면, 새 전세대출 이자로 ${fmtWon(Math.round(b.dsrRoom))}까지 낼 수 있어요.`) : ''}
      </tbody></table></div>
      ${sgi ? `<p class="muted pf-fine">이 대출은 집에 먼저 잡힌 빚과 전세대출을 더한 금액이 집 시세의 80%를 넘으면 받을 수 없거나 줄어요. 공시 금리가 연 ${G.rateRef.from}%부터(${fmtDate(G.rateRef.date)}, 신용 3등급 기준)라 이자가 여기 나온 것보다 클 수 있어요.</p>` : ''}
      ${O.loan != null && O.loan !== b.loan ? `<p class="muted pf-fine">${O.id === 'sgi' ? '서울보증보험 보증 대출(KB국민은행 기준)' : '주택도시보증공사 전세안심보증'}로는 ${fmtWon(O.loan)}까지예요.${O.incomeMissing ? ' 본인 소득을 넣지 않아 소득 기준은 빠졌어요.' : ''}</p>` : ''}`;
  }

  // 가진 집 때문에 2027-01-01부터 전세대출이 막힌 경우
  // 전세대출 없이 내려면 얼마가 필요한지
  function cashOnly(s) {
    const current = currentDeposit(s.profile), to = input.renew ? input.next : input.deposit;
    if (!to || (input.renew && !current)) return '';
    const balance = input.renew ? Jn.renewal(s).balance : 0; // 연장이 막히면 지금 전세대출도 갚아야 한다
    if (balance == null) return '<p>지금 전세대출의 잔액을 ‘내 상황’에 넣으면, 연장하지 못할 때 필요한 돈을 계산해요.</p>';
    const need = input.renew ? Math.max(0, balance + to - current) : to + Jn.brokerageFee(to).fee;
    const have = input.renew ? s.profile.cash : s.funds;
    if (!need) return balance ? `<p>전세대출을 연장하지 못해도, 돌려받는 보증금 ${fmtWon(current - to)}으로 지금 대출 ${fmtWon(balance)}을 갚을 수 있어요.</p>` : '<p>갚을 전세대출이 없고 보증금도 오르지 않아 더 낼 돈은 없어요.</p>';
    return `<p>${input.renew ? `전세대출을 연장하지 못하면 ${balance ? `지금 대출 ${fmtWon(balance)}을 갚고 ${to > current ? '오른 보증금을 내는' : '갱신하는'} 데${to < current ? `, 돌려받는 보증금 ${fmtWon(current - to)}을 쓰고도` : ''}` : '오른 보증금을 내는 데'}` : '대출 없이 들어가려면 보증금과 중개 수수료로'} <b>${fmtWon(Math.ceil(need))}</b>이 필요해요.${have == null ? '' : have >= need ? ` 가진 돈 ${fmtWon(have)}으로 낼 수 있어요.` : ` 가진 돈은 ${fmtWon(have)}이라 <b class="up">${fmtWon(Math.ceil(need - have))}</b>이 모자라요.`}</p>`;
  }
  const blockedHtml = (s) => `<p class="pf-answer">지금은 전세대출을 새로 받거나 연장하기 어려워요.</p>
      ${cashOnly(s)}
      <p>2027년 1월 1일부터, 부모·조부모·자녀·손주가 아닌 사람에게 세를 준 수도권·규제지역 아파트 1채만 있고 그 집에 산 적이 없으면 전세대출이 원칙적으로 막혔어요. 아래에 해당하면 은행에 먼저 물어보세요.</p>
      <ul class="pf-notes">${['세입자가 있는 집을 사서, 앞으로 들어가 살아야 하는 의무가 있을 때', '세입자의 계약을 이어받아 집을 샀을 때 (그 계약이 끝날 때까지 연장만)', '지금 집주인이 보증금을 돌려주지 못할 때 (연장만)', '이사 날짜를 맞추려고 6개월 안으로 짧게 연장할 때'].map((x) => `<li>${x}</li>`).join('')}</ul>
      <p class="muted pf-fine">2026년 12월 31일까지 갱신 계약을 맺었다면 예전 기준을 적용한다고 알려져 있어요. <a href="${esc(Jn.RULES.sources['비거주 1주택자 제한(2026년 8월 대책)'])}" target="_blank" rel="noopener">정부 발표 보기</a></p>`;

  // 집이 1채일 때 계산에 넣지 못해 직접 확인해야 하는 것
  const homeNotes = (p) => (p.homes !== 1 ? [] : [
    input.rented == null && '가진 집에 대한 질문에 답하지 않아, 전세대출이 막히지 않는 집으로 보고 계산했어요.',
    '2020년 7월 10일 뒤에 투기과열지구의 3억 원 넘는 아파트를 샀다면 전세대출 보증을 받지 못할 수 있어요.',
    '집이 1채 있으면 보증기관이 책임지는 비율이 2027년부터 80%에서 70%로 줄었어요. 은행이 여기 나온 금액보다 적게 빌려줄 수 있어요.',
  ]);

  // 지금 집을 갱신할 때: 오른 보증금을 내 돈과 추가 대출로 어떻게 낼지
  const currentDeposit = (p) => input.current ?? (p.depositNet === true ? null : p.deposit); // 대출을 빼고 넣은 보증금은 지금 보증금이 아니다
  function renewHtml(s0) {
    const p = s0.profile, { s, balance } = Jn.renewal(s0);
    const current = currentDeposit(p), deposit = input.next;
    if (!current || !deposit) return '<p class="muted">지금 보증금과 갱신할 보증금을 넣으면, 오른 만큼 더 필요한 돈과 한 달 이자를 계산해요.</p>';
    if (badRate) return BAD_RATE;
    if (balance == null) return '<p class="sync-warn">지금 전세대출의 잔액이 비어 있어요. 위 ‘내 상황’에 잔액을 넣으면 계산해요.</p>';
    const opts = { deposit, current, balance, rate: rate(), age: input.age };
    const r = Jn.evaluate(s, opts), P = r.plan, B = Jn.RULES.bank;
    const top = Jn.maxDeposit(s, opts);
    const up5 = Math.floor(current * (1 + Jn.RULES.renew.maxUp) + 1e-6);
    const month = fmtWon(Math.round(P.interest));
    const now = Math.round((balance * rate()) / 1200);
    const loanKpi = (v, hint) => kpi('한 달 이자', fmtMan(v), hint);
    const notes = [
      p.homes == null && '주택 수를 넣지 않아 집이 없다고 보고 계산했어요.',
      '이사하지 않으니 지금 보증금은 가진 돈에 넣지 않고, 현금만 가진 돈으로 봤어요.',
      !balance && '지금 전세대출이 없다고 보고 계산했어요. 있으면 위 ‘내 상황’의 지금 갚고 있는 대출에 넣어 주세요.',
      deposit > up5 && `계약갱신요구권을 쓰면 보증금을 ${fmtWon(up5)}까지만 올릴 수 있어요. 지금 넣은 금액은 이보다 많아요.`,
      p.homes == null || p.homes === 0 ? '버팀목 대출을 쓰고 있다면 추가로 빌리는 기준이 달라요. 대출받은 은행에 물어보세요.' : false,
      ...homeNotes(p),
      r.bank.dsrMissing && P.raise > 0 && '월 상환액이 비어 있는 대출은 DSR에서 빠졌어요. 월 상환액을 넣으면 빌릴 수 있는 돈이 더 적게 나올 수 있어요.',
      r.bank.debt.missing && P.raise > 0 && '금리·잔액이나 월 상환액이 비어 있는 대출은 소득 기준에서 빠졌어요.',
    ].filter(Boolean);
    const foot = `<ul class="pf-notes">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
      <p class="muted pf-fine">지금 집을 갱신할 때의 참고값이에요. 지금 대출을 그대로 연장할 수 있는지와 바뀐 금리는 은행 심사로 정해져요. 한 달 이자는 지금 대출까지 위에 넣은 금리로 바뀐다고 보고 계산했어요. 집주인과 바로 갱신한다고 보고 중개 수수료를 뺐고, 보증료와 인지세도 넣지 않았어요.
        규칙 기준일 ${fmtDate(Jn.RULES.asOf)} · ${sourcesHtml()}</p>`;
    if (!P.raise) {
      const back = current - deposit;
      const over = balance > P.limit ? ` 다만 지금 대출이 새로 받을 때의 한도 ${fmtWon(P.limit)}보다 많아요. 그대로 연장되는지 은행에 먼저 확인해 주세요.` : '';
      return `<p class="pf-answer">보증금이 ${back ? `<b>${fmtWon(back)}</b> 내려가서` : '그대로라'} 더 마련할 돈이 없어요.${balance ? ` 지금 대출 ${fmtWon(balance)}을 이어 쓰면 한 달 이자는 <b>${month}</b>이에요.` : ''}${over}</p>
      <div class="kpis">${kpi('더 필요한 돈', '없음', back ? `${fmtEok(back)}을 돌려받아요` : '보증금 그대로')}${loanKpi(P.interest, `대출 ${balance ? fmtEok(balance) : '없음'} · 연 ${rate()}%`)}</div>${foot}`;
    }
    const left = P.left, sgi = r.bank.id === 'sgi';
    const answer = left == null ? `오른 보증금 <b>${fmtWon(P.raise)}</b> 가운데 ${P.room ? `${fmtWon(P.room)}까지 더 빌릴 수 있어서` : '더 빌릴 수 있는 돈이 없어서'}, 내 돈 <b>${fmtWon(P.own)}</b>이 있어야 해요. 위 ‘내 상황’에 현금을 넣으면 충분한지 알려 드려요.`
      : left < 0 ? `오른 보증금 ${fmtWon(P.raise)}을 내려면 ${P.room ? `대출을 최대한(${fmtWon(P.room)}) 더 받아도` : '대출을 더 받을 수 없어서'} 내 돈 <b>${fmtWon(P.own)}</b>이 있어야 해요. 현금은 ${fmtWon(s.funds)}이라 <b class="up">${fmtWon(-left)}</b>이 모자라요.`
        : P.more ? `오른 보증금 ${fmtWon(P.raise)}은 현금 ${fmtWon(P.raise - P.more)}에 <b>${fmtWon(P.more)}</b>을 더 빌리면 낼 수 있어요. 한 달 이자는 모두 <b>${month}</b>이에요.`
          : `오른 보증금 ${fmtWon(P.raise)}은 더 빌리지 않고 현금으로 낼 수 있어요.`;
    const caveat = `${r.incomeMissing ? ' 다만 소득을 넣지 않아 실제로는 덜 빌릴 수 있어요.' : ''}${sgi ? ` ${deposit > B.maxDeposit ? `보증금이 ${fmtWon(B.maxDeposit)}을 넘어 ` : ''}서울보증보험 보증 대출(KB국민은행 기준)로 계산했어요.` : ''}${balance > P.limit ? ` 지금 대출이 새로 받을 때의 한도 ${fmtWon(P.limit)}보다 많아서 더 빌리기 어려워요.` : ''}`;
    return `<p class="pf-answer">${answer}${caveat}</p>
      <div class="kpis">
        ${kpi('더 필요한 돈', fmtEok(P.raise), `보증금 ${Math.round((P.raise / current) * 1000) / 10}% 오름`)}
        ${kpi('더 빌릴 수 있는 돈', P.room ? fmtEok(P.room) : '없음', balance ? `지금 대출 ${fmtWon(balance)}은 이어서 써요` : '지금 전세대출 없음')}
        ${left != null && left < 0 ? kpi('모자란 돈', fmtEok(-left), `현금 ${fmtEok(s.funds)} 기준`, 'up') : kpi('실제로 더 빌릴 돈', P.more ? fmtEok(P.more) : '없음', left == null ? '한도까지 빌릴 때' : `현금 ${fmtEok(s.funds)}을 모두 쓸 때`)}
        ${loanKpi(P.interest, `${balance ? `같은 금리로 지금 대출만은 ${fmtMan(now)} · ` : ''}연 ${rate()}%`)}
      </div>
      ${left < 0 && left != null ? waysHtml(s, opts, top) : ''}
      ${limitsHtml(s, r)}${foot}`;
  }

  function result() {
    const s = Pf.summary(getProfile());
    const p = s.profile;
    const acc = Jn.access(p, input.rented);
    if (acc === 'many') return '<p class="pf-answer">집이 2채 이상이면 주택도시보증공사와 서울보증보험의 보증이 필요한 전세대출을 받을 수 없어요.</p>' + `${cashOnly(s)}<p class="muted">주택 수를 잘못 넣었다면 위 ‘내 상황’에서 고쳐 주세요.</p>`;
    if (acc === 'rented') return blockedHtml(s);
    if (input.renew) return renewHtml(s);
    if (!input.deposit) return '<p class="muted">전세 보증금을 넣으면 계산해요. 단지 화면의 전세 시세에서 ‘전세로 계산’을 눌러 들어와도 돼요.</p>';
    if (badRate) return BAD_RATE;
    const opts = { deposit: input.deposit, rate: rate(), age: input.age };
    const r = Jn.evaluate(s, opts);
    const B = Jn.RULES.bank, b = r.bank, P = r.plan, sgi = b.id === 'sgi';
    const D = fmtWon(r.deposit);
    const top = Jn.maxDeposit(s, opts);
    const caveat = `${r.incomeMissing ? ` 다만 ${sgi ? '본인 ' : ''}소득을 넣지 않아 실제로는 덜 빌릴 수 있어요.` : ''}${sgi ? ` ${r.deposit > B.maxDeposit ? `보증금이 ${fmtWon(B.maxDeposit)}을 넘어 주택도시보증공사 보증은 쓸 수 없어서, ` : '주택도시보증공사 보증보다 많이 빌릴 수 있는 '}서울보증보험 보증 대출(KB국민은행 기준)로 계산했어요.` : ''}`;
    const left = P.left;
    const own = fmtWon(P.own);
    const answer = left == null ? `보증금 ${D} 전세에 들어가려면 대출을 최대한(${fmtWon(P.limit)}) 받아도 내 돈 <b>${own}</b>이 있어야 하고, 그때 한 달 이자는 <b>${fmtWon(Math.round(P.maxInterest))}</b>이에요. 위 ‘내 상황’에 가진 돈을 넣으면 충분한지 알려 드려요.`
      : left < 0 ? `보증금 ${D} 전세에 들어가려면 대출을 최대한(${fmtWon(P.limit)}) 받아도 내 돈 <b>${own}</b>이 있어야 해요. 가진 돈은 ${fmtWon(r.funds)}이라 <b class="up">${fmtWon(-left)}</b>이 모자라요.`
        : P.loan ? `가진 돈 ${fmtWon(r.funds)}에 <b>${fmtWon(P.loan)}</b>을 빌리면 보증금 ${D} 전세에 들어갈 수 있어요. 한 달 이자는 <b>${fmtWon(Math.round(P.interest))}</b>이에요.`
          : `가진 돈 ${fmtWon(r.funds)}으로 대출 없이 보증금 ${D} 전세에 들어갈 수 있어요.`;
    const kpis = `<div class="kpis">
        ${kpi('빌릴 수 있는 돈', fmtEok(P.limit), `보증금의 ${Math.round((P.limit / r.deposit) * 100)}%`)}
        ${kpi('꼭 있어야 하는 내 돈', fmtEok(P.own), `보증금 − 최대 대출 + 중개 수수료 ${fmtMan(r.broker.fee)}`)}
        ${left != null && left < 0 ? kpi('모자란 돈', fmtEok(-left), `가진 돈 ${fmtEok(r.funds)} 기준`, 'up') : kpi('실제로 빌릴 돈', P.loan ? fmtEok(P.loan) : '없음', left == null ? '한도까지 빌릴 때' : `가진 돈 ${fmtEok(r.funds)}을 모두 쓸 때`)}
        ${kpi('한 달 이자', fmtMan(P.interest), `${left != null && left >= 0 && P.loan && P.loan < P.limit ? `한도까지 빌리면 ${fmtMan(P.maxInterest)} · ` : ''}연 ${rate()}%`)}
      </div>`;
    const limits = limitsHtml(s, r);
    const notes = [
      p.homes == null && '주택 수를 넣지 않아 집이 없다고 보고 계산했어요.',
      s.repay > 0 && `가진 돈은 돌려받을 보증금에서 지금 전세대출 ${fmtWon(s.repay)}을 갚고 남는 ${fmtWon(s.funds)}으로 봤어요.`,
      r.deposit > B.maxDeposit && `주택도시보증공사의 보증금 반환보증은 수도권 보증금 ${fmtWon(B.maxDeposit)}까지예요. 이보다 비싼 전세는 서울보증보험 같은 다른 반환보증에 들 수 있는지 계약 전에 확인해 주세요.`,
      (p.married || p.spouseIncome > 0) && p.loans.some((l) => l.kind !== 'jeonse') && (sgi || left < 0) && '대출이 누구 것인지 나누지 않아 모두 본인 대출로 보고 계산했어요. 배우자 대출이 들어 있으면 본인 한도는 더 클 수 있어요.',
      ...homeNotes(p),
      b.dsrMissing && '월 상환액이 비어 있는 대출은 DSR에서 빠졌어요. 월 상환액을 넣으면 빌릴 수 있는 돈이 더 적게 나올 수 있어요.',
      b.debt.missing && '금리·잔액이나 월 상환액이 비어 있는 대출은 소득 기준에서 빠졌어요.',
    ].filter(Boolean);
    return `<p class="pf-answer">${answer}${caveat}</p>${kpis}
      ${top && top.deposit > 0 && left >= 0 ? `<p class="pf-top">${top.incomeMissing ? '본인 소득을 넣지 않아 소득 기준을 빼고 계산하면, ' : ''}가진 돈과 은행 전세대출로 들어갈 수 있는 가장 비싼 전세는 보증금 <b>${fmtWon(top.deposit)}</b> 정도예요. <a href="#/find/jeonse">이 돈으로 들어갈 수 있는 전세 찾기 →</a></p>` : ''}
      ${left < 0 ? waysHtml(s, opts, top) : ''}
      ${limits}
      ${fundsHtml(s)}
      ${notes.length ? `<ul class="pf-notes">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
      <p class="muted pf-fine">새로 전세 계약을 할 때의 참고값이에요. 주택금융공사 보증은 계산 방법이 달라 한도가 다를 수 있고, 집주인의 빚이나 집값에 따라 보증이 거절될 수 있어요. 보증료·이사비·인지세, 지금 전세대출 말고 다른 대출의 상환은 넣지 않았고, 이자만 내다가 만기에 갚는 대출로 봤어요.
        규칙 기준일 ${fmtDate(Jn.RULES.asOf)} · ${sourcesHtml()}</p>`;
  }

  function render() {
    const out = el?.querySelector('#jeonseOut');
    if (!out) return;
    const p = getProfile();
    const own = el.querySelector('#jOwned');
    if ((p.homes === 1) !== !!own.childElementCount) own.innerHTML = p.homes === 1 ? ownedHtml() : '';
    const cur = el.querySelector('[name="current"]');
    if (cur) { cur.placeholder = (input.current == null && currentDeposit(p)) || '0'; el.querySelector('#jCurrentHint').textContent = currentHint(); }
    const nextHint = el.querySelector('#jNextHint');
    if (nextHint) nextHint.textContent = nextText();
    const html = result();
    if (html === drawn && out.childElementCount) return; // 같은 결과를 다시 그리면 그때 누른 링크·펼치기가 눌리지 않는다
    drawn = html;
    const open = [...out.querySelectorAll('details[open][data-open]')].map((d) => d.dataset.open);
    out.innerHTML = html;
    out.querySelectorAll('details[data-open]').forEach((d) => { d.open = open.includes(d.dataset.open); });
  }
  const hint = () => (input.deposit ? `${fmtEok(input.deposit)}${input.ref ? ` · 최근 전세 ${input.ref.n}건의 중간값, 마지막 ${fmtDate(input.ref.date)}` : ''}` : '');
  const ownedHtml = () => `<div class="j-owned">${pfSelect('rented', '가진 집이 아래 세 가지에 모두 해당하나요?', input.rented == null ? '' : input.rented ? 'yes' : 'no', [['', '선택'], ['no', '아니요'], ['yes', '모두 해당해요']])}
      <ul class="muted"><li>수도권이나 규제지역에 있는 아파트예요</li><li>본인이나 배우자의 부모·조부모·자녀·손주가 아닌 사람에게 세를 주고 있어요</li><li>본인도 배우자도 산 적이 없어요</li></ul></div>`;
  const currentHint = () => {
    const p = getProfile(), v = currentDeposit(p);
    return v ? `${fmtEok(v)}${input.current == null ? ' · 비우면 내 상황에 넣은 보증금을 써요' : ''}` : '';
  };
  const nextText = () => {
    const c = currentDeposit(getProfile());
    return [input.next && fmtEok(input.next), c && `계약갱신요구권을 쓰면 ${fmtWon(Math.floor(c * (1 + Jn.RULES.renew.maxUp) + 1e-6))}까지`].filter(Boolean).join(' · ');
  };
  const money = (name, label, v, id, text) => `<label class="pf-field"><span>${label}</span><span class="pf-input"><input type="text" inputmode="numeric" name="${name}" value="${v ?? ''}" placeholder="0" autocomplete="off"><em>만원</em></span><small class="muted" id="${id}">${text}</small></label>`;
  const rateHint = () => (rateRef ? `비우면 ${rateRef[1]}% (한국은행 ${fmtYm(rateRef[0])} 평균)` : '비우면 4%');

  function mount(target) {
    el = target;
    drawn = '';
    badRate = false;
    const R = input.renew;
    el.innerHTML = `<h2>${icon('calculator')}2. ${R ? '보증금이 오르면 얼마가 더 필요할까?' : '이 전세, 들어갈 수 있을까?'}</h2>
      <p class="muted pf-lead">${R ? '지금 집을 갱신할 때 오른 보증금 가운데 얼마를 더 빌릴 수 있고, 한 달 이자가 얼마나 되는지 계산해요.' : '보증금만 넣으면 전세대출을 얼마나 받을 수 있고, 내 돈과 한 달 이자가 얼마나 드는지 계산해요.'} 서울·경기 기준이에요.</p>
      <div class="seg j-kind" id="jKind" role="group" aria-label="어떤 계약인가요">${[['', '새로 계약'], ['1', '지금 집 갱신']].map(([v, l]) => `<button type="button" data-v="${v}" class="${!!v === R ? 'on' : ''}" aria-pressed="${!!v === R}">${l}</button>`).join('')}</div>
      <div class="pf-grid">
        ${R ? money('current', '지금 보증금', input.current, 'jCurrentHint', '') + money('next', '갱신할 보증금', input.next, 'jNextHint', '') : money('deposit', '전세 보증금', input.deposit, 'jDepositHint', hint())}
        <label class="pf-field"><span>은행 전세대출 금리</span><span class="pf-input"><input type="text" inputmode="decimal" name="rate" value="${input.rate ?? ''}" placeholder="${rateRef?.[1] ?? 4}" autocomplete="off"><em>%</em></span><small class="muted" id="jRateHint">${rateHint()}</small></label>
        ${R ? '' : pfSelect('size', '전용면적', input.size, [['s', '60㎡ 이하'], ['m', '60㎡ 초과 85㎡ 이하'], ['l', '85㎡ 초과']])}
        ${pfSelect('age', '나이', input.age ?? '', [['', '선택'], ...Object.entries(Jn.AGES)])}
      </div>
      <div id="jOwned"></div>
      <div id="jeonseOut"></div>`;
    el.querySelector('#jKind').onclick = (e) => {
      const b = e.target.closest('button');
      if (!b || !!b.dataset.v === input.renew) return;
      input.renew = !!b.dataset.v;
      jeonseStore.set(input);
      mount(el);
      el.querySelector('#jKind .on').focus();
    };
    render();
    getMacro().then((m) => {
      const last = (id) => m?.series?.find((x) => x.id === id)?.points?.at(-1) || null;
      rateRef = last('jeonseLoanRate');
      baseRef = last('baseRate');
      const box = el.querySelector('[name="rate"]');
      if (!el.isConnected || !box) return; // 그사이 매매 계산으로 바꿨다
      if (rateRef) box.placeholder = rateRef[1];
      el.querySelector('#jRateHint').textContent = rateHint();
      render();
    });
  }
  const onInput = (e) => {
    const t = e.target;
    if (t.name === 'deposit') {
      const n = Number(t.value.replace(/[,\s]/g, ''));
      const v = Number.isFinite(n) && n >= 1 ? Math.min(Math.round(n), 1e7) : null;
      if (v !== input.deposit) input.ref = null; // 직접 고친 값은 실거래 중간값이 아니다
      input.deposit = v;
      el.querySelector('#jDepositHint').textContent = hint();
    } else if (t.name === 'current' || t.name === 'next') {
      const n = Number(t.value.replace(/[,\s]/g, ''));
      input[t.name] = Number.isFinite(n) && n >= 1 ? Math.min(Math.round(n), 1e7) : null;
    } else if (t.name === 'rented') {
      input.rented = t.value ? t.value === 'yes' : null;
    } else if (t.name === 'rate') {
      const v = t.value.trim(), n = Number(v);
      badRate = v !== '' && !(n >= 0 && n <= 30);
      input.rate = v === '' || badRate ? null : n;
    } else if (t.name === 'age') input.age = t.value || null;
    else if (t.name === 'size') input.size = t.value;
    else return;
    jeonseStore.set(input);
    render();
  };
  return { mount, render, onInput, get on() { return input.on; }, set(v) { input = { ...input, ...v }; jeonseStore.set(input); } };
}

// ---------- 내 돈으로 살 수 있는 단지 찾기 (로드맵 24번, 계산은 lib/finder.js·lib/loan.js) ----------
// 조건과 직접 넣은 예산은 이 기기 브라우저에만 둔다. 측정·주소·동기화에 넣지 않고, 이 화면을 썼는지도 보내지 않는다
const FIND_KEY = 'homeTrend.find';
const FIND_ROWS = 20; // 지역을 펼쳤을 때 먼저 보여 줄 단지 수
const FIND_SORTS = [['under', '이 가격 이하 거래 많은 순'], ['ratio', '이 가격 이하 비율 높은 순'], ['last', '이 가격 이하 최근 계약 순']];
const findStore = {
  get() {
    let v = null;
    try { v = JSON.parse(localStorage.getItem(FIND_KEY)); } catch (_) { /* 저장소 사용 불가·잘못된 값 */ }
    const ok = (x, list, def) => (list.includes(x) ? x : def);
    return {
      band: ok(v?.band, ['all', ...window.Finder.BANDS.map((b) => b.id)], '84'),
      scope: ok(v?.scope, ['all', '서울', '경기'], 'all'),
      sort: ok(v?.sort, FIND_SORTS.map(([k]) => k), 'under'),
      budget: Number.isFinite(v?.budget) && v.budget > 0 ? Math.round(v.budget) : null,
      pub: v?.pub === true, // 전세 찾기에서 공공임대로 보이는 계약도 보기
      jeonseBudget: Number.isFinite(v?.jeonseBudget) && v.jeonseBudget > 0 ? Math.round(v.jeonseBudget) : null, // 전세 찾기에 넣은 보증금. 매매 예산과 섞지 않는다
    };
  },
  // 바꾼 값만 지금 저장된 값에 합친다. 다른 탭에서 넣거나 지운 예산을 되돌리지 않게
  set(patch) { try { localStorage.setItem(FIND_KEY, JSON.stringify({ ...this.get(), ...patch })); } catch (_) { /* 저장 불가 */ } },
  clear() { try { localStorage.removeItem(FIND_KEY); } catch (_) { /* 저장 불가 */ } },
};
const finderOf = (key, path) => () => (state[key] ||= api(STATIC ? `data/${path}.json` : `/api/${path}`).catch((e) => { state[key] = null; throw e; }).then((d) => {
  if (!STATIC && d.missing.length) state[key] = null; // 로컬 서버가 아직 받지 않은 지역이 있으면 다음에 다시 읽는다
  return d;
}));
const getFinder = finderOf('finder', 'finder');
const getFinderJeonse = finderOf('finderJeonse', 'finder-jeonse'); // 신규 전세만. 가격 자리에 보증금이 들어 있다
// 면적대 이름. 평 단위에서는 흔히 부르는 평형으로 적는다
function bandName(id) {
  const b = window.Finder.BANDS.find((x) => x.id === id);
  if (b.rep) return isPy() ? `${pyType(b.rep)}평형 안팎` : `${b.rep}㎡ 안팎`;
  const edge = id === 's' ? b.max : 85;
  return `${isPy() ? `${pyType(edge)}평형` : `${edge}㎡`} ${id === 's' ? '이하' : '초과'}`;
}

// 내 조건으로 구하는 최대 매수 가능가 (단지 찾기와 내 점수가 같이 쓴다)
function budgetContext(macro) {
  const Ln = window.Loan, Pf = window.Profile;
  // 금리·기타 비용은 '내 조건'의 '이 집, 살 수 있을까?'에 넣은 값을 같이 쓴다. 없으면 한국은행 평균 금리, 그것도 없으면 4%
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(CALC_KEY)) || {}; } catch (_) { /* 저장소 사용 불가 */ }
  const macroRate = macro?.series?.find((x) => x.id === 'mortgageRate')?.points?.at(-1);
  if (!Number.isFinite(saved.rate)) saved.rate = null;
  const rate = saved.rate ?? macroRate?.[1] ?? 4;
  const rateFrom = saved.rate != null ? '내 조건에 넣은 값' : macroRate ? `한국은행 ${fmtYm(macroRate[0])} 평균` : '기본값';
  const s = Pf.summary(profileStore.get());
  const canCalc = s.supported && s.funds != null;
  const optsFor = (code, over85) => ({ code, over85, rate, other: saved.other, repay: saved.repay === 'principal' ? 'principal' : 'level' });
  const maxMemo = new Map();
  const inc = Ln.dsrIncome(s.profile);
  // 소득 때문에 가능가가 실제보다 클 수 있을 때 붙이는 말
  const incomeNote = !inc ? '연소득이 없어 DSR 한도를 빼고 계산했어요. 실제 대출은 더 적을 수 있어요.'
    : inc.active && inc.need ? '두 해 전 소득이 없어 소득을 2년 평균으로 계산했어요. 실제 대출은 더 적을 수 있어요.'
      : inc.active && inc.gap ? '소득이 없던 해를 평균에서 빼고 계산했어요. 실제 대출은 더 적을 수 있어요.' : '';
  const myMax = (code, over85) => {
    const k = `${code}|${over85}|${Ln.kstToday()}`; // 자정을 넘기면 소득 산정·정책 기준이 바뀔 수 있다
    if (!maxMemo.has(k)) maxMemo.set(k, canCalc ? Ln.maxBudget(s, optsFor(code, over85)) : null);
    return maxMemo.get(k);
  };
  return { s, rate, rateFrom, canCalc, optsFor, myMax, incomeNote };
}

// 내 조건으로 구하는 들어갈 수 있는 가장 비싼 전세. 금리·나이는 '내 조건'의 전세 계산에 넣은 값을 같이 쓴다. 지역·면적과 관계없이 같다
function jeonseBudget(macro) {
  const Jn = window.Jeonse, saved = jeonseStore.get();
  const ref = macro?.series?.find((x) => x.id === 'jeonseLoanRate')?.points?.at(-1);
  const rate = saved.rate ?? ref?.[1] ?? 4;
  const rateFrom = saved.rate != null ? '내 조건에 넣은 값' : ref ? `한국은행 ${fmtYm(ref[0])} 평균` : '기본값';
  const s = window.Profile.summary(profileStore.get());
  const access = Jn.access(s.profile, saved.rented);
  const canCalc = s.funds != null && access === 'ok';
  const at = (deposit) => Jn.evaluate(s, { deposit, rate, age: saved.age });
  const top = canCalc ? Jn.maxDeposit(s, { rate, age: saved.age }) : null;
  return { s, rate, rateFrom, canCalc, at, top, access, rented: saved.rented };
}

// 매매와 전세가 같은 화면을 쓴다. J(전세 보기)면 신규 전세의 보증금을 내가 들어갈 수 있는 보증금과 견준다 (로드맵 30번)
async function viewFind(id) {
  const Ln = window.Loan, Jn = window.Jeonse, Pf = window.Profile, Fd = window.Finder;
  const J = isJ();
  const title = J ? '내 돈으로 들어갈 수 있는 전세 찾기' : '내 돈으로 살 수 있는 단지 찾기';
  showLoading(`<h1>${title}</h1>${skeleton()}`);
  const [data, macro] = await Promise.all([J ? getFinderJeonse() : getFinder(), getMacro(), getSupply()]);
  if (isStale(id)) return;
  destroyCharts();
  const input = findStore.get();
  const open = (state.findOpen ||= new Set()); // 펼친 지역 (이번 방문에서만)
  const kept = visit();
  const full = new Set(kept.full); // 단지를 모두 펼친 지역. 뒤로 돌아오면 되살린다
  const budgetKey = J ? 'jeonseBudget' : 'budget';
  const typed = () => input[budgetKey];
  const ctx = J ? jeonseBudget(macro) : budgetContext(macro);
  const { s, rate, rateFrom, canCalc, optsFor, myMax, incomeNote } = ctx;
  const limit = (code, over85) => typed() ?? (J ? ctx.top?.deposit : myMax(code, over85)) ?? 0;
  const range1 = J ? '보증금 범위' : '거래 가격 범위'; // 표의 말
  const moneyHint = () => (typed() ? fmtEok(typed()) : `넣으면 모든 지역에서 이 ${J ? '보증금' : '가격'}으로 찾아요`);
  let badBudget = false; // 예산 칸에 숫자가 아닌 값이 있음 → 내 조건 값으로 슬쩍 바꿔 찾지 않는다
  const isPart = (date) => date.slice(0, 7).replace('-', '') === data.partial;
  const inScope = () => state.meta.regions.filter((r) => input.scope === 'all' || r.group === input.scope);
  const word = () => (typed() ? (J ? '넣은 보증금' : '예산') : J ? '가능 보증금' : '가능가'); // 무엇을 기준으로 찾는지
  const signed = (v) => (v == null ? '–' : `<span class="${v >= 0 ? '' : 'up'}">${v >= 0 ? fmtEok(v) : `${fmtEok(-v)} 부족`}</span>`);
  const range = (a, b) => (a === b ? fmtEok(a) : `${fmtEok(a)} ~ ${fmtEok(b)}`);
  const short = (name) => name.replace(/ \(.+\)/, '');

  // 지역 규제와 면적(85㎡ 초과)에 따라 가능가가 다를 수 있어, 값이 같은 것끼리 묶어 보여 준다
  function limitCards() {
    const over = input.band === 'all' ? [false, true] : [Fd.isOver85(input.band)];
    const regs = [true, false].map((reg) => [reg, inScope().find((r) => Ln.isRegulated(r.code) === reg)]).filter(([, r]) => r);
    const byRegion = regs.map(([reg, r]) => over.map((o) => ({ reg, over85: o, code: r.code, price: myMax(r.code, o) })));
    const same = (a, b) => a.every((x, i) => x.price === b[i].price);
    const rows = byRegion.length === 2 && same(byRegion[0], byRegion[1]) ? byRegion[0].map((x) => ({ ...x, reg: null })) : byRegion.flat();
    const list = rows.filter((x, i) => !rows.some((y, k) => k < i && y.reg === x.reg && y.price === x.price));
    return list.map((x) => {
      const mixed = over.length > 1 && list.filter((y) => y.reg === x.reg).length > 1;
      const label = [regs.length > 1 && x.reg != null && (x.reg ? '규제지역' : '비규제지역'), mixed && (x.over85 ? '85㎡ 초과' : '85㎡ 이하')].filter(Boolean).join(' · ');
      const r = x.price ? Ln.evaluate(s, { ...optsFor(x.code, x.over85), price: x.price }) : null;
      return `<div class="kpi"><div class="label">최대 매수 가능가${label ? ` · ${label}` : ''}</div><div class="value num">${x.price ? fmtEok(x.price) : '없음'}</div>
        <div class="hint">${r ? `대출 ${fmtEok(r.loan)} (${BINDING[r.binding]} 한도) · 필요 현금 ${fmtEok(r.need)} · ${fmtEok(r.left)} 남음` : '지금 자금으로는 1천만 원짜리도 어려워요'}</div></div>`;
    }).join('');
  }
  function jeonseBudgetHtml() {
    const why = ctx.access === 'many' ? '집이 2채 이상이면 보증이 필요한 전세대출을 받을 수 없어요. 내 조건의 주택 수를 확인해 주세요.'
      : ctx.access === 'rented' ? '세를 주고 산 적이 없는 수도권·규제지역 아파트가 있으면 전세대출이 원칙적으로 막혀요. 내 조건의 전세 계산에서 예외를 볼 수 있어요.'
      : s.funds == null ? '내 조건에 가진 돈과 소득을 넣으면 들어갈 수 있는 가장 비싼 전세를 계산해요.' : '';
    const kpi = (label, value, hint) => `<div class="kpi"><div class="label">${label}</div><div class="value num">${value}</div><div class="hint">${hint}</div></div>`;
    const top = ctx.top?.deposit, r = top ? ctx.at(top) : null;
    const notes = [
      ...(canCalc ? s.notes.filter((n) => n.id === 'repay').map((n) => esc(n.text)) : []), // 가능 보증금이 0이어도 까닭을 알 수 있게
      ...(!r ? [] : [
      r.incomeMissing && `${r.bank.id === 'sgi' ? '본인 ' : ''}소득이 없어 소득 기준을 빼고 계산했어요. 실제로는 덜 빌릴 수 있어요.`,
      r.bank.dsrMissing && '월 상환액이 비어 있는 대출은 DSR에서 빠졌어요. 월 상환액을 넣으면 빌릴 수 있는 돈이 더 적게 나올 수 있어요.',
      r.bank.debt.missing && '금리·잔액이나 월 상환액이 비어 있는 대출은 소득 기준에서 빠졌어요. 실제로는 덜 빌릴 수 있어요.',
      s.profile.homes == null && '주택 수를 넣지 않아 집이 없다고 보고 계산했어요.',
      s.profile.homes === 1 && `집이 1채 있어 전세대출을 최대 ${fmtEok(Jn.RULES.oneHome.cap)}으로 봤어요.${ctx.rented == null ? ' 가진 집에 세를 주고 있다면 전세대출이 막힐 수 있어요. 내 조건의 전세 계산에서 확인해 주세요.' : ''}`,
      ]),
    ].filter(Boolean);
    return `${canCalc || typed() ? `<div class="kpis find-kpis">
        ${typed() ? kpi('직접 넣은 보증금 · 이 값으로 찾는 중', fmtEok(typed()), '모든 지역·면적에 같은 값을 써요') : ''}
        ${canCalc ? kpi('들어갈 수 있는 가장 비싼 전세', r ? fmtEok(top) : '없음', r ? `대출 ${fmtEok(r.plan.loan)} · 내 돈 ${fmtEok(top + r.broker.fee - r.plan.loan)} · 한 달 이자 ${fmtMan(r.plan.interest)}` : '지금 가진 돈으로는 보증금의 내 몫과 중개 수수료를 내기 어려워요') : ''}</div>` : ''}
      ${why ? `<p class="find-need">${why} <a href="#/me">내 조건 넣기 →</a>${typed() ? '' : ' 또는 위에 보증금을 직접 넣어 주세요.'}</p>` : ''}
      ${notes.length ? `<p class="find-need">${notes.join(' ')} <a href="#/me">내 조건 넣기 →</a></p>` : ''}
      ${r ? `<p class="muted pf-fine">가진 돈 ${fmtEok(s.funds)}${s.repay ? `(지금 전세대출 ${fmtEok(s.repay)}을 갚은 뒤)` : ''}에 ${r.bank.id === 'sgi' ? '서울보증보험 보증 대출(KB국민은행 기준)' : '주택도시보증공사 보증 대출'}을 더한 금액이에요. 대출 금리 ${rate}% (${rateFrom}). 버팀목 같은 지원 대출은 넣지 않았고, 실제 한도는 은행 심사로 정해져요. 규칙 기준일 ${fmtDate(Jn.RULES.asOf)} · <a href="#/me/jeonse">자세히 계산하기</a></p>` : ''}`;
  }
  function budgetHtml() {
    if (J) return jeonseBudgetHtml();
    const repayNote = s.notes.filter((n) => n.id === 'repay').map((n) => n.text).join(' ');
    const why = s.empty ? '내 조건에 자금·소득·주택 수를 넣으면 최대 매수 가능가를 계산해요.'
      : !s.supported ? '최대 매수 가능가는 무주택 실거주 매수만 계산해요. 내 조건의 주택 수와 실거주 목적을 확인해 주세요.'
        : s.funds == null ? '내 조건에 쓸 수 있는 자금을 넣으면 최대 매수 가능가를 계산해요.' : '';
    const manual = input.budget ? `<div class="kpi"><div class="label">직접 넣은 예산 · 이 값으로 찾는 중</div><div class="value num">${fmtEok(input.budget)}</div><div class="hint">지역·면적과 관계없이 같은 가격을 써요</div></div>` : '';
    return `${canCalc || manual ? `<div class="kpis find-kpis">${manual}${canCalc ? limitCards() : ''}</div>` : ''}
      ${why ? `<p class="find-need">${why} <a href="#/me">내 조건 넣기 →</a>${input.budget ? '' : ' 또는 위에 예산을 직접 넣어 주세요.'}</p>` : ''}
      ${canCalc && (incomeNote || repayNote) ? `<p class="find-need">${[incomeNote, esc(repayNote)].filter(Boolean).join(' ')} <a href="#/me">내 조건 넣기 →</a></p>` : ''}
      ${canCalc ? `<p class="muted pf-fine">1천만 원 단위로 필요 현금(매매가 − 대출 + 세금·비용)이 내 자금 ${fmtEok(s.funds)}${s.repay ? `(지금 전세대출 ${fmtEok(s.repay)}을 갚은 뒤)` : ''} 이하인 가장 높은 가격이에요. 대출 금리 ${rate}% (${rateFrom}). 참고값이며 실제 한도·금리는 금융기관 심사로 정해져요. 규칙 기준일 ${fmtDate(Ln.RULES.asOf)} · <a href="#/me">자세히 계산하기</a></p>` : ''}`;
  }

  const supplyText = (code) => {
    const list = state.supply?.regions?.[code];
    if (!list) return '';
    const yms = list.map((x) => x.ym).sort();
    return list.length ? `${list.reduce((a, x) => a + x.units, 0).toLocaleString()}세대 <small class="muted">(~${supplyYm(yms.at(-1))})</small>` : '없음';
  };
  const sorters = {
    under: (a, b) => b.under - a.under,
    ratio: (a, b) => b.under / b.total - a.under / a.total || b.under - a.under,
    last: (a, b) => b.lastUnder.date.localeCompare(a.lastUnder.date) || b.under - a.under,
  };
  // 상한 이하 계약의 중간값으로 들어간다고 볼 때 빌릴 돈과 이자. 모자라면 모자란 금액
  const jeonseCost = (x) => {
    const P = canCalc ? ctx.at(x.midUnder).plan : null;
    return `${!P ? '–' : P.left < 0 ? signed(P.left) : P.loan ? `${fmtEok(P.loan)} <span class="muted">· 월 ${fmtMan(P.interest)}</span>` : '대출 없이 가능'}<div class="muted find-sub">${fmtEok(x.midUnder)} 기준 <a href="#/me/jeonse/${x.midUnder}/${x.area}">계산하기</a></div>`;
  };
  const itemRow = (code, x) => {
    const left = canCalc && !J ? Ln.evaluate(s, { ...optsFor(code, Fd.isOver85(x.band)), price: x.midUnder }).left : null;
    const on = watch.has(code, x.key);
    return `<tr>
      <td class="l"><a href="#/a/${code}/${encodeURIComponent(x.key)}" data-open="${esc(x.key)}" data-area="${x.area}">${esc(x.apt)}</a><div class="muted find-sub">${esc(x.dong)}${x.built ? ` · ${x.built}년` : ''} · ${fmtArea(x.area, true)}</div>${J && x.pub ? `<span class="tag">공공임대로 보이는 계약 ${x.pub}건</span>` : ''}</td>
      <td data-label="${word()} 이하 / 전체"><b>${x.under}</b> / ${x.total}건</td>
      <td data-label="${range1}">${range(x.min, x.max)}</td>
      <td data-label="마지막 계약">${fmtDate(x.last)}${isPart(x.last) ? '<span class="muted">*</span>' : ''}</td>
      <td data-label="${word()} 이하 마지막">${fmtEok(x.lastUnder.price)}<div class="muted find-sub">${fmtDate(x.lastUnder.date)}${isPart(x.lastUnder.date) ? '*' : ''}</div></td>
      ${J ? `<td data-label="빌릴 돈 · 한 달 이자">${jeonseCost(x)}</td>` : `<td data-label="필요 현금 여유">${signed(left)}<div class="muted find-sub">${fmtEok(x.midUnder)} 기준</div></td>`}
      <td data-label=""><button type="button" class="star ${on ? 'on' : ''}" data-star="${esc(x.key)}" data-area="${x.area}" aria-pressed="${on}" aria-label="${esc(x.apt)} 관심단지에 저장" title="관심단지에 저장 (${fmtArea(x.area, true)}를 관심 평형으로)">${icon('star')}</button>${J ? '' : cmpButton(code, x.key, x.area)}</td>
    </tr>`;
  };
  function itemsHtml(r) {
    const items = [...r.items].sort(sorters[input.sort]);
    const shown = full.has(r.code) ? items : items.slice(0, FIND_ROWS);
    return `<div class="table-wrap mcards"><table><thead><tr><th class="l">단지 · ${word()} 이하에서 가장 많은 면적</th><th>${word()} 이하 / 전체</th><th>${range1}</th><th>마지막 계약</th><th>${word()} 이하 마지막</th><th>${J ? '빌릴 돈 · 한 달 이자' : '필요 현금 여유'}</th><th></th></tr></thead>
      <tbody>${shown.map((x) => itemRow(r.code, x)).join('')}</tbody></table></div>
      ${shown.length < items.length ? `<button type="button" class="btn" data-more="${r.code}">${items.length - shown.length}개 더 보기</button>` : ''}
      <p class="links find-links"><a href="#/r/${r.code}">${esc(short(regionOf(r.code).name))} 지역 화면 →</a></p>`;
  }
  let results = [];
  function regionHtml(r) {
    const zone = !J && Ln.landPermitZone(r.code); // 토지거래허가와 규제지역은 매수에만 적용된다
    const cell = (label, v) => `<span><small>${label}</small>${v}</span>`;
    return `<details class="card find-region" data-code="${r.code}" ${open.has(r.code) ? 'open' : ''}>
      <summary><div class="find-name"><b>${esc(short(regionOf(r.code).name))}</b>
          ${zone ? `<span class="tag high">토지거래허가 ~${fmtDate(zone.until)}</span>` : !J && Ln.isRegulated(r.code) ? '<span class="tag">규제지역</span>' : ''}
          ${data.missing.includes(r.code) ? '<span class="tag">일부 달 자료 누락</span>' : ''}</div>
        <div class="find-stats num">
          ${cell(`${word()} 이하 ${J ? '계약' : '거래'}`, `<b>${r.under.toLocaleString()}</b> / ${r.total.toLocaleString()}건`)}
          ${cell('단지', `<b>${r.aptsUnder}</b> / ${r.apts}곳`)}
          ${cell(range1, range(r.min, r.max))}
          ${cell('마지막 계약', fmtDate(r.last))}
          ${state.supply ? cell('입주 예정 (추정)', supplyText(r.code)) : ''}
        </div></summary>
      <div class="find-items">${open.has(r.code) ? itemsHtml(r) : ''}</div></details>`;
  }
  function render() {
    const out = document.getElementById('findOut');
    document.getElementById('findBudget').innerHTML = budgetHtml();
    if (badBudget) { results = []; out.innerHTML = `<p class="card muted">${J ? '보증금을 만원 단위 숫자로 넣어 주세요. 4억이면 40000이에요' : '예산을 만원 단위 숫자로 넣어 주세요. 8억이면 80000이에요'}. 비우면 내 조건으로 계산해요.</p>`; return; }
    if (!typed() && !canCalc) { results = []; out.innerHTML = ''; return; }
    const all = Fd.search(data, { band: input.band, codes: inScope().map((r) => r.code), limit, pub: !J || input.pub });
    // 단지 줄의 면적은 상한 이하로 가장 많이 거래된 면적이고, 중간값도 그 면적 거래로 구한다. 금액과 다른 면적으로 계산하거나 저장하지 않게
    results = all.filter((r) => r.under).sort(sorters[input.sort]).map((r) => ({ ...r, items: r.items.map((x) => ({ ...x, area: x.areaUnder, midUnder: x.midAreaUnder })) }));
    const none = all.filter((r) => !r.under);
    const sum = (k) => all.reduce((a, r) => a + r[k], 0);
    const lost = all.filter((r) => data.missing.includes(r.code)).map((r) => esc(short(regionOf(r.code).name)));
    const bandText = input.band === 'all' ? '모든 면적' : `전용 ${bandName(input.band)}`;
    out.innerHTML = `<p class="lead" role="status">${fmtDate(data.from)}부터 ${bandText}에서 ${J && !typed() ? `가능 보증금(${fmtEok(ctx.top.deposit)})` : word()} 이하로 ${J ? '새로 계약한 전세가' : '체결된 거래가'} 있었던 곳은 <b>${results.length}개 지역, ${sum('aptsUnder').toLocaleString()}개 단지</b>예요. <span class="muted">(전체 ${sum('total').toLocaleString()}건 중 ${sum('under').toLocaleString()}건)</span></p>
      <p class="find-past"><b>지난 ${J ? '계약이며, 지금 나온 전세' : '거래이며, 지금 살 수 있는'} 매물이 아니에요.</b> 현재 매물과 호가는 단지 화면의 링크에서 확인하세요.</p>
      ${J && !data.pubMarked ? '<p class="muted">받아 둔 자료가 예전 것이라 공공임대로 보이는 계약이 섞여 있어요. 잠시 뒤에 새로고침해 주세요.</p>' : ''}
      ${J && sum('hidden') ? `<p class="muted">입주 자격을 따지는 공공임대로 보이는 계약 ${sum('hidden').toLocaleString()}건은 뺐어요. 위에서 켜면 함께 볼 수 있어요.</p>` : ''}
      ${lost.length ? `<p class="find-past">거래 자료를 다 받지 못한 지역이 있어 실제보다 적게 나올 수 있어요: ${lost.length > 8 ? `${lost.slice(0, 8).join(', ')} 외 ${lost.length - 8}곳` : lost.join(', ')}</p>` : ''}
      ${results.map(regionHtml).join('') || `<p class="card muted">이 조건으로는 ${word()} 이하로 ${J ? '새로 계약한 전세가' : '체결된 거래가'} 없어요. 면적대나 지역을 넓혀 보세요.</p>`}
      ${results.length && none.length ? `<p class="muted pf-fine">${word()} 이하 ${J ? '신규 전세가' : '거래가'} 없던 지역: ${none.map((r) => `${esc(short(regionOf(r.code).name))}${data.missing.includes(r.code) ? ' (일부 달 자료 누락)' : ''}`).join(', ')}</p>` : ''}
      ${J ? `<details class="find-notes muted"><summary>어떤 계약을 보여 주나요?</summary><ul class="pf-notes">
        <li>최근 ${data.months}개월과 이번 달에 새로 맺은 전세예요. 갱신 계약은 살던 사람의 보증금이라 뺐고, 신규인지 적혀 있지 않은 계약도 뺐어요.</li>
        <li>이번 달과 지난달 계약은 신고가 끝나지 않아 더 늘 수 있어요. *는 이번 달 계약이에요.</li>
        <li>같은 날 한 단지에서 10건 이상 맺은 계약은 뺐어요. 한 단지의 같은 면적대에 공공임대로 보이는 계약을 빼고도 새 계약이 5건 이상이면, 보증금이 ㎡당 중간값의 절반보다 낮은 계약도 뺐어요.</li>
        <li>실거래 자료에는 공공임대 표시가 없어 보증금으로 짐작해요. 같은 단지·면적에서 4억 5,006만원처럼 딱 떨어지지 않는 보증금이 앞뒤 2년 안에 똑같이 또 나오면 장기전세 같은 공공임대로 봐요. 이런 계약이 대부분이고 매매가 거의 없는 단지는 모든 계약을 공공임대로 봐요. 그래서 공공임대가 일부 남아 있거나 일반 전세가 빠질 수 있어요.</li>
        <li>빌릴 돈은 줄에 적힌 면적의 ${word()} 이하 계약 중간값에서 가진 돈을 모두 쓰고 모자란 금액이에요.</li>
        ${state.supply ? `<li>입주 예정은 지역 전체의 분양·임대를 더한 추정치예요 (${fmtDate(state.supply.asOf)} 기준).</li>` : ''}
      </ul></details>
      <p class="muted pf-fine">집주인의 빚이나 집값에 따라 대출과 보증금 반환보증이 거절될 수 있어요. 계약하기 전에 등기부등본과 보증 가입 여부를 확인하세요.</p>` : `<details class="find-notes muted"><summary>어떤 거래를 보여 주나요?</summary><ul class="pf-notes">
        <li>최근 ${data.months}개월과 이번 달의 매매예요. 가족 간 저가 거래가 섞일 수 있는 직거래(신고된 유형 기준)와 통매각 같은 일괄 거래는 뺐어요.</li>
        <li>필요 현금 여유는 줄에 적힌 면적의 ${word()} 이하 거래 중간값으로 산다고 볼 때 내 자금에서 필요 현금을 뺀 돈이에요. 층·동·수리 상태에 따라 실제 가격은 달라요.</li>
        ${state.supply ? `<li>입주 예정은 지역 전체의 분양·임대를 더한 추정치예요 (${fmtDate(state.supply.asOf)} 기준).</li>` : ''}
      </ul></details>
      <p class="muted pf-fine">이번 달과 지난달은 신고가 끝나지 않아 거래가 더 늘 수 있어요 (*는 이번 달 계약). 토지거래허가구역은 계약 전에 허가를 받아야 하고 ${Ln.RULES.landPermit.residenceYears}년 실거주 의무가 있어요.</p>`}`;
  }

  const opt = (v, label, cur) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${label}</option>`;
  app.innerHTML = `<h1>${title}</h1>
    <p class="pf-private">계산은 <b>이 기기의 브라우저에서만</b> 해요. 여기에 넣은 ${J ? '보증금' : '예산'}은 측정·주소·서버로 보내지 않아요.</p>
    <section class="card"><form id="findForm" class="pf-grid" autocomplete="off">
      <label class="pf-field"><span>면적대 (전용)</span><select name="band">${Fd.BANDS.map((b) => opt(b.id, bandName(b.id), input.band)).join('')}${opt('all', '모든 면적', input.band)}</select></label>
      <label class="pf-field"><span>지역</span><select name="scope">${opt('all', '서울 + 경기', input.scope)}${opt('서울', '서울', input.scope)}${opt('경기', '경기', input.scope)}</select></label>
      <label class="pf-field"><span>${J ? '찾을 보증금' : '찾을 예산'} (선택)</span><span class="pf-input"><input type="text" inputmode="numeric" name="budget" value="${typed() ?? ''}" placeholder="비우면 내 조건으로 계산" autocomplete="off" aria-describedby="findEok"><em>만원</em></span><small class="muted" id="findEok" aria-live="polite">${moneyHint()}</small></label>
      <label class="pf-field"><span>정렬</span><select name="sort">${FIND_SORTS.map(([v, l]) => opt(v, J ? l.replace('가격', '보증금').replace('거래', '계약') : l, input.sort)).join('')}</select></label>
      ${J ? `<label class="pf-check find-pub"><input type="checkbox" name="pub" ${input.pub ? 'checked' : ''}> 공공임대로 보이는 계약도 보기</label>` : ''}
    </form><div id="findBudget"></div></section>
    <div id="findOut"></div>`;
  const form = document.getElementById('findForm');
  form.addEventListener('submit', (e) => e.preventDefault());
  form.addEventListener('input', (e) => {
    const { name, value } = e.target;
    if (name === 'budget') {
      input[budgetKey] = Pf.normalize({ cash: value }).cash || null;
      badBudget = !!value.trim() && !typed();
      e.target.setAttribute('aria-invalid', badBudget);
      document.getElementById('findEok').textContent = badBudget ? '만원 단위 숫자로 넣어 주세요' : moneyHint();
    } else input[name] = name === 'pub' ? e.target.checked : value;
    const k = name === 'budget' ? budgetKey : name;
    findStore.set({ [k]: input[k] });
    full.clear();
    kept.full = [];
    render();
  });
  const out = document.getElementById('findOut');
  // toggle은 버블링하지 않아 캡처로 받는다. 단지 표는 펼칠 때 그린다
  out.addEventListener('toggle', (e) => {
    const code = e.target.dataset?.code;
    if (!code) return;
    if (!e.target.open) { open.delete(code); return; }
    open.add(code);
    const box = e.target.querySelector('.find-items');
    if (!box.innerHTML) box.innerHTML = itemsHtml(results.find((r) => r.code === code));
  }, true);
  out.addEventListener('click', (e) => {
    const box = e.target.closest('.find-region');
    if (!box) return;
    const code = box.dataset.code, r = results.find((x) => x.code === code);
    const more = e.target.closest('[data-more]'), star = e.target.closest('[data-star]'), link = e.target.closest('[data-open]');
    if (more) { full.add(code); kept.full = [...full]; box.querySelector('.find-items').innerHTML = itemsHtml(r); }
    // 단지 화면이 이 면적대에서 가장 많이 거래된 면적으로 열리게 한다
    if (link) state.aptArea = { ...(state.aptArea || {}), [`${code}:${link.dataset.open}`]: link.dataset.area };
    if (star) {
      const x = r.items.find((i) => i.key === star.dataset.star && i.area === star.dataset.area);
      const on = watch.toggle({ code, key: x.key, name: x.apt, jibun: x.jibun, region: regionOf(code).name, area: x.area });
      // 같은 단지가 다른 면적대로도 나와 있으면 함께 바꾼다
      box.querySelectorAll('[data-star]').forEach((b) => { if (b.dataset.star === x.key) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); } });
    }
  });
  render();
}

// ---------- 내 기준 지역·단지 점수 (로드맵 26번, 계산은 lib/score.js) ----------
// 가중치는 이 브라우저에 두고(동기화는 암호문만), 점수 기록은 이 브라우저에만 둔다. 측정·주소에 넣지 않고 이 화면을 썼는지도 보내지 않는다
const getScore = () => optional('score', STATIC ? 'data/score.json' : '/api/score').then((d) => {
  if (!STATIC && d?.missing.length) delete state.optional.score; // 로컬 서버가 아직 받지 않은 지역이 있으면 다음에 다시 읽는다
  return d;
});
const SCORE_ROWS = 30; // 단지 순위에서 먼저 보여 줄 수
const LOG_KEY = 'homeTrend.scoreLog';
const LOG_MAX = 24;
const LOG_APTS = 20;
const NO_SAVE = '이 브라우저에 저장할 수 없어요 (사생활 보호 모드이거나 저장 공간이 부족해요).';
// [{ at 기록한 시각, ym 가격 기준월, weights, band, scope, only, regions: [[코드, 점수, 평당가]], apts: [[코드, 단지 키, 면적대, 점수, 거래 중간값]] }]. 예산·재무 숫자는 넣지 않는다
const scoreLog = {
  list() { try { const v = JSON.parse(localStorage.getItem(LOG_KEY)); return Array.isArray(v) ? v.map(this.clean).filter(Boolean) : []; } catch (_) { return []; } },
  // 저장된 값은 화면에 그대로 들어가므로 형식을 확인한다. 잘못된 줄은 빼고, 머리글이 잘못된 기록은 통째로 뺀다
  clean(x) {
    if (!x || typeof x.at !== 'string' || !Number.isFinite(Date.parse(x.at)) || !Array.isArray(x.regions) || !Array.isArray(x.apts)) return null;
    const bands = window.Finder.BANDS.map((b) => b.id);
    if (![...bands, 'all'].includes(x.band) || !['all', '서울', '경기'].includes(x.scope)) return null;
    const code = (c) => typeof c === 'string' && /^\d{5}$/.test(c);
    const score = (n) => Number.isFinite(n) && n >= 0 && n <= 100;
    const price = (n) => Number.isFinite(n) && n > 0;
    return {
      at: x.at, ym: typeof x.ym === 'string' && /^\d{6}$/.test(x.ym) ? x.ym : null, weights: window.Score.normalizeWeights(x.weights),
      band: x.band, scope: x.scope, region: code(x.region) ? x.region : '', only: x.only === true,
      regions: x.regions.filter((r) => Array.isArray(r) && code(r[0]) && score(r[1])).map(([c, n, ma]) => [c, n, price(ma) ? ma : null]),
      apts: x.apts.filter((r) => Array.isArray(r) && code(r[0]) && typeof r[1] === 'string' && r[1].includes('|') && bands.includes(r[2]) && score(r[3]) && price(r[4])).map((r) => r.slice(0, 5)),
    };
  },
  save(list) { try { if (list.length) localStorage.setItem(LOG_KEY, JSON.stringify(list)); else localStorage.removeItem(LOG_KEY); return true; } catch (_) { return false; } },
};

// 지역·단지의 항목 점수 (내 점수와 후보 비교가 같이 쓴다). limit(code, over85): 예산이나 가능가
function scoreRegionRows({ data, finder, supply, dev }, { band, codes, limit, hasBudget }) {
  const Ln = window.Loan;
  const ruleOf = (code) => (Ln.isLandPermit(code) ? 'permit' : Ln.isRegulated(code) ? 'regulated' : 'none');
  return window.Finder.search(finder, { band, codes, limit, all: true }).map((r) => ({
    code: r.code, found: r,
    items: window.Score.regionItems({
      row: data.regions[r.code], stock: data.regions[r.code]?.stock, supply, code: r.code, dev: dev && devOf(dev, r.code),
      budget: hasBudget ? { under: r.under, total: r.total } : null, rule: ruleOf(r.code),
    }),
  }));
}
// from: scoreRegionRows 결과, coords: { 코드: 좌표 파일 }, only: 예산 이하 거래가 있던 단지만
function scoreAptRows({ data, dev, coords }, from, { region = '', only = false, hasBudget }) {
  const Sc = window.Score;
  const avg = new Map(from.map(({ code }) => [code, Sc.devAverage(coords?.[code]?.apts, dev?.items)]));
  return from.filter((r) => !region || r.code === region).flatMap(({ code, found, items: base }) => found.items
    .filter((x) => !(hasBudget && only) || x.under)
    .map((x) => ({
      code, x,
      items: Sc.aptItems({
        m: data.regions[code]?.apts?.[x.key]?.[x.band], base, dev: dev?.items, devAvg: avg.get(code),
        at: coords?.[code] && Object.hasOwn(coords[code].apts, x.key) ? coords[code].apts[x.key] : null,
        budget: hasBudget ? { under: x.under, total: x.total } : null,
      }),
    })));
}

async function viewScore(id) {
  const Ln = window.Loan, Fd = window.Finder, Sc = window.Score, N = window.Nearby;
  showLoading(`<h1>내 기준 지역·단지 점수</h1>${skeleton()}`);
  const [data, finder, macro, supply, dev] = await Promise.all([getScore(), getFinder(), getMacro(), getSupply(), getDevelopments()]);
  if (isStale(id)) return;
  if (!data) throw new Error('점수 자료를 받지 못했어요. 잠시 뒤 다시 열어 주세요');
  destroyCharts();
  const cond = findStore.get(); // 면적대·지역·예산은 단지 찾기와 같은 조건을 쓴다
  const ui = (state.scoreUi ||= { tab: 'region', region: '', only: true });
  const { s, canCalc, myMax, incomeNote } = budgetContext(macro);
  const hasBudget = !!cond.budget || canCalc;
  const limit = (code, over85) => cond.budget ?? myMax(code, over85) ?? 0;
  const word = cond.budget ? '예산' : '가능가';
  let w = weightStore.get();
  let shown = SCORE_ROWS;
  let coords = null; // 단지 순위를 처음 열 때 받는다 { 코드: 좌표 파일 }
  const short = (code) => regionOf(code).name.replace(/ \(.+\)/, '');
  const codes = () => state.meta.regions.filter((r) => cond.scope === 'all' || r.group === cond.scope).map((r) => r.code);
  const signed = (x) => (x == null ? '–' : `${x > 0 ? '+' : ''}${(x * 100).toFixed(1)}%`);
  const ymText = (ym) => ym.slice(2).replace('-', '.');

  // 조건(면적대·지역)이 바뀔 때만 다시 만든다. 가중치를 바꾸면 total만 다시 계산한다
  let regionRows = [], aptRows = [];
  function buildRegions() { regionRows = scoreRegionRows({ data, finder, supply, dev }, { band: cond.band, codes: codes(), limit, hasBudget }); }
  const aptList = (from, region, only) => scoreAptRows({ data, dev, coords }, from, { region, only, hasBudget });
  const ranked = (rows, weights = w) => Sc.rank(rows.map((r) => ({ ...r, t: Sc.total(r.items, weights) })));

  // 항목마다 원래 숫자
  const evidence = {
    budget: (i) => (i.s == null ? (hasBudget ? '이 면적대 거래 없음' : '내 조건이나 예산을 넣으면 계산해요') : `${word} 이하 거래 ${i.under.toLocaleString()} / ${i.total.toLocaleString()}건`),
    price: (i) => (i.s == null ? '' : i.now ? `㎡당 가격 1년 전보다 ${signed(i.chg12m)} (최근 6개월 ${i.now}건, 1년 전 ${i.prev}건)` : `3개월 ${signed(i.chg3m)} · 12개월 ${signed(i.chg12m)}`),
    jeonse: (i) => (i.s == null ? '' : `${fmtPct(i.ratio, 0)}${i.now ? ` (최근 6개월 매매 ${i.now}건, 전세 ${i.rent}건)` : ''}`),
    volume: (i) => (i.s == null ? '' : i.past ? `최근 6개월 ${i.now}건, 그 전 3년의 6개월 평균 ${(i.past / 6).toFixed(1)}건보다 ${signed(i.chg)}` : `월 ${i.perMonth}건, 최근 ${i.baseMonths}개월 중위보다 ${signed(i.chg)}`),
    supply: (i) => (i.s == null ? '' : `${ymText(i.from)}~${ymText(i.to)} ${i.units.toLocaleString()}세대, 기존 ${i.stock.toLocaleString()}세대의 연 ${(i.perYear * 100).toFixed(1)}%`),
    dev: (i, apt) => (i.average ? `위치 자료가 없어 이 지역에서 위치를 아는 단지 ${i.count.toLocaleString()}곳의 평균을 썼어요` : i.s == null ? (apt ? '단지 위치 자료 없음' : '') : i.list.length ? i.list.map((x) => `${esc(x.name)} ${esc(x.stage)}${x.m != null ? ` ${N.fmtDistance(x.m)}` : ''} <span class="muted">+${Math.round(x.points)}</span>`).join(', ') : apt ? '반경 안에 위치를 아는 사업 없음' : '정리해 둔 사업 없음'),
    rule: (i) => ({ permit: '토지거래허가구역 (실거주 의무)', regulated: '규제지역', none: '규제지역·토지거래허가구역 아님' }[i.kind]),
  };
  function detail(r, apt) {
    return `<div class="table-wrap"><table class="score-items"><thead><tr><th class="l">항목</th><th>점수</th><th>가중치</th><th class="l">근거 숫자</th></tr></thead><tbody>
      ${Sc.ITEMS.map(({ id: k, name }) => {
        const i = r.items[k];
        return `<tr class="${w[k] ? '' : 'off'}"><td class="l">${name}</td><td class="num">${i.s == null ? '–' : Math.round(i.s)}</td><td class="num">${w[k]}</td><td class="l">${i.s == null ? `<span class="tag">자료 없음</span> <span class="muted">${evidence[k](i, apt)}</span>` : evidence[k](i, apt)}${apt && i.region && i.s != null ? ' <span class="tag">지역 값</span>' : ''}${i.average ? ' <span class="tag">지역 평균</span>' : ''}</td></tr>`;
      }).join('')}</tbody></table></div>`;
  }
  const bars = (r) => `<span class="score-bars" aria-hidden="true">${Sc.ITEMS.filter((x) => w[x.id]).map(({ id: k, name }) => `<i title="${name} ${r.items[k].s == null ? '자료 없음' : Math.round(r.items[k].s)}" class="${r.items[k].s == null ? 'none' : ''}" style="flex:${w[k]}"><b style="height:${r.items[k].s ?? 0}%"></b></i>`).join('')}</span>`;
  const nameOf = (k) => Sc.ITEMS.find((x) => x.id === k).name;
  let allLack = []; // 모든 줄에서 똑같이 빠진 항목(예: 예산을 넣지 않음)은 목록 위에 한 번만 적는다
  const lack = (t, skip) => { const ks = t.missing.filter((k) => !skip.includes(k)); return ks.length ? `<span class="tag" title="빠진 항목: ${ks.map(nameOf).join(', ')}">${ks.map(nameOf).join('·')} 빠짐</span>` : ''; };
  const partial = (code) => (hasMissing(code) || finder.missing.includes(code) ? '<span class="tag">일부 달 자료 누락</span>' : '');
  const scoreCell = (r, n) => `<span class="score-no num">${r.t.ranked ? `${n}위` : '–'}</span>`;
  const big = (t) => `<span class="score-val num">${t.score == null ? '–' : t.score.toFixed(1)}</span>`;

  function regionHtml(r, i) {
    return `<details class="card score-row" data-row="${r.code}"><summary>${scoreCell(r, i + 1)}<span class="score-name"><b>${esc(short(r.code))}</b> ${lack(r.t, allLack)}${partial(r.code)}</span>${bars(r)}${big(r.t)}</summary>
      <div class="score-body">${detail(r, false)}<p class="links find-links"><button type="button" class="btn" data-apts="${r.code}">이 지역 단지 순위</button> <a href="#/r/${r.code}">지역 화면 →</a></p></div></details>`;
  }
  function aptHtml(r, i) {
    const { x, code } = r, on = watch.has(code, x.key);
    return `<details class="card score-row" data-row="${code}|${esc(x.key)}|${x.band}"><summary>${scoreCell(r, i + 1)}<span class="score-name"><b>${esc(x.apt)}</b> <span class="muted">${esc(short(code))} ${esc(x.dong)}${x.built ? ` · ${x.built}년` : ''} · ${fmtArea(x.area, true)} · 거래 중간값 ${fmtEok(x.mid)}</span> ${lack(r.t, allLack)}${partial(code)}</span>${bars(r)}${big(r.t)}</summary>
      <div class="score-body">${detail(r, true)}<p class="links find-links"><a href="#/a/${code}/${encodeURIComponent(x.key)}" data-open="${esc(x.key)}" data-code="${code}" data-area="${x.area}">단지 화면 →</a> <button type="button" class="star ${on ? 'on' : ''}" data-star="${i}" aria-pressed="${on}" aria-label="${esc(x.apt)} 관심단지에 저장" title="관심단지에 저장 (${fmtArea(x.area, true)}를 관심 평형으로)">${icon('star')}</button> ${cmpButton(code, x.key, x.area)}</p></div></details>`;
  }

  let rows = [];
  const out = () => document.getElementById('scoreOut');
  function render() {
    const apt = ui.tab === 'apt';
    const open = new Set([...out().querySelectorAll('details[open]')].map((d) => d.dataset.row));
    const none = !Sc.ITEMS.some((x) => w[x.id]);
    rows = none ? [] : ranked(apt ? aptRows : regionRows);
    const first = rows[0]?.t.ranked ? rows[0] : null;
    allLack = rows.length ? rows[0].t.missing.filter((k) => rows.every((r) => r.t.missing.includes(k))) : [];
    const list = apt ? rows.slice(0, shown) : rows;
    const bandText = cond.band === 'all' ? '모든 면적' : `전용 ${bandName(cond.band)}`;
    out().innerHTML = none ? '<p class="card muted">가중치가 모두 0이에요. 중요한 항목의 가중치를 올려 주세요.</p>' : `
      ${first ? `<p class="lead">내 기준 1위 <b>${esc(apt ? `${short(first.code)} ${first.x.apt}` : short(first.code))}</b> ${first.t.score.toFixed(1)}점 <span class="muted">${apt ? `${bandText} 단지 ${rows.length.toLocaleString()}곳` : `${rows.length}개 지역`} 중</span></p>` : ''}
      <p class="find-past">지금까지의 숫자를 내가 정한 가중치로 줄 세운 것이에요. <b>앞으로의 가격이나 지금 나온 매물을 뜻하지 않아요.</b>${allLack.length ? ` 모든 점수에서 ${allLack.map(nameOf).join('·')} 항목은 빠져 있어요.` : ''}</p>
      ${list.map(apt ? aptHtml : regionHtml).join('') || `<p class="card muted">${hasBudget && ui.only ? `이 조건으로는 ${word} 이하로 체결된 거래가 있는 단지가 없어요.` : '이 조건에 맞는 거래가 없어요.'}</p>`}
      ${list.length < rows.length ? `<button type="button" class="btn" id="scoreMore">${Math.min(SCORE_ROWS, rows.length - list.length)}개 더 보기 (${list.length} / ${rows.length.toLocaleString()})</button>` : ''}`;
    out().querySelectorAll('details').forEach((d) => { if (open.has(d.dataset.row)) d.open = true; });
  }
  async function loadCoords() {
    const all = state.meta.regions.map((r) => r.code);
    const got = await Promise.all(all.map(getCoords));
    coords ||= Object.fromEntries(all.map((c, i) => [c, got[i]]));
  }
  async function refresh() {
    document.querySelectorAll('#scoreTab button').forEach((b) => b.classList.toggle('on', b.dataset.t === ui.tab));
    document.getElementById('scoreAptOpts').hidden = ui.tab !== 'apt';
    if (ui.tab === 'apt') {
      if (!coords) {
        out().innerHTML = skeleton();
        await loadCoords();
        if (isStale(id)) return;
      }
      aptRows = aptList(regionRows, ui.region, ui.only);
    }
    if (out()) render();
  }

  // ---------- 점수 기록: 나중에 실제 가격 변화와 비교한다 ----------
  const baseYm = Object.values(data.regions).map((r) => r.ym).filter(Boolean).sort().pop() || null;
  const maAt = (code, ym) => data.regions[code]?.ma.find(([y]) => y === ym)?.[1] ?? null;
  const later = new Map(); // '코드|날짜' → 그 뒤에 계약한 거래의 단지별 중간값
  function aptLater(code, date) {
    const k = `${code}|${date}`;
    if (!later.has(k)) later.set(k, Fd.since(finder, code, date));
    return later.get(k);
  }
  async function record() {
    // 누른 때의 조건으로 남긴다. 좌표를 기다리는 동안 가중치나 면적대를 바꿀 수 있다
    const now = { at: new Date().toISOString(), weights: { ...w }, band: cond.band, scope: cond.scope, region: ui.region, only: hasBudget && ui.only };
    const from = regionRows;
    if (!coords) { // 단지 순위도 함께 남긴다
      await loadCoords();
      if (isStale(id)) return;
    }
    const pick = (list) => ranked(list, now.weights).filter((r) => r.t.ranked);
    const r1 = (x) => Math.round(x * 10) / 10;
    const entry = {
      ...now, ym: baseYm,
      regions: pick(from).map((r) => [r.code, r1(r.t.score), maAt(r.code, baseYm)]),
      apts: pick(aptList(from, now.region, now.only)).slice(0, LOG_APTS).map((r) => [r.code, r.x.key, r.x.band, r1(r.t.score), r.x.mid]),
    };
    const ok = scoreLog.save([entry, ...scoreLog.list()].slice(0, LOG_MAX));
    renderLog(ok ? '기록했어요. 다음 달부터 그 뒤의 가격 변화를 함께 보여 줘요.' : NO_SAVE);
  }
  function logHtml(e, i) {
    const mean = (xs) => { const v = xs.filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const moved = !!e.ym && !!baseYm && baseYm > e.ym;
    const regions = e.regions.filter(([c]) => regionOf(c)).map(([c, sc, then]) => { const a = maAt(c, e.ym) ?? then, b = maAt(c, baseYm); return { c, sc, chg: moved && a && b ? b / a - 1 : null }; });
    const top = regions.slice(0, 10);
    const day = window.Analyze.kstToday(Date.parse(e.at));
    const apts = e.apts.filter(([c]) => regionOf(c)).map(([c, key, band, sc, then]) => ({ c, key, band, sc, then, now: aptLater(c, day).get(`${key}|${band}`) }));
    const ws = Sc.normalizeWeights(e.weights);
    return `<details class="score-log" data-log="${i}"><summary><b>${fmtLocalTime(e.at)}</b> <span class="muted">1위 ${top[0] ? esc(short(top[0].c)) : '–'}${moved && top.length ? ` · 상위 10곳 평균 ${signed(mean(top.map((x) => x.chg)))}, 전체 평균 ${signed(mean(regions.map((x) => x.chg)))}` : ''}</span></summary>
      <p class="muted pf-fine">가중치 ${Sc.ITEMS.map((x) => `${x.name} ${ws[x.id]}`).join(' · ')} / ${e.band === 'all' ? '모든 면적' : bandName(e.band)}, ${e.scope === 'all' ? '서울 + 경기' : esc(e.scope)}${e.region && regionOf(e.region) ? ` (단지는 ${esc(short(e.region))}만)` : ''}${e.only ? ', 가능가나 예산 이하 거래가 있던 단지만' : ''}</p>
      ${moved ? '' : '<p class="muted">아직 그 뒤로 신고가 끝난 달이 없어 지역 가격 변화를 계산하지 못해요.</p>'}
      <div class="pf-tables"><div class="table-wrap"><table><thead><tr><th class="l">지역</th><th>그때 점수</th><th>${e.ym ? `${fmtYm(e.ym)}${moved ? ` → ${fmtYm(baseYm)}` : ''}` : ''} 평당가</th></tr></thead><tbody>${top.map((x) => `<tr><td class="l">${esc(short(x.c))}</td><td>${x.sc}</td><td>${signed(x.chg)}</td></tr>`).join('')}</tbody></table></div>
      <div class="table-wrap"><table><thead><tr><th class="l">단지</th><th>그때 점수</th><th>그때 중간값 → 그 뒤 계약</th></tr></thead><tbody>${apts.map((x) => `<tr><td class="l"><a href="#/a/${x.c}/${encodeURIComponent(x.key)}">${esc(x.key.split('|')[1])}</a> <span class="muted">${esc(short(x.c))} · ${bandName(x.band)}</span></td><td>${x.sc}</td><td>${fmtEok(x.then)} → ${x.now ? `${fmtEok(x.now.mid)}<div class="muted find-sub">${signed(x.now.mid / x.then - 1)} · ${x.now.n}건</div>` : '새 거래 없음'}</td></tr>`).join('')}</tbody></table></div></div>
      <button type="button" class="btn" data-dellog="${i}">이 기록 지우기</button></details>`;
  }
  function renderLog(msg = '') {
    const list = scoreLog.list();
    document.getElementById('scoreLog').innerHTML = `<div class="row"><h2>${icon('history')}점수 기록</h2><span class="spacer"></span><button type="button" class="btn" id="scoreSave">지금 순위 기록하기</button></div>
      ${fold('기록은 이 브라우저에만 남아요. 예산에 맞는 단지가 드러날 수 있으니, 같이 쓰는 기기라면 지워 주세요.', `기록한 날짜·가중치·순위를 남겨 두고, 나중에 그 뒤의 실제 가격 변화와 비교해요. 최근 ${LOG_MAX}개까지 남고 다른 기기와 맞추지 않아요. 예산이나 재무 숫자는 넣지 않아요. 지역은 단지 구성을 보정한 평당가, 단지는 기록할 때의 최근 거래 중간값과 기록한 날 뒤에 계약한 거래(최근 ${finder.months}개월과 이번 달)의 중간값이에요. 거래된 층이나 면적에 따라 달라질 수 있어요.`)}
      ${list.map(logHtml).join('')}<p class="muted sync-msg" role="status">${esc(msg)}</p>`;
  }

  // ---------- 화면 ----------
  const R = Sc.RANGES, pc = (x) => `${Math.round(x * 100)}%`;
  const D = Sc.DEV_POINTS;
  const rules = {
    budget: `고른 면적대의 최근 ${finder.months}개월과 이번 달 거래 중 ${word} 이하인 거래의 비율이에요. 70%면 70점이에요.`,
    price: `3개월 변화 ${pc(R.chg3m[0])}~+${pc(R.chg3m[1])}, 12개월 변화 ${pc(R.chg12m[0])}~+${pc(R.chg12m[1])}를 각각 0~100점으로 바꿔 평균해요. 많이 오른 곳이 높아요. 단지는 신고가 끝난 최근 6개월과 1년 전 같은 6개월의 ㎡당 가격을 비교해요.`,
    jeonse: `${pc(R.jeonse[0])}면 0점, ${pc(R.jeonse[1])} 이상이면 100점이에요.`,
    volume: `최근 3개월 월평균 거래가 36개월 중위보다 ${pc(-R.volume[0])} 적으면 0점, ${pc(R.volume[1])} 많으면 100점이에요. 단지는 최근 6개월을 그 전 3년의 6개월 평균과 비교해요.`,
    supply: `앞으로 ${Sc.SUPPLY_MONTHS}개월(자료가 더 일찍 끝나면 거기까지)의 입주 예정 세대수를 기존 아파트 세대수로 나눠 한 해 비율로 바꿔요. 없으면 100점, 연 ${pc(R.supply[0])} 이상이면 0점이에요.`,
    dev: `착공 ${D.착공}점, 계획 확정 ${D['계획 확정']}점, 구상 ${D.구상}점을 더하고 100점에서 멈춰요. 단지는 가까울수록 높아요 (500m 안은 그대로, 철도 ${N.radiusOf('철도') / 1000}km·택지와 업무지구 ${N.radiusOf('택지') / 1000}km에서 0). 위치 자료가 없는 단지는 같은 지역에서 위치를 아는 단지들의 평균을 써요. 재개발·재건축은 서울 자료만 있어 넣지 않았어요.`,
    rule: `토지거래허가구역 ${Sc.RULE_POINTS.permit}점, 규제지역만이면 ${Sc.RULE_POINTS.regulated}점, 둘 다 아니면 ${Sc.RULE_POINTS.none}점이에요.`,
  };
  const share = () => { const sum = Sc.ITEMS.reduce((a, x) => a + w[x.id], 0); return (k) => (sum ? `${Math.round((w[k] / sum) * 100)}%` : '0%'); };
  const opt = (v, label, cur) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${label}</option>`;
  app.innerHTML = `<h1>내 기준 지역·단지 점수</h1>
    <p class="pf-private">가중치와 점수는 <b>이 기기의 브라우저에서만</b> 계산하고 측정·주소에 넣지 않아요. <a href="#/me">내 조건</a>에서 다른 기기와 맞추기를 켜면 가중치도 암호화해서 맞춰요.${isJ() ? ' 이 화면은 전세 보기에서도 매매 기준이에요.' : ''}</p>
    <div id="syncHeld"></div>
    <section class="card"><div class="row"><h2>${icon('sliders-horizontal')}가중치</h2><span class="spacer"></span><button type="button" class="btn" id="scoreReset">기본값으로</button></div>
      <form id="scoreWeights" class="score-weights" autocomplete="off">${Sc.ITEMS.map((x) => `<label><span>${x.name}</span><input type="range" name="${x.id}" min="0" max="${Sc.WEIGHT_MAX}" step="1" value="${w[x.id]}" aria-label="${x.name} 가중치"><output class="num" data-w="${x.id}"></output></label>`).join('')}</form>
      <p class="sync-warn" id="scoreSaveMsg" role="status"></p>
      <details class="score-rules"><summary>항목마다 0~100점으로 바꾸는 기준</summary><dl>${Sc.ITEMS.map((x) => `<dt>${x.name}</dt><dd>${rules[x.id]}</dd>`).join('')}</dl>
        <p class="muted">점수는 항목 점수를 가중치로 평균한 값이에요. 자료가 없는 항목은 빼고 나머지로 평균하며, 자료가 있는 항목의 가중치가 절반이 안 되면 순위를 매기지 않아요. 단지 거래가 적어 구하지 못한 값(최근 6개월 ${Sc.MIN_DEALS}건 미만 등)은 지역 값을 쓰고 '지역 값'으로 표시해요. 범위와 배점은 비교하려고 정한 가정이고, 앞으로의 가격을 맞히도록 검증한 값이 아니에요.</p></details>
      <form id="scoreCond" class="pf-grid score-cond" autocomplete="off">
        <label class="pf-field"><span>면적대 (전용)</span><select name="band">${Fd.BANDS.map((b) => opt(b.id, bandName(b.id), cond.band)).join('')}${opt('all', '모든 면적', cond.band)}</select></label>
        <label class="pf-field"><span>지역</span><select name="scope">${opt('all', '서울 + 경기', cond.scope)}${opt('서울', '서울', cond.scope)}${opt('경기', '경기', cond.scope)}</select></label>
      </form>
      <p class="find-need">${cond.budget ? `단지 찾기에 직접 넣은 예산 ${fmtEok(cond.budget)}으로 계산해요. <a href="#/find/sale">바꾸기 →</a>`
        : canCalc ? `<a href="#/me">내 조건</a>으로 계산한 최대 매수 가능가를 써요. 지역 규제와 면적에 따라 달라요. <a href="#/find/sale">가능가 보기 →</a>${incomeNote ? ` ${incomeNote}` : ''}`
          : '내 예산 적합도는 아직 빠져 있어요. <a href="#/me">내 조건 넣기 →</a> 또는 <a href="#/find/sale">예산 직접 넣기 →</a>'}</p>
    </section>
    <div class="row score-bar"><div class="seg" id="scoreTab"><button type="button" data-t="region">지역 순위</button><button type="button" data-t="apt">단지 순위</button></div>
      <span id="scoreAptOpts" class="row" hidden><select id="scoreRegion" aria-label="단지 순위를 볼 지역"></select>
      ${hasBudget ? `<label class="pf-check" style="margin:0"><input type="checkbox" id="scoreOnly" ${ui.only ? 'checked' : ''}> ${word} 이하 거래가 있던 단지만</label>` : ''}</span></div>
    <div id="scoreOut"></div>
    <section class="card" id="scoreLog"></section>
    <ul class="pf-notes muted">
      <li>가격 흐름·거래량은 신고가 끝난 ${fmtYm(baseYm)}까지, 예산 적합도는 이번 달까지의 매매예요. 단지 값에서는 직거래와 일괄 거래를 뺐어요.</li>
      <li>기존 세대수는 ${outLink(esc(data.stockSource), '한국부동산원 공동주택 단지 식별정보')}의 아파트를 더한 값이에요 (${fmtDate(data.stockAsOf)}까지 사용승인).${supply ? ` 입주 예정은 ${fmtDate(supply.asOf)} 기준 추정치이고 임대를 포함해요.` : ''}</li>
      <li>호재는 정리해 둔 사업만 세고, 위치 자료가 없는 새 역은 단지 거리 계산에서 빠져요. 위치 자료 ${outLink('https://www.openstreetmap.org/copyright', '© OpenStreetMap contributors')}, ${outLink('https://docs.overturemaps.org/attribution/', 'Overture Maps')}</li>
    </ul>`;
  const form = document.getElementById('scoreWeights');
  const drawWeights = () => { const f = share(); Sc.ITEMS.forEach((x) => { form.elements[x.id].value = w[x.id]; form.querySelector(`[data-w="${x.id}"]`).textContent = w[x.id] ? `${w[x.id]} (${f(x.id)})` : '안 봄'; }); };
  const drawRegions = () => {
    if (ui.region && !codes().includes(ui.region)) ui.region = '';
    document.getElementById('scoreRegion').innerHTML = opt('', '모든 지역', ui.region) + codes().sort((a, b) => short(a).localeCompare(short(b), 'ko')).map((c) => opt(c, esc(short(c)), ui.region)).join('');
  };
  form.addEventListener('submit', (e) => e.preventDefault());
  form.addEventListener('input', (e) => { w = Sc.normalizeWeights({ ...w, [e.target.name]: Number(e.target.value) }); drawWeights(); render(); });
  const saveWeights = () => { document.getElementById('scoreSaveMsg').textContent = weightStore.set(w) ? '' : `${NO_SAVE} 바꾼 가중치는 이 화면에서만 써요.`; };
  form.addEventListener('change', saveWeights); // 끄는 동안에는 저장하지 않고 놓을 때 한 번 저장한다
  document.getElementById('scoreReset').addEventListener('click', () => { w = Sc.normalizeWeights(null); saveWeights(); drawWeights(); render(); });
  document.getElementById('scoreCond').addEventListener('change', (e) => {
    cond[e.target.name] = e.target.value;
    findStore.set({ [e.target.name]: e.target.value });
    shown = SCORE_ROWS;
    drawRegions();
    buildRegions();
    refresh();
  });
  document.getElementById('scoreTab').addEventListener('click', (e) => { const t = e.target.closest('[data-t]')?.dataset.t; if (t) { ui.tab = t; shown = SCORE_ROWS; refresh(); } });
  document.getElementById('scoreRegion').addEventListener('change', (e) => { ui.region = e.target.value; shown = SCORE_ROWS; refresh(); });
  document.getElementById('scoreOnly')?.addEventListener('change', (e) => { ui.only = e.target.checked; shown = SCORE_ROWS; refresh(); });
  out().addEventListener('click', (e) => {
    if (e.target.closest('#scoreMore')) { shown += SCORE_ROWS; render(); return; }
    const apts = e.target.closest('[data-apts]'), link = e.target.closest('[data-open]'), star = e.target.closest('[data-star]');
    if (apts) { ui.tab = 'apt'; ui.region = apts.dataset.apts; shown = SCORE_ROWS; drawRegions(); refresh(); document.getElementById('scoreTab').scrollIntoView({ block: 'start' }); }
    // 단지 화면이 이 면적대에서 가장 많이 거래된 면적으로 열리게 한다
    if (link) state.aptArea = { ...(state.aptArea || {}), [`${link.dataset.code}:${link.dataset.open}`]: link.dataset.area };
    if (star) {
      const { x, code } = rows[+star.dataset.star];
      const on = watch.toggle({ code, key: x.key, name: x.apt, jibun: x.jibun, region: regionOf(code).name, area: x.area });
      // 같은 단지가 다른 면적대로도 나와 있으면 함께 바꾼다
      out().querySelectorAll('[data-star]').forEach((b) => { const y = rows[+b.dataset.star]; if (y.code === code && y.x.key === x.key) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); } });
    }
  });
  document.getElementById('scoreLog').addEventListener('click', (e) => {
    const del = e.target.closest('[data-dellog]');
    if (e.target.closest('#scoreSave')) { e.target.closest('#scoreSave').disabled = true; record(); }
    if (del && confirm('이 점수 기록을 지울까요?')) renderLog(scoreLog.save(scoreLog.list().filter((_, i) => i !== +del.dataset.dellog)) ? '' : NO_SAVE);
  });
  drawWeights();
  drawRegions();
  buildRegions();
  renderHeld();
  renderLog();
  await refresh();
}

// ---------- 임장 메모 (로드맵 27번, 형식은 lib/memo.js, 저장·동기화는 memoStore·memoVaults) ----------
// 새 메모의 체크리스트는 마지막으로 고친 항목 이름을 이어 쓴다. 이 브라우저에 없으면 가장 최근 메모의 항목, 그것도 없으면 기본 항목
const MEMO_ITEMS_KEY = 'homeTrend.memoItems';
function memoTemplate() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(MEMO_ITEMS_KEY)); } catch (_) { /* 저장소 사용 불가 */ }
  const list = window.Memo.labels(saved);
  return window.Memo.blank(list.length ? list : memoStore.list()[0]?.memo.checks.map((c) => c.label) || window.Memo.DEFAULT_ITEMS);
}
const MEMO_MARK = { good: '○', ok: '△', bad: '✕' };
const memoRating = (r) => (r ? `<span class="memo-mark ${r}">${MEMO_MARK[r]} ${window.Memo.RATINGS[r]}</span>` : '');
const memoCheckText = (c) => `${esc(c.label)} ${memoRating(c.rating)}${c.text ? ` ${esc(c.text)}` : ''}`;
const memoCheckRow = (c) => `<div class="memo-row">
    <input type="text" class="memo-label" value="${esc(c.label)}" maxlength="${window.Memo.LABEL_MAX}" placeholder="항목 이름" aria-label="항목 이름" autocomplete="off">
    <div class="seg" role="group" aria-label="평가">${Object.entries(window.Memo.RATINGS).map(([r, l]) => `<button type="button" data-rate="${r}" class="${c.rating === r ? 'on' : ''}" aria-pressed="${c.rating === r}">${l}</button>`).join('')}</div>
    <input type="text" class="memo-desc" value="${esc(c.text)}" maxlength="${window.Memo.TEXT_MAX}" placeholder="적어 둘 것" aria-label="${esc(c.label)} 메모" autocomplete="off">
    <button type="button" class="btn memo-del" data-memo-del aria-label="${esc(c.label || '빈')} 항목 지우기">${icon('x')}</button>
  </div>`;
function memoBody(id) {
  const saved = memoStore.get(id);
  const m = window.Memo.isEmpty(saved) ? memoTemplate() : saved;
  return `<div class="memo-checks">${m.checks.map(memoCheckRow).join('')}</div>
    <button type="button" class="btn" data-memo-add>항목 더하기</button>
    <textarea class="memo-note" rows="4" maxlength="${window.Memo.NOTE_MAX}" placeholder="본 매물의 동·층·호가, 중개사 이야기, 다시 볼 것" aria-label="자유 메모">${esc(m.note)}</textarea>
    <div class="row"><span class="muted memo-status" role="status">${memoStatus(id)}</span><span class="spacer"></span><button type="button" class="btn" data-memo-clear ${window.Memo.isEmpty(saved) ? 'hidden' : ''}>메모 지우기</button></div>`;
}
function memoStatus(id) {
  const m = memoStore.get(id);
  const when = m.updated ? `${fmtLocalTime(m.updated)} 저장 · ` : '';
  if (!sync.conf()) return `${when}이 브라우저에만 저장해요. <a href="#/me">다른 기기와 맞추기 →</a>`;
  if (vaults.locked()) return `${when}이 브라우저에만 저장했어요. <a href="#/me">비밀번호를 넣으면</a> 다른 기기와 맞춰요.`;
  if (!vaultKey.key) return `${when}이 브라우저에만 저장해요. <a href="#/me">비밀번호를 정하면</a> 암호화해 다른 기기와 맞춰요.`;
  const b = memoVaults.of(id).base();
  if (!window.Memo.isEmpty(m) && !(b?.p && window.Memo.same(b.p, m))) return `${when}${esc(vaultKey.error) || '암호화하는 중…'}`;
  return `${when}암호화해서 다른 기기와 맞춰요.`;
}
// fold: 적은 메모가 없으면 모바일에서 입력칸을 접어 둔다 (style.css의 .memo.fold). PC에서는 늘 펼쳐 보인다
const memoCard = (code, key, title = '임장 메모', fold = false) => { const id = memoId(code, key); return `<section class="card memo ${fold && window.Memo.isEmpty(memoStore.get(id)) ? 'fold' : ''}" data-memo="${esc(id)}"><h2>${icon('notebook-pen')}${title}</h2><div class="memo-start"><span class="muted">집을 보고 느낀 점을 남겨요.</span><button type="button" class="btn" data-memo-start>메모 쓰기</button></div><div class="memo-body">${memoBody(id)}</div></section>`; };
function readMemo(el) {
  return window.Memo.normalize({
    note: el.querySelector('.memo-note').value,
    checks: [...el.querySelectorAll('.memo-row')].map((r) => ({ label: r.querySelector('.memo-label').value, rating: r.querySelector('[data-rate].on')?.dataset.rate, text: r.querySelector('.memo-desc').value })),
  });
}
const memoEls = () => [...document.querySelectorAll('[data-memo]')];
function saveMemo(el, labelsChanged) {
  const id = el.dataset.memo, m = readMemo(el);
  if (labelsChanged) { try { localStorage.setItem(MEMO_ITEMS_KEY, JSON.stringify(window.Memo.labels(m.checks.map((c) => c.label)))); } catch (_) { /* 저장 불가 */ } }
  const ok = memoStore.save(id, m);
  el.querySelector('[data-memo-clear]').hidden = window.Memo.isEmpty(memoStore.get(id));
  el.querySelector('.memo-status').innerHTML = ok ? memoStatus(id) : `${NO_SAVE} 화면을 닫으면 사라져요.`;
  memoChanged();
}
app.addEventListener('input', (e) => {
  const el = e.target.closest('[data-memo]');
  if (el) saveMemo(el, e.target.classList.contains('memo-label'));
});
app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-memo]');
  if (!el) return;
  const rate = e.target.closest('[data-rate]');
  if (e.target.closest('[data-memo-start]')) {
    el.classList.remove('fold');
    el.querySelector('[data-rate]')?.focus(); // 글 입력칸에 두면 화면 키보드가 바로 올라온다
  } else if (rate) {
    const on = !rate.classList.contains('on'); // 고른 것을 다시 누르면 지운다
    rate.parentElement.querySelectorAll('button').forEach((b) => { b.classList.toggle('on', on && b === rate); b.setAttribute('aria-pressed', on && b === rate); });
    saveMemo(el);
  } else if (e.target.closest('[data-memo-del]')) {
    const row = e.target.closest('.memo-row');
    if (row.querySelector('.on') || row.querySelector('.memo-desc').value.trim()) { if (!confirm('이 항목에 적은 내용도 지울까요?')) return; }
    row.remove();
    saveMemo(el, true);
  } else if (e.target.closest('[data-memo-add]')) {
    const box = el.querySelector('.memo-checks');
    if (box.children.length >= window.Memo.ITEMS_MAX) { el.querySelector('.memo-status').textContent = `항목은 ${window.Memo.ITEMS_MAX}개까지 둘 수 있어요.`; return; }
    box.insertAdjacentHTML('beforeend', memoCheckRow({ label: '', rating: null, text: '' }));
    box.lastElementChild.querySelector('.memo-label').focus();
  } else if (e.target.closest('[data-memo-clear]')) {
    const on = sync.conf() && vaultKey.key && !vaults.locked();
    if (!confirm(on ? '이 단지의 임장 메모를 지울까요? 다른 기기에서도 지워지고 되돌릴 수 없어요.' : sync.conf() && memoVaults.of(el.dataset.memo).box() ? '이 단지의 임장 메모를 지울까요? 지금은 이 기기에서만 지우고, 비밀번호를 넣으면 다른 기기에서도 지워요. 그사이 다른 기기에서 고쳤으면 먼저 물어봐요.' : '이 단지의 임장 메모를 지울까요? 되돌릴 수 없어요.')) return;
    memoStore.remove(el.dataset.memo);
    el.querySelector('.memo-body').innerHTML = memoBody(el.dataset.memo);
    memoChanged();
  }
});
// 다른 기기나 다른 탭에서 바뀐 메모: 화면의 내용과 다를 때만 다시 그린다 (입력 중인 칸을 건드리지 않게)
document.addEventListener('ht:memo', () => {
  for (const el of memoEls()) {
    const id = el.dataset.memo, shown = readMemo(el), saved = memoStore.get(id);
    if (window.Memo.same(shown, saved) || (window.Memo.isEmpty(shown) && window.Memo.isEmpty(saved))) continue;
    if (!window.Memo.isEmpty(saved)) el.classList.remove('fold');
    el.querySelector('.memo-body').innerHTML = memoBody(id);
  }
});
const drawMemoStatus = () => memoEls().forEach((el) => { el.querySelector('.memo-status').innerHTML = memoStatus(el.dataset.memo); });
document.addEventListener('ht:vault', drawMemoStatus);
document.addEventListener('ht:sync', drawMemoStatus);
window.addEventListener('storage', (e) => { if (e.key === MEMO_KEY) memoChanged(); if (e.key === CMP_KEY) drawCmpTab(); });

// ---------- 후보 비교 (로드맵 27번, 형식과 계산은 lib/compare.js) ----------
// 담은 후보는 이 브라우저에만 둔다. 주소에는 단지와 면적만 넣고, 측정에는 이 화면을 썼는지도 보내지 않는다
const CMP_KEY = 'homeTrend.compare';
const cmpStore = {
  // 예전 이름으로 담은 후보는 대표 단지로 바꾼다. 같은 단지가 되면 하나만 남는다 (지역 데이터를 받은 뒤부터)
  canon(v) { return v && window.Compare.normalize({ ...v, items: v.items.map((x) => ({ ...x, key: A.canonicalKey(x.code, x.key, state.complexes?.[x.code]) })) }); },
  get() { try { return this.canon(window.Compare.normalize(JSON.parse(localStorage.getItem(CMP_KEY)))); } catch (_) { return window.Compare.normalize(null); } },
  set(v) { try { localStorage.setItem(CMP_KEY, JSON.stringify(window.Compare.normalize(v))); drawCmpTab(); return true; } catch (_) { return false; } },
  has(code, key) { key = A.canonicalKey(code, key, state.complexes?.[code]); return this.get().items.some((x) => x.code === code && x.key === key); },
  // 담거나 뺀다. 처음 담는 단지의 면적으로 비교할 면적대를 정한다. 결과: 'on' | 'off' | 'full' | 'fail'
  toggle(code, key, area) {
    key = A.canonicalKey(code, key, state.complexes?.[code]);
    const v = this.get();
    const rest = v.items.filter((x) => !(x.code === code && x.key === key));
    if (rest.length < v.items.length) return this.set({ ...v, items: rest }) ? 'off' : 'fail';
    if (rest.length >= window.Compare.MAX) return 'full';
    return this.set({ band: !rest.length && area ? window.Finder.bandOf(Number(area)) : v.band, items: [...rest, { code, key, area }] }) ? 'on' : 'fail';
  },
};
function drawCmpTab() { const n = cmpStore.get().items.length; document.getElementById('cmpCount').textContent = n ? ` ${n}` : ''; }
const cmpLabel = (on) => `${icon(on ? 'check' : 'columns-3')}비교`;
const cmpButton = (code, key, area) => {
  const on = cmpStore.has(code, key);
  return `<button type="button" class="btn cmp-add ${on ? 'on' : ''}" data-code="${code}" data-key="${esc(key)}" data-area="${esc(area || '')}" aria-pressed="${on}" title="후보 비교에 담거나 빼기 (${window.Compare.MAX}곳까지)">${cmpLabel(on)}</button>`;
};
app.addEventListener('click', (e) => {
  const b = e.target.closest('.cmp-add');
  if (!b) return;
  const { code, key, area } = b.dataset;
  const r = cmpStore.toggle(code, key, area || null);
  if (r === 'full' || r === 'fail') {
    b.textContent = r === 'full' ? `${window.Compare.MAX}곳까지예요` : '저장할 수 없어요';
    setTimeout(() => { b.textContent = cmpLabel(b.classList.contains('on')); }, 2000);
    return;
  }
  app.querySelectorAll('.cmp-add').forEach((x) => { if (x.dataset.code === code && x.dataset.key === key) { x.classList.toggle('on', r === 'on'); x.setAttribute('aria-pressed', r === 'on'); x.innerHTML = cmpLabel(r === 'on'); } });
});

const CMP_DEVS = 4; // 칸 하나에 보여 줄 호재 수
async function viewCompare(parts, id) {
  const Cp = window.Compare, Ln = window.Loan, Fd = window.Finder, Sc = window.Score, N = window.Nearby, Mm = window.Memo;
  const fromUrl = cmpStore.canon(Cp.parse(parts)); // 담아 둔 후보와 같은 이름으로 견준다
  const mineNow = cmpStore.get();
  if (fromUrl && !mineNow.items.length) cmpStore.set(fromUrl);
  let cur = fromUrl || mineNow;
  const own = !fromUrl || !mineNow.items.length || Cp.sameItems(cur.items, mineNow.items); // 주소의 후보가 내가 담아 둔 후보와 같은지
  const address = () => history.replaceState(history.state, '', cur.items.length ? Cp.href(cur) : '#/compare');
  if (!fromUrl && cur.items.length) address();
  // 고친 후보·면적: 주소를 바꾸고, 담아 둔 후보를 보고 있으면 함께 저장한다
  const update = (next) => {
    cur = Cp.normalize(next);
    if (own) cmpStore.set(cur);
    address();
    state.keepView = true;
    route();
  };
  showLoading(`<h1>후보 비교</h1>${skeleton()}`);

  const codes = [...new Set(cur.items.map((x) => x.code))].filter(regionOf);
  const [finder, data, macro, supply, dev, stations, coordList, officials, feeList, details] = await Promise.all([
    getFinder(), getScore(), getMacro(), getSupply(), getDevelopments(), getStations(), Promise.all(codes.map(getCoords)), Promise.all(codes.map(getOfficial)), Promise.all(codes.map(getFees)),
    Promise.all(cur.items.map(async (x) => {
      try { requireRegion(x.code); return await getApt(x.code, x.key, 36, true); } catch (e) { return { error: e.message }; }
    })),
  ]);
  if (isStale(id)) return;
  destroyCharts();
  const coords = Object.fromEntries(codes.map((c, i) => [c, coordList[i]]));
  const official = Object.fromEntries(codes.map((c, i) => [c, officials[i]]));
  const feeBy = Object.fromEntries(codes.map((c, i) => [c, feeList[i]]));
  const { s, rate, rateFrom, canCalc, optsFor, myMax, incomeNote } = budgetContext(macro);
  // 점수의 예산은 내 점수 화면과 같은 기준: 단지 찾기에 직접 넣은 예산이 있으면 그 값
  const budget = findStore.get().budget;
  const hasBudget = !!budget || canCalc;
  const weights = weightStore.get();
  const from = data && scoreRegionRows({ data, finder, supply, dev }, { band: cur.band, codes, limit: (c, over85) => budget ?? myMax(c, over85) ?? 0, hasBudget });
  const scored = data ? scoreAptRows({ data, dev, coords }, from, { hasBudget }) : [];
  const over85 = Fd.isOver85(cur.band);
  const partYm = finder.partial;
  const day = (d) => `${fmtDate(d)}${partYm && d.slice(0, 7).replace('-', '') === partYm ? '*' : ''}`;
  const few = (n) => (n < Cp.FEW ? ' <span class="tag">거래 적음</span>' : '');
  const sub = (html) => (html ? `<div class="muted find-sub">${html}</div>` : '');
  const none = (text = '자료 없음') => `<span class="muted">${text}</span>`;

  const cols = cur.items.map((x, i) => {
    const d = details[i], region = regionOf(x.code);
    const key = d.apt?.key || x.key;
    const col = { ...x, i, key, region, name: key.split('|').slice(1).join('|'), dong: key.split('|')[0], id: memoId(x.code, key), error: d.error };
    if (d.error) return col;
    const sum = Cp.summarize({ trades: [...d.trades, ...d.partial], rents: [...d.rents, ...d.partialRents], from: finder.from, band: cur.band, want: x.area });
    const calc = s.supported && sum.sale ? Ln.evaluate(s, { ...optsFor(x.code, over85), price: sum.sale.mid }) : null;
    const row = scored.find((r) => r.code === x.code && r.x.key === key && r.x.band === cur.band);
    const at = coords[x.code] && Object.hasOwn(coords[x.code].apts, key) ? coords[x.code].apts[key] : null;
    const of = official[x.code], price = of && sum.area ? window.Holding.find(of.places, d.apt.dong, d.apt.jibun, sum.area) : null;
    const fe = feeBy[x.code], living = fe && window.Fees.find(fe.apts, d.apt.dong, [d.apt.name, ...A.apartmentNames(x.code, d.apt.dong, d.apt.name, d.apt.jibun)]);
    return { ...col, apt: d.apt, sum, calc, at, living, noLiving: !fe ? '자료를 받지 못했어요' : !fe.apts ? '경기도는 아직 자료 없음' : '단지를 찾지 못함', official: price, holding: price && window.Holding.tax(price.mid, price.prev), hold: sum.sale && window.Holding.monthly({ price: sum.sale.mid, official: price?.mid ?? null, prev: price?.prev || 0, share: of?.share }), noOfficial: !of, score: row && Sc.total(row.items, weights) };
  });
  const noCalc = () => (!s.supported ? none(s.empty ? '내 조건 입력 필요' : '무주택 실거주만 계산') : none('기준 가격 없음'));

  const ROWS = [
    ['비교 면적', (c) => (!c.sum.areas.length ? none('이 면적대 거래 없음') : c.sum.areas.length === 1 ? fmtArea(c.sum.area, true) : `<select data-area-of="${c.i}" aria-label="${esc(c.name)} 비교 면적">${c.sum.areas.map((a) => `<option value="${a}" ${a === c.sum.area ? 'selected' : ''}>${fmtArea(a, true)}</option>`).join('')}</select>`)],
    ['최근 가격', ({ sum: { sale, area } }) => (!sale ? none('최근 3년 이 면적 매매 없음') : `<b class="cmp-big num">${fmtEok(sale.mid)}</b>${sub(`평당 ${fmtMan(sale.mid / (Number(area) / PYEONG))}${sale.min < sale.max ? ` · ${fmtEok(sale.min)} ~ ${fmtEok(sale.max)}` : ''}`)}${sale.old ? sub('<span class="tag high">최근 거래 없음</span> 그 전 마지막 거래들의 중간값') : ''}`)],
    ['거래 수', ({ sum: { sale } }) => (!sale ? '–' : sale.old ? `0건${sub(`가격은 ${fmtDate(sale.since)} 뒤 ${sale.n}건으로 계산`)}` : `${sale.n}건${few(sale.n)}`)],
    ['마지막 계약', ({ sum: { last } }) => (last ? `${day(last.date)}${sub(`${last.floor}층 ${fmtEok(last.price)}`)}` : '–')],
    ['필요 현금', ({ calc, sum }) => (calc ? `<b class="num">${fmtEok(calc.need)}</b>${sub(`세금·비용 ${fmtEok(Math.round(calc.costs))} 포함`)}${sum.sale.old ? sub('<span class="tag high">예전 가격</span> 최근 거래가 없어 지금 가격과 다를 수 있어요') : ''}` : noCalc())],
    ['내 자금 대비', ({ calc }) => (!calc ? noCalc() : calc.left == null ? none('자금 입력 필요') : calc.left >= 0 ? `<b class="down num">${fmtEok(calc.left)} 남음</b>` : `<b class="up num">${fmtEok(-calc.left)} 부족</b>`)],
    ['최대 대출', ({ calc }) => (calc ? `<span class="num">${fmtEok(calc.loan)}</span>${sub(`${BINDING[calc.binding]} 한도에 걸림`)}` : noCalc())],
    ['한 달 부담', ({ calc, hold: h }) => (calc ? `<b class="num">${h ? '약 ' : ''}${fmtMan(Math.round(calc.pay) + Math.round(h?.month || 0))}</b>${sub(`대출 상환 ${fmtMan(calc.pay)}${h ? ` + 보유세 ${manOr(h.month)}${h.est ? ' (어림)' : ''}` : ' · 보유세 빠짐'}`)}${sub(`${optsFor('').repay === 'principal' ? '원금균등 첫 달' : '원리금균등'}${calc.payRatio != null ? ` · 첫해 소득의 ${fmtPct(calc.payRatio, 0)}` : ''}`)}` : noCalc())],
    ['공시가격', ({ official: x, noOfficial, sum: { sale } }) => (!x ? none(noOfficial ? '자료를 받지 못했어요' : undefined) : `<span class="num">${fmtEok(x.mid)}</span>${sale ? sub(`${sale.old ? '예전' : '최근'} 가격의 ${fmtPct(x.mid / sale.mid, 0)}`) : ''}`)],
    ['한 해 보유세', ({ holding: t, noOfficial }) => (!t ? none(noOfficial ? '자료를 받지 못했어요' : undefined) : `<b class="num">약 ${fmtMan(t.total)} 원</b>${sub(t.comprehensive ? '종합부동산세 포함' : '종합부동산세 없음')}`)],
    ['관리비 일부 <small>(한 달)</small>', ({ living: x, noLiving, sum }) => (!x ? none(noLiving) : !x.fee ? none('쓸 만한 자료가 적음') : !sum.area ? none('비교할 면적 없음') : `<span class="num">약 ${feeMan(x.fee.total, sum.area)} 원</span>${sub(`${x.heat ? `${x.heat} · ` : ''}${x.fee.items.join('·')}, 운영비${window.Fees.noHeat(x) ? ' (난방비 빠짐)' : ''}`)}`)],
    ['세대당 주차', ({ living: x, noLiving }) => (!x ? none(noLiving) : !x.cars ? none() : `<span class="num">${x.perHome.toFixed(2)}대</span>${sub(`${x.homes.toLocaleString()}세대`)}`)],
    ['전세가율', ({ sum: { ratio, jeonse, sale } }) => `${ratio != null ? `<span class="num">${fmtPct(ratio, 0)}</span>${jeonse.n < Cp.FEW || sale.n < Cp.FEW ? few(0) : ''}` : none('계산할 거래 없음')}${jeonse ? sub(`전세 중간값 ${fmtEok(jeonse.mid)} (${jeonse.n}건)`) : ''}`],
    ['가까운 역', ({ at }) => (!stations ? none('자료를 받지 못했어요') : !at ? none('위치 자료 없음') : N.nearStations(at, stations.items).slice(0, 2).map((x) => `<div>${esc(x.name.endsWith('역') ? x.name : `${x.name}역`)} <span class="muted num">${N.fmtDistance(x.m)}</span></div>`).join(''))],
    ['호재', (c) => {
      if (!dev) return none('자료를 받지 못했어요');
      const list = c.at ? N.nearDevelopments(c.at, dev.items).map(({ item: p, m }) => [p, m]) : devOf(dev, c.code).filter((p) => p.stage !== '개통·준공').map((p) => [p, null]);
      const rows = list.slice(0, CMP_DEVS).map(([p, m]) => `<li>${esc(p.name)} <span class="muted">${esc(p.stage)}${m != null ? ` · ${N.fmtDistance(m)}` : ''}<br>${devDue(p)}</span></li>`).join('');
      return `${c.at ? '' : sub('위치 자료가 없어 지역 전체 사업이에요')}${rows ? `<ul class="cmp-devs">${rows}</ul>` : none(c.at ? '반경 안에 위치를 아는 사업 없음' : '정리해 둔 사업 없음')}${list.length > CMP_DEVS ? sub(`외 ${list.length - CMP_DEVS}건`) : ''}`;
    }],
    ['입주 물량 <small>(지역)</small>', (c) => {
      const x = Sc.supplyItem(supply, c.code, data?.regions[c.code]?.stock);
      return x.s == null ? none() : `<span class="num">${x.units.toLocaleString()}세대</span>${sub(`${x.from.slice(2).replace('-', '.')}~${x.to.slice(2).replace('-', '.')} · 기존 세대의 연 ${(x.perYear * 100).toFixed(1)}%`)}`;
    }],
    ['토지거래허가', (c) => { const z = Ln.landPermitZone(c.code); return z ? `<span class="tag high" style="margin:0">허가구역</span>${sub(`~${fmtDate(z.until)} 지정 · 실거주 ${Ln.RULES.landPermit.residenceYears}년`)}` : `아님${sub(Ln.isRegulated(c.code) ? '규제지역이에요' : '규제지역도 아니에요')}`; }],
    ['내 점수', ({ score }) => (!data ? none('자료를 받지 못했어요') : !score ? none('최근 거래가 없어 계산하지 않음') : !score.ranked ? none('자료가 모자라 계산하지 않음') : `<b class="num">${score.score.toFixed(1)}</b>${score.missing.length ? sub(`${score.missing.map((k) => Sc.ITEMS.find((x) => x.id === k).name).join('·')} 빠짐`) : ''}`)],
  ];
  const cell = (c, fn) => `<td>${c.error ? '<span class="muted">–</span>' : fn(c)}</td>`;
  const head = (c) => `<th scope="col"><a href="#/a/${c.code}/${encodeURIComponent(c.key)}" data-open="${c.i}">${esc(c.name)}</a>
      <div class="muted find-sub">${c.region ? esc(regionShort(c.code)) : esc(c.code)} ${esc(c.dong)}${c.apt?.built ? ` · ${c.apt.built}년` : ''}</div>
      ${c.region && (hasMissing(c.code) || finder.missing.includes(c.code)) ? '<span class="tag" style="margin:0">일부 달 자료 누락</span>' : ''}
      ${c.error ? `<div class="err find-sub">${esc(c.error)}</div>` : ''}
      <button type="button" class="btn cmp-del" data-cmp-del="${c.i}" aria-label="${esc(c.name)} 후보에서 빼기">빼기</button></th>`;
  function memoRowsHtml() {
    const memos = cols.map((c) => memoStore.get(c.id));
    const labels = Mm.rows(memos);
    const row = (label, fn) => `<tr><th scope="row">${label}</th>${memos.map((m) => `<td>${fn(m)}</td>`).join('')}</tr>`;
    if (!labels.length && !memos.some((m) => m.note.trim())) return `<tr class="cmp-group"><th scope="row">임장 메모</th><td colspan="${cols.length}" class="muted">아직 없어요. 아래에서 단지마다 적으면 여기에 나란히 보여요.</td></tr>`;
    return `<tr class="cmp-group"><th scope="row">임장 메모</th><td colspan="${cols.length}"></td></tr>
      ${labels.map((l) => row(esc(l), (m) => m.checks.filter((x) => x.label === l && Mm.filled(x)).map((x) => `${memoRating(x.rating)}${x.text ? `<div>${esc(x.text)}</div>` : ''}`).join('') || '<span class="muted">–</span>')).join('')}
      ${memos.some((m) => m.note.trim()) ? row('자유 메모', (m) => (m.note.trim() ? `<div class="memo-text">${esc(m.note)}</div>` : '<span class="muted">–</span>')) : ''}`;
  }

  // 더할 수 있는 단지: 관심단지와 메모를 쓴 단지
  const inCur = (code, key) => cols.some((c) => c.code === code && c.key === key);
  const pickable = new Map();
  for (const w of watch.list()) if (regionOf(w.code) && !inCur(w.code, w.key)) pickable.set(`${w.code}:${w.key}`, { code: w.code, key: w.key, area: w.area || null, from: '관심단지' });
  const memos = memoStore.list().filter((m) => regionOf(m.code));
  for (const m of memos) if (!inCur(m.code, m.key) && !pickable.has(`${m.code}:${m.key}`)) pickable.set(`${m.code}:${m.key}`, { code: m.code, key: m.key, area: null, from: '메모를 쓴 단지' });
  const picks = [...pickable.values()];
  const group = (label) => { const l = picks.filter((x) => x.from === label); return l.length ? `<optgroup label="${label}">${l.map((x) => `<option value="${picks.indexOf(x)}">${esc(x.key.split('|').slice(1).join('|'))} (${esc(regionShort(x.code))})</option>`).join('')}</optgroup>` : ''; };
  const full = cur.items.length >= Cp.MAX;
  const why = s.empty || (!s.supported && s.profile.homes == null) ? '필요 현금·대출·한 달 부담은 내 조건에 자금·소득·주택 수를 넣으면 계산해요.'
    : !s.supported ? '필요 현금·대출·한 달 부담은 무주택 실거주 매수만 계산해요. 내 조건의 주택 수와 실거주 목적을 확인해 주세요.'
      : s.funds == null ? '내 조건에 쓸 수 있는 자금을 넣으면 남는 돈과 부족한 돈을 함께 보여 줘요.' : incomeNote;
  const openMemos = (state.cmpMemoOpen ||= new Set()); // 펼친 메모 (이번 방문에서만)
  const others = memos.filter((m) => !inCur(m.code, m.key));

  app.innerHTML = `<h1>후보 비교</h1>
    <p class="pf-private">계산과 메모는 <b>이 기기의 브라우저에서만</b> 다루고, 주소에는 단지와 면적만 들어가요. <a href="#/me">내 조건</a>에서 다른 기기와 맞추기를 켜면 메모를 암호화해서 맞춰요.${isJ() ? ' 이 화면은 전세 보기에서도 매매 기준이에요.' : ''}</p>
    <div id="syncHeld"></div>
    ${own ? '' : `<div class="card row"><span>주소에 담긴 후보를 보고 있어요. 담아 둔 후보 ${mineNow.items.length}곳은 그대로예요.</span><span class="spacer"></span><button type="button" class="btn primary" id="cmpTake">이 후보로 바꾸기</button><a href="#/compare" class="btn">담아 둔 후보 보기</a></div>`}
    <section class="card"><div class="pf-grid">
      <label class="pf-field"><span>비교할 면적대 (전용)</span><select id="cmpBand">${Fd.BANDS.map((b) => `<option value="${b.id}" ${b.id === cur.band ? 'selected' : ''}>${bandName(b.id)}</option>`).join('')}</select></label>
      <label class="pf-field"><span>후보 더하기 (${cur.items.length} / ${Cp.MAX})</span><select id="cmpPick" ${full || !picks.length ? 'disabled' : ''}><option value="">${full ? `${Cp.MAX}곳을 모두 골랐어요` : picks.length ? '관심단지·메모한 단지에서 고르기' : '고를 관심단지가 없어요'}</option>${group('관심단지')}${group('메모를 쓴 단지')}</select></label>
    </div><p class="muted pf-fine">단지 화면, <a href="#/find/sale">단지 찾기</a>, <a href="#/score">내 점수</a>의 '비교' 버튼으로도 담을 수 있어요.</p>
    ${why && cols.length ? `<p class="find-need">${why} <a href="#/me">내 조건 넣기 →</a></p>` : ''}</section>
    ${cols.length ? `<div class="card table-wrap cmp-wrap" tabindex="0" role="region" aria-label="후보 비교표"><table class="cmp" style="--n:${cols.length}"><thead><tr><th></th>${cols.map(head).join('')}</tr></thead>
      <tbody>${ROWS.map(([label, fn]) => `<tr><th scope="row">${label}</th>${cols.map((c) => cell(c, fn)).join('')}</tr>`).join('')}</tbody>
      <tbody id="cmpMemo">${memoRowsHtml()}</tbody></table></div>
    ${cols.length === 1 ? '<p class="find-need">한 곳 더 담으면 나란히 비교할 수 있어요.</p>' : ''}
    <h2>임장 메모 쓰기</h2>
    ${cols.filter((c) => c.region).map((c) => `<details class="cmp-memo" data-memo-open="${esc(c.id)}" ${openMemos.has(c.id) ? 'open' : ''}><summary>${esc(c.name)} <span class="muted">${c.region ? esc(regionShort(c.code)) : ''} ${esc(c.dong)}</span></summary>${memoCard(c.code, c.key, esc(c.name))}</details>`).join('')}
    <ul class="pf-notes muted">
      <li><b>지난 거래이며, 지금 살 수 있는 매물의 가격이 아니에요.</b> 최근 가격은 ${fmtDate(finder.from)} 뒤(최근 ${finder.months}개월과 이번 달) 같은 면적 매매의 중간값이에요. 직거래와 일괄 거래는 뺐어요. *는 신고가 끝나지 않은 이번 달 계약이에요.</li>
      <li>한 달 부담은 대출 상환에 한 해 보유세를 12로 나눈 금액을 더했어요. 공시가격이 없는 집의 보유세는 그 지역의 집값 대비 공시가격 비율로 어림했어요. 소득에 견준 비율은 대출 상환만 센 값이에요.</li>
      <li>필요 현금·대출·한 달 부담은 최근 가격으로 산다고 보고 계산했어요. 대출 금리 ${rate}% (${rateFrom}). 참고값이며 실제 한도·금리는 금융기관 심사로 정해져요. 규칙 기준일 ${fmtDate(Ln.RULES.asOf)}</li>
      <li>관리비는 서울시 파일에 있는 요금과 관리사무소 운영비만 더한 값이에요. ${FEE_LACK} 등은 빠져 실제로는 더 나오고, 한 달 부담에도 더하지 않았어요. 개별난방 단지는 가스비도 따로 내요.</li>
    </ul>
    <details class="find-notes muted"><summary>전세가율·보유세·거리는 어떻게 구했나요?</summary><ul class="pf-notes">
      <li>전세가율은 같은 기간, 같은 면적의 전세와 매매 중간값을 나눈 값이에요. 공공임대로 보이는 전세와 일괄 계약은 뺐어요. 내 점수는 면적대 전체로 계산해 숫자가 조금 다를 수 있어요. 점수는 앞으로의 가격을 뜻하지 않아요.</li>
      <li>공시가격은 ${window.Holding.RULES.year}년 같은 면적의 중간값이고, 보유세는 집 한 채를 혼자 이름으로 갖고 직접 산다고 보고 ${window.Holding.RULES.year}년 규칙으로 계산한 참고값이에요. 지역자원시설세, 나이·보유 기간 할인, 오래된 집에 남아 있는 재산세 상한은 넣지 않아 실제와 다를 수 있어요. 자료 ${outLink('https://www.data.go.kr/data/3073746/fileData.do', '국토교통부 주택 공시가격')}</li>
      <li>거리는 단지 중심에서 잰 직선거리예요. 위치를 모르는 새 역은 빠져요. ${supply ? `입주 물량은 임대를 포함한 추정치예요 (${fmtDate(supply.asOf)} 기준). ` : ''}위치 자료 ${outLink('https://www.openstreetmap.org/copyright', '© OpenStreetMap contributors')}, ${outLink('https://docs.overturemaps.org/attribution/', 'Overture Maps')}</li>
    </ul></details>` : '<p class="card muted">아직 담은 후보가 없어요. 2~4곳을 담으면 가격, 필요 현금, 대출, 호재, 임장 메모를 나란히 볼 수 있어요.</p>'}
    ${others.length ? `<section class="card"><h2>메모를 쓴 다른 단지</h2><ul class="pf-notes">${others.map((m) => `<li><a href="#/a/${m.code}/${encodeURIComponent(m.key)}">${esc(m.key.split('|').slice(1).join('|'))}</a> <span class="muted">${esc(regionShort(m.code))} · ${fmtLocalTime(m.memo.updated)}</span></li>`).join('')}</ul></section>` : ''}`;
  renderHeld();
  state.cmpMemoDraw = () => { const el = document.getElementById('cmpMemo'); if (el) el.innerHTML = memoRowsHtml(); };

  document.getElementById('cmpBand').addEventListener('change', (e) => update({ ...cur, band: e.target.value }));
  document.getElementById('cmpPick').addEventListener('change', (e) => { const x = picks[e.target.value]; if (x) update({ ...cur, items: [...cur.items, x] }); });
  document.getElementById('cmpTake')?.addEventListener('click', () => { cmpStore.set(cur); route(); });
  const table = app.querySelector('.cmp');
  table?.addEventListener('change', (e) => { const i = e.target.dataset.areaOf; if (i != null) update({ ...cur, items: cur.items.map((x, k) => (k === +i ? { ...x, area: e.target.value } : x)) }); });
  table?.addEventListener('click', (e) => {
    const del = e.target.closest('[data-cmp-del]'), link = e.target.closest('[data-open]');
    if (del) update({ ...cur, items: cur.items.filter((_, k) => k !== +del.dataset.cmpDel) });
    if (link) { const c = cols[+link.dataset.open]; if (c.sum?.area) state.aptArea = { ...(state.aptArea || {}), [`${c.code}:${c.key}`]: c.sum.area }; }
  });
  app.querySelectorAll('.cmp-memo').forEach((d) => d.addEventListener('toggle', () => { if (d.open) openMemos.add(d.dataset.memoOpen); else openMemos.delete(d.dataset.memoOpen); }));
}
document.addEventListener('ht:memo', () => state.cmpMemoDraw?.());

initDeal();
initUnit();
enterEntry();
route();
