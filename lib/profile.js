// 내 재무 프로필 (로드맵 22번): 입력값 정리와 요약 계산
// 값은 브라우저(localStorage)에만 둔다. 이 모듈은 저장·전송을 하지 않는다.
// Node(테스트)와 브라우저 양쪽에서 쓴다 → analyze.js처럼 IIFE로 감쌈
(function (root) {
  const VERSION = 1;
  const MAN_MAX = 10000000; // 만원 단위 상한 (1,000억)
  const LOANS_MAX = 10;
  const LOAN_KINDS = { mortgage: '주택담보대출', jeonse: '전세자금대출', credit: '신용대출', other: '기타' };
  // 스트레스 DSR 반영 비율이 유형마다 다르다 (lib/loan.js stressRatio: 유형과 만기로 정함)
  const RATE_TYPES = { variable: '변동', mixed: '혼합형 (5년 고정 뒤 변동)', periodic: '주기형 (5년마다 금리 조정)', fixed: '만기까지 고정' };
  const TERMS = [10, 15, 20, 30, 40, 50];

  // 숫자 입력 → 0 이상 정수(만원). 비었거나 잘못된 값은 null(입력 안 함)
  const man = (v) => {
    if (v === '' || v == null) return null;
    const n = typeof v === 'number' ? v : Number(String(v).replace(/[,\s]/g, ''));
    return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), MAN_MAX) : null;
  };
  const int = (v, lo, hi) => { const n = man(v); return n == null ? null : Math.min(Math.max(n, lo), hi); };
  const rate = (v) => { // 연 금리 % (0~30, 소수 둘째 자리)
    if (v === '' || v == null) return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 && n <= 30 ? Math.round(n * 100) / 100 : null;
  };
  const bool = (v) => v === true;
  const tri = (v) => (v === true || v === 'yes' ? true : v === false || v === 'no' ? false : null); // 예·아니오·입력 안 함
  const pick = (v, table) => (Object.hasOwn(table, v) ? v : null);

  function loan(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const l = { kind: pick(raw.kind, LOAN_KINDS) || 'other', balance: man(raw.balance), rate: rate(raw.rate), monthly: man(raw.monthly) };
    return l.balance == null && l.monthly == null && l.rate == null ? null : l;
  }

  // 저장된 값이나 입력 폼 값 → 알려진 필드만 남긴 프로필. 모르는 필드는 버린다
  function normalize(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    return {
      v: VERSION,
      cash: man(r.cash), // 바로 쓸 수 있는 현금(예금·주식 등)
      deposit: man(r.deposit), // 돌려받을 지금 전세 보증금
      depositNet: tri(r.depositNet), // 위 보증금이 지금 전세대출을 이미 뺀 금액인지 (모르면 빼지 않은 것으로 본다)
      income: man(r.income), // 본인 연소득(세전)
      spouseIncome: man(r.spouseIncome),
      // 그 전해·두 해 전 연소득 (선택). 소득이 크게 늘었을 때 은행이 인정하는 소득을 셀 때만 쓴다 (lib/loan.js incomeReview)
      incomePrev: man(r.incomePrev), incomePrev2: man(r.incomePrev2),
      spousePrev: man(r.spousePrev), spousePrev2: man(r.spousePrev2),
      joint: bool(r.joint), // 대출 심사에 배우자 소득 합산
      loans: (Array.isArray(r.loans) ? r.loans : []).map(loan).filter(Boolean).slice(0, LOANS_MAX),
      homes: int(r.homes, 0, 9), // 세대가 가진 주택 수
      firstTime: bool(r.firstTime), // 생애최초 (세대원 모두 주택을 가진 적 없음)
      under40: bool(r.under40), // 집을 살 때 40세 미만 (생애최초 취득세 감면 한도)
      live: r.live !== false, // 실거주 목적 (기본값 예)
      married: bool(r.married),
      newlywed: tri(r.newlywed), // 신혼가구: 혼인 7년 이내 또는 3개월 안 결혼 예정 (null: 입력 안 함)
      kids: int(r.kids, 0, 9),
      newborn: bool(r.newborn), // 최근 2년 안 출산
      assets: man(r.assets), // 부부합산 순자산 (디딤돌·신생아 특례 자산 요건)
      term: TERMS.includes(Number(r.term)) ? Number(r.term) : 30,
      rateType: pick(r.rateType, RATE_TYPES) || 'mixed',
      updated: typeof r.updated === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(r.updated) ? r.updated : null,
    };
  }

  const isEmpty = (p) => [p.cash, p.deposit, p.income, p.spouseIncome, p.incomePrev, p.incomePrev2, p.spousePrev, p.spousePrev2, p.homes, p.kids, p.assets, p.newlywed].every((v) => v == null) && !p.loans.length;

  // 입력값에서 바로 나오는 숫자와 확인할 점. 대출 한도·필요 현금은 23번에서 계산한다
  function summary(raw) {
    const p = normalize(raw);
    const sum = (xs) => xs.reduce((a, b) => a + (b || 0), 0);
    // 지금 쓰는 전세대출은 이사하며 돌려받을 보증금에서 갚는다. 보증금과 잔액을 모두 아는 전세대출만 그렇게 본다
    const leaving = (l) => p.deposit != null && l.kind === 'jeonse' && l.balance > 0;
    const owed = sum(p.loans.filter(leaving).map((l) => l.balance));
    const total = p.cash == null && p.deposit == null ? null : sum([p.cash, p.deposit]);
    const unpaid = p.depositNet === true ? 0 : Math.max(0, owed - (total || 0)); // 가진 돈을 모두 써도 못 갚는 금액
    const repay = p.depositNet === true ? 0 : owed - unpaid; // 가진 돈에서 뺄 금액
    const funds = total == null ? null : total - repay;
    const ending = (l) => leaving(l) && !unpaid; // 다 갚을 수 있을 때만 없어지는 대출로 본다
    const income = p.income == null && !(p.joint && p.spouseIncome != null) ? null : sum([p.income, p.joint ? p.spouseIncome : 0]);
    const debt = sum(p.loans.map((l) => l.balance));
    const debtYear = sum(p.loans.map((l) => l.monthly)) * 12;
    const keepYear = sum(p.loans.filter((l) => !ending(l)).map((l) => l.monthly)) * 12;
    const keepMissing = p.loans.some((l) => l.monthly == null && l.balance !== 0 && !ending(l));
    const notes = [];
    if (p.homes == null) notes.push({ level: 'need', text: '주택 수를 넣어 주세요. 대출 규칙이 주택 수에 따라 달라요.' });
    if (p.homes > 0 && p.firstTime) notes.push({ level: 'warn', text: '생애최초는 세대원 모두 주택을 가진 적이 없어야 해요. 주택 수와 생애최초 표시가 서로 맞지 않아요.' });
    if (p.homes > 0 || !p.live) notes.push({ level: 'scope', text: '집을 살 때의 계산은 집이 없는 사람이 직접 살 집을 살 때만 해요. 전세 계산은 집이 1채 있어도 할 수 있어요.' });
    if (income == null) notes.push({ level: 'need', text: '연소득을 넣어 주세요. 소득에 따라 빌릴 수 있는 돈(DSR)이 달라요.' });
    if (p.loans.some((l) => l.balance != null && l.monthly == null && !ending(l))) notes.push({ level: 'need', text: '월 상환액이 비어 있는 대출은 소득 대비 상환 비율에서 빠져요.' });
    if (p.deposit != null && p.loans.some((l) => l.kind === 'jeonse' && l.balance == null)) notes.push({ level: 'need', id: 'repay', text: '지금 전세대출의 잔액을 넣어 주세요. 비어 있으면 갚을 돈이 가진 돈에서 빠지지 않아요.' });
    if (p.depositNet !== true && owed > p.deposit) notes.push({ level: 'warn', id: 'repay', text: `지금 전세대출이 돌려받을 보증금보다 많아요. 보증금에서 대출을 이미 빼고 넣었다면 ‘내 상황 입력·고치기’에서 ‘대출을 빼고 넣었어요’를 골라 주세요.${unpaid ? ` 가진 돈으로 갚지 못하는 ${unpaid.toLocaleString('ko-KR')}만 원은 아래 계산에 들어 있지 않아요.` : ''}` });
    if (!p.joint && p.spouseIncome != null) notes.push({ level: 'info', text: '배우자 소득은 넣었지만 합산하지 않았어요. 합산하면 빌릴 수 있는 돈이 늘 수 있지만 배우자 대출도 함께 넣어야 해요.' });
    return {
      profile: p,
      empty: isEmpty(p),
      funds, // 쓸 수 있는 자금 합계 (만원). 이사하며 갚을 전세대출은 뺐다
      repay, // 그때 뺀 전세대출
      askNet: owed > 0, // 돌려받을 보증금에서 전세대출을 이미 뺐는지 물어야 하는지
      income, // 대출 심사에 쓸 연소득 (만원)
      debt, // 기존 대출 잔액 합계
      debtYear, // 기존 대출 연 상환액 (월 상환액 × 12)
      keepYear, // 그중 이사한 뒤에도 계속 갚는 돈. 새 대출의 DSR은 이것만 센다
      keepMissing, // 그중 월 상환액을 넣지 않아 빠진 대출이 있는지
      debtRatio: income ? debtYear / income : null, // 소득 대비 기존 상환 비율 (규제 DSR과 산정 방식이 다를 수 있음)
      supported: p.homes === 0 && p.live,
      notes,
    };
  }

  const api = { VERSION, LOAN_KINDS, RATE_TYPES, TERMS, LOANS_MAX, normalize, summary, isEmpty };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Profile = api;
})(typeof window !== 'undefined' ? window : globalThis);
