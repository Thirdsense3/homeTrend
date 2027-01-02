// 지역 실거래 데이터를 브라우저로 보내기 위한 압축 포맷
// 단지 정보는 한 번만 두고, 거래는 숫자 배열로. 월세는 화면에서 쓰지 않아 제외(전세만).
//   apts: [[동, 단지명, 준공연도, 지번]]
//   names: 원본 명칭 목록 (v2). 대표 단지로 연결해도 거래별 원본을 보존한다
//   t:    [[단지idx, yyyymmdd, 전용면적×100, 층, 거래가(만원), 직거래?1:0, 원본명idx, 처음 확인한 빌드 번호]]
//         마지막 값은 이력에서 처음 확인한 빌드(lib/ledger.js)가 있을 때만 붙는다. 없으면 이력 시작 전부터 있던 거래
//   j:    [[단지idx, yyyymmdd, 전용면적×100, 층, 보증금(만원), 원본명idx, 계약 구분, 갱신 전 보증금(만원)]]
//         계약 구분: 1 신규, 2 갱신, 3 갱신(갱신요구권 사용). 구분이 없으면 뒤의 두 값을 붙이지 않는다
//         갱신 전 보증금은 갱신이고 이전 계약도 전세일 때만 붙는다 (월세를 끼고 있었으면 보증금끼리 견줄 수 없다)
//   pub:  공공임대로 보이는 전세(lib/finder.js markPublic)가 j에서 몇 번째인지. 화면이 고른 기간과 관계없이 판정이 같도록 받은 기간 전체로 미리 가려 담는다
//   t·j 모두 yms 뒤의 이번 달(신고 진행 중) 거래가 들어 있을 수 있다. 브라우저가 따로 떼어 지표에 넣지 않는다
const dateInt = (d) => Number(d.replace(/-/g, ''));

const leaseCode = (r) => (r.lease === '신규' ? 1 : r.lease === '갱신' ? (r.renewRight ? 3 : 2) : 0);

function pack(yms, trades, rents) {
  const apts = [];
  const names = [];
  const nameIndex = new Map();
  const source = (r) => {
    const name = r.sourceApt || r.apt;
    if (!nameIndex.has(name)) { nameIndex.set(name, names.length); names.push(name); }
    return nameIndex.get(name);
  };
  const index = new Map();
  const idx = (r) => {
    const k = `${r.dong}|${r.apt}`;
    if (!index.has(k)) {
      index.set(k, apts.length);
      apts.push([r.dong, r.apt, r.built || 0, r.jibun || '']);
    } else if (r.jibun && !apts[index.get(k)][3]) {
      apts[index.get(k)][3] = r.jibun;
    }
    return index.get(k);
  };
  const t = trades.map((r) => {
    const row = [idx(r), dateInt(r.date), Math.round(r.area * 100), r.floor, r.price, r.kind === '직거래' ? 1 : 0, source(r)];
    if (r.firstSeen) row.push(r.firstSeen);
    return row;
  });
  const jeonse = rents.filter((r) => r.monthly === 0 && r.deposit > 0);
  const pub = jeonse.flatMap((r, i) => (r.pub ? [i] : []));
  const j = jeonse
    .map((r) => {
      const row = [idx(r), dateInt(r.date), Math.round(r.area * 100), r.floor, r.deposit, source(r)];
      const lease = leaseCode(r);
      if (lease) row.push(lease);
      if (lease >= 2 && r.prev > 0 && !r.prevMonthly) row.push(r.prev);
      return row;
    });
  return { v: 2, yms, apts, names, t, j, pub };
}

module.exports = { pack };
