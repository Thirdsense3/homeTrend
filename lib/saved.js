// 저장된 자료로 배포하기: main에 push한 배포는 자료 서버(국토부·부동산원·한국은행)를 부르지 않고,
// 마지막으로 자료를 새로 받은 빌드(매일 예약 실행, 손으로 실행)가 남긴 것으로 사이트만 다시 만든다 (scripts/build.js, deploy.yml).
// 그래서 자료 서버가 막혀도 화면 수정은 배포된다
//
// 국토부 원본은 data/cache/trade·rent에 이미 있고, 나머지는 data/cache/saved.json에 둔다 (같은 S3 스냅샷으로 보관된다. lib/history.js)
//   { v, at, date, ym, missing, reb, macro }
//   at: 자료를 받은 시각 (ISO), date: 그 날짜 (KST). 변화 피드의 날짜로 쓴다 → 화면만 배포해도 피드가 새 날짜로 비워지지 않는다
//   ym: 그때의 이번 달. 달이 바뀌면 새 달 자료가 없으므로 저장된 자료를 쓰지 않는다
//   missing: 그때 받지 못한 달 ['<지역>/<trade|rent>/<ym>']. 더 오래된 캐시가 남아 있어도 계속 받지 못한 달로 둔다
//   reb·macro: 부동산원·한국은행 지표 (받지 못했으면 null)
const fs = require('fs');
const path = require('path');

const VERSION = 1;
const FILE = path.join(__dirname, '..', 'data', 'cache', 'saved.json');
const monthKey = (code, kind, ym) => `${code}/${kind}/${ym}`;

// 없거나 읽을 수 없으면 null (자료를 새로 받으면 된다)
function read(file = FILE) {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    return s?.v === VERSION && Array.isArray(s.missing) ? s : null;
  } catch (_) { return null; }
}

function write(data, file = FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ v: VERSION, ...data }));
}

// 저장된 자료만으로 빌드할 수 없는 이유. 쓸 수 있으면 null
//   codes: 지역 코드, yms: 필요한 달 (이번 달 포함), ym: 이번 달, has(kind, code, ym): 받아 둔 달인지
function unusable(saved, { codes, yms, ym, has }) {
  if (!saved) return '저장된 자료가 없음';
  if (saved.ym !== ym) return `달이 바뀜 (${saved.ym} → ${ym})`;
  const known = new Set(saved.missing);
  for (const code of codes) for (const kind of ['trade', 'rent']) for (const m of yms) {
    if (!has(kind, code, m) && !known.has(monthKey(code, kind, m))) return `받아 두지 않은 달이 있음 (${monthKey(code, kind, m)})`;
  }
  return null;
}

module.exports = { VERSION, FILE, monthKey, read, write, unusable };
