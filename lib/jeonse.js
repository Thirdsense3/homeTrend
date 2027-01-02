// 전세만 따로 계산: 전세대출 한도·필요한 내 돈·월 이자, 모자란 돈을 마련하는 방법, 버팀목 자격 (로드맵 28번)
// 금액 단위는 만원. 서울·경기 아파트에 새로 전세로 들어가거나 지금 전세를 갱신하는 경우를 본다. 집이 없거나 1채인 사람까지.
// 은행 대출 한도는 주택도시보증공사(HUG) 전세안심보증(보증금 7억까지)과 서울보증보험(SGI) 보증 대출(KB국민은행 상품 안내) 두 가지로 본다.
// 주택금융공사(HF) 보증은 소득별 산식을 확인하지 못해 계산하지 않는다
// Node(테스트)와 브라우저 양쪽에서 쓴다 → analyze.js처럼 IIFE로 감쌈
(function (root) {
  const Loan = typeof module !== 'undefined' && module.exports ? require('./loan') : root.Loan;
  const RULES = {
    asOf: '2027-01-02', // 아래 값을 원문으로 마지막 확인한 날
    // HUG 전세안심보증(수도권). 한도 = min(보증금 × ratio, cap, 연 이자가 인정소득의 interestShare가 되는 금액)
    bank: {
      name: '주택도시보증공사 전세안심보증', url: 'https://www.khug.or.kr/hug/web/ig/dl/igdl000001.jsp',
      maxDeposit: 70000, ratio: 0.8, cap: 40000, interestShare: 0.4,
      // 신혼부부(연소득 6천만 이하)·청년가구(만 19~34세, 배우자 포함 연소득 5천만 이하) 우대
      special: { ratio: 0.9, cap: 45000, newlywed: 6000, youth: 5000 },
    },
    // 서울보증보험 보증 대출. 은행마다 기준이 달라 원문을 확인한 KB스타 전세자금대출(SGI)을 쓴다. 보증금 상한은 적혀 있지 않다.
    // 한도 = min(보증금 × ratio, cap, 금융비용부담율이 interestShare가 되는 금액). 소득은 신청인 것만(배우자 합산 불가).
    // 신용평점별 한도와 '선순위 설정액 + 대출 ≤ 시세 80%'는 여기서 알 수 없어 화면에 적는다
    sgi: {
      name: '서울보증보험 보증 대출', url: 'https://obank.kbstar.com/quics?page=C060283&QSL=F&%EB%B8%8C%EB%9E%9C%EB%93%9C%EC%83%81%ED%92%88%EC%BD%94%EB%93%9C=LN20001363',
      maxDeposit: Infinity, ratio: 0.8, cap: 50000, interestShare: 0.4,
      rateRef: { date: '2027-01-01', from: 5.21 }, // KB 공시 금리(신용 3등급, 2년). 은행 평균보다 높을 수 있다고 알릴 때만 쓴다
    },
    // 1주택자(부부 합산)가 수도권에서 받는 전세대출. 두 보증 모두 최대 2억 (9·7 대책, HUG 안내·KB 상품 안내).
    // 이자를 DSR에 넣는다 (10·15 대책). 신혼·청년 우대는 1주택자에게도 주는지 확인하지 못해 넣지 않는다
    oneHome: { cap: 20000, dsr: 0.4, creditYears: 5 }, // creditYears: 일시상환 신용대출 원금을 DSR에서 나누는 햇수
    // 갱신: 계약갱신요구권을 쓰면 보증금을 5%까지만 올릴 수 있다 (주택임대차보호법 제6조의3·제7조)
    renew: { maxUp: 0.05 },
    // 모자란 돈을 마련하는 방법
    rent: { add: 2, max: 10 }, // 보증금을 월세로 바꿀 때의 법정 상한: 기준금리 + 2%p와 10% 중 낮은 것 (주택임대차보호법 제7조의2, 시행령 제9조)
    credit: { rate: 6 }, // 신용대출 금리 어림값 %. 한도는 사람마다 연소득 이내 (6·27 대책)
    family: {
      gift: 5000, giftYears: 10, wedding: 10000, weddingYears: 2, // 상속세 및 증여세법 제53조·제53조의2 (성인이 부모·조부모에게 받을 때)
      loanRate: 4.6, loanGain: 1000, // 같은 법 제41조의4, 시행령 제31조의4, 법인세법 시행규칙 제43조제2항. 덜 낸 이자가 1년에 1천만 미만이면 증여로 보지 않는다
    },
    // 중개보수 상한 요율 (주택 임대차, 서울·경기 조례): [보증금 미만, 요율, 한도액]
    brokerage: [[5000, 0.005, 20], [10000, 0.004, 30], [60000, 0.003, null], [120000, 0.004, null], [150000, 0.005, null], [Infinity, 0.006, null]],
    // 주택도시기금 전세자금대출 (수도권, 신규 계약). 순자산 상한은 해마다 바뀐다
    // rates: [연소득 이하, [보증금 구간별 기본금리 %]], steps: 보증금 구간 상한. 우대금리는 넣지 않는다
    funds: {
      assets: 37400, // 2027년도 기준
      area: 85,
      youth: {
        name: '청년전용 버팀목', url: 'https://nhuf.molit.go.kr/FP/FP05/FP0502/FP05020301.jsp',
        income: 5000, incomeKids: 6000, incomeNewlywed: 7500, deposit: 30000, ratio: 0.8, cap: 15000,
        single: { cap: 12000, area: 60 }, // 만 25세 미만 단독세대주
        steps: [Infinity], rates: [[2000, [2.2]], [4000, [2.5]], [6000, [2.9]], [7500, [3.3]]],
      },
      newlywed: {
        name: '신혼부부전용 전세자금', url: 'https://nhuf.molit.go.kr/FP/FP05/FP0502/FP05020401.jsp',
        income: 7500, oneEarner: 5000, overAdd: 0.3, // 합산이 넘어도 신청인 한 사람이 5천만 이하면 가능, 금리 0.3%p 가산
        deposit: 40000, ratio: 0.8, cap: 25000,
        steps: [5000, 10000, 15000, Infinity],
        rates: [[2000, [1.9, 2.0, 2.1, 2.2]], [4000, [2.2, 2.3, 2.4, 2.5]], [6000, [2.6, 2.7, 2.8, 2.9]], [7500, [3.0, 3.1, 3.2, 3.3]]],
      },
      newborn: {
        name: '신생아 특례 버팀목', url: 'https://nhuf.molit.go.kr/FP/FP05/FP0502/FP05021401.jsp',
        income: 13000, incomeDual: 20000, eachDual: 13000, deposit: 50000, ratio: 0.8, cap: 24000,
        steps: [5000, 10000, 15000, Infinity],
        rates: [[2000, [1.3, 1.4, 1.5, 1.6]], [4000, [1.6, 1.7, 1.8, 1.9]], [6000, [1.9, 2.0, 2.1, 2.2]], [7500, [2.2, 2.3, 2.4, 2.5]], [10000, [2.55, 2.65, 2.75, 2.85]],
          [13000, [2.9, 3.0, 3.1, 3.2]], [15000, [3.25, 3.35, 3.45, 3.55]], [17000, [3.6, 3.7, 3.8, 3.9]], [20000, [4.0, 4.1, 4.2, 4.3]]],
      },
      general: {
        name: '버팀목전세자금', url: 'https://nhuf.molit.go.kr/FP/FP05/FP0502/FP05020101.jsp',
        income: 5000, incomeKids: 6000, incomeNewlywed: 7500,
        deposit: 30000, depositPlus: 40000, ratio: 0.7, ratioPlus: 0.8, cap: 12000, capPlus: 25000, // plus: 신혼·2자녀 이상
        steps: [5000, 10000, Infinity],
        rates: [[2000, [2.5, 2.6, 2.7]], [4000, [2.7, 2.8, 2.9]], [6000, [3.0, 3.1, 3.2]], [7500, [3.3, 3.4, 3.5]]],
      },
    },
    sources: {
      '주택도시보증공사 전세안심보증': 'https://www.khug.or.kr/hug/web/ig/dl/igdl000001.jsp',
      'KB스타 전세자금대출(서울보증보험)': 'https://obank.kbstar.com/quics?page=C060283&QSL=F&%EB%B8%8C%EB%9E%9C%EB%93%9C%EC%83%81%ED%92%88%EC%BD%94%EB%93%9C=LN20001363',
      '1주택자 전세대출 한도(9·7 대책)': 'https://m.dailian.co.kr/news/view/1545549/%EC%A3%BC%EB%8B%B4%EB%8C%80%EC%A0%84%EC%84%B8%EB%8C%80%EC%B6%9C-%EA%B7%9C%EC%A0%9C-%EB%82%B4%EC%9D%BC-%EB%AC%B4%EC%97%87-%EB%8B%AC%EB%9D%BC%EC%A7%80-2025',
      '1주택자 전세대출 이자 DSR(10·15 대책)': 'https://www.korea.kr/briefing/policyBriefingView.do?newsId=148950973',
      '비거주 1주택자 제한(2026년 8월 대책)': 'https://www.korea.kr/news/policyNewsView.do?newsId=148970396',
      '갱신 때 보증금 상한': 'https://www.law.go.kr/법령/주택임대차보호법/제7조',
      '월세 전환 상한': 'https://www.law.go.kr/법령/주택임대차보호법/제7조의2',
      '신용대출 한도(6·27 대책)': 'https://www.fsc.go.kr/edu/news/84845',
      '증여재산 공제': 'https://www.law.go.kr/법령/상속세및증여세법/제53조',
      '중개보수 요율': 'https://land.seoul.go.kr/land/broker/brokerageCommission.do',
    },
  };

  function brokerageFee(deposit) {
    const [, rate, max] = RULES.brokerage.find(([lim]) => deposit < lim);
    const fee = deposit * rate;
    return { rate, fee: max == null ? fee : Math.min(fee, max) };
  }

  // 나이 구분: 청년 우대는 만 19~34세, 그중 만 25세 미만 단독세대주는 청년전용 버팀목 한도·면적이 더 좁다
  const AGES = { u25: '만 19~24세', u35: '만 25~34세', no: '그 밖' };
  const isYoung = (age) => age === 'u25' || age === 'u35';
  // 만원 단위로 올린다. 소수 계산 오차로 1만 원이 늘지 않게 아주 작은 값은 버린다
  const up = (v) => Math.ceil(v - 1e-6) || 0; // -0은 0으로

  const isCouple = (p) => p.married || p.newlywed === true || p.spouseIncome > 0;
  // 부부 합산 연소득. 배우자(신생아 특례는 아이의 다른 부모도)가 있는데 소득이 비어 있으면 모른다(null)
  const household = (p, partner = isCouple(p)) => (p.income == null || (partner && p.spouseIncome == null) ? null : p.income + (p.spouseIncome || 0));

  // 지금 갚는 대출의 연 이자. 전세대출은 이사하며 갚는다고 보고 뺀다(갚을 돈은 Profile.summary가 가진 돈에서 뺀다).
  // 잔액이나 금리가 없으면 월 상환액을 모두 이자로 본다(한도를 더 적게 잡는 쪽). 둘 다 없으면 missing
  function debtInterest(p) {
    let year = 0, missing = false;
    for (const l of p.loans) {
      if (l.kind === 'jeonse') continue;
      if (l.balance != null && l.rate != null) year += (l.balance * l.rate) / 100;
      else if (l.monthly != null) year += l.monthly * 12;
      else missing = true;
    }
    return { year, missing };
  }

  // 전세대출 보증을 받을 수 있는지. rented: 가진 집이 2027-01-01부터 막힌 경우(수도권·규제지역 아파트 + 세를 줌 + 산 적 없음)인지
  // 'ok' | 'many'(2주택 이상) | 'rented'
  const access = (p, rented = null) => (p.homes >= 2 ? 'many' : p.homes === 1 && rented === true ? 'rented' : 'ok');

  // HUG 우대(90%·4.5억) 대상인지. 확인된 값만으로 본다: 모르면 일반 기준
  function special(p, age) {
    const S = RULES.bank.special, inc = household(p);
    if (inc == null) return null;
    if (p.newlywed === true && inc <= S.newlywed) return '신혼부부';
    return isYoung(age) && inc <= S.youth ? '청년가구' : null;
  }

  // 은행 전세대출 한도. id: 'bank'(HUG) | 'sgi'. 보증금이 상한을 넘으면 그 보증을 쓸 수 없어 loan이 null
  // extraInterest: 새로 받을 신용대출의 연 이자 (소득 기준에서 함께 뺀다), extraDsr: 그 대출을 DSR에서 세는 연 상환액
  function bankLimit(s, { deposit, rate, age = null, extraInterest = 0, extraDsr = extraInterest }, id = 'bank') {
    const B = RULES[id], p = s.profile, one = p.homes === 1;
    const who = id === 'bank' && !one ? special(p, age) : null;
    const { ratio } = who ? B.special : B;
    const cap = one ? RULES.oneHome.cap : (who ? B.special : B).cap;
    const income = id === 'bank' ? s.income : p.income;
    const debt = debtInterest(p);
    const limits = { ratio: deposit * ratio, cap, interest: null };
    let room = null; // 새 전세대출 이자로 낼 수 있는 연 금액
    if (income != null) {
      room = Math.max(0, income * B.interestShare - debt.year - extraInterest);
      limits.interest = rate > 0 ? (room * 100) / rate : room > 0 ? Infinity : 0;
    }
    // 1주택자는 전세대출 이자도 DSR에 든다. DSR은 신청하는 본인 소득(크게 늘었으면 은행이 인정하는 평균)으로 본다
    let dsrRoom = null;
    const dsrIncome = one ? Loan.dsrIncome({ ...p, joint: false })?.now ?? null : null;
    if (dsrIncome != null) {
      dsrRoom = Math.max(0, dsrIncome * RULES.oneHome.dsr - s.keepYear - extraDsr);
      limits.dsr = rate > 0 ? (dsrRoom * 100) / rate : dsrRoom > 0 ? Infinity : 0;
    }
    const base = { id, who, one, ratio, limits, room, dsrRoom, dsrIncome, dsrMissing: one && !!s.keepMissing, debt, incomeMissing: income == null || (one && dsrIncome == null) };
    if (deposit > B.maxDeposit) return { ...base, loan: null, binding: null };
    const [binding, raw] = Object.entries(limits).filter(([, v]) => v != null).reduce((a, b) => (b[1] < a[1] ? b : a));
    return { ...base, loan: Math.floor(raw + 1e-6), binding };
  }

  // 두 보증 중 쓸 것을 고른다. HUG로 충분하면 HUG(보증금 반환보증이 함께 있다), 모자라면 더 많이 빌릴 수 있는 쪽
  function pickBank(s, opts, fee) {
    const hug = bankLimit(s, opts), sgi = bankLimit(s, opts, 'sgi');
    const enough = hug.loan != null && s.funds != null && planOf(s, opts, fee, hug.loan).left >= 0;
    return hug.loan != null && (enough || hug.loan >= sgi.loan) ? [hug, sgi] : [sgi, hug];
  }

  // 대출 한도 limit·금리로 이 보증금을 낼 때. 대출은 모자란 만큼만 받는다(가진 돈을 모르면 한도까지)
  // left가 음수면 한도까지 받아도 모자란다. 만원 미만만 모자라도 음수가 되게 내린다
  function plan(funds, deposit, fee, limit, rate) {
    const own = deposit - limit + fee; // 대출을 한도까지 받아도 내 돈으로 내야 하는 금액
    const want = funds == null ? limit : up(Math.max(0, deposit + fee - funds));
    const loan = Math.min(limit, want);
    return { limit, own: up(own), loan, left: funds == null ? null : Math.floor(funds - own + 1e-6), interest: (loan * rate) / 100 / 12, maxInterest: (limit * rate) / 100 / 12 };
  }

  // 지금 집을 갱신할 때. 보증금을 돌려받지 않으므로 오른 만큼만 더 내고, 지금 대출(balance)은 그대로 이어 간다
  // 더 빌릴 수 있는 돈은 새 한도에서 지금 대출을 뺀 금액과 오른 보증금 중 작은 쪽 (금융위원회 전세대출 갈아타기 안내와 같은 기준)
  // 한도가 지금 대출보다 적어도 늘리지 않으면 이어 쓸 수 있는 것으로 본다(은행 심사는 화면에 적는다)
  function renewPlan(cash, { deposit, current, balance = 0, rate }, limit) {
    const raise = Math.max(0, deposit - current);
    const room = Math.min(raise, Math.max(0, limit - balance));
    const loan = Math.min(room, cash == null ? room : up(Math.max(0, raise - cash)));
    const month = (v) => (v * rate) / 100 / 12;
    return { limit, raise, room, balance, own: up(raise - room), loan: balance + loan, more: loan, left: cash == null ? null : Math.floor(cash - raise + room + 1e-6), interest: month(balance + loan), maxInterest: month(balance + room) };
  }
  const planOf = (s, opts, fee, limit) => (opts.current != null ? renewPlan(s.funds, opts, limit) : plan(s.funds, opts.deposit, fee, limit, opts.rate));
  const feeOf = (opts) => (opts.current != null ? { rate: 0, fee: 0 } : brokerageFee(opts.deposit)); // 집주인과 바로 갱신하면 중개 수수료가 없다

  // 갱신 계산에 쓸 요약. 가진 돈은 현금뿐이고(보증금은 그대로 맡겨 둔다), 지금 전세대출은 새 대출 이자에 함께 들어간다
  // balance가 null이면 지금 전세대출의 잔액을 모른다
  function renewal(s) {
    const mine = s.profile.loans.filter((l) => l.kind === 'jeonse');
    const rest = s.profile.loans.filter((l) => l.kind !== 'jeonse');
    return {
      s: { ...s, funds: s.profile.cash, repay: 0, keepYear: rest.reduce((a, l) => a + (l.monthly || 0) * 12, 0), keepMissing: rest.some((l) => l.monthly == null && l.balance !== 0) },
      balance: mine.some((l) => l.balance == null) ? null : mine.reduce((a, l) => a + l.balance, 0),
    };
  }

  // 한 보증금에 대한 계산. s: Profile.summary 결과, opts: { deposit, rate(은행 전세대출 금리 %), age(AGES의 키, 모르면 null) }
  // 갱신이면 s는 renewal(s).s이고 opts에 current(지금 보증금)·balance(지금 전세대출)를 더한다
  // bank: 고른 은행 대출, other: 나머지 하나
  function evaluate(s, opts) {
    const deposit = Math.max(0, Number(opts.deposit) || 0);
    const o = { ...opts, deposit };
    const broker = feeOf(o);
    const [bank, other] = pickBank(s, o, broker.fee);
    return { deposit, broker, bank, other, funds: s.funds, incomeMissing: bank.incomeMissing, plan: planOf(s, o, broker.fee, bank.loan) };
  }

  // ok(k)가 참인 가장 큰 k (0 ≤ k < hi). ok는 어느 값부터 계속 거짓이다
  function lastOk(hi, ok) {
    let lo = 0;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ok(mid)) lo = mid; else hi = mid; }
    return lo;
  }

  const stepOf = (opts) => (opts.current != null ? 1 : 100); // 갱신은 오르는 금액이 작아 만원 단위로 찾는다

  // 가진 돈으로 들어갈 수 있는 가장 비싼 전세 (100만 원 단위, 갱신은 만원 단위). 필요한 내 돈은 보증금이 오르면 줄지 않는다
  function maxDeposit(s, opts) {
    if (s.funds == null) return null;
    const from = opts.current || 0; // 갱신이면 지금 보증금에서 더 올릴 수 있는 만큼
    const step = stepOf(opts);
    const hi = Math.ceil((s.funds + RULES.sgi.cap) / step) + 1; // 대출을 최대로 받아도 이보다 비싸면 모자란다
    const at = (k) => evaluate(s, { ...opts, deposit: from + k * step });
    const k = lastOk(hi, (x) => at(x).plan.left >= 0);
    return { deposit: from + k * step, incomeMissing: at(k).incomeMissing }; // 그때 쓰는 대출의 소득 기준이 빠졌는지
  }

  // 보증금을 월세로 바꿀 때의 법정 상한 %. base: 한국은행 기준금리 %
  const rentRate = (base) => (base == null ? null : Math.min(RULES.rent.max, base + RULES.rent.add));

  // 모자란 만큼 보증금을 낮추고 월세를 낼 때 (100만 원 단위, 갱신은 만원 단위). 월세는 낮춘 보증금 × conv
  // 중개 수수료는 낮추기 전 금액으로 잡고, 7억이 넘는 집이면 보증금을 낮춰도 HUG 보증은 쓸 수 없다고 본다(월세를 보증금으로 환산해 심사)
  function halfRent(s, { conv, ...opts }) {
    const fee = feeOf(opts).fee;
    const from = opts.current != null ? Math.min(opts.current, opts.deposit) : 0; // 갱신이면 지금 보증금 아래로는 낮추지 않는다
    const step = stepOf(opts);
    const at = (k) => {
      const o = { ...opts, deposit: from + k * step };
      const bank = opts.deposit > RULES.bank.maxDeposit ? bankLimit(s, o, 'sgi') : pickBank(s, o, fee)[0];
      return { bank, plan: planOf(s, o, fee, bank.loan) };
    };
    const k = lastOk(Math.ceil((opts.deposit - from) / step), (x) => at(x).plan.left >= 0);
    if (!k && opts.current == null) return null;
    const r = at(k), deposit = from + k * step, cut = opts.deposit - deposit, rent = (cut * conv) / 100 / 12;
    return { deposit, cut, rent, bank: r.bank, loan: r.plan.loan, interest: r.plan.interest, monthly: rent + r.plan.interest };
  }

  // 신용대출을 함께 받을 때. 한도는 연소득에서 지금 신용대출 잔액을 뺀 금액
  // 신용대출 이자만큼 전세대출의 소득 기준이 줄 수 있어, 둘을 더한 돈이 가장 많아지는(또는 처음으로 충분해지는) 금액을 찾는다
  function withCredit(s, { creditRate = RULES.credit.rate, ...opts }) {
    const p = s.profile;
    if (p.income == null) return null;
    const mine = p.loans.filter((l) => l.kind === 'credit');
    if (mine.some((l) => l.balance == null)) return { credit: 0, unknown: true }; // 지금 잔액을 모르면 더 받을 수 있는 금액도 모른다
    const used = mine.reduce((a, l) => a + l.balance, 0);
    // 1주택자는 신용대출 원리금과 (갱신이면) 이어 쓰는 전세대출 이자를 더해도 DSR을 넘지 않는 만큼만
    const r1 = creditRate / 100, r2 = r1 + 1 / RULES.oneHome.creditYears;
    const own = Math.max(0, p.income - used);
    const { dsrRoom } = bankLimit(s, opts);
    const dsrMax = dsrRoom == null ? Infinity : Math.max(0, Math.floor((dsrRoom - ((opts.balance || 0) * opts.rate) / 100) / r2 + 1e-6));
    const room = Math.min(own, dsrMax), byDsr = dsrMax < own; // byDsr: 연소득보다 DSR이 먼저 막는지
    const at = (c) => {
      const extraInterest = (c * creditRate) / 100;
      const extraDsr = extraInterest + c / RULES.oneHome.creditYears;
      const r = evaluate({ ...s, funds: s.funds + c }, { ...opts, extraInterest, extraDsr });
      return { credit: c, loan: r.plan.loan, left: r.plan.left, extraInterest, extraDsr, monthly: r.plan.interest + extraInterest / 12 };
    };
    // 모자란 돈은 신용대출 금액에 따라 꺾은선으로 바뀐다. 꺾이는 곳(소득 기준이 걸리기 시작할 때와 한도가 0이 될 때)과 끝만 보면 된다
    // 1주택자는 DSR도 줄어든다. 그때는 DSR과 소득 기준이 엇갈리는 곳도 꺾인다
    const bends = ['bank', 'sgi'].map((id) => bankLimit(s, opts, id)).flatMap((b) => {
      // 갱신이면 한도가 지금 대출까지 줄었을 때부터 더 줄지 않는다
      const tops = [Math.min(b.limits.ratio, b.limits.cap), opts.balance || 0, (opts.balance || 0) + Math.max(0, opts.deposit - (opts.current ?? 0))].map((v) => (v * opts.rate) / 100);
      return [
        ...(b.room == null ? [] : [b.room, ...tops.map((v) => b.room - v)].map((x) => x / r1)),
        ...(b.dsrRoom == null ? [] : [b.dsrRoom, ...tops.map((v) => b.dsrRoom - v)].map((x) => x / r2)),
        ...(b.room == null || b.dsrRoom == null ? [] : [(b.dsrRoom - b.room) / (r2 - r1)]),
      ];
    }).map(Math.floor);
    const points = [...new Set([...bends, ...bends.map((x) => x + 1), room])].filter((c) => c > 0 && c <= room).sort((a, b) => a - b);
    let best = at(0);
    for (let prev = 0, i = 0; best.left < 0 && i < points.length; prev = points[i++]) {
      const x = at(points[i]);
      if (x.left >= 0) best = at(prev + 1 + lastOk(points[i] - prev, (k) => k === 0 || at(prev + k).left < 0)); // 처음으로 충분해지는 금액
      else if (x.left > best.left) best = x;
    }
    return { ...best, room, used, byDsr };
  }

  // 은행 대출을 최대한 받아도 모자랄 때 방법별 금액. 충분하면 null
  function ways(s, opts) {
    const r = evaluate(s, opts);
    if (r.plan.left == null || r.plan.left >= 0) return null;
    const conv = rentRate(opts.base);
    const credit = withCredit(s, opts);
    const rent = conv == null ? null : halfRent(s, { ...opts, conv });
    // 신용대출로도 모자라면 나머지를 월세로
    let both = null;
    if (conv != null && credit?.credit && credit.left < 0) {
      const h = halfRent({ ...s, funds: s.funds + credit.credit }, { ...opts, conv, extraInterest: credit.extraInterest, extraDsr: credit.extraDsr });
      if (h) both = { ...h, monthly: h.monthly + credit.extraInterest / 12 };
    }
    return { short: -r.plan.left, conv, rent, credit, both };
  }

  // 가족에게 이자 없이 빌려도 증여로 보지 않는 금액 (덜 낸 이자가 1천만 '미만'이어야 해서 만원 아래를 버린다)
  const familyLoan = () => Math.ceil((RULES.family.loanGain * 100) / RULES.family.loanRate) - 1;

  // 기금 대출 기본금리 %. 소득을 모르거나 소득이 표를 벗어나면 null
  function fundRate(id, income, deposit) {
    const F = RULES.funds[id];
    if (income == null) return null;
    const i = F.steps.findIndex((x) => deposit <= x);
    const row = F.rates.find(([max]) => income <= max);
    if (row) return row[1][i];
    return F.overAdd ? F.rates.at(-1)[1][i] + F.overAdd : null;
  }
  const rateRange = (id) => { const F = RULES.funds[id], all = F.rates.flatMap((x) => x[1]); return [Math.min(...all), Math.max(...all) + (F.overAdd || 0)]; };

  // 버팀목 자격과 조건이 맞을 때의 한도·이자. 무주택을 전제로 소득·자산·나이·보증금·면적·출산·기존 대출을 본다
  // size: 전용면적 구간 's'(60㎡ 이하)·'m'(85㎡ 이하)·'l'(85㎡ 초과)
  // 결과: [{ id, name, url, status: 'yes'|'no'|'need', limit, limitPlus, rate, range, plan, checks, note }]
  function funds(s, { deposit, size = 'm', age = null }) {
    const p = s.profile, R = RULES.funds, amt = Loan.amount;
    const couple = isCouple(p);
    const { judge, space, combos } = Loan.judging(p, couple, { young: age == null ? [true, false] : [isYoung(age)] });
    const sum = (c) => c.income + c.spouse;
    const plus = (c) => c.newlywed || c.kids >= 2;
    const fee = brokerageFee(deposit).fee;
    const common = [
      { label: '순자산', ok: p.assets == null ? null : p.assets <= R.assets, text: `부부합산 ${amt(R.assets)} 이하${p.assets == null ? '. 순자산 입력 필요' : ''}` },
      { label: '면적', ok: size !== 'l', text: `전용 ${R.area}㎡ 이하` },
      ...(p.loans.some((l) => l.kind === 'mortgage') ? [{ label: '다른 대출', ok: false, text: '주택담보대출을 쓰고 있으면 받을 수 없어요' }]
        : p.loans.some((l) => l.kind === 'jeonse') ? [{ label: '다른 대출', ok: null, text: '지금 전세대출을 갚아야 받을 수 있어요. 은행에서 확인 필요' }] : []),
    ];
    const incomeText = (F) => `부부합산 ${amt(F.income)} 이하 (2자녀 이상 ${amt(F.incomeKids)}, 신혼 ${amt(F.incomeNewlywed)})`;
    const incomeOk = (F) => (c) => sum(c) <= (c.newlywed ? F.incomeNewlywed : c.kids >= 2 ? F.incomeKids : F.income);
    const tiered = (F) => judge('소득', incomeOk(F), incomeText(F));
    const flat = (F) => ({ label: '보증금', ok: deposit <= F.deposit, text: `${amt(F.deposit)} 이하` });
    const most = ({ ratio, cap }) => Math.floor(Math.min(cap, deposit * ratio) + 1e-6);
    const done = (id, checks, { terms = R[id], partner = couple, ...extra } = {}) => {
      const limit = most(terms);
      const inc = household(p, partner);
      const rate = fundRate(id, inc, deposit);
      const all = [...checks, ...common];
      return {
        id, name: R[id].name, url: R[id].url, limit, rate, range: rateRange(id), checks: all, ...extra,
        plan: rate == null ? null : plan(s.funds, deposit, fee, limit, rate),
        status: all.some((c) => c.ok === false) ? 'no' : all.some((c) => c.ok == null) ? 'need' : 'yes',
      };
    };
    const Y = R.youth, W = R.newlywed, N = R.newborn, G = R.general;
    const parents = couple || p.newborn; // 혼인신고를 하지 않았어도 아이의 부모 두 사람 소득을 합산한다
    // 만 25세 미만이고 배우자·자녀가 없으면 단독세대주일 수 있다
    const single = age === 'u25' && !couple && !p.kids;
    // 일반 버팀목 한도는 신혼·2자녀 이상이 더 높다. 비어 있는 값은 자격이 되는 경우만 놓고 보고, 그래도 갈리면 적은 쪽으로 잡는다
    const depositOk = (c) => deposit <= (plus(c) ? G.depositPlus : G.deposit);
    const fits = combos(space(couple)).filter((c) => incomeOk(G)(c) && depositOk(c));
    const plusTerms = { ratio: G.ratioPlus, cap: G.capPlus };
    const allPlus = fits.length > 0 && fits.every(plus);
    // 합산 소득이 넘으면 5천만 이하인 사람이 신청해야 한다
    const spouseOnly = p.income > W.oneEarner && p.spouseIncome > 0 && p.spouseIncome <= W.oneEarner && p.income + p.spouseIncome > W.income;
    return [
      done('newborn', [
        { label: '출산', ok: p.newborn, text: '신청일 기준 2년 안 출산·입양 (임신 중은 제외)' },
        Loan.judging(p, parents).judge('소득', (c) => sum(c) <= N.income || (c.income > 0 && c.spouse > 0 && sum(c) <= N.incomeDual && Math.max(c.income, c.spouse) <= N.eachDual),
          `부부합산 ${amt(N.income)} 이하 (맞벌이 ${amt(N.incomeDual)}, 각자 ${amt(N.eachDual)} 이하)`),
        flat(N),
      ], { partner: parents }),
      done('newlywed', [
        judge('신혼가구', (c) => c.newlywed, '혼인 7년 이내 또는 3개월 안 결혼 예정'),
        judge('소득', (c) => sum(c) <= W.income || [c.income, c.spouse].some((x) => x > 0 && x <= W.oneEarner), `부부합산 ${amt(W.income)} 이하 또는 신청인 ${amt(W.oneEarner)} 이하`),
        flat(W),
      ], spouseOnly ? { note: `배우자가 신청할 때만 가능해요. 부부 소득을 더하면 ${amt(W.income)}을 넘어서, 소득이 ${amt(W.oneEarner)} 이하인 사람이 신청해야 해요.` } : {}),
      done('youth', [judge('나이', (c) => c.young, '만 19~34세 (병역을 마친 중소·중견기업 재직자 등은 만 39세까지)'), tiered(Y), flat(Y),
        ...(single ? [{ label: '단독세대주', ok: size === 's' ? true : null, text: `만 25세 미만 단독세대주는 ${Y.single.area}㎡ 이하 집에 ${amt(Y.single.cap)}까지만 돼요. 부모 등과 한 세대면 다를 수 있어요` }] : []),
      ], { terms: single ? { ...Y, cap: Y.single.cap } : Y }),
      done('general', [tiered(G), judge('보증금', depositOk, `${amt(G.deposit)} 이하 (신혼·2자녀 이상 ${amt(G.depositPlus)})`)],
        { terms: allPlus ? plusTerms : G, limitPlus: !allPlus && fits.some(plus) ? most(plusTerms) : null }),
    ];
  }

  const api = { RULES, AGES, access, renewal, brokerageFee, debtInterest, bankLimit, evaluate, maxDeposit, rentRate, halfRent, withCredit, ways, familyLoan, fundRate, funds };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Jeonse = api;
})(typeof window !== 'undefined' ? window : globalThis);
