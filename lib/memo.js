// 임장 메모 (로드맵 27번): 단지별 자유 메모와 체크리스트의 형식·정리
// 값은 브라우저(localStorage)에 두고, 동기화를 켜면 lib/vault.js로 암호화해 보낸다. 이 모듈은 저장·전송을 하지 않는다
// Node(테스트)와 브라우저 양쪽에서 쓴다 → analyze.js처럼 IIFE로 감쌈
(function (root) {
  const VERSION = 1;
  // 다 채워도 암호문 상한(lib/vault.js MAX_CT 16KB)을 넘지 않는 길이. 한글은 글자당 3바이트이고 base64로 4/3배가 된다
  const NOTE_MAX = 1500, ITEMS_MAX = 16, LABEL_MAX = 20, TEXT_MAX = 80;
  const DEFAULT_ITEMS = ['동·층·향', '채광·전망', '학교까지 거리', '상가·편의시설', '역까지 걷는 시간', '소음', '주차', '관리 상태'];
  const RATINGS = { good: '좋음', ok: '보통', bad: '아쉬움' };

  // 줄바꿈만 남기고 제어 문자와 짝이 없는 서로게이트를 뺀다 (JSON에서 6바이트로 늘어나 크기 계산이 어긋난다)
  const clean = (s) => s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').replace(/\p{Surrogate}/gu, '');
  const text = (v, max) => (typeof v === 'string' ? clean(clean(v).slice(0, max)) : '');
  const line = (v, max) => text(typeof v === 'string' ? v.replace(/\s+/g, ' ').trimStart() : v, max).trimEnd();

  function check(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const c = { label: line(raw.label, LABEL_MAX), rating: Object.hasOwn(RATINGS, raw.rating) ? raw.rating : null, text: line(raw.text, TEXT_MAX) };
    if (!c.label && !c.rating && !c.text) return null;
    return { ...c, label: c.label || '항목' };
  }
  function normalize(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    return {
      v: VERSION,
      note: text(r.note, NOTE_MAX),
      checks: (Array.isArray(r.checks) ? r.checks : []).map(check).filter(Boolean).slice(0, ITEMS_MAX),
      updated: typeof r.updated === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(r.updated) ? r.updated : null,
    };
  }
  const filled = (c) => !!(c.rating || c.text);
  // 항목 이름만 있고 적은 내용이 없으면 빈 메모다
  const isEmpty = (m) => !m || (!m.note.trim() && !m.checks.some(filled));
  const same = (a, b) => JSON.stringify({ ...normalize(a), updated: null }) === JSON.stringify({ ...normalize(b), updated: null });
  // 항목 이름 목록 → 중복·빈 이름을 뺀 새 체크리스트
  const labels = (list) => [...new Set((Array.isArray(list) ? list : []).map((x) => line(x, LABEL_MAX)).filter(Boolean))].slice(0, ITEMS_MAX);
  const blank = (list) => normalize({ checks: labels(list).map((label) => ({ label })) });

  // 비교표의 줄: 여러 메모의 항목 이름을 처음 나온 순서로 합치고, 어느 단지에도 적은 내용이 없는 항목은 뺀다
  const rows = (memos) => [...new Set(memos.flatMap((m) => (m ? m.checks.filter(filled).map((c) => c.label) : [])))];

  const api = { VERSION, NOTE_MAX, ITEMS_MAX, LABEL_MAX, TEXT_MAX, DEFAULT_ITEMS, RATINGS, normalize, isEmpty, same, labels, blank, filled, rows };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Memo = api;
})(typeof window !== 'undefined' ? window : globalThis);
