// connection.test.js가 빌드에 먼저 끼워 넣는 파일: TEST_DOWN에 적은 주소는 응답 없이 시간 초과가 되게 한다.
// 타이머와 시계를 100배 빠르게 하고, 저장소의 dist/와 data/cache/를 읽거나 쓰지 않게 한다
const https = require('https');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const SPEED = 100;
const start = Date.now(), realNow = Date.now.bind(Date), realTimeout = global.setTimeout;
Date.now = () => start + (realNow() - start) * SPEED;
global.setTimeout = (fn, ms, ...a) => realTimeout(fn, (ms || 0) / SPEED, ...a);

const root = path.join(__dirname, '..', '..');
const hidden = (p) => ['dist', path.join('data', 'cache')].some((d) => String(p).startsWith(path.join(root, d)));
for (const name of ['statSync', 'readFileSync']) {
  const real = fs[name];
  fs[name] = (p, ...a) => { if (hidden(p)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); return real(p, ...a); };
}
for (const name of ['rmSync', 'mkdirSync', 'writeFileSync']) {
  const real = fs[name];
  fs[name] = (p, ...a) => (hidden(p) ? undefined : real(p, ...a));
}

const down = process.env.TEST_DOWN.split(',');
let requests = 0;
https.get = (url, { timeout }) => {
  requests++;
  const host = new URL(url).hostname;
  if (!down.includes(host)) throw new Error(`테스트에서 부르면 안 되는 주소: ${host}`);
  const req = new EventEmitter();
  req.destroy = (e) => req.emit('error', e);
  setTimeout(() => req.emit('timeout'), timeout);
  return req;
};
process.on('exit', () => fs.writeSync(1, `요청 ${requests}회\n`));
