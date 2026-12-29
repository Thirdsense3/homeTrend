const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const { connection, get, FAILS, STREAK_MS } = require('../lib/connection');

const serve = async (t, handler) => {
  const s = http.createServer(handler);
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => { s.closeAllConnections(); s.close(); });
  return `http://127.0.0.1:${s.address().port}/`;
};

test('연결 안 됨: 실패가 충분히 많고 오래 이어질 때만', () => {
  let t = 0;
  const line = connection({ now: () => t });
  for (let i = 0; i < FAILS * 2; i++) line.fail();
  assert.equal(line.down(), false, '짧은 순간에 몰린 실패는 잠깐 끊긴 것');
  t = STREAK_MS;
  assert.equal(line.down(), true);
  line.ok();
  assert.equal(line.down(), false, '한 번이라도 응답이 오면 다시 센다');
  line.fail();
  t += STREAK_MS * 2;
  assert.equal(line.down(), false, '실패 수가 모자라면 오래돼도 아니다');
});

test('응답이 오면 오류 상태여도 연결된 것으로 센다', async (t) => {
  const url = await serve(t, (req, res) => { res.statusCode = 500; res.end('x'); });
  const calls = [];
  const line = { ok: () => calls.push('ok'), fail: () => calls.push('fail') };
  assert.deepEqual(await get(url, { timeout: 1000, timeoutMessage: 't', line }), { status: 500, body: 'x' });
  assert.deepEqual(calls, ['ok']);
});

test('응답이 없거나 본문 중간에 멈춰도 시간 초과로 끝난다', { timeout: 5000 }, async (t) => {
  const calls = [];
  const line = { ok: () => calls.push('ok'), fail: () => calls.push('fail') };
  const silent = await serve(t, () => {});
  await assert.rejects(get(silent, { timeout: 100, timeoutMessage: '시간 초과', line }), /시간 초과/);
  const stalled = await serve(t, (req, res) => { res.writeHead(200, { 'Content-Length': 100 }); res.write('abc'); });
  await assert.rejects(get(stalled, { timeout: 100, timeoutMessage: '시간 초과', line }), /시간 초과/);
  await new Promise((r) => setTimeout(r, 200)); // 소켓이 닫히며 늦게 오는 오류까지 기다린다
  assert.deepEqual(calls, ['fail', 'fail'], '요청 하나는 한 번만 센다');
});

test('조금씩 계속 보내는 응답도 전체 제한 시간에 끝난다', { timeout: 5000 }, async (t) => {
  let timer;
  t.after(() => clearInterval(timer));
  const url = await serve(t, (req, res) => { timer = setInterval(() => res.write('a'), 20); });
  await assert.rejects(get(url, { timeout: 200, deadline: 400, timeoutMessage: '시간 초과' }), /시간 초과/);
});

// 자료 서버를 흉내 내어 실제 빌드를 돌린다 (시간은 100배 빠르게, 파일은 메모리에만. fixtures/unreachable.js)
const MOLIT = 'apis.data.go.kr', REB = 'www.reb.or.kr';
const build = (env) => new Promise((resolve) => {
  const p = spawn(process.execPath, ['-r', path.join(__dirname, 'fixtures', 'unreachable.js'), path.join(__dirname, '..', 'scripts', 'build.js')],
    { env: { ...process.env, MOLIT_API_KEY: 'test', REB_API_KEY: 'test', ECOS_API_KEY: '', GITHUB_RUN_NUMBER: '', BUILD_CAN_RETRY: '', BUILD_MONTHS: '6', BUILD_HISTORY_MONTHS: '6', ...env } });
  let out = '';
  p.stdout.on('data', (c) => (out += c));
  p.stderr.on('data', (c) => (out += c));
  p.on('close', (code) => resolve({ code, out, requests: JSON.parse(out.match(/요청 (\{.*?\})/)[1]), done: /파일 완성/.test(out) }));
});

test('국토부에 연결되지 않으면 빌드를 일찍 멈춘다', { timeout: 60000 }, async () => {
  const r = await build({ TEST_DOWN: MOLIT });
  assert.equal(r.code, 75, r.out);
  assert.match(r.out, /국토부 서버에 연결되지 않습니다/);
  assert.ok(r.requests[MOLIT] < 20, r.out);
});

test('부동산원에 연결되지 않고 다시 시도할 수 있으면 국토부를 부르기 전에 멈춘다', { timeout: 60000 }, async () => {
  const r = await build({ TEST_DOWN: REB, BUILD_CAN_RETRY: '1' });
  assert.equal(r.code, 75, r.out);
  assert.match(r.out, /부동산원 서버에 연결되지 않습니다/);
  assert.ok(r.requests[REB] < 20 && !r.requests[MOLIT], r.out);
});

test('연결 안 됨으로 요청을 건너뛴 뒤 늦은 응답이 와도 다시 시도한다', { timeout: 60000 }, async () => {
  const r = await build({ TEST_DOWN: REB, TEST_LATE: '8', BUILD_CAN_RETRY: '1' });
  assert.equal(r.code, 75, r.out);
});

test('마지막 시도에서는 부동산원 자료 없이 끝까지 빌드한다', { timeout: 60000 }, async () => {
  const r = await build({ TEST_DOWN: REB });
  assert.equal(r.code, 0, r.out);
  assert.ok(r.done && r.requests[MOLIT] > 500, r.out);
});

test('최근 달을 모두 받지 못하면 전체의 5% 이하여도 배포하지 않는다', { timeout: 60000 }, async () => {
  const r = await build({ TEST_503: MOLIT, TEST_CACHED: '1', BUILD_MONTHS: '60', BUILD_HISTORY_MONTHS: '60' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /절반 넘는 지역에서 빠진 달/);
  assert.match(r.out, /실패 312\/6344건/);
});

test('매매만, 또는 최근 달만 모두 실패해도 배포하지 않는다', { timeout: 60000 }, async () => {
  const [trade, recent] = await Promise.all([
    build({ TEST_503: MOLIT, TEST_503_PATH: 'AptTrade', TEST_CACHED: '1', BUILD_MONTHS: '60', BUILD_HISTORY_MONTHS: '60' }),
    // 캐시가 없어 옛 달은 새로 받아 성공하고 최근 달만 실패한다
    build({ TEST_503: MOLIT, TEST_503_RECENT: '1', BUILD_MONTHS: '12', BUILD_HISTORY_MONTHS: '12' }),
  ]);
  for (const r of [trade, recent]) {
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /절반 넘는 지역에서 빠진 달/);
  }
  assert.doesNotMatch(trade.out, /중단합니다.*rent /);
});
