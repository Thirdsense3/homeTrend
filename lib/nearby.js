// 단지에서 가까운 역과 호재 (로드맵 25번). 서버(테스트·빌드)와 브라우저가 같이 쓴다
// 좌표는 단지·역·지구의 중심점이라 거리는 모두 직선거리 어림값이다. 도보 거리나 출입구까지의 거리가 아니다
(function (root) {
  const STATION_M = 2000; // 이 안의 역을 가까운 순으로 보인다. 없으면 가장 가까운 역 하나만
  const STATION_MAX = 3;
  // 역은 걸어갈 만한 거리, 택지·업무지구는 넓어서 중심까지의 거리를 더 넉넉히 본다
  const radiusOf = (kind) => (kind === '철도' ? 2000 : 5000);

  const rad = (d) => (d * Math.PI) / 180;
  function distance(a, b) {
    const h = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.sqrt(h));
  }

  // stations: [[이름, 위도, 경도]] → [{ name, m }] 가까운 순
  function nearStations(at, stations) {
    const all = stations.map(([name, lat, lon]) => ({ name, m: distance(at, [lat, lon]) })).sort((a, b) => a.m - b.m);
    const near = all.filter((s) => s.m <= STATION_M).slice(0, STATION_MAX);
    return near.length ? near : all.slice(0, 1);
  }

  // 사업마다 가장 가까운 지점 하나 → [{ item, name, m }] 가까운 순. 지점 자료가 없는 사업은 넣지 않는다
  function nearDevelopments(at, items) {
    return items.flatMap((item) => {
      const best = item.points.map((p) => ({ item, name: p.name, m: distance(at, [p.lat, p.lon]) })).sort((a, b) => a.m - b.m)[0];
      return best && best.m <= radiusOf(item.kind) ? [best] : [];
    }).sort((a, b) => a.m - b.m);
  }

  // 단지와 관련 있는 재개발·재건축 (data/renewal.json) → [{ item, own, m }]
  // own: 대표 지번이 이 단지의 지번과 같다. 나머지는 같은 동이거나 1km 안인 곳. 위치를 모르면 m은 null이고 거리를 아는 곳 뒤에 둔다
  const RENEWAL_M = 1000;
  function nearRenewals({ code, dong, jibun, at }, items) {
    return items.flatMap((item) => {
      const sameDong = item.code === code && !!item.dong && item.dong === dong;
      const own = sameDong && !!jibun && item.jibun === jibun;
      const m = at && item.at ? distance(at, item.at) : null;
      return own || sameDong || (m !== null && m <= RENEWAL_M) ? [{ item, own, m }] : [];
    }).sort((a, b) => b.own - a.own || (a.m ?? Infinity) - (b.m ?? Infinity) || a.item.name.localeCompare(b.item.name, 'ko', { numeric: true }));
  }

  // 1km 미만은 50m, 그 이상은 0.1km 단위 (중심점 기준이라 더 잘게 적지 않는다)
  const fmtDistance = (m) => (m < 975 ? `약 ${Math.max(50, Math.round(m / 50) * 50)}m` : `약 ${(Math.round(m / 100) / 10).toFixed(1)}km`);

  const api = { STATION_M, radiusOf, distance, nearStations, nearDevelopments, RENEWAL_M, nearRenewals, fmtDistance };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Nearby = api;
})(typeof window !== 'undefined' ? window : globalThis);
