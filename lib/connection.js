// 자료 서버(국토부·부동산원·한국은행) 요청과 연결 상태.
// 배포용 서버(GitHub Actions 러너)에 따라 이 서버들에 아예 연결되지 않을 때가 있다. 그때 모든 요청을 시간 초과까지 기다리면
// 몇 시간이 걸리므로, 연결 실패가 이어지면 '연결 안 됨'으로 보고 빌드가 일찍 멈춰 새 서버에서 다시 시도하게 한다 (deploy.yml)
const http = require('http');
const https = require('https');

// 한 번이라도 응답을 받기 전까지 실패가 FAILS번 이상, STREAK_MS 이상 이어지면 연결 안 됨 (잠깐 끊긴 것과 구분)
const FAILS = 6;
const STREAK_MS = 60 * 1000;
const EXIT_UNREACHABLE = 75; // scripts/build.js 종료 코드. 다른 실패(1)와 구분한다

function connection({ now = Date.now } = {}) {
  let fails = 0, since = 0;
  return {
    ok() { fails = 0; },
    fail(startedAt = now()) { if (!fails++) since = startedAt; },
    down: () => fails >= FAILS && now() - since >= STREAK_MS,
  };
}

// 응답을 끝까지 받으면 상태 코드와 상관없이 연결된 것으로 센다.
// timeout은 소켓이 조용한 시간이라, 조금씩 계속 보내는 응답은 걸리지 않는다 → 요청 하나는 deadline(기본 timeout의 3배) 안에 끝낸다
function get(url, { timeout, deadline = timeout * 3, timeoutMessage, line }) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    let settled = false, timer = null;
    // 본문을 받다 끊기면 오류가 req와 res 양쪽에서 올 수 있다. 요청 하나는 한 번만 센다
    const settle = (fn) => { if (settled) return; settled = true; clearTimeout(timer); fn(); };
    const fail = (e) => settle(() => { line?.fail(startedAt); reject(e); });
    const req = (url.startsWith('http:') ? http : https).get(url, { timeout }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => settle(() => { line?.ok(); resolve({ status: res.statusCode, body }); }));
      // 듣지 않으면 본문을 받다 끊긴 요청이 끝나지 않는다
      res.on('error', fail);
    });
    const expire = () => { const e = new Error(timeoutMessage); fail(e); req.destroy(e); };
    req.on('timeout', expire);
    req.on('error', fail);
    timer = setTimeout(expire, deadline);
  });
}

class UnreachableError extends Error {
  constructor(name) {
    super(`${name} 서버에 연결되지 않습니다`);
    this.unreachable = true;
  }
}

module.exports = { connection, get, UnreachableError, EXIT_UNREACHABLE, FAILS, STREAK_MS };
