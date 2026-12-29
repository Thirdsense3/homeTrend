// 국토교통부 아파트 매매/전월세 실거래가 API (공공데이터포털) 클라이언트 + 디스크 캐시
const fs = require('fs');
const path = require('path');

const ENDPOINTS = {
  trade: 'https://apis.data.go.kr/1613000/RTMSDataSvcAptTrade/getRTMSDataSvcAptTrade',
  rent: 'https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent',
};
const { kstNow } = require('./kst');
const { connection, get: fetchUrl } = require('./connection');

const CACHE_DIR = path.join(__dirname, '..', 'data', 'cache');
// 실거래 신고기한이 30일이라 최근 2개월은 계속 바뀐다 → 12시간마다 갱신
const RECENT_TTL_MS = 12 * 60 * 60 * 1000;
// 계약 해제는 몇 달 뒤에 신고되기도 한다 → 1년 이내 매매는 1주일마다 다시 받는다
const RECHECK_MONTHS = 12;
const RECHECK_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function apiKey() {
  const k = (process.env.MOLIT_API_KEY || '').trim();
  if (!k) return '';
  // 포털의 "Encoding" 키를 넣었으면 그대로, "Decoding" 키면 인코딩
  return /%[0-9A-F]{2}/i.test(k) ? k : encodeURIComponent(k);
}

// 연결 상태. 연결 실패가 이어지면 다시 시도하지 않고 바로 실패한다 (빌드는 여기서 멈춘다. scripts/build.js)
const line = connection();
const get = (url) => fetchUrl(url, { timeout: 20000, timeoutMessage: 'API 요청 시간 초과', line });

const decode = (s) =>
  s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();

function tag(xml, name) {
  const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]) : '';
}

function parseItems(xml) {
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const o = {};
    for (const f of m[1].matchAll(/<(\w+)>([\s\S]*?)<\/\1>/g)) o[f[1]] = decode(f[2]);
    items.push(o);
  }
  return items;
}

const num = (s) => Number(String(s || '').replace(/[,\s]/g, '')) || 0;
const pad = (n) => String(n).padStart(2, '0');

function normalizeTrade(o) {
  return {
    apt: o.aptNm,
    seq: o.aptSeq || '', // 매매 API는 실제로 비워서 준다 → 단지는 동+단지명으로 잇는다 (analyze.js aptKey)
    dong: o.umdNm,
    jibun: o.jibun || '',
    area: num(o.excluUseAr),
    floor: num(o.floor),
    price: num(o.dealAmount), // 만원
    date: `${o.dealYear}-${pad(o.dealMonth)}-${pad(o.dealDay)}`,
    built: num(o.buildYear),
    kind: o.dealingGbn || '', // 중개거래 / 직거래
    canceled: (o.cdealType || '').trim() === 'O',
  };
}

// 전월세 계약 구분 (로드맵 17번). 2021년 6월 임대차 신고제부터 채워지고, 그 뒤에도 신고되지 않은 계약은 비어 있다
//   lease: '신규' | '갱신' | '' (구분 없음), renewRight: 갱신요구권 사용, prev·prevMonthly: 갱신 전 보증금·월세 (만원)
const LEASE_FROM = '202106';
const leaseType = (s) => { const v = String(s || '').trim(); return v === '신규' || v === '갱신' ? v : ''; };

function normalizeRent(o) {
  return {
    apt: o.aptNm,
    seq: o.aptSeq || '',
    dong: o.umdNm,
    area: num(o.excluUseAr),
    floor: num(o.floor),
    deposit: num(o.deposit), // 만원
    monthly: num(o.monthlyRent),
    date: `${o.dealYear}-${pad(o.dealMonth)}-${pad(o.dealDay)}`,
    built: num(o.buildYear),
    lease: leaseType(o.contractType),
    renewRight: (o.useRRRight || '').trim() === '사용',
    prev: num(o.preDeposit),
    prevMonthly: num(o.preMonthlyRent),
  };
}
// 계약 구분을 저장하기 전에 받아 둔 달인지. 2개월보다 오래된 전월세는 다시 받지 않으므로 한 번은 새로 받아야 한다 (scripts/build.js)
const lacksLease = (ym, rows) => ym >= LEASE_FROM && rows.length > 0 && !rows.some((r) => 'lease' in r);

// 공공데이터포털은 초당 요청 수를 제한한다 → 모든 호출을 한 줄로 세워 간격을 둔다
const MIN_GAP_MS = Number(process.env.MOLIT_MIN_GAP_MS) || 250;
let queue = Promise.resolve();
let lastAt = 0;
const calls = { trade: 0, rent: 0 }; // 이번 실행에서 실제로 보낸 요청 수 (페이지·재시도 포함)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function throttled(url) {
  const run = queue.then(async () => {
    const wait = lastAt + MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastAt = Date.now();
    return get(url);
  });
  queue = run.catch(() => {});
  return run;
}

async function request(url, label, kind) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      calls[kind]++;
      res = await throttled(url);
    } catch (e) {
      // 시간 초과·연결 끊김 등 네트워크 오류는 3번까지 재시도
      if (attempt < 3 && !line.down()) { await sleep(2000 * (attempt + 1)); continue; }
      throw new Error(`국토부 API 연결 실패 (${label}): ${e.message}`);
    }
    const { status, body } = res;
    const code = tag(body, 'resultCode') || tag(body, 'returnReasonCode');
    if (status === 200 && (!code || /^0+$/.test(code))) {
      if (/<totalCount>/.test(body)) return body;
      // 게이트웨이 오류 페이지 등 정상 응답이 아니면 0건으로 캐시되지 않게 재시도 후 실패 처리
      if (attempt < 3) { await sleep(2000 * (attempt + 1)); continue; }
      throw new Error(`국토부 API 응답 형식 오류 (${label}): ${body.slice(0, 200)}`);
    }
    // 23: 초당 요청 제한 → 잠시 후 재시도. 22: 일일 한도 초과는 재시도해도 소용없음
    if (code !== '22' && (code === '23' || status === 429) && attempt < 8) {
      await sleep(Math.min(30000, 1000 * 2 ** attempt));
      continue;
    }
    const msg = tag(body, 'resultMsg') || tag(body, 'returnAuthMsg') || body.slice(0, 200);
    throw Object.assign(new Error(`국토부 API 오류 (${label}): [${code || status}] ${msg}`), { quota: code === '22' || status === 429 });
  }
}

// strict: 전체 건수(totalCount)만큼 받지 못하면 실패로 본다. 받아 둔 캐시를 바꿀 때 쓴다
async function fetchMonth(kind, lawd, ym, { strict = false } = {}) {
  const key = apiKey();
  const out = [];
  let total = 0;
  for (let page = 1; page < 50; page++) {
    const url = `${ENDPOINTS[kind]}?serviceKey=${key}&LAWD_CD=${lawd}&DEAL_YMD=${ym}&pageNo=${page}&numOfRows=1000`;
    const body = await request(url, `${kind} ${lawd} ${ym}`, kind);
    const items = parseItems(body);
    out.push(...items);
    total = Math.max(total, num(tag(body, 'totalCount'))); // 뒤 페이지가 0으로 와도 처음 알려 준 건수로 확인한다
    if (!items.length || out.length >= total) break;
  }
  if (strict && out.length < total) throw new Error(`전체 ${total}건 중 ${out.length}건만 받았습니다 (${kind} ${lawd} ${ym})`);
  return kind === 'trade'
    ? out.map(normalizeTrade).filter((t) => !t.canceled && t.price > 0)
    : out.map(normalizeRent);
}

// 이번 달(KST)로부터 몇 개월 전인지
function monthsAgo(ym) {
  const now = kstNow();
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(4));
  return (now.getUTCFullYear() - y) * 12 + (now.getUTCMonth() + 1 - m);
}

// 캐시 유효 기간. Infinity면 다시 받지 않음
function ttl(kind, ym) {
  const ago = monthsAgo(ym);
  if (ago <= 2) return RECENT_TTL_MS;
  if (kind === 'trade' && ago <= RECHECK_MONTHS) return RECHECK_TTL_MS;
  return Infinity;
}

const inflight = new Map();

async function getMonth(kind, lawd, ym) {
  const file = path.join(CACHE_DIR, kind, lawd, `${ym}.json`);
  try {
    const st = fs.statSync(file);
    if (Date.now() - st.mtimeMs < ttl(kind, ym)) {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
  } catch (_) { /* 캐시 없음 */ }

  const k = file;
  if (inflight.has(k)) return inflight.get(k);
  const p = fetchMonth(kind, lawd, ym)
    .then((rows) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(rows));
      return rows;
    })
    .finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}

// 받아 둔 달을 새로 받아 바꾼다. 실패하거나 건수가 절반 아래로 줄면 받아 둔 것을 그대로 두고 실패로 알린다
async function refetchMonth(kind, lawd, ym, fetch = fetchMonth) {
  const old = await cachedMonth(kind, lawd, ym);
  const rows = await fetch(kind, lawd, ym, { strict: true });
  if (old && rows.length < old.length / 2) throw new Error(`다시 받은 건수가 너무 적습니다 (${kind} ${lawd} ${ym}: ${old.length} → ${rows.length})`);
  const file = path.join(CACHE_DIR, kind, lawd, `${ym}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(rows));
  return rows;
}

// 계약 구분 없이 받아 둔 전월세 달 [{ code, ym }]을 최근 달부터 다시 받는다 (scripts/build.js).
// 한 달의 실패는 건너뛰고(다음 빌드에서 다시), 일일 한도·연결 장애나 연속 실패면 멈춘다.
// 하루(KST) 요청 수 limit은 하루에 여러 번 빌드해도 넘지 않게 usage 파일에 적어 둔다. 평소 수집이 쓸 한도를 남긴다
const REFILL_MAX_FAILS = 5;
async function refillLease(list, { limit, today, maxMs = Infinity, file = path.join(CACHE_DIR, 'lease-refill.json'), refetch = refetchMonth, used = () => calls.rent, down = line.down }) {
  let before = 0;
  try { const u = JSON.parse(fs.readFileSync(file, 'utf8')); if (u.date === today) before = u.calls; } catch (_) { /* 오늘 처음 */ }
  const at = used(), started = Date.now(), spent = () => before + used() - at;
  const failed = [];
  let fetched = 0, streak = 0, stopped = null;
  for (const { code, ym } of [...list].sort((a, b) => b.ym.localeCompare(a.ym) || a.code.localeCompare(b.code))) {
    if (spent() >= limit) { stopped = `오늘 쓸 요청 ${limit}회를 다 씀`; break; }
    if (Date.now() - started >= maxMs) { stopped = '시간 제한'; break; }
    try {
      await refetch('rent', code, ym);
      fetched++; streak = 0;
    } catch (e) {
      failed.push(e.message);
      if (e.quota || down() || ++streak >= REFILL_MAX_FAILS) { stopped = e.message; break; }
    }
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ date: today, calls: spent() }));
  return { fetched, failed, left: list.length - fetched, stopped, calls: spent() };
}

// 받아 둔 캐시만 읽는다 (없으면 빈 배열, API 호출 없음)
// 받아 둔 적이 없거나 읽을 수 없으면 null (거래 0건인 달은 빈 배열)
async function cachedMonth(kind, lawd, ym) {
  try { return JSON.parse(fs.readFileSync(path.join(CACHE_DIR, kind, lawd, `${ym}.json`), 'utf8')); } catch (_) { return null; }
}

// 이 달을 받아 둔 적이 있는지 (API 호출 없음). 과거 자료를 조금씩 받아 둘 때 쓴다 (scripts/build.js)
const isCached = (kind, lawd, ym) => fs.existsSync(path.join(CACHE_DIR, kind, lawd, `${ym}.json`));

module.exports = { getMonth, fetchMonth, refetchMonth, refillLease, lacksLease, normalizeRent, cachedMonth, isCached, hasKey: () => !!apiKey(), unreachable: line.down, ttl };
