// 대출 가능액·필요 현금·월 부담 계산 (로드맵 23번)
// 금액 단위는 모두 만원. 규칙 값은 RULES에 기준일·출처와 함께 두고, 바뀌면 정책 자료(data/policies.json)와 함께 고친다.
// 결과는 참고값이다. 실제 한도·금리는 금융기관 심사(KB 시세·감정가, 소득 인정 방식 등)로 정해진다.
// Node(테스트)와 브라우저 양쪽에서 쓴다 → analyze.js처럼 IIFE로 감쌈
(function (root) {
  const RULES = {
    asOf: '2026-12-01', // 아래 값을 원문으로 마지막 확인한 날
    // 규제지역(조정대상지역·투기과열지구): 서울 전역 + 경기 12곳 (10·15 대책) + 화성 동탄·용인 기흥·구리 (2026-07-01)
    regulated: {
      seoul: true,
      codes: ['41290', '41210', '41135', '41131', '41133', '41117', '41111', '41115', '41173', '41465', '41430', '41450', '41597', '41463', '41310'],
      policies: ['2025-10-market-stabilization', '2026-07-dongtan-giheung-guri'],
    },
    // 아파트 토지거래허가구역: 지정마다 기한이 다르다. pending은 기한 연장·해제를 아직 확인하지 못한 지정
    // 서울 전역·경기 12곳: 10·15 지정(~2026-12-31)을 2026-12-18 발표로 2027-01-01~2027-06-30 연장·재지정 (#45)
    landPermit: {
      residenceYears: 2,
      zones: [
        { seoul: true, codes: ['41290', '41210', '41135', '41131', '41133', '41117', '41111', '41115', '41173', '41465', '41430', '41450'], until: '2027-06-30', policy: '2026-12-land-permit-extension' },
        { codes: ['41597', '41463', '41310'], from: '2026-07-05', until: '2027-12-31', policy: '2026-07-dongtan-giheung-guri' },
      ],
    },
    // 주택 구입 목적 주담대 LTV (무주택자). 생애최초는 수도권·규제지역 70% + 6개월 안 전입 (6·27 대책)
    ltv: { regulated: 0.4, capital: 0.7, firstTime: 0.7, policies: ['2025-10-market-stabilization', '2025-06-mortgage-cap'] },
    moveInMonths: 6, // 수도권·규제지역 주택 구입 주담대는 생애최초 여부와 관계없이 6개월 안 전입 (6·27 대책)
    // 수도권·규제지역 주담대 최대 한도: [시가 상한, 대출 한도] (6·27 6억, 10·15 구간 차등)
    caps: [[150000, 60000], [250000, 40000], [Infinity, 20000]],
    maxTermYears: 30, // 수도권·규제지역 주담대 만기 (6·27)
    // DSR: 은행권 40%. 스트레스 금리: 수도권·규제지역 주담대 3.0%p (10·15)
    dsr: 0.4,
    stress: 3.0,
    // DSR 소득 산정 (은행업감독업무시행세칙 별표18 9.다.(1) 개정안, 금융감독원 2026-12-11 사전예고. 의견 접수 12-31까지라 아직 확정 전).
    // 최근 1년 소득이 전년보다 avg2% 초과로 늘면 2년 평균, avg3% 초과면 2년 평균과 3년 평균 중 작은 값. 줄었으면 최근 1년.
    // 시행 전날까지 대출 신청 접수나 매매계약(계약금 납부)을 마쳤으면 종전 기준. confirmed는 확정 공고를 원문으로 확인한 날
    incomeReview: { from: '2027-01-25', avg2: 20, avg3: 30, confirmed: null, policy: '2026-12-dsr-income' },
    // 스트레스 금리 반영 비율 (3단계 시행방안 표3, 보도자료 hwpx 원문으로 확인). 혼합형·주기형은 고정 기간(금리변동주기) ÷ 만기 비중 구간마다 다르다.
    // [비중 상한(미만), 반영 비율]. 고정 기간·주기는 프로필의 5년으로 본다. 30년 만기면 16.7% → 혼합형 80%, 주기형 40%
    // 원문의 '고정 기간 5년 미만은 100%' 칸은 고정 기간이 5년이라 해당하지 않는다. 비중 70% 이상은 둘 다 미적용(0)
    fixedYears: 5,
    stressRatio: {
      variable: 1,
      mixed: [[0.3, 0.8], [0.5, 0.6], [0.7, 0.4], [Infinity, 0]],
      periodic: [[0.3, 0.4], [0.5, 0.3], [0.7, 0.2], [Infinity, 0]],
      fixed: 0,
    },
    // 생애최초 취득세 감면: 취득가액 12억 이하, 200만 원 한도, 2028-12-31 취득분까지 (지방세특례제한법 제36조의3)
    // 40세 미만이 2027-01-01부터 취득하면 300만 원 (같은 조 제1항제1호바목, 법률 제22178호. 2027-01-02 원문 확인). 공동 취득은 합쳐서 300만 원
    firstTimeRelief: { maxPrice: 120000, cap: 200, capUnder40: 300, until: '2028-12-31' },
    // 중개보수 상한 요율 (주택 매매, 서울·경기 조례): [가격 상한, 요율, 한도액]
    brokerage: [[5000, 0.006, 25], [20000, 0.005, 80], [90000, 0.004, null], [120000, 0.005, null], [150000, 0.006, null], [Infinity, 0.007, null]],
    // 정책대출 자격 (무주택 실거주 구입 기준). 운영기관 상품 안내 원문으로 확인한 값. 한도·금리는 계산하지 않는다
    policyLoans: {
      asOf: '2026-12-30',
      // 디딤돌·신생아 특례 순자산 상한. 가계금융복지조사에 연동해 해마다 바뀌고, 신규 접수일로 가른다 (주택도시기금 공지 2026-12-15)
      assets: [{ from: '2026-01-01', max: 51100 }, { from: '2027-01-01', max: 53900 }],
      didimdol: {
        name: '내집마련 디딤돌', url: 'https://nhuf.molit.go.kr/FP/FP05/FP0503/FP05030101.jsp',
        income: 6000, incomePlus: 7000, incomeNewlywed: 8500, // 일반 / 생애최초·2자녀 이상 / 신혼가구
        oneEarner: 6000, // 신혼가구는 합산이 넘어도 신청인 한 사람 소득이 이 이하면 가능
        price: 50000, pricePlus: 60000, // 평가액: 일반 / 신혼·2자녀 이상
        single: { price: 30000, area: 60 }, // 만 30세 이상 미혼 단독세대주
        cap: 20000, capFirst: 24000, capPlus: 32000, capSingle: 15000, capSingleFirst: 20000,
      },
      newborn: {
        name: '신생아 특례 디딤돌', url: 'https://nhuf.molit.go.kr/FP/FP05/FP0503/FP05030801.jsp',
        income: 13000, incomeDual: 20000, eachDual: 13000, // 맞벌이는 합산 2억, 각자 1.3억 이하
        price: 90000, cap: 40000,
      },
      bogeumjari: {
        name: '보금자리론', url: 'https://bank.hf.go.kr/',
        income: 7000, incomeNewlywed: 8500, incomeKid: 9000, incomeKids: 10000, oneEarner: 7000,
        price: 60000, cap: 36000, capKids: 40000, capFirst: 42000,
        // 소득 산정 방법 (상품 안내 붙임 '소득산정 및 재직·사업영위 확인', 2027-01-25 신청완료분부터). 증가율은 전년도 소득 대비
        incomeReview: { from: '2027-01-25', avg2: 20, avg3: 30 },
      },
    },
    otherCostRate: 0.002, // 등기·법무·채권 할인·인지세 어림값 (직접 바꿀 수 있음)
    sources: {
      '10·15 대책': 'https://www.korea.kr/news/policyNewsView.do?newsId=148950973',
      '6·27 대책': 'https://www.fsc.go.kr/edu/news/84845',
      '3단계 스트레스 DSR': 'https://www.fsc.go.kr/no010101/84617',
      'DSR 소득 산정 개정 예고': 'https://www.fss.or.kr/fss/job/lrgRegItnPrvntc/view.do?lrgSlno=4585&menuNo=200489',
      '생애최초 취득세 감면': 'https://www.law.go.kr/법령/지방세특례제한법',
      '중개보수 요율': 'https://land.seoul.go.kr/land/broker/brokerageCommission.do',
    },
  };

  const isRegulated = (code) => String(code).startsWith('11') || RULES.regulated.codes.includes(String(code));
  // 이 지역·날짜에 걸린 토지거래허가 지정 (없으면 null)
  const landPermitZone = (code, date = new Date().toISOString().slice(0, 10)) => {
    const c = String(code);
    return RULES.landPermit.zones.find((z) => ((z.seoul && c.startsWith('11')) || z.codes.includes(c)) && (!z.from || date >= z.from) && date <= z.until) || null;
  };
  const isLandPermit = (code, date) => !!landPermitZone(code, date);

  // 원리금균등 월 납입액 (원금 P 만원, 연 금리 %, 기간 년)
  function monthlyPayment(P, ratePct, years) {
    const n = years * 12, r = ratePct / 100 / 12;
    if (!(P > 0)) return 0;
    return r ? (P * r) / (1 - (1 + r) ** -n) : P / n;
  }
  // 월 납입액이 pmt일 때 빌릴 수 있는 원금 (monthlyPayment의 역)
  function principalFor(pmt, ratePct, years) {
    const n = years * 12, r = ratePct / 100 / 12;
    if (!(pmt > 0)) return 0;
    return r ? (pmt * (1 - (1 + r) ** -n)) / r : pmt * n;
  }

  // 상환 방식별 월 납입. level: 원리금균등(매달 같음), principal: 원금균등(원금이 같고 이자가 줄어 첫 달이 가장 많다)
  function repayment(P, ratePct, years, method = 'level') {
    const n = years * 12, r = ratePct / 100 / 12;
    if (!(P > 0)) return { first: 0, last: 0, interest: 0, principal: 0, firstYear: 0, totalInterest: 0 };
    const interest = P * r;
    if (method === 'principal') {
      const k = P / n;
      return { first: k + interest, last: k * (1 + r), interest, principal: k, firstYear: 12 * k + r * (12 * P - 66 * k), totalInterest: (interest * (n + 1)) / 2 };
    }
    const pay = monthlyPayment(P, ratePct, years);
    return { first: pay, last: pay, interest, principal: pay - interest, firstYear: pay * 12, totalInterest: pay * n - P };
  }

  // 취득세 (무주택자 1주택 유상취득). 6억~9억 구간은 (가격(억) × 2/3 − 3)%를 소수 둘째 자리에서 반올림
  function acquisitionTax(price, { over85 = false, firstTime = false, under40 = false } = {}) {
    const eok = price / 10000;
    const rate = eok <= 6 ? 1 : eok > 9 ? 3 : Math.round(((eok * 2) / 3 - 3) * 100) / 100;
    const tax = (price * rate) / 100;
    const edu = tax * 0.1; // 지방교육세: 취득세의 10% (1~3% 세율 구간)
    const rural = over85 ? price * 0.002 : 0; // 농어촌특별세: 전용 85㎡ 초과만
    const fr = RULES.firstTimeRelief;
    const relief = firstTime && price <= fr.maxPrice ? Math.min(under40 ? fr.capUnder40 : fr.cap, tax) : 0;
    return { rate, tax, edu, rural, relief, total: tax - relief + edu + rural };
  }

  function brokerageFee(price) {
    const [, rate, max] = RULES.brokerage.find(([lim]) => price < lim);
    const fee = price * rate;
    return { rate, fee: max == null ? fee : Math.min(fee, max) };
  }

  const capFor = (price) => RULES.caps.find(([lim]) => price <= lim)[1];

  // 금리 유형·만기에 따른 스트레스 금리 반영 비율
  function stressRatio(rateType, term) {
    const r = RULES.stressRatio[rateType] ?? 1;
    if (!Array.isArray(r)) return r;
    const share = RULES.fixedYears / term;
    return r.find(([lim]) => share < lim)[1];
  }

  // 한 사람의 최근 1년(y0)·그 전해(y1)·두 해 전(y2) 소득 → 새 기준으로 인정하는 소득 (만원)
  // years: 평균에 쓴 햇수, need: 두 해 전 소득이 있어야 정해짐(그때까지는 2년 평균 = 최댓값), gap: 소득이 없던 해가 있어 은행 확인이 필요
  function recognizedIncome(y0, y1, y2) {
    const R = RULES.incomeReview;
    const over = (pct) => y0 * 100 > y1 * (100 + pct); // '초과'라 딱 20%·30%는 넘지 않은 것으로 본다
    if (y0 == null || y1 == null || !over(R.avg2)) return { income: y0, years: 1, need: false, gap: false };
    // 소득이 없던 해(휴직·취업 전)는 보금자리론 방식을 따르게 되어 있어 평균에 넣지 않는다
    if (y1 === 0) return { income: y0, years: 1, need: false, gap: true };
    const two = (y0 + y1) / 2;
    if (!over(R.avg3)) return { income: two, years: 2, need: false, gap: false };
    if (!y2) return { income: two, years: 2, need: y2 == null, gap: y2 === 0 };
    const three = (y0 + y1 + y2) / 3;
    return three < two ? { income: three, years: 3, need: false, gap: false } : { income: two, years: 2, need: false, gap: false };
  }
  // DSR에 쓰는 소득. 부부 합산이면 각자 따로 산정해 더한다. date(신청일)가 시행일 전이면 넣은 연소득을 그대로 쓴다
  // people: 사람별 산정 결과, noPrev: 전년 소득을 넣지 않은 사람이 있는지
  // now: 이 날짜에 쓰는 소득, next: 새 기준 소득, changed: 새 기준에서 소득이 줄어드는지
  function dsrIncome(p, date = kstToday()) {
    const people = [[p.income, p.incomePrev, p.incomePrev2], ...(p.joint ? [[p.spouseIncome, p.spousePrev, p.spousePrev2]] : [])]
      .map((ys, i) => ({ who: i ? '배우자' : '본인', typed: ys[0], noPrev: ys[0] > 0 && ys[1] == null, ...recognizedIncome(...ys) })).filter((x) => x.typed != null);
    if (!people.length) return null;
    const sum = (k) => people.reduce((a, x) => a + x[k], 0);
    const typed = sum('typed'), next = sum('income');
    const active = date >= RULES.incomeReview.from;
    return { typed, next, now: active ? next : typed, active, changed: next < typed, people, noPrev: people.some((x) => x.noPrev), need: people.some((x) => x.need), gap: people.some((x) => x.gap) };
  }

  // 한 가격에 대한 계산. p: Profile.normalize 결과, s: Profile.summary 결과
  // opts: { price, code, rate(실제 금리 %), over85, other(기타 비용, 없으면 어림값), repay('level'|'principal'), date(신청일, 기본 오늘) }
  // DSR 한도는 상환 방식과 관계없이 원리금균등으로 역산한다
  function evaluate(s, opts) {
    const p = s.profile;
    const price = Math.max(0, Number(opts.price) || 0);
    const regulated = isRegulated(opts.code);
    const term = Math.min(p.term || 30, RULES.maxTermYears);
    const ltvRate = p.firstTime ? RULES.ltv.firstTime : regulated ? RULES.ltv.regulated : RULES.ltv.capital;
    const stressAdd = RULES.stress * stressRatio(p.rateType, term);
    const rate = Number(opts.rate);
    const limits = { ltv: price * ltvRate, cap: capFor(price), dsr: null };
    let dsrRoom = null;
    const dsrInc = dsrIncome(p, opts.date);
    const roomFor = (income) => Math.max(0, income * RULES.dsr - s.keepYear);
    const dsrFor = (income) => principalFor(roomFor(income) / 12, rate + stressAdd, term);
    if (dsrInc) { // 소득 0원도 입력값이다 → DSR 한도 0
      dsrRoom = roomFor(dsrInc.now);
      limits.dsr = dsrFor(dsrInc.now);
    }
    const cands = Object.entries(limits).filter(([, v]) => v != null);
    const [binding, raw] = cands.reduce((a, b) => (b[1] < a[1] ? b : a));
    const loan = Math.floor(Math.min(raw, price));
    // 새 소득 산정 기준으로 신청하면 빌릴 수 있는 돈 (시행 전 안내용)
    const nextLoan = dsrInc?.changed ? Math.floor(Math.min(limits.ltv, limits.cap, dsrFor(dsrInc.next), price)) : null;
    const tax = acquisitionTax(price, { over85: opts.over85, firstTime: p.firstTime, under40: p.under40 });
    const broker = brokerageFee(price);
    const other = opts.other != null && opts.other !== '' ? Math.max(0, Number(opts.other) || 0) : Math.round(price * RULES.otherCostRate);
    const costs = tax.total + broker.fee + other;
    const need = price - loan + costs;
    const m = repayment(loan, rate, term, opts.repay);
    return {
      price, regulated, landPermit: landPermitZone(opts.code), term, ltvRate, stressAdd, dsrRoom, dsrIncome: dsrInc, nextLoan,
      limits, binding, loan, tax, broker, other, costs, need,
      funds: s.funds, left: s.funds == null ? null : s.funds - need,
      pay: m.first, payLast: m.last, interest: m.interest, principal: m.principal, totalInterest: m.totalInterest,
      payRatio: s.income ? (m.firstYear + s.keepYear) / s.income : null, // 첫 1년 납입액 기준
      incomeMissing: s.income == null,
    };
  }

  // 내 자금으로 살 수 있는 최대 가격 (100만 원 단위). 필요 현금은 가격에 대해 줄지 않으므로 이분 탐색
  function maxPrice(s, opts) {
    if (s.funds == null) return null;
    // 대출은 가장 큰 상한을 넘지 못하므로 자금 + 그 상한이면 언제나 모자란다
    const hi = Math.ceil((s.funds + Math.max(...RULES.caps.map(([, cap]) => cap))) / 100) * 100;
    const ok = (price) => evaluate(s, { ...opts, price }).need <= s.funds;
    if (!ok(100)) return 0;
    let lo = 100, top = hi;
    if (ok(top)) return top;
    while (top - lo > 100) {
      const mid = Math.round((lo + top) / 200) * 100;
      if (mid === lo || mid === top) break;
      if (ok(mid)) lo = mid; else top = mid;
    }
    return lo;
  }

  // 단지 찾기(로드맵 24번)의 최대 매수 가능가: 1천만 원 단위로 필요 현금이 내 자금 이하인 가장 높은 가격
  const BUDGET_STEP = 1000;
  function maxBudget(s, opts) {
    const top = maxPrice(s, opts);
    return top == null ? null : Math.floor(top / BUDGET_STEP) * BUDGET_STEP;
  }

  // 전세로 살 때: 보증금에서 내 자금을 뺀 만큼 전세대출을 받는다고 본 월 이자와 묶이는 내 돈. 전세대출 한도는 보지 않는다
  function jeonseCost(funds, deposit, ratePct) {
    const own = Math.min(Math.max(0, funds || 0), deposit);
    const loan = deposit - own;
    return { deposit, own, loan, interest: (loan * ratePct) / 100 / 12 };
  }

  // 한국 시간 기준 오늘. 정책대출 기준은 접수일로 갈려 자정 전후에 하루가 어긋나면 안 된다
  const kstToday = () => new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const dayText = (d) => { const [y, m, day] = d.split('-').map(Number); return `${y}년 ${m}월 ${day}일`; };
  const amt = (v) => (v >= 10000 ? `${Math.round(v / 100) / 100}억` : `${v.toLocaleString('ko-KR')}만`);
  const UNKNOWN = { income: '본인 연소득', spouse: '배우자 연소득', newlywed: '신혼가구 여부', kids: '자녀 수', young: '나이' };

  // 비어 있는 값은 가능한 경우를 모두 넣어 보고, 어느 경우든 결과가 같으면 판정하고 갈리면 그 입력을 요청한다 (전세 계산 lib/jeonse.js도 쓴다)
  // extra: 프로필에 없는 값의 가능한 경우 (예: { young: [true, false] })
  function judging(p, couple, extra = {}) {
    // 1은 '적지만 있는 소득'. 0과 달리 맞벌이·신청인 한 사람 소득 예외가 적용된다
    const any = [0, 1, Infinity];
    const space = (withPartner) => ({
      income: p.income == null ? any : [p.income],
      spouse: !withPartner ? [0] : p.spouseIncome == null ? any : [p.spouseIncome],
      newlywed: p.newlywed == null && p.married ? [true, false] : [p.newlywed === true],
      kids: p.kids == null ? [0, 1, 2] : [p.kids],
      ...extra,
    });
    const combos = (sp) => Object.entries(sp).reduce((acc, [k, vs]) => acc.flatMap((c) => vs.map((v) => ({ ...c, [k]: v }))), [{}]);
    const judge = (label, fn, text, withPartner = couple) => {
      const sp = space(withPartner);
      const all = combos(sp);
      const res = all.map(fn);
      if (res.every((x) => x === res[0])) return { label, ok: res[0], text };
      // 다른 값은 그대로 두고 이 값만 바꿨을 때 결과가 달라지는 항목만 묻는다
      const ask = Object.keys(sp).filter((k) => sp[k].length > 1 && all.some((c, i) => sp[k].some((v) => fn({ ...c, [k]: v }) !== res[i])));
      return { label, ok: null, text: `${text}. ${ask.map((k) => UNKNOWN[k]).join('·')} 입력 필요` };
    };
    return { space, combos, judge };
  }

  // 정책대출 자격. 무주택 실거주 구입(summary.supported)을 전제로 소득·자산·집값·면적·출산만 본다.
  // 결과: [{ id, name, url, status: 'yes'|'no'|'need', cap, note?, checks: [{ label, ok: true|false|null, text }] }]
  // date는 신청(접수)일. 순자산 상한이 이 날짜로 정해진다
  function policyLoans(p, { price, over85 = false, date = kstToday() }) {
    const R = RULES.policyLoans;
    const assetRule = R.assets.filter((x) => x.from <= date).pop() || R.assets[0];
    const nextAssets = R.assets.find((x) => x.from > date);
    const couple = p.married || p.newlywed === true || p.spouseIncome > 0;
    const { space, combos, judge } = judging(p, couple);
    const oneEarner = (c, lim) => c.newlywed && [c.income, c.spouse].some((x) => x > 0 && x <= lim);
    const sum = (c) => c.income + c.spouse;
    const assets = { label: '순자산', ok: p.assets == null ? null : p.assets <= assetRule.max, text: `부부합산 ${amt(assetRule.max)} 이하${nextAssets ? ` (${dayText(nextAssets.from)} 접수분부터 ${amt(nextAssets.max)})` : ''}${p.assets == null ? '. 순자산 입력 필요' : ''}` };
    const area = { label: '면적', ok: !over85, text: '전용 85㎡ 이하' };
    const range = (fn) => { const v = combos(space(couple)).map(fn); const lo = Math.min(...v), hi = Math.max(...v); return lo === hi ? amt(lo) : `${amt(lo)}~${amt(hi)}`; };
    const done = (id, cap, checks) => ({
      id, name: R[id].name, url: R[id].url, cap, checks,
      status: checks.some((c) => c.ok === false) ? 'no' : checks.some((c) => c.ok == null) ? 'need' : 'yes',
    });

    const D = R.didimdol, N = R.newborn, B = R.bogeumjari;
    const plus = (c) => c.newlywed || c.kids >= 2;
    const maybeSingle = !couple && !p.kids; // 배우자·자녀가 없으면 단독세대주일 수 있다 (부모 부양 6개월 이상이면 아님)
    const didimdol = done('didimdol', maybeSingle ? `${amt(p.firstTime ? D.capSingleFirst : D.capSingle)} (단독세대주가 아니면 ${range((c) => (plus(c) ? D.capPlus : p.firstTime ? D.capFirst : D.cap))})` : range((c) => (plus(c) ? D.capPlus : p.firstTime ? D.capFirst : D.cap)), [
      judge('소득', (c) => sum(c) <= (c.newlywed ? D.incomeNewlywed : p.firstTime || c.kids >= 2 ? D.incomePlus : D.income) || oneEarner(c, D.oneEarner),
        `부부합산 ${amt(D.income)} 이하 (생애최초·2자녀 이상 ${amt(D.incomePlus)}, 신혼 ${amt(D.incomeNewlywed)} 또는 신청인 ${amt(D.oneEarner)})`),
      assets,
      judge('집값', (c) => price <= (plus(c) ? D.pricePlus : D.price), `평가액 ${amt(D.price)} 이하 (신혼·2자녀 이상 ${amt(D.pricePlus)})`),
      area,
      ...(maybeSingle ? [{ label: '미혼 단독세대주', ok: price <= D.single.price ? true : null, text: `만 30세 이상 미혼 단독세대주는 ${amt(D.single.price)}·${D.single.area}㎡ 이하만 돼요. 부모 등을 6개월 이상 부양하며 함께 살면 예외예요. 직접 확인 필요` }] : []),
    ]);
    const newborn = done('newborn', amt(N.cap), [
      { label: '출산', ok: p.newborn, text: '신청일 기준 2년 안 출산·입양 (임신 중은 제외)' },
      // 혼인신고를 하지 않았어도 아이의 부모 두 사람 소득을 합산한다
      judge('소득', (c) => sum(c) <= N.income || (c.income > 0 && c.spouse > 0 && sum(c) <= N.incomeDual && Math.max(c.income, c.spouse) <= N.eachDual),
        `부부합산 ${amt(N.income)} 이하 (맞벌이 ${amt(N.incomeDual)}, 각자 ${amt(N.eachDual)} 이하)`, couple || p.newborn),
      assets,
      { label: '집값', ok: price <= N.price, text: `평가액 ${amt(N.price)} 이하` },
      area,
    ]);
    const bogeumjari = done('bogeumjari', p.firstTime ? amt(B.capFirst) : p.kids >= 3 ? amt(B.capKids) : p.kids === 0 || p.kids === 1 ? amt(B.cap) : `${amt(B.cap)} (다자녀 가구 ${amt(B.capKids)})`, [
      judge('소득', (c) => sum(c) <= Math.max(B.income, c.newlywed ? B.incomeNewlywed : 0, c.kids >= 2 ? B.incomeKids : c.kids === 1 ? B.incomeKid : 0) || oneEarner(c, B.oneEarner),
        `부부합산 ${amt(B.income)} 이하 (신혼 ${amt(B.incomeNewlywed)} 또는 신청인 ${amt(B.oneEarner)}, 미성년 1자녀 ${amt(B.incomeKid)}, 다자녀 ${amt(B.incomeKids)})`),
      { label: '집값', ok: price <= B.price, text: `시세·감정가·매매가 모두 ${amt(B.price)} 이하` },
    ]);
    const I = B.incomeReview;
    bogeumjari.note = `${dayText(I.from)} 신청완료분부터 소득이 전년보다 얼마나 늘었는지에 따라 인정 소득이 달라요. ${I.avg2}% 이하로 늘었거나 줄었으면 최근 1년 소득, ${I.avg2}% 초과 ${I.avg3}% 이하는 최근 2년 평균, ${I.avg3}% 초과는 최근 3년 평균과 2년 평균 중 낮은 금액이에요. 부부라면 각자의 소득을 소득원별로 따로 계산한 뒤 더해요. 여기서는 넣은 연소득 그대로 판정했으니, 소득이 크게 늘었다면 이 방법으로 다시 확인해 보세요.`;
    return [didimdol, newborn, bogeumjari];
  }

  const api = { RULES, isRegulated, isLandPermit, landPermitZone, recognizedIncome, dsrIncome, kstToday, monthlyPayment, principalFor, repayment, jeonseCost, judging, amount: amt, policyLoans, acquisitionTax, brokerageFee, capFor, stressRatio, evaluate, maxPrice, maxBudget };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Loan = api;
})(typeof window !== 'undefined' ? window : globalThis);
