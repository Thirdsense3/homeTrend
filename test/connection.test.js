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
  assert.deepEqual(calls, ['fail', 'fail']);
});

// 실제 빌드를 자료 서버에 연결되지 않는 환경처럼 돌린다 (시간은 100배 빠르게, 출력 폴더는 건드리지 않게)
const build = (env) => new Promise((resolve) => {
  const p = spawn(process.execPath, ['-r', path.join(__dirname, 'fixtures', 'unreachable.js'), path.join(__dirname, '..', 'scripts', 'build.js')],
    { env: { ...process.env, MOLIT_API_KEY: 'test', ECOS_API_KEY: '', REB_API_KEY: '', GITHUB_RUN_NUMBER: '', BUILD_CAN_RETRY: '', ...env } });
  let out = '';
  p.stdout.on('data', (c) => (out += c));
  p.stderr.on('data', (c) => (out += c));
  p.on('close', (code) => resolve({ code, out }));
});

test('국토부에 연결되지 않으면 빌드를 일찍 멈춘다', { timeout: 60000 }, async () => {
  const r = await build({ TEST_DOWN: 'apis.data.go.kr' });
  assert.equal(r.code, 75, r.out);
  assert.match(r.out, /국토부 서버에 연결되지 않습니다/);
  assert.ok(Number(r.out.match(/요청 (\d+)회/)[1]) < 20, r.out);
});

test('부동산원에 연결되지 않으면 다시 시도할 수 있을 때만 멈춘다', { timeout: 60000 }, async () => {
  const env = { TEST_DOWN: 'www.reb.or.kr', REB_API_KEY: 'test' };
  const retry = await build({ ...env, BUILD_CAN_RETRY: '1' });
  assert.equal(retry.code, 75, retry.out);
  assert.match(retry.out, /부동산원 서버에 연결되지 않습니다/);
  // 마지막 시도: 부동산원 없이 국토부까지 간다 (여기서는 국토부도 막아 거기서 멈추는 것을 본다)
  const last = await build({ ...env, TEST_DOWN: 'www.reb.or.kr,apis.data.go.kr' });
  assert.equal(last.code, 75, last.out);
  assert.match(last.out, /부동산원 지표 \d+개 지역 \(실패/);
  assert.match(last.out, /국토부 서버에 연결되지 않습니다/);
});
