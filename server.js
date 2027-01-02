require('./lib/env');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { getRange, cachedRange, cachedMonth, lacksLease, monthRange, currentYm, mode } = require('./lib/data');
const an = require('./lib/analyze');
const { pack } = require('./lib/pack');
const { getMacro } = require('./lib/ecos');
const { getReb } = require('./lib/reb');
const policies = require('./lib/policies');
const supply = require('./lib/supply');
const finder = require('./lib/finder');
const score = require('./lib/score');
const stock = require('./lib/stock');
const holding = require('./lib/holding');
const fees = require('./lib/fees');
const developments = require('./lib/developments');
const renewal = require('./lib/renewal');
const regions = require('./data/regions.json');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };

const clampMonths = (v, def) => Math.min(240, Math.max(13, Number(v) || def));
const readData = (file) => JSON.parse(fs.readFileSync(path.join(__dirname, 'data', file), 'utf8'));
const regionOf = (code) => regions.find((r) => r.code === code);
let macroCache = null;
let rebCache = null;
let rebLoading = null;
let searchCache = null;
let finderCache = null;
let finderJeonseCache = null;
let scoreCache = null;

const routes = [
  [/^\/api\/meta$/, async () => ({ mode: mode(), regions: regions.map(({ demoBase, ...r }) => r) })],

  // 예측은 전 지역의 학습·검증을 마친 빌드 산출물을 공유한다. 요청 중 API 수천 건을 호출하지 않는다.
  [/^\/api\/forecasts$/, async () => {
    const file = path.join(__dirname, 'dist', 'data', 'forecasts.json');
    if (!fs.existsSync(file)) throw notFound('예측 데이터가 없습니다. npm run build로 생성하세요');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data.version !== 2 || data.source !== mode() || (data.source === 'live' && data.asOf !== monthRange(2)[0])) throw notFound('현재 데이터에 맞는 예측 빌드가 필요합니다');
    return data;
  }],

  // 개요 테이블용
  [/^\/api\/overview\/(\d{5})$/, async ([code], q) => {
    if (!regionOf(code)) throw notFound();
    // 지표(고점·장기 평균 거래량)는 5년으로 계산하고, 시계열은 최근 25개월만 보낸다
    const months = clampMonths(q.get('months'), 60);
    const [{ yms, rows }, rent] = await Promise.all([getRange('trade', code, months), getRange('rent', code, months)]);
    const { series, indicators } = an.regionSummary(yms, rows, finder.markPublic(an.linkRents(code, rent.rows, rows), rows));
    indicators.candidate = an.candidateScore(indicators, series);
    return { code, series: series.slice(-25).map(({ ym, ma, count, jeonseMa }) => ({ ym, ma, count, jeonseMa })), indicators };
  }],

  // 금리·주택가격 전망 심리 (한국은행 ECOS). 월별 지표라 12시간 동안 메모리에 둔다
  [/^\/api\/macro$/, async () => {
    if (macroCache && Date.now() - macroCache.at < 12 * 60 * 60 * 1000) return macroCache.data;
    const yms = monthRange(120);
    const data = await getMacro(yms[0], yms[yms.length - 1]);
    if (!data) throw notFound('ECOS_API_KEY가 없어 금리·심리 지표를 볼 수 없습니다');
    macroCache = { at: Date.now(), data };
    return data;
  }],

  // 주간 가격지수·매입자 거주지 (한국부동산원). 주간·월별 지표라 12시간 동안 메모리에 둔다
  [/^\/api\/reb$/, async () => {
    if (rebCache && Date.now() - rebCache.at < 12 * 60 * 60 * 1000) return rebCache.data;
    // 전 지역을 받는 데 시간이 걸리므로 동시에 들어온 요청은 같은 수집을 기다린다
    rebLoading ||= getReb(60).finally(() => { rebLoading = null; });
    const data = await rebLoading;
    if (!data) throw notFound('REB_API_KEY가 없어 부동산원 지표를 볼 수 없습니다');
    rebCache = { at: Date.now(), data };
    return data;
  }],

  // 전체 단지 검색 목록. 받아 둔 캐시만 읽으므로(API 호출 없음) 아직 안 본 지역은 빠질 수 있다. 1시간 메모리에 둔다
  [/^\/api\/search$/, async () => {
    if (searchCache && Date.now() - searchCache.at < 60 * 60 * 1000) return searchCache.data;
    const out = {};
    for (const r of regions) out[r.code] = an.searchEntries((await cachedRange('trade', r.code, 36)).rows);
    const data = { v: 1, partial: mode() === 'live', regions: out };
    searchCache = { at: Date.now(), data };
    return data;
  }],

  // 단지 찾기 요약. 검색 목록처럼 받아 둔 캐시만 읽는다. 1시간 메모리에 둔다
  [/^\/api\/finder$/, async () => {
    if (finderCache && Date.now() - finderCache.at < 60 * 60 * 1000) return finderCache.data;
    const yms = [...monthRange(finder.MONTHS), currentYm()], from = finder.fromDate(yms.slice(0, -1)), out = {}, missing = [];
    for (const r of regions) {
      const months = await Promise.all(yms.map((ym) => cachedMonth('trade', r.code, ym)));
      if (months.some((m) => !m)) missing.push(r.code);
      out[r.code] = finder.summarize(an.markBulk(months.flatMap((m) => m || [])).filter((t) => !t.bulk), from);
    }
    const data = finder.file(out, { from, partial: currentYm(), missing });
    if (!missing.length) finderCache = { at: Date.now(), data }; // 아직 안 받은 지역이 있으면 다음 요청에서 다시 읽는다
    return data;
  }],

  // 전세 찾기 요약 (로드맵 30번). 계약 구분 없이 받아 둔 달은 신규를 가릴 수 없어 받지 않은 달처럼 누락으로 본다
  [/^\/api\/finder-jeonse$/, async () => {
    if (finderJeonseCache && Date.now() - finderJeonseCache.at < 60 * 60 * 1000) return finderJeonseCache.data;
    const yms = [...monthRange(finder.MONTHS), currentYm()], from = finder.fromDate(yms.slice(0, -1)), out = {}, missing = [], long = [...monthRange(finder.MONTHS + finder.PUB_MONTHS), currentYm()];
    for (const r of regions) {
      // 공공임대로 보이는 계약은 빌드처럼 앞뒤 2년의 전세와 매매로 가린다. 화면에 나오는 기간의 전세가 없을 때만 누락으로 본다
      const [months, sales] = await Promise.all(['rent', 'trade'].map((kind) => Promise.all(long.map((ym) => cachedMonth(kind, r.code, ym)))));
      if (yms.some((ym) => { const m = months[long.indexOf(ym)]; return !m || lacksLease(ym, m); })) missing.push(r.code);
      const rents = an.linkRents(r.code, months.flatMap((m) => m || []), (await cachedRange('trade', r.code, 36)).rows);
      out[r.code] = finder.summarize(finder.newJeonse(finder.markPublic(rents, sales.every(Boolean) ? sales.flat() : null), from), from);
    }
    const data = finder.file(out, { from, partial: currentYm(), missing, pubMarked: true });
    if (!missing.length) finderJeonseCache = { at: Date.now(), data };
    return data;
  }],

  // 내 기준 점수 지표 (로드맵 26번). 단지 찾기처럼 받아 둔 캐시만 읽는다. 매매나 전월세를 다 받지 않은 지역은 지표를 비운다(없음)
  [/^\/api\/score$/, async () => {
    if (scoreCache && Date.now() - scoreCache.at < 60 * 60 * 1000) return scoreCache.data;
    const stockData = stock.validate(readData('housing-stock.json'), regions);
    const yms = monthRange(60), out = {};
    const missing = [];
    for (const r of regions) {
      const [t, j, cur] = await Promise.all([
        Promise.all(yms.map((ym) => cachedMonth('trade', r.code, ym))), Promise.all(yms.map((ym) => cachedMonth('rent', r.code, ym))), cachedMonth('trade', r.code, currentYm()),
      ]);
      out[r.code] = { stock: stockData.regions[r.code], ma: [], apts: {} };
      if ([...t, ...j].some((m) => !m)) { missing.push(r.code); continue; }
      const trades = t.flat(), rents = finder.markPublic(an.linkRents(r.code, j.flat(), trades), trades);
      const found = finder.summarize(an.markBulk([...trades, ...(cur || [])]).filter((x) => !x.bulk), finder.fromDate(yms));
      Object.assign(out[r.code], score.regionRow(an.regionSummary(yms, trades, rents)), { apts: score.aptRows(yms, trades, rents, score.keysOf(found)) });
    }
    const data = score.file(out, stockData, missing);
    if (!missing.length) scoreCache = { at: Date.now(), data };
    return data;
  }],

  // 정책 자료 (data/policies.json). 고친 내용이 바로 보이게 매번 읽고 검사한다
  [/^\/api\/policies$/, async () => policies.validate(JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'policies.json'), 'utf8')), regions)],

  // 호재 자료 (data/developments.json, 매번 읽고 검사한다)와 단지·역 좌표 (scripts/coords/build.py로 만든 파일)
  [/^\/api\/developments$/, async () => {
    const st = readData('stations.json').items;
    return developments.publish(developments.validate(readData('developments.json'), regions, st), st);
  }],
  [/^\/api\/renewal$/, async () => renewal.validate(readData('renewal.json'), regions)],
  [/^\/api\/stations$/, async () => readData('stations.json')],
  [/^\/api\/coords\/(\d{5})$/, async ([code]) => {
    if (!regionOf(code)) throw notFound();
    const { license, attribution, regions: by } = readData('complex-coords.json');
    return { license, attribution, apts: by[code] || {} };
  }],

  // 단지·면적별 공시가격 (scripts/official_price.py로 만든 파일)
  [/^\/api\/official\/(\d{5})$/, async ([code]) => {
    if (!regionOf(code)) throw notFound();
    const data = readData('official-prices.json'), { rows } = await cachedRange('trade', code, finder.MONTHS + 1);
    return holding.publish(data, code, holding.share(data.regions[code], an.markBulk(rows), finder.fromDate(monthRange(finder.MONTHS))));
  }],

  // 서울 단지별 관리비(일부 항목)와 주차 (scripts/apt_fees.py로 만든 파일)
  [/^\/api\/fees\/(\d{5})$/, async ([code]) => {
    if (!regionOf(code)) throw notFound();
    return fees.publish(readData('apt-fees.json'), code);
  }],

  // 입주 예정 물량 (data/supply.csv + supply.json). 정책 자료처럼 매번 읽고 검사한다
  [/^\/api\/supply$/, async () => {
    const ym = currentYm();
    const data = supply.build(JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'supply.json'), 'utf8')), fs.readFileSync(path.join(__dirname, 'data', 'supply.csv'), 'utf8'), regions);
    return supply.publish(data, `${ym.slice(0, 4)}-${ym.slice(4)}`);
  }],

  // 지역 원본 데이터(압축). 지역·단지 화면의 계산은 브라우저(analyze.js)에서 한다
  [/^\/api\/raw\/(\d{5})$/, async ([code], q) => {
    if (!regionOf(code)) throw notFound();
    const months = clampMonths(q.get('months'), 36);
    const [t, r] = await Promise.all([getRange('trade', code, months), getRange('rent', code, months)]);
    return pack(t.yms, t.rows, finder.markPublic(an.linkRents(code, r.rows, t.rows), t.rows));
  }],
];

function notFound(msg = 'not found') {
  const e = new Error(msg);
  e.status = 404;
  return e;
}

function serveStatic(res, pathname) {
  // 분석 모듈은 서버와 브라우저가 같은 파일을 쓴다
  const shared = ['/analyze.js', '/complexes.js', '/profile.js', '/vault.js', '/loan.js', '/holding.js', '/fees.js', '/asking.js', '/jeonse.js', '/finder.js', '/nearby.js', '/score.js', '/memo.js', '/compare.js'].includes(pathname);
  const file = shared
    ? path.join(__dirname, 'lib', path.basename(pathname))
    : path.normalize(path.join(PUBLIC, pathname === '/' ? 'index.html' : pathname));
  if ((!shared && !file.startsWith(PUBLIC + path.sep)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404).end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  for (const [re, handler] of routes) {
    const m = url.pathname.match(re);
    if (!m) continue;
    try {
      const body = await handler(m.slice(1), url.searchParams);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
    } catch (e) {
      console.error(e.message);
      res.writeHead(e.status || 502, { 'Content-Type': 'application/json; charset=utf-8' })
        .end(JSON.stringify({ error: e.message }));
    }
    return;
  }
  serveStatic(res, url.pathname);
}).listen(PORT, () => {
  console.log(`homeTrend → http://localhost:${PORT}  (${mode() === 'live' ? '국토부 실거래가 API' : '데모 데이터 — .env에 MOLIT_API_KEY를 넣으면 실데이터'})`);
});
