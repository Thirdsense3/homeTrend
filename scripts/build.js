// 정적 사이트 빌드 (GitHub Pages용): dist/ 에 페이지 + 지역별 데이터 JSON 생성
// 사용: npm run build  (BUILD_MONTHS=60 기본, MOLIT_API_KEY 없으면 데모 데이터)
//   BUILD_HISTORY_MONTHS=120: 지역·단지 차트에 보여 줄 기간. 지표·예측·거래 이력은 BUILD_MONTHS로만 계산한다
//   LEASE_REFILL_CALLS=5000: 계약 구분(신규·갱신)을 채우려고 하루(KST)에 쓸 전월세 요청 수. 0이면 다시 받지 않는다
//   BUILD_SAVED=1: 자료를 새로 받지 않고 마지막으로 받은 자료로 사이트만 다시 만든다 (lib/saved.js). 쓸 수 없으면 새로 받는다
//   BACKFILL_MONTHS=1000: 한 번 빌드에서 새로 받을 과거 (지역 × 월) 수. 0이면 과거 자료를 받지 않는다
require('../lib/env');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { getMonth, cachedMonth, hasMonth, lacksLease, refillLease, monthRange, currentYm, mode, pool, unreachable } = require('../lib/data');
const { UnreachableError, EXIT_UNREACHABLE } = require('../lib/connection');
const an = require('../lib/analyze');
const { pack } = require('../lib/pack');
const forecast = require('../lib/forecast');
const { getMacro } = require('../lib/ecos');
const { getReb, unreachable: rebUnreachable } = require('../lib/reb');
const savedData = require('../lib/saved');
const ledger = require('../lib/ledger');
const ch = require('../lib/changes');
const { kstNow } = require('../lib/kst');
const policies = require('../lib/policies');
const supply = require('../lib/supply');
const developments = require('../lib/developments');
const renewal = require('../lib/renewal');
const finder = require('../lib/finder');
const score = require('../lib/score');
const stock = require('../lib/stock');
const holding = require('../lib/holding');
const fees = require('../lib/fees');
const regions = require('../data/regions.json');
const stations = require('../data/stations.json');
const coords = require('../data/complex-coords.json');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const MONTHS = Number(process.env.BUILD_MONTHS) || 60;
const OVERVIEW_MONTHS = 25;
// 차트용 과거 자료. 지표(5년 고점·장기 평균 거래량)와 예측 검증 기준은 바꾸지 않고 차트 기간만 늘린다
const HISTORY_MONTHS = Math.max(MONTHS, Number(process.env.BUILD_HISTORY_MONTHS) || 120);
// 과거 자료는 일일 호출 한도(API마다 10,000회) 안에서 며칠에 나눠 받는다. 1,000개월이면 매매 약 1,000회, 전월세 약 1,000~3,000회
const BACKFILL_MONTHS = process.env.BACKFILL_MONTHS == null ? 1000 : Number(process.env.BACKFILL_MONTHS) || 0;
// 계약 구분 없이 받아 둔 전월세(2021-06부터)는 한 번 다시 받는다. 약 3,400개월이라 며칠에 나눠 받고, 그 뒤로는 다시 받을 달이 없다
const LEASE_REFILL_CALLS = process.env.LEASE_REFILL_CALLS == null ? 5000 : Number(process.env.LEASE_REFILL_CALLS) || 0;
const LEASE_REFILL_MS = 40 * 60 * 1000; // 한 번 빌드에서 쓸 시간. 배포가 너무 늦어지지 않게 한다
// 이 비율 이상 실패하면 배포를 중단해 이전 사이트를 유지
const MAX_FAIL_RATIO = 0.05;
// 위 비율은 캐시로 읽은 달까지 세서, 평소 새로 받는 최근 달이 모두 실패해도 5%를 넘지 않을 수 있다.
// 그래서 매매·전월세마다 어느 한 달이라도 이 비율 넘는 지역에서 빠지면 중단한다
const MAX_MONTH_FAIL_RATIO = 0.5;
// 새 서버에서 다시 시도할 수 있는 빌드인지 (deploy.yml의 마지막 시도가 아닐 때 1).
// 부동산원만 연결되지 않으면 다시 시도하고, 마지막 시도에서는 부동산원 자료 없이 배포한다
const CAN_RETRY = process.env.BUILD_CAN_RETRY === '1';

function write(rel, data) {
  const file = path.join(DIST, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  return fs.statSync(file).size;
}

(async () => {
  const yms = monthRange(MONTHS);
  // 지표 기간보다 앞선 달 (차트 전용). 받아 둔 달만 쓰고, 새로 받는 건 빌드 끝(backfill)에서 한다
  const olderYms = monthRange(HISTORY_MONTHS).slice(0, HISTORY_MONTHS - MONTHS);
  // 이번 달 매매도 받는다. 신고가 진행 중이라 지역 지표·예측·차트에는 넣지 않고(yms 밖),
  // 거래 이력·피드·관심단지에서 '이번 달 · 신고 진행 중'으로 따로 보여 준다. 월이 바뀌어도 이미 기록돼 있어 한꺼번에 몰리지 않는다.
  // 전세도 이번 달을 받아 지역 데이터 파일에만 넣는다 (전세 보기 단지 화면의 최근 전세). 거래 이력·지표·예측에는 넣지 않는다
  const partialYm = currentYm();
  const isPartial = (r) => r.date.slice(0, 4) + r.date.slice(5, 7) === partialYm;
  console.log(`빌드: ${mode() === 'live' ? '국토부 API' : '데모 데이터'}, ${yms[0]}~${yms[yms.length - 1]} (${MONTHS}개월), ${regions.length}개 지역`);
  fs.rmSync(DIST, { recursive: true, force: true });
  // 정책 자료는 사람이 고치는 파일이라 수집 전에 형식부터 검사한다 (틀리면 이전 배포 유지)
  const policyData = policies.validate(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'policies.json'), 'utf8')), regions);
  // 호재 자료 (로드맵 25번)도 사람이 고치는 파일이다
  const developmentData = developments.publish(developments.validate(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'developments.json'), 'utf8')), regions, stations.items), stations.items);
  // 서울 재개발·재건축 (서울시 분기 파일로 만든 자료)
  const renewalData = renewal.validate(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'renewal.json'), 'utf8')), regions);
  // 입주 예정 물량 (로드맵 20번). 사람이 반기마다 받아 넣는 파일이라 정책 자료처럼 먼저 검사한다
  const supplyData = supply.build(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'supply.json'), 'utf8')), fs.readFileSync(path.join(ROOT, 'data', 'supply.csv'), 'utf8'), regions);

  // 기존 아파트 세대수 (로드맵 26번)
  const stockData = stock.validate(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'housing-stock.json'), 'utf8')), regions);

  // 단지·면적별 공시가격 (로드맵 32번)
  const officialData = holding.validate(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'official-prices.json'), 'utf8')), regions);

  // 서울 단지별 관리비(일부 항목)와 주차 (로드맵 38번)
  const feeData = fees.validate(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'apt-fees.json'), 'utf8')), regions);

  // 화면만 배포: 저장된 자료를 쓸 수 있는지 (lib/saved.js). null이면 자료를 새로 받는다
  let saved = null;
  if (process.env.BUILD_SAVED === '1' && mode() === 'live') {
    const s = savedData.read();
    const why = savedData.unusable(s, { codes: regions.map((r) => r.code), yms: [...yms, partialYm], ym: partialYm, has: hasMonth });
    if (!why) saved = s;
    console.log(saved ? `저장된 자료로 빌드 (${s.at}에 받음). 자료 서버를 부르지 않습니다` : `저장된 자료를 쓸 수 없어 새로 받습니다: ${why}`);
  }
  const savedMissing = new Set(saved?.missing);
  async function savedMonth(kind, code, ym) {
    const rows = savedMissing.has(savedData.monthKey(code, kind, ym)) ? null : await cachedMonth(kind, code, ym);
    if (!rows) throw new Error('저장된 자료에 없음');
    return rows;
  }

  const failures = [];
  let total = 0, bytes = 0;
  // 한 달 실패로 지역 전체를 버리지 않도록 월 단위로 받는다 (API 호출은 molit.js에서 직렬화됨)
  // 수집 실패와 실제 거래 0건을 구분해야 이력 비교에서 실패한 달을 삭제로 보지 않는다 → 월별 { ym, ok, rows }
  const fetchAll = (kind, code, months = yms) => pool(months, 6, async (ym) => {
    total++;
    try {
      return { ym, ok: true, rows: await (saved ? savedMonth : getMonth)(kind, code, ym) };
    } catch (e) {
      // 연결이 안 되는 서버에서는 남은 달도 모두 시간 초과가 된다 → 바로 멈춘다 (이전 배포 유지)
      if (unreachable()) throw new UnreachableError('국토부');
      failures.push({ code, kind, ym, error: e.message });
      return { ym, ok: false, rows: [] };
    }
  });

  // 거래 이력 비교 (lib/ledger.js). 빌드 순번이 있는 빌드(GitHub Actions)만 이력을 읽고 쓴다
  const seq = process.env.GITHUB_RUN_NUMBER
    ? { runNumber: Number(process.env.GITHUB_RUN_NUMBER), runAttempt: Number(process.env.GITHUB_RUN_ATTEMPT) || 1 }
    : null;
  const no = ledger.buildNo(seq);
  // 저장된 자료로 빌드하면 그 자료를 받은 날로 둔다 (피드의 날짜)
  const today = saved?.date || kstNow().toISOString().slice(0, 10);
  const recent = no ? ledger.readState('recent') || [] : [];
  const items = [], regionStats = {};
  let continued = false; // 이전 이력이 있는 지역이 하나라도 있으면 비교한 빌드, 없으면 이력 시작

  // 주간 가격지수·매입자 거주지 (한국부동산원 R-ONE). 지역 급등 판정에도 쓰므로 지역보다 먼저 받는다.
  // 키가 없거나 실패해도 실거래 배포는 그대로 진행
  let reb = null;
  try {
    reb = saved ? saved.reb : await getReb(MONTHS);
    if (reb) console.log(`부동산원 지표 ${Object.keys(reb.regions).length}개 지역${reb.missing.length ? ` (실패: ${reb.missing.join(', ')})` : ''}`);
    else console.log(saved ? '저장된 부동산원 지표 없음 → 생략' : 'REB_API_KEY 없음 → 부동산원 지표 생략');
  } catch (e) {
    console.warn(`부동산원 지표 실패 (생략): ${e.message}`);
  }
  if (reb && rebUnreachable() && CAN_RETRY) throw new UnreachableError('부동산원');

  // 받아 둔 과거 달을 최근 쪽부터 끊김 없이 이어지는 데까지만 읽는다 (API 호출 없음).
  // 중간에 빈 달이 있으면 거래 0건으로 보이므로 그 앞은 쓰지 않는다. 매매·전월세가 모두 있어야 한 달로 친다
  async function olderMonths(code) {
    const out = { yms: [], trades: [], rents: [] };
    for (let i = olderYms.length - 1; i >= 0; i--) {
      const ym = olderYms[i];
      if (!hasMonth('trade', code, ym) || !hasMonth('rent', code, ym)) break;
      try {
        const [t, r] = [await getMonth('trade', code, ym), await getMonth('rent', code, ym)];
        out.yms.unshift(ym);
        out.trades.unshift(...t);
        out.rents.unshift(...r);
        if (lacksLease(ym, r)) leaseStale.push({ code, ym });
      } catch (e) {
        console.warn(`  [과거 자료 읽기 실패] ${code} ${ym}: ${e.message}`);
        break;
      }
    }
    return out;
  }

  let done = 0;
  const search = {};
  const olderCovered = {};
  const leaseStale = []; // 계약 구분 없이 받아 둔 전월세 (지역, 월)
  const leaseCount = { 신규: 0, 갱신: 0, '': 0 }; // 최근 6개 완성월 전세의 계약 구분 (빌드 로그)
  const pubCount = { all: 0, pub: 0 }; // 공공임대로 보이는 전세 (빌드 로그)
  const panels = [];
  const officialShare = {};
  const finderFrom = finder.fromDate(yms), finderRegions = {}, finderMissing = [], jeonseRegions = {}, jeonseMissing = [], scoreRegions = {}, scoreMissing = [];
  await pool(regions, 2, async (r) => {
    const [tradeMonths, rentMonths] = [await fetchAll('trade', r.code, [...yms, partialYm]), await fetchAll('rent', r.code, [...yms, partialYm])];
    // all: 이번 달 포함 (이력·변화·지역 데이터 파일), trades: 완성된 달까지 (지표·예측). 지표 쪽 실패 판정도 완성된 달만 본다
    const all = tradeMonths.flatMap((m) => m.rows), trades = all.filter((t) => !isPartial(t));
    const older = await olderMonths(r.code), known = [...older.trades, ...all]; // 전세를 대표 단지에 이을지는 브라우저처럼 전체 기간의 매매로 정한다
    // 공공임대로 보이는 전세를 받은 기간 전체로 가려 표시한다 (로드맵 37번). 이 아래의 지표·찾기·점수와 지역 파일이 모두 같은 표시를 쓴다
    const olderRents = an.linkRents(r.code, older.rents, known), marked = finder.markPublic([...olderRents, ...an.linkRents(r.code, rentMonths.flatMap((m) => m.rows), known)], tradeMonths.every((m) => m.ok) ? known : null);
    const allRents = marked.slice(olderRents.length), rents = allRents.filter((t) => !isPartial(t));
    for (const t of marked) if (an.isJeonse(t)) { pubCount.all++; if (t.pub) pubCount.pub++; }
    for (const m of rentMonths) if (m.ok && lacksLease(m.ym, m.rows)) leaseStale.push({ code: r.code, ym: m.ym });
    for (const m of rentMonths.slice(-7, -1)) for (const t of m.rows) if (an.isJeonse(t)) leaseCount[t.lease || '']++;
    const failed = failures.some((f) => f.code === r.code && f.ym !== partialYm);
    // 이전 이력과 비교해 거래마다 처음 확인한 빌드 번호(firstSeen)를 붙인다. 성공한 달만 비교한다
    const prev = no ? ledger.read(r.code) : null;
    const obs = no ? ledger.observe(prev, tradeMonths, no) : null;
    // 지역 데이터 파일에는 차트용 과거 달을 앞에 붙인다. 화면의 지역 지표는 고른 기간으로 계산하고, 개요 지표는 아래 yms로만 계산한다
    olderCovered[r.code] = older.yms.length;
    bytes += write(`data/region/${r.code}.json`, pack([...older.yms, ...yms], [...older.trades, ...all], marked));
    search[r.code] = an.searchEntries(trades);
    // 단지 찾기 요약 (로드맵 24번): 최근 6개월 + 이번 달 매매. 일괄 거래는 다른 지표처럼 뺀다
    finderRegions[r.code] = finder.summarize(an.markBulk(all).filter((t) => !t.bulk), finderFrom);
    if (tradeMonths.slice(-finder.MONTHS - 1).some((m) => !m.ok)) finderMissing.push(r.code);
    // 집값으로 공시가격을 어림할 지역 비율 (로드맵 36번)
    officialShare[r.code] = holding.share(officialData.regions[r.code], an.markBulk(all), finderFrom);
    // 전세 찾기 요약 (로드맵 30번): 같은 기간의 신규 전세. 계약 구분 없이 받아 둔 달은 신규를 가릴 수 없어 누락으로 본다
    jeonseRegions[r.code] = finder.summarize(finder.newJeonse(allRents, finderFrom), finderFrom);
    if (rentMonths.slice(-finder.MONTHS - 1).some((m) => !m.ok || lacksLease(m.ym, m.rows))) jeonseMissing.push(r.code);
    // 지표(고점·장기 평균 거래량)는 받은 기간 전체로 계산하고, 스파크라인·궤적용 시계열만 잘라 보낸다
    const { series, indicators } = an.regionSummary(yms, trades, rents);
    // 내 기준 점수 (로드맵 26번)
    const lostMonths = (list) => list.filter((m) => !m.ok && m.ym !== partialYm).map((m) => m.ym);
    const gaps = { trade: lostMonths(tradeMonths), rent: lostMonths(rentMonths) };
    if (gaps.trade.length || gaps.rent.length) scoreMissing.push(r.code);
    scoreRegions[r.code] = { ...score.regionRow({ series, indicators }, gaps), stock: stockData.regions[r.code], apts: score.aptRows(yms, trades, rents, score.keysOf(finderRegions[r.code]), gaps) };
    indicators.candidate = failed ? null : an.candidateScore(indicators, series);
    if (mode() === 'live' && !failed) panels.push(forecast.preparePanel(r.code, yms, trades, rents));
    write(`data/overview/${r.code}.json`, { code: r.code, series: series.slice(-OVERVIEW_MONTHS).map(({ ym, ma, count, jeonseMa }) => ({ ym, ma, count, jeonseMa })), indicators });
    if (obs) {
      // 신고가·급등·국면처럼 여러 달을 보는 변화는 이 지역 매매 수집이 모두 성공했을 때만 확정한다
      // (거래 변화는 이번 달까지, 국면은 완성된 달로 계산하므로 완성된 달만)
      const complete = tradeMonths.every((m) => m.ok);
      const tradeItems = ch.tradeChanges({ code: r.code, trades: all, added: obs.added, removed: obs.removed, no, today, complete, recent });
      items.push(...tradeItems);
      const reg = ch.regionChanges({ code: r.code, prev, ind: indicators, weekly: reb?.regions?.[r.code]?.weekly, complete: !failed && tradeMonths.slice(0, -1).every((m) => m.ok), no, today, recent });
      items.push(...reg.items);
      const added = tradeItems.filter((x) => x.type === 'new' && !x.bulk).length; // 일괄 거래 제외
      const lastAdded = added ? { d: today, n: added + (prev?.lastAdded?.d === today ? prev.lastAdded.n : 0) } : prev?.lastAdded || null;
      ledger.write(r.code, { ...obs.ledger, ...reg.state, lastAdded });
      regionStats[r.code] = {
        // 이번 달이 처음 들어오는 건 매달 1일의 정상 흐름이라 '한꺼번에 반영' 안내에서 뺀다
        added, removed: obs.removed.length, failed: !complete, opened: obs.opened.filter((ym) => ym !== partialYm),
        lastAdded, lastTrade: all.reduce((m, t) => (t.date > m ? t.date : m), ''),
      };
      if (prev) continued = true;
    }
    console.log(`[${++done}/${regions.length}] ${r.name}: 매매 ${trades.length.toLocaleString()} (이번 달 ${(all.length - trades.length).toLocaleString()}) · 전월세 ${rents.length.toLocaleString()} (이번 달 ${(allRents.length - rents.length).toLocaleString()})${obs ? ` · 새로 확인 ${obs.added.length} · 삭제 ${obs.removed.length}` : ''}`);
  });

  // 변화 파일: 오늘(KST) 확인된 변화(첫 화면 피드), 최근 30일 변화(삭제된 거래·급등·국면). 다음 빌드가 이어 쓰도록 이력에도 둔다
  let builds = null;
  if (no) {
    const pol = ch.policyChanges(ledger.readState('policies'), policyData.items, no, today);
    items.push(...pol.items);
    ledger.writeState('policies', pol.known);
    const status = continued ? 'ok' : 'bootstrap';
    const feed = ch.mergeFeed(ledger.readState('feed'), { today, no, items, regions: regionStats });
    // lastAdded·lastTrade는 이번 빌드 기준 값으로 덮는다
    for (const [code, s] of Object.entries(regionStats)) Object.assign(feed.regions[code], { lastAdded: s.lastAdded, lastTrade: s.lastTrade });
    const recentNext = ch.updateRecent(recent, items, today);
    builds = ch.pruneBuilds({ ...ledger.readState('builds'), [no]: today }, today);
    ledger.writeState('feed', feed);
    ledger.writeState('recent', recentNext);
    ledger.writeState('builds', builds);
    write('data/changes.json', { v: 1, status, no, ...feed });
    write('data/changes-30d.json', { v: 1, no, items: recentNext });
    const count = (t) => items.filter((x) => x.type === t).length;
    console.log(status === 'ok'
      ? `변화: 새로 확인 ${count('new')} · 삭제 ${count('del')} · 급등 ${count('surge')} · 지역 급등 ${count('regionSurge')} · 국면 ${count('phase')} · 정책 ${count('policy')}`
      : '거래 이력 시작: 지금 있는 거래는 새 거래로 표시하지 않습니다');
  }

  write('data/policies.json', policyData);
  // 호재·역·단지 좌표 (로드맵 25번). 좌표는 scripts/coords/build.py로 미리 만들어 둔 파일이고, 단지 화면을 열 때 그 지역 것만 받는다
  write('data/developments.json', developmentData);
  write('data/stations.json', stations);
  write('data/renewal.json', renewalData);
  let located = 0, listed = 0;
  for (const r of regions) {
    write(`data/coords/${r.code}.json`, { license: coords.license, attribution: coords.attribution, apts: coords.regions[r.code] || {} });
    for (const [dong, name] of search[r.code] || []) { listed++; if (coords.regions[r.code]?.[`${dong}|${name}`]) located++; }
  }
  console.log(`단지 좌표: ${located.toLocaleString()}/${listed.toLocaleString()}곳 (${coords.release} 자료), 호재 ${developmentData.items.length}건, 서울 재개발·재건축 ${renewalData.items.length}곳 (${renewalData.asOf} 말)`);
  for (const r of regions) write(`data/official/${r.code}.json`, holding.publish(officialData, r.code, officialShare[r.code]));
  for (const r of regions) write(`data/fees/${r.code}.json`, fees.publish(feeData, r.code));
  // 이번 달 이전 입주 예정은 뺀다 (이미 입주했거나 미뤄졌을 수 있음)
  write('data/supply.json', supply.publish(supplyData, `${partialYm.slice(0, 4)}-${partialYm.slice(4)}`));
  console.log(`입주 예정: ${supplyData.asOf} 기준, 추적 지역 ${supplyData.kept}행 (그 밖 ${supplyData.dropped}행 제외)`);
  // 전체 단지 검색 목록 (상단 검색창)
  write('data/search.json', { v: 1, regions: search });
  for (const [name, file, data, lost] of [['단지 찾기', 'finder', finderRegions, finderMissing], ['전세 찾기', 'finder-jeonse', jeonseRegions, jeonseMissing]]) {
    const size = write(`data/${file}.json`, finder.file(data, { months: Math.min(finder.MONTHS, yms.length), from: finderFrom, partial: partialYm, missing: lost, pubMarked: file === 'finder-jeonse' }));
    console.log(`${name} 요약: ${finderFrom}부터, ${(size / 1024).toFixed(0)}KB (gzip ${(zlib.gzipSync(fs.readFileSync(path.join(DIST, `data/${file}.json`))).length / 1024).toFixed(0)}KB)`);
  }
  const scoreSize = write('data/score.json', score.file(scoreRegions, stockData, scoreMissing));
  console.log(`내 기준 점수 지표: ${(scoreSize / 1024).toFixed(0)}KB (gzip ${(zlib.gzipSync(fs.readFileSync(path.join(DIST, 'data/score.json'))).length / 1024).toFixed(0)}KB)`);
  // 수집 누락은 완성된 달만 (이번 달 실패는 지표·예측에 영향이 없다). 이번 달 실패는 meta.partial.missing으로 따로 알린다
  const missing = failures.filter((f) => f.ym !== partialYm).map(({ code, kind, ym }) => `${code}/${kind}/${ym}`);
  write('data/forecasts.json', forecast.buildForecasts(panels, { source: mode(), missing }));

  const partialCodes = (kind) => [...new Set(failures.filter((f) => f.ym === partialYm && f.kind === kind).map((f) => f.code))];
  const partialMissing = { missing: partialCodes('trade'), rentMissing: partialCodes('rent') };
  const builtAt = new Date().toISOString(), dataAt = saved?.at || builtAt;
  write('data/meta.json', {
    mode: 'static',
    source: mode(),
    builtAt,
    dataAt, // 자료를 받은 시각. 저장된 자료로 만든 배포는 builtAt보다 이르다. 화면의 '갱신' 날짜
    // 빌드 순번 (GitHub Actions 실행 번호, 재시도 번호). 배포 확정 단계가 이 값을 그대로 쓴다 (lib/history.js)
    build: seq,
    // 거래별 firstSeen과 비교하는 빌드 번호 (lib/ledger.js)와 빌드 번호 → 날짜(KST) 표. 이력이 없는 빌드는 null
    buildNo: no || null,
    builds,
    // 방문 측정 API (infra/, 저장소 변수 API_URL). 없으면 사이트가 아무것도 보내지 않는다
    api: /^https:\/\/[^\s"']+$/.test(process.env.API_URL || '') ? process.env.API_URL.replace(/\/+$/, '') : null,
    months: MONTHS,
    // 지역 데이터 파일에 담을 수 있는 최대 기간 (차트 기간 선택지). 지역마다 실제로 받아 둔 기간은 파일의 yms 길이
    historyMonths: HISTORY_MONTHS,
    yms,
    regions: regions.map(({ demoBase, ...r }) => r),
    missing,
    // 이번 달(신고 진행 중) 매매·전세. 지역 데이터 파일에 들어 있지만 지표·차트에는 쓰지 않는다.
    // missing: 이번 달 매매를 못 받은 지역, rentMissing: 이번 달 전월세를 못 받은 지역
    partial: { ym: partialYm, ...partialMissing },
  });

  // 금리·주택가격 전망 심리 (한국은행 ECOS). 키가 없거나 실패해도 실거래 배포는 그대로 진행
  let macro = null;
  try {
    macro = saved ? saved.macro : await getMacro(yms[0], yms[yms.length - 1]);
    if (macro) {
      write('data/macro.json', { builtAt: dataAt, ...macro });
      console.log(`한국은행 지표 ${macro.series.length}개${macro.missing.length ? ` (실패: ${macro.missing.join(', ')})` : ''}`);
    } else console.log(saved ? '저장된 한국은행 지표 없음 → 생략' : 'ECOS_API_KEY 없음 → 금리·심리 지표 생략');
  } catch (e) {
    console.warn(`한국은행 지표 실패 (생략): ${e.message}`);
  }

  if (reb) write('data/reb.json', { builtAt: dataAt, ...reb });

  // 페이지: public/ 복사 + 분석 모듈 + 정적 모드 표시
  for (const f of fs.readdirSync(path.join(ROOT, 'public'))) {
    fs.copyFileSync(path.join(ROOT, 'public', f), path.join(DIST, f));
  }
  fs.copyFileSync(path.join(ROOT, 'lib', 'complexes.js'), path.join(DIST, 'complexes.js'));
  fs.copyFileSync(path.join(ROOT, 'lib', 'analyze.js'), path.join(DIST, 'analyze.js'));
  fs.copyFileSync(path.join(ROOT, 'lib', 'profile.js'), path.join(DIST, 'profile.js'));
  fs.copyFileSync(path.join(ROOT, 'lib', 'vault.js'), path.join(DIST, 'vault.js'));
  fs.copyFileSync(path.join(ROOT, 'lib', 'loan.js'), path.join(DIST, 'loan.js'));
  fs.copyFileSync(path.join(ROOT, 'lib', 'holding.js'), path.join(DIST, 'holding.js'));
  fs.copyFileSync(path.join(ROOT, 'lib', 'fees.js'), path.join(DIST, 'fees.js'));
  fs.copyFileSync(path.join(ROOT, 'lib', 'asking.js'), path.join(DIST, 'asking.js'));
  fs.copyFileSync(path.join(ROOT, 'lib', 'jeonse.js'), path.join(DIST, 'jeonse.js'));
  fs.copyFileSync(path.join(ROOT, 'lib', 'nearby.js'), path.join(DIST, 'nearby.js'));
  fs.copyFileSync(path.join(ROOT, 'lib', 'finder.js'), path.join(DIST, 'finder.js'));
  fs.copyFileSync(path.join(ROOT, 'lib', 'score.js'), path.join(DIST, 'score.js'));
  fs.copyFileSync(path.join(ROOT, 'lib', 'memo.js'), path.join(DIST, 'memo.js'));
  fs.copyFileSync(path.join(ROOT, 'lib', 'compare.js'), path.join(DIST, 'compare.js'));
  const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')
    .replace('<script src="analyze.js"></script>', '<script>window.HT_STATIC = true;</script>\n  <script src="analyze.js"></script>');
  write('index.html', html);
  write('.nojekyll', '');

  console.log(`데이터 ${(bytes / 1024 / 1024).toFixed(1)}MB, 실패 ${failures.length}/${total}건`);
  if (olderYms.length) {
    const covered = Object.values(olderCovered);
    console.log(`과거 자료: 지역별 ${Math.min(...covered)}~${Math.max(...covered)}/${olderYms.length}개월 반영`);
  }
  if (pubCount.all) console.log(`공공임대로 보이는 전세: ${pubCount.pub.toLocaleString()}/${pubCount.all.toLocaleString()}건 (${(pubCount.pub / pubCount.all * 100).toFixed(1)}%) 시세에서 제외`);
  const leaseTotal = leaseCount.신규 + leaseCount.갱신 + leaseCount[''];
  if (leaseTotal) console.log(`전세 계약 구분 (최근 6개 완성월 ${leaseTotal.toLocaleString()}건): ${Object.entries(leaseCount).map(([k, n]) => `${k || '구분 없음'} ${(n / leaseTotal * 100).toFixed(1)}%`).join(' · ')}`);
  // 계약 구분 채우기 (다음 빌드부터 반영). 모든 지역이 고르게 채워지도록 최근 달부터 받는다. 과거 자료처럼 실패해도 배포에는 영향이 없다
  // 하루 한도를 나눠 쓰지 않도록, 채우다 멈춘 날에는 과거 자료를 받지 않는다. 몇 달만 실패하고 끝까지 갔으면 받는다
  let leaseStopped = false;
  if (!saved && LEASE_REFILL_CALLS > 0 && leaseStale.length) {
    const started = Date.now();
    const f = await refillLease(leaseStale, { limit: LEASE_REFILL_CALLS, today, maxMs: LEASE_REFILL_MS });
    leaseStopped = !!f.stopped;
    console.log(`전세 계약 구분 채우기: ${f.fetched}개월, 남은 ${f.left}개월, 오늘 요청 ${f.calls}회 (${Math.round((Date.now() - started) / 60000)}분)${f.stopped ? ` · 중단 (${f.stopped})` : ''}`);
    f.failed.slice(0, 10).forEach((m) => console.warn(`  [계약 구분 실패] ${m}`));
  }
  // 과거 자료 받아 두기 (다음 빌드부터 차트에 반영). 사이트 파일은 이미 다 썼으니 여기서 실패해도 배포에는 영향이 없다.
  // 실패는 배포 중단 판정(failures)에 넣지 않는다. 한도 초과 등으로 한 번이라도 실패하면 오늘은 그만 받는다
  if (!saved && mode() === 'live' && BACKFILL_MONTHS > 0 && olderYms.length && !leaseStopped) {
    let fetched = 0, stopped = null;
    const started = Date.now();
    // 모든 지역이 고르게 늘어나도록 최근 달부터 한 달씩 지역을 돌며 받는다
    outer: for (let i = olderYms.length - 1; i >= 0; i--) {
      for (const r of regions) {
        if (fetched >= BACKFILL_MONTHS) break outer;
        const ym = olderYms[i];
        // 이미 끊긴 지역은 그 앞을 받아도 쓰지 못하므로 끊긴 자리부터 채운다 (olderCovered는 최근 쪽부터 센 개수)
        if (olderYms.length - i <= olderCovered[r.code]) continue;
        const need = ['trade', 'rent'].filter((kind) => !hasMonth(kind, r.code, ym));
        if (!need.length) continue;
        try {
          for (const kind of need) await getMonth(kind, r.code, ym);
          fetched++;
        } catch (e) {
          stopped = `${r.code} ${ym}: ${e.message}`;
          break outer;
        }
      }
    }
    console.log(`과거 자료 받기: ${fetched}개월 (${Math.round((Date.now() - started) / 60000)}분)${stopped ? ` · 중단 (${stopped})` : ''}`);
  }
  failures.slice(0, 20).forEach((f) => console.warn(`  [실패] ${f.code} ${f.kind} ${f.ym}: ${f.error}`));
  const byMonth = {};
  for (const f of failures) { const k = `${f.kind} ${f.ym}`; byMonth[k] = (byMonth[k] || 0) + 1; }
  const lost = Object.entries(byMonth).filter(([, n]) => n > regions.length * MAX_MONTH_FAIL_RATIO);
  if (lost.length) {
    console.error(`절반 넘는 지역에서 빠진 달이 있어 빌드를 중단합니다 (이전 배포 유지): ${lost.map(([k, n]) => `${k} (${n}곳)`).join(', ')}`);
    process.exit(1);
  }
  if (failures.length > total * MAX_FAIL_RATIO) {
    console.error(`실패가 ${(MAX_FAIL_RATIO * 100).toFixed(0)}%를 넘어 빌드를 중단합니다 (이전 배포 유지).`);
    process.exit(1);
  }
  // 다음 push 배포가 쓸 자료. 중단 판정을 통과한 빌드만 남긴다
  if (!saved && mode() === 'live') savedData.write({ at: dataAt, date: today, ym: partialYm, missing: failures.map((f) => savedData.monthKey(f.code, f.kind, f.ym)), reb, macro });
})().catch((e) => {
  if (!e.unreachable) throw e;
  console.error(`${e.message}. 빌드를 중단합니다 (이전 배포 유지).`);
  process.exit(EXIT_UNREACHABLE);
});
