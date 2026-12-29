// connection.test.js가 빌드에 먼저 끼워 넣는 파일. 자료 서버와 시계를 흉내 내고, 저장소의 dist/와 data/cache/ 대신 메모리에 읽고 쓴다
//   TEST_DOWN: 응답 없이 시간 초과가 되는 주소, TEST_503: 503을 주는 주소(TEST_503_PATH가 있으면 그 글자가 든 경로만, TEST_503_RECENT=1이면 최근 달만), 나머지는 정상 응답(국토부는 달마다 거래 1건)
//   TEST_LATE: 몇 번째 요청은 시간 초과 대신 35초 뒤에 응답을 주고, 그 뒤로는 모두 정상 응답, TEST_CACHED=1: 최근 3개월이 아닌 달은 캐시에 있다
const https = require('https');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

// 시계와 타이머를 100배 빠르게
const SPEED = 100;
const start = Date.now(), realNow = Date.now.bind(Date), realTimeout = global.setTimeout;
Date.now = () => start + (realNow() - start) * SPEED;
global.setTimeout = (fn, ms, ...a) => realTimeout(fn, (ms || 0) / SPEED, ...a);

const root = path.join(__dirname, '..', '..');
const cacheDir = path.join(root, 'data', 'cache') + path.sep;
const virtual = (p) => [path.join(root, 'dist'), path.join(root, 'data', 'cache')].some((d) => String(p) === d || String(p).startsWith(d + path.sep));
const files = new Map();
const recent = [-1, 0, 1, 2].map((n) => { const d = new Date(start + 9 * 3600e3); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 1)).toISOString().slice(0, 7).replace('-', ''); });
const lookup = (p) => {
  if (files.has(p)) return files.get(p);
  const m = p.startsWith(cacheDir) && p.slice(cacheDir.length).split(path.sep).join('/').match(/^(?:trade|rent)\/\d+\/(\d{6})\.json$/);
  if (process.env.TEST_CACHED === '1' && m && !recent.includes(m[1])) return '[]';
  throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
};
const wrap = (name, fn) => { const real = fs[name]; fs[name] = (p, ...a) => (virtual(p) ? fn(p, ...a) : real(p, ...a)); };
wrap('readFileSync', (p, enc) => (enc ? String(lookup(p)) : Buffer.from(lookup(p))));
wrap('statSync', (p) => ({ size: Buffer.byteLength(lookup(p)), mtimeMs: Date.now() }));
wrap('existsSync', (p) => { try { lookup(p); return true; } catch (_) { return false; } });
wrap('writeFileSync', (p, data) => { files.set(p, data); });
wrap('mkdirSync', () => {});
wrap('rmSync', () => {});
const realCopy = fs.copyFileSync;
fs.copyFileSync = (from, to) => (virtual(to) ? files.set(to, fs.readFileSync(from)) : realCopy(from, to));

const list = (name) => (process.env[name] || '').split(',');
const refuses = (u) => list('TEST_503').includes(u.hostname) && u.pathname.includes(process.env.TEST_503_PATH || '') && (process.env.TEST_503_RECENT !== '1' || recent.includes(u.searchParams.get('DEAL_YMD')));
const count = {};
let recovered = false;
const xml = (u) => {
  if (u.hostname !== 'apis.data.go.kr') return '<RESULT><CODE>INFO-200</CODE></RESULT>';
  const ym = u.searchParams.get('DEAL_YMD');
  return `<resultCode>000</resultCode><item><aptNm>시험</aptNm><umdNm>시험동</umdNm><excluUseAr>84.9</excluUseAr><floor>3</floor><dealAmount>50,000</dealAmount><deposit>30,000</deposit><monthlyRent>0</monthlyRent><dealYear>${ym.slice(0, 4)}</dealYear><dealMonth>${Number(ym.slice(4))}</dealMonth><dealDay>1</dealDay><buildYear>2000</buildYear></item><totalCount>1</totalCount>`;
};
https.get = (url, { timeout }, onResponse) => {
  const u = new URL(url), n = (count[u.hostname] = (count[u.hostname] || 0) + 1);
  const req = new EventEmitter();
  req.destroy = (e) => req.emit('error', e);
  const answer = (statusCode, body) => {
    const res = Object.assign(new EventEmitter(), { statusCode, setEncoding() {} });
    onResponse(res);
    res.emit('data', body);
    res.emit('end');
  };
  if (n === Number(process.env.TEST_LATE)) setTimeout(() => { recovered = true; answer(200, xml(u)); }, 35000);
  else if (!recovered && list('TEST_DOWN').includes(u.hostname)) setTimeout(() => req.emit('timeout'), timeout);
  else setTimeout(() => (refuses(u) ? answer(503, 'x') : answer(200, xml(u))), 0);
  return req;
};
process.on('exit', () => fs.writeSync(1, `요청 ${JSON.stringify(count)} 파일 ${files.has(path.join(root, 'dist', 'index.html')) ? '완성' : '미완성'}\n`));
