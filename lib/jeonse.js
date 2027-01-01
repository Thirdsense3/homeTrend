// 전세만 따로 계산: 전세대출 한도·필요한 내 돈·월 이자와 버팀목 자격 (로드맵 28번)
// 금액 단위는 만원. 집이 없는 사람이 서울·경기 아파트를 새로 전세로 계약하는 경우만 본다(갱신 계약은 한도 산식이 다르다).
// 은행 대출 한도는 주택도시보증공사(HUG) 전세안심보증의 공개 산식이다. 주택금융공사(HF)·서울보증(SGI)은 산식이 달라 계산하지 않는다
// Node(테스트)와 브라우저 양쪽에서 쓴다 → analyze.js처럼 IIFE로 감쌈
(function (root) {
  const Loan = typeof module !== 'undefined' && module.exports ? require('./loan') : root.Loan;
  const RULES = {
    asOf: '2027-01-01', // 아래 값을 원문으로 마지막 확인한 날
    // HUG 전세안심보증(수도권). 한도 = min(보증금 × ratio, cap, 연 이자가 인정소득의 interestShare가 되는 금액)
    bank: {
      name: '전세안심보증', url: 'https://www.khug.or.kr/hug/web/ig/dl/igdl000001.jsp',
      maxDeposit: 70000, ratio: 0.8, cap: 40000, interestShare: 0.4,
      // 신혼부부(연소득 6천만 이하)·청년가구(만 19~34세, 배우자 포함 연소득 5천만 이하) 우대
      special: { ratio: 0.9, cap: 45000, newlywed: 6000, youth: 5000 },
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

  // 지금 갚는 대출의 연 이자. 전세대출은 이사하며 갚는다고 보고 뺀다.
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

  // 지금 쓰는 전세대출은 이사하며 돌려받을 보증금에서 갚는다. net: '돌려받을 전세 보증금'에 이미 대출을 빼고 넣었는지
  // (모르면 빼지 않은 것으로 보아 가진 돈을 적게 잡는다). 갚을 돈 repay를 뺀 요약을 돌려준다
  function settle(s, net = null) {
    const p = s.profile;
    const debt = p.loans.filter((l) => l.kind === 'jeonse').reduce((a, l) => a + (l.balance || 0), 0);
    const ask = debt > 0 && p.deposit > 0;
    const repay = ask && net !== true ? Math.min(debt, s.funds) : 0;
    return { ...s, funds: s.funds == null ? null : s.funds - repay, repay, askNet: ask };
  }

  // HUG 우대(90%·4.5억) 대상인지. 확인된 값만으로 본다: 모르면 일반 기준
  function special(p, age) {
    const S = RULES.bank.special, inc = household(p);
    if (inc == null) return null;
    if (p.newlywed === true && inc <= S.newlywed) return '신혼부부';
    return isYoung(age) && inc <= S.youth ? '청년가구' : null;
  }

  // 은행 전세대출 한도. 보증금이 7억을 넘으면 이 보증을 쓸 수 없어 null
  function bankLimit(s, { deposit, rate, age = null }) {
    const B = RULES.bank, p = s.profile;
    const who = special(p, age);
    const { ratio, cap } = who ? B.special : B;
    const debt = debtInterest(p);
    const limits = { ratio: deposit * ratio, cap, interest: null };
    let room = null; // 새 전세대출 이자로 낼 수 있는 연 금액
    if (s.income != null) {
      room = Math.max(0, s.income * B.interestShare - debt.year);
      limits.interest = rate > 0 ? (room * 100) / rate : room > 0 ? Infinity : 0;
    }
    const base = { who, ratio, limits, room, debt };
    if (deposit > B.maxDeposit) return { ...base, loan: null, binding: null };
    const [binding, raw] = Object.entries(limits).filter(([, v]) => v != null).reduce((a, b) => (b[1] < a[1] ? b : a));
    return { ...base, loan: Math.floor(raw + 1e-6), binding };
  }

  // 대출 한도 limit·금리로 이 보증금을 낼 때. 대출은 모자란 만큼만 받는다(가진 돈을 모르면 한도까지)
  // left가 음수면 한도까지 받아도 모자란다. 만원 미만만 모자라도 음수가 되게 내린다
  function plan(funds, deposit, fee, limit, rate) {
    const own = deposit - limit + fee; // 대출을 한도까지 받아도 내 돈으로 내야 하는 금액
    const want = funds == null ? limit : up(Math.max(0, deposit + fee - funds));
    const loan = Math.min(limit, want);
    return { limit, own: up(own), loan, left: funds == null ? null : Math.floor(funds - own + 1e-6), interest: (loan * rate) / 100 / 12, maxInterest: (limit * rate) / 100 / 12 };
  }

  // 한 보증금에 대한 계산. s: Profile.summary 결과, opts: { deposit, rate(은행 전세대출 금리 %), age(AGES의 키, 모르면 null) }
  function evaluate(s, opts) {
    const deposit = Math.max(0, Number(opts.deposit) || 0);
    const broker = brokerageFee(deposit);
    const bank = bankLimit(s, { ...opts, deposit });
    return {
      deposit, broker, bank, funds: s.funds, incomeMissing: s.income == null,
      plan: bank.loan == null ? null : plan(s.funds, deposit, broker.fee, bank.loan, opts.rate),
      need: s.funds == null ? null : up(Math.max(0, deposit + broker.fee - s.funds)), // 가진 돈으로 모자란 금액
    };
  }

  // 가진 돈으로 들어갈 수 있는 가장 비싼 전세 (100만 원 단위). capped: 7억 기준에서 멈춤
  function maxDeposit(s, opts) {
    if (s.funds == null) return null;
    const ok = (k) => evaluate(s, { ...opts, deposit: k * 100 }).plan.own <= s.funds; // 필요한 내 돈은 보증금에 대해 줄지 않는다
    const top = RULES.bank.maxDeposit / 100;
    if (ok(top)) return { deposit: top * 100, capped: true };
    let lo = 0, hi = top;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ok(mid)) lo = mid; else hi = mid; }
    return { deposit: lo * 100, capped: false };
  }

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

  const api = { RULES, AGES, settle, brokerageFee, debtInterest, bankLimit, evaluate, maxDeposit, fundRate, funds };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Jeonse = api;
})(typeof window !== 'undefined' ? window : globalThis);
