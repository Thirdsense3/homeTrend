// 월 범위 조회 + 동시성 제한. 키가 있으면 국토부 API, 없으면 데모 데이터.
const molit = require('./molit');
const demo = require('./demo');
const { kstNow } = require('./kst');
const { normalizeRows } = require('./analyze');

const source = () => (molit.hasKey() ? molit : demo);
const mode = () => (molit.hasKey() ? 'live' : 'demo');

// 이번 달은 신고가 거의 안 들어와서 제외, 지난달부터 거꾸로 n개월
function monthRange(n, now = kstNow()) {
  const out = [];
  let y = now.getUTCFullYear(), m = now.getUTCMonth(); // 0-based → 지난달
  if (m === 0) { y--; m = 12; }
  for (let i = 0; i < n; i++) {
    out.unshift(`${y}${String(m).padStart(2, '0')}`);
    if (--m === 0) { y--; m = 12; }
  }
  return out;
}

// 이번 달(KST) YYYYMM. 신고가 진행 중이라 지표에는 넣지 않고, 거래 이력·피드·관심단지에만 쓴다 (scripts/build.js)
const currentYm = (now = kstNow()) => `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;

async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return results;
}

async function getRange(kind, lawd, months) {
  const yms = monthRange(months);
  const chunks = await pool(yms, 6, (ym) => source().getMonth(kind, lawd, ym));
  return { yms, rows: normalizeRows(lawd, chunks.flat()) };
}

const getMonth = async (kind, lawd, ym) => normalizeRows(lawd, await source().getMonth(kind, lawd, ym));

// API를 부르지 않고 이미 받아 둔 달만 (데모는 바로 만든다). 단지 검색 목록처럼 전 지역을 훑을 때
async function cachedRange(kind, lawd, months) {
  const yms = monthRange(months);
  const chunks = await pool(yms, 6, (ym) => cachedMonth(kind, lawd, ym));
  return { yms, rows: chunks.flatMap((c) => c || []) };
}
// 받아 두지 않은 달은 null (거래 0건과 구분한다)
async function cachedMonth(kind, lawd, ym) {
  const rows = await (molit.hasKey() ? molit.cachedMonth : demo.getMonth)(kind, lawd, ym);
  return rows && normalizeRows(lawd, rows);
}

// 이 달을 API 호출 없이 읽을 수 있는지. 데모는 언제나 만들 수 있다
const hasMonth = (kind, lawd, ym) => !molit.hasKey() || molit.isCached(kind, lawd, ym);

// 국토부 서버에 연결되지 않는 상태인지 (lib/connection.js)
const unreachable = () => molit.hasKey() && molit.unreachable();

// 계약 구분 없이 받아 둔 전월세 달인지, 그런 달을 다시 받기 (lib/molit.js). 데모는 언제나 구분이 있다
const lacksLease = (ym, rows) => molit.hasKey() && molit.lacksLease(ym, rows);
const refetchMonth = (kind, lawd, ym) => molit.refetchMonth(kind, lawd, ym);

module.exports = { lacksLease, refetchMonth, unreachable, getRange, getMonth, cachedRange, cachedMonth, hasMonth, monthRange, currentYm, mode, pool };
