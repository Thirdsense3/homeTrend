const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lib/loan');
const P = require('../lib/profile');

const near = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);

test('원리금균등: 3억·연 4%·30년 → 월 약 143.2만 원, 역산하면 원금이 돌아온다', () => {
  const pmt = L.monthlyPayment(30000, 4, 30);
  near(pmt, 143.2246, 0.001);
  near(L.principalFor(pmt, 4, 30), 30000, 0.0001);
  near(L.monthlyPayment(12000, 0, 10), 100);
  assert.equal(L.monthlyPayment(0, 4, 30), 0);
});

test('취득세: 6억 이하 1%, 6~9억 산식, 9억 초과 3%, 85㎡ 초과 농특세, 생애최초 200만 원 감면', () => {
  const a = L.acquisitionTax(50000);
  assert.equal(a.rate, 1); assert.equal(a.tax, 500); assert.equal(a.edu, 50); assert.equal(a.total, 550);
  assert.equal(L.acquisitionTax(75000).rate, 2);
  assert.equal(L.acquisitionTax(80000).rate, 2.33);
  assert.equal(L.acquisitionTax(100000).rate, 3);
  assert.equal(L.acquisitionTax(100000, { over85: true }).rural, 200);
  const f = L.acquisitionTax(50000, { firstTime: true });
  assert.equal(f.relief, 200); assert.equal(f.total, 350);
  assert.equal(L.acquisitionTax(130000, { firstTime: true }).relief, 0); // 12억 초과
  assert.equal(L.acquisitionTax(1000, { firstTime: true }).relief, 10); // 세금보다 많이 깎지 않는다
  assert.equal(L.acquisitionTax(50000, { firstTime: true, under40: true }).relief, 300); // 40세 미만 (2027년부터)
  assert.equal(L.acquisitionTax(50000, { under40: true }).relief, 0); // 생애최초가 아니면 나이와 관계없다
});

test('중개보수 상한 요율과 한도액', () => {
  assert.equal(L.brokerageFee(4000).fee, 24);
  assert.equal(L.brokerageFee(19000).fee, 80); // 0.5% = 95 → 한도 80
  assert.equal(L.brokerageFee(80000).fee, 320);
  assert.equal(L.brokerageFee(100000).fee, 500);
  assert.equal(L.brokerageFee(200000).fee, 1400);
});

test('규제지역·주담대 상한 구간', () => {
  assert.ok(L.isRegulated('11680'));
  assert.ok(L.isRegulated('41135'));
  assert.ok(!L.isRegulated('41281'));
  assert.equal(L.capFor(150000), 60000);
  assert.equal(L.capFor(150001), 40000);
  assert.equal(L.capFor(250001), 20000);
  assert.ok(L.isLandPermit('11680', '2026-12-31'));
  assert.ok(L.isLandPermit('11680', '2027-01-01'));
  assert.ok(!L.isLandPermit('11680', '2027-07-01'));
});

const me = (extra = {}) => P.summary({ cash: 40000, income: 12000, homes: 0, firstTime: true, rateType: 'mixed', term: 40, ...extra });

test('evaluate: 생애최초는 규제지역에서도 LTV 70%, 만기는 30년으로 줄인다', () => {
  const r = L.evaluate(me(), { price: 80000, code: '11680', rate: 4 });
  assert.equal(r.ltvRate, 0.7);
  assert.equal(r.term, 30);
  near(r.stressAdd, 2.4);
  assert.equal(r.limits.cap, 60000);
  near(r.limits.dsr, L.principalFor((12000 * 0.4) / 12, 6.4, 30));
  assert.equal(r.binding, 'ltv'); // 8억 × 70% = 5.6억 < 6억 < DSR
  assert.equal(r.loan, 56000);
  near(r.need, 80000 - 56000 + r.costs);
  near(r.left, 40000 - r.need);
  near(r.interest + r.principal, r.pay);
});

test('evaluate: 생애최초가 아니면 규제지역 LTV 40%, 비규제 경기 70%', () => {
  assert.equal(L.evaluate(me({ firstTime: false }), { price: 80000, code: '11680', rate: 4 }).loan, 32000);
  assert.equal(L.evaluate(me({ firstTime: false }), { price: 80000, code: '41281', rate: 4 }).loan, 56000);
});

test('evaluate: DSR이 걸리는 경우와 기존 대출 상환액', () => {
  const low = L.evaluate(me({ income: 3000 }), { price: 80000, code: '11680', rate: 4 });
  assert.equal(low.binding, 'dsr');
  const withDebt = L.evaluate(me({ income: 3000, loans: [{ kind: 'credit', balance: 3000, monthly: 50 }] }), { price: 80000, code: '11680', rate: 4 });
  assert.ok(withDebt.loan < low.loan);
  near(withDebt.dsrRoom, 3000 * 0.4 - 600);
  // 주기형은 스트레스 금리를 덜 반영해 한도가 크다
  assert.ok(L.evaluate(me({ income: 3000, rateType: 'periodic' }), { price: 80000, code: '11680', rate: 4 }).loan > low.loan);
});

test('evaluate: 소득이 없으면 DSR을 빼고 알려 준다, 고가 주택은 구간 한도', () => {
  const r = L.evaluate(me({ income: null }), { price: 200000, code: '11680', rate: 4 });
  assert.equal(r.limits.dsr, null);
  assert.equal(r.incomeMissing, true);
  assert.equal(r.binding, 'cap');
  assert.equal(r.loan, 40000);
});

test('maxPrice: 필요 현금이 내 자금 이하인 최대 가격', () => {
  const s = me();
  const top = L.maxPrice(s, { code: '11680', rate: 4 });
  assert.ok(top > 0 && top % 100 === 0);
  assert.ok(L.evaluate(s, { price: top, code: '11680', rate: 4 }).need <= s.funds);
  assert.ok(L.evaluate(s, { price: top + 100, code: '11680', rate: 4 }).need > s.funds);
  assert.equal(L.maxPrice(P.summary({ homes: 0 }), { code: '11680', rate: 4 }), null);
});

test('evaluate: 소득 0원은 미입력과 다르다 → DSR 한도 0', () => {
  const zero = L.evaluate(me({ income: 0, cash: 40000 }), { price: 80000, code: '11680', rate: 4 });
  assert.equal(zero.incomeMissing, false);
  assert.equal(zero.limits.dsr, 0);
  assert.equal(zero.binding, 'dsr');
  assert.equal(zero.loan, 0);
  assert.equal(zero.payRatio, null);
  const missing = L.evaluate(me({ income: null, cash: 40000 }), { price: 80000, code: '11680', rate: 4 });
  assert.equal(missing.incomeMissing, true);
  assert.equal(missing.limits.dsr, null);
  assert.equal(missing.loan, 56000);
  assert.ok(L.maxPrice(me({ income: 0, cash: 40000 }), { code: '11680', rate: 4 }) < L.maxPrice(me({ income: null, cash: 40000 }), { code: '11680', rate: 4 }));
});

test('stressRatio: 고정 기간(5년) ÷ 만기 비중으로 혼합형·주기형 반영 비율이 달라진다', () => {
  assert.equal(L.stressRatio('variable', 10), 1);
  assert.equal(L.stressRatio('fixed', 30), 0);
  assert.equal(L.stressRatio('mixed', 30), 0.8); // 16.7%
  assert.equal(L.stressRatio('mixed', 20), 0.8); // 25%
  assert.equal(L.stressRatio('mixed', 15), 0.6); // 33.3%
  assert.equal(L.stressRatio('mixed', 10), 0.4); // 50%
  assert.equal(L.stressRatio('periodic', 30), 0.4);
  assert.equal(L.stressRatio('periodic', 15), 0.3);
  assert.equal(L.stressRatio('periodic', 10), 0.2); // 50%
  assert.equal(L.stressRatio('periodic', 7), 0); // 71.4%: 원문 표3 '70% 이상 미적용'
  assert.equal(L.stressRatio('mixed', 7), 0);
  // 10년 혼합형: 가산 1.2%p → 연소득 3천만 원이면 한도 약 9,341만 원
  const r = L.evaluate(me({ income: 3000, term: 10 }), { price: 80000, code: '11680', rate: 4 });
  near(r.stressAdd, 1.2, 1e-9);
  assert.ok(Math.abs(r.loan - 9341) <= 1, `${r.loan}`);
});

test('evaluate: 기타 비용 0원은 어림값으로 바꾸지 않는다', () => {
  assert.equal(L.evaluate(me(), { price: 80000, code: '11680', rate: 4, other: 0 }).other, 0);
  assert.equal(L.evaluate(me(), { price: 80000, code: '11680', rate: 4, other: null }).other, 160);
});

test('규제지역·토지거래허가: 동탄·기흥·구리(2026-07)와 지정마다 다른 기한', () => {
  for (const c of ['41597', '41463', '41310']) assert.equal(L.isRegulated(c), true);
  assert.equal(L.isRegulated('41595'), false); // 화성 병점구는 아님
  // 서울 전역·경기 12곳은 2026-12-18 발표로 2027-06-30까지 연장 (#45)
  assert.equal(L.landPermitZone('11680', '2026-12-31').until, '2027-06-30');
  assert.equal(L.landPermitZone('11680', '2026-12-31').pending, undefined);
  assert.equal(L.landPermitZone('41135', '2027-06-30').policy, '2026-12-land-permit-extension');
  assert.equal(L.landPermitZone('11680', '2027-07-01'), null);
  assert.equal(L.landPermitZone('41597', '2026-07-04'), null); // 효력 전
  assert.equal(L.landPermitZone('41597', '2027-06-01').until, '2027-12-31');
  assert.equal(L.isLandPermit('41310', '2028-01-01'), false);
  const r = L.evaluate(me({ firstTime: false }), { price: 80000, code: '41463', rate: 4 });
  assert.equal(r.regulated, true);
  assert.equal(r.ltvRate, 0.4);
});

test('원금균등: 달마다 갚아 나간 결과와 같고, 총이자는 원리금균등보다 적다', () => {
  const P0 = 30000, rate = 4, years = 30, n = years * 12;
  const m = L.repayment(P0, rate, years, 'principal');
  near(m.first, 183.3333, 0.001); // 원금 83.33 + 이자 100
  let bal = P0, total = 0, year1 = 0, last = 0;
  for (let i = 0; i < n; i++) {
    const it = (bal * rate) / 1200;
    total += it; last = P0 / n + it; if (i < 12) year1 += last;
    bal -= P0 / n;
  }
  near(bal, 0, 1e-6);
  near(m.totalInterest, total, 1e-6);
  near(m.last, last, 1e-6);
  near(m.firstYear, year1, 1e-6);
  const l = L.repayment(P0, rate, years);
  near(l.first, L.monthlyPayment(P0, rate, years), 1e-9);
  near(l.interest + l.principal, l.first, 1e-9);
  assert.ok(m.totalInterest < l.totalInterest);
  near(L.repayment(12000, 0, 10, 'principal').first, 100);
  assert.equal(L.repayment(0, 4, 30, 'principal').first, 0);
});

test('evaluate: 상환 방식은 월 납입만 바꾸고 대출 한도·필요 현금은 그대로', () => {
  const o = { price: 80000, code: '11680', rate: 4 };
  const a = L.evaluate(me(), o), b = L.evaluate(me(), { ...o, repay: 'principal' });
  assert.equal(a.loan, b.loan);
  assert.equal(a.need, b.need);
  assert.ok(b.pay > a.pay && b.payLast < a.pay);
  near(a.payRatio, (a.pay * 12) / 12000, 1e-9);
  assert.ok(b.payRatio < (b.pay * 12) / 12000); // 첫 달 × 12보다 첫해 합계가 적다
});

test('jeonseCost: 보증금에서 내 자금을 뺀 만큼만 전세대출 이자', () => {
  assert.deepEqual(L.jeonseCost(20000, 50000, 4), { deposit: 50000, own: 20000, loan: 30000, interest: 100 });
  assert.deepEqual(L.jeonseCost(60000, 50000, 4), { deposit: 50000, own: 50000, loan: 0, interest: 0 });
});

// 정책대출 자격 (요건 원문: 주택도시기금·한국주택금융공사 상품 안내, 2026-12-30 확인)
const pol = (raw, opts = {}) => {
  const p = P.normalize({ homes: 0, kids: 0, married: true, newlywed: 'no', spouseIncome: 0, assets: 30000, ...raw });
  return Object.fromEntries(L.policyLoans(p, { price: 45000, date: '2027-01-01', ...opts }).map((x) => [x.id, x]));
};
const chk = (x, label) => x.checks.find((c) => c.label === label);

test('디딤돌: 소득 상한은 일반 6천·생애최초/2자녀 7천·신혼 8.5천만', () => {
  const st = (raw) => pol(raw).didimdol.status;
  assert.equal(st({ income: 6000 }), 'yes');
  assert.equal(st({ income: 6001 }), 'no');
  assert.equal(st({ income: 7000, firstTime: true }), 'yes');
  assert.equal(st({ income: 7001, firstTime: true }), 'no');
  assert.equal(st({ income: 7000, kids: 2 }), 'yes');
  assert.equal(st({ income: 7000, kids: 1 }), 'no');
  assert.equal(st({ income: 8500, newlywed: 'yes' }), 'yes');
  assert.equal(st({ income: 8501, newlywed: 'yes' }), 'no'); // 소득 없는 배우자는 신청인 예외가 아니다
});

test('디딤돌: 신혼은 합산이 넘어도 신청인 한 사람이 6천만 이하면 된다', () => {
  assert.equal(pol({ income: 9000, spouseIncome: 6000, newlywed: 'yes' }).didimdol.status, 'yes');
  assert.equal(pol({ income: 9000, spouseIncome: 6001, newlywed: 'yes' }).didimdol.status, 'no');
  assert.equal(pol({ income: 9000, spouseIncome: 6000 }).didimdol.status, 'no');
});

test('디딤돌: 집값·면적·순자산 경계와 상품 한도', () => {
  const at = (price, raw = {}, o = {}) => pol({ income: 5000, ...raw }, { price, ...o }).didimdol;
  assert.equal(at(50000).status, 'yes');
  assert.equal(at(50001).status, 'no');
  assert.equal(at(60000, { newlywed: 'yes' }).status, 'yes');
  assert.equal(at(60000, { kids: 2 }).status, 'yes');
  assert.equal(at(60001, { kids: 2 }).status, 'no');
  assert.equal(at(45000, {}, { over85: true }).status, 'no');
  assert.equal(at(45000, { assets: 53900 }).status, 'yes');
  assert.equal(at(45000, { assets: 53901 }).status, 'no');
  assert.equal(at(45000).cap, '2억');
  assert.equal(at(45000, { firstTime: true }).cap, '2.4억');
  assert.equal(at(45000, { newlywed: 'yes' }).cap, '3.2억');
});

test('순자산 상한: 2026년 접수분은 5.11억, 2027-01-01 접수분부터 5.39억 (디딤돌·신생아 특례 모두)', () => {
  for (const id of ['didimdol', 'newborn']) {
    const at = (assets, date) => chk(pol({ income: 5000, newborn: true, kids: 1, assets }, { date })[id], '순자산');
    assert.equal(at(51100, '2026-12-31').ok, true);
    assert.equal(at(51101, '2026-12-31').ok, false);
    assert.match(at(51101, '2026-12-31').text, /5\.11억 이하 \(2027년 1월 1일 접수분부터 5\.39억\)/);
    assert.equal(at(53900, '2027-01-01').ok, true);
    assert.equal(at(53901, '2027-01-01').ok, false);
    assert.equal(at(53900, '2027-01-01').text, '부부합산 5.39억 이하');
  }
});

test('순자산 상한: 날짜를 주지 않으면 한국 시간 자정에 새 기준으로 바뀐다', (t) => {
  const at = (iso) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(iso) });
    const text = chk(pol({ income: 5000 }, { date: undefined }).didimdol, '순자산').text;
    t.mock.timers.reset();
    return text;
  };
  assert.match(at('2026-12-31T14:59:59.999Z'), /^부부합산 5\.11억 이하/);
  assert.match(at('2026-12-31T15:00:00.000Z'), /^부부합산 5\.39억 이하/);
});

test('보금자리론: 소득 산정 방법이 바뀌는 날짜와 평균 기준을 안내한다', () => {
  const r = pol({ income: 8400 });
  assert.equal(r.bogeumjari.status, 'no'); // 판정은 넣은 연소득 그대로 한다
  assert.match(r.bogeumjari.note, /2027년 1월 25일 신청완료분부터/);
  assert.match(r.bogeumjari.note, /20% 이하로 늘었거나 줄었으면 최근 1년 소득, 20% 초과 30% 이하는 최근 2년 평균, 30% 초과는 최근 3년 평균과 2년 평균 중 낮은/);
  assert.match(r.bogeumjari.note, /소득원별로 따로 계산한 뒤 더해요/); // 합산 소득의 증가율로 보지 않는다
  assert.equal(r.didimdol.note, undefined);
});

test('디딤돌: 배우자·자녀가 없으면 3억을 넘는 집은 단독세대주 여부를 확인하게 한다', () => {
  const solo = { married: false, newlywed: '', spouseIncome: null, income: 4000 };
  assert.equal(pol(solo, { price: 30000 }).didimdol.status, 'yes');
  const x = pol(solo, { price: 30001 }).didimdol;
  assert.equal(x.status, 'need');
  assert.equal(chk(x, '미혼 단독세대주').ok, null);
  assert.equal(chk(pol({ ...solo, newlywed: 'yes', spouseIncome: 0 }).didimdol, '미혼 단독세대주'), undefined); // 결혼 예정은 신혼가구
  assert.equal(chk(pol({ ...solo, kids: 1 }).didimdol, '미혼 단독세대주'), undefined);
});

test('신생아 특례: 출산, 외벌이 1.3억·맞벌이 2억(각자 1.3억), 9억', () => {
  const st = (raw, o) => pol({ newborn: true, kids: 1, ...raw }, o).newborn.status;
  assert.equal(st({ income: 13000 }), 'yes');
  assert.equal(st({ income: 13001 }), 'no');
  assert.equal(st({ income: 13000, spouseIncome: 7000 }), 'yes');
  assert.equal(st({ income: 13000, spouseIncome: 7001 }), 'no');
  assert.equal(st({ income: 13001, spouseIncome: 3000 }), 'no');
  assert.equal(st({ income: 5000 }, { price: 90000 }), 'yes');
  assert.equal(st({ income: 5000 }, { price: 90001 }), 'no');
  assert.equal(st({ income: 5000, newborn: false }), 'no');
  // 혼인신고 전이라도 아이의 부모 두 사람 소득을 봐야 한다
  assert.equal(st({ married: false, income: 5000, spouseIncome: null }), 'need');
});

test('보금자리론: 7천·신혼 8.5천·1자녀 9천·다자녀 1억, 신혼 한 사람 7천, 6억, 면적·자산 요건 없음', () => {
  const st = (raw, o) => pol(raw, o).bogeumjari.status;
  assert.equal(st({ income: 7000 }), 'yes');
  assert.equal(st({ income: 7001 }), 'no');
  assert.equal(st({ income: 8500, newlywed: 'yes' }), 'yes');
  assert.equal(st({ income: 9000, kids: 1 }), 'yes');
  assert.equal(st({ income: 9001, kids: 1 }), 'no');
  assert.equal(st({ income: 10000, kids: 2 }), 'yes');
  assert.equal(st({ income: 10001, kids: 3 }), 'no');
  assert.equal(st({ income: 20000, spouseIncome: 7000, newlywed: 'yes' }), 'yes');
  assert.equal(st({ income: 7000, assets: null }, { price: 60000, over85: true }), 'yes');
  assert.equal(st({ income: 7000 }, { price: 60001 }), 'no');
});

test('정책대출: 빈 값은 결과가 갈릴 때만 그 항목을 묻는다', () => {
  const blank = { income: 7500, spouseIncome: 0, newlywed: '', kids: null };
  const inc = chk(pol(blank).didimdol, '소득');
  assert.equal(inc.ok, null);
  assert.match(inc.text, /신혼가구 여부 입력 필요/); // 7,500만은 신혼일 때만 된다. 자녀 수로는 바뀌지 않는다
  assert.equal(chk(pol({ ...blank, income: 20000 }).didimdol, '소득').ok, false); // 무엇을 넣어도 안 되면 바로 판정
  assert.equal(chk(pol({ ...blank, income: 5000 }).didimdol, '소득').ok, true);
  assert.equal(chk(pol({ income: 5000, spouseIncome: null, newlywed: 'yes' }).didimdol, '소득').ok, true); // 신청인 예외로 항상 된다
  assert.match(chk(pol({ income: 5000, spouseIncome: null }).didimdol, '소득').text, /배우자 연소득 입력 필요/);
  assert.match(chk(pol({ income: null }).bogeumjari, '소득').text, /본인 연소득 입력 필요/);
  const a = chk(pol({ income: 5000, assets: null }).didimdol, '순자산');
  assert.equal(a.ok, null);
  assert.equal(pol({ income: 5000, joint: false, spouseIncome: 5000 }).didimdol.status, 'no'); // 합산 선택과 관계없이 부부 합산
});

test('recognizedIncome: 20%·30% 초과로 늘면 평균, 줄었거나 딱 20%면 최근 1년', () => {
  const inc = (...ys) => L.recognizedIncome(...ys);
  assert.equal(inc(6000, 5000, 4000).income, 6000); // 딱 20%
  assert.equal(inc(6001, 5000, 4000).income, 5500.5);
  assert.equal(inc(6500, 5000, 1000).income, 5750); // 딱 30%는 2년 평균
  assert.deepEqual(inc(6600, 5000, 4000), { income: 5200, years: 3, need: false, gap: false });
  assert.equal(inc(6600, 5000, 9000).income, 5800); // 3년 평균이 더 크면 2년 평균
  assert.equal(inc(4000, 6000, 6000).income, 4000); // 감소
  assert.equal(inc(9000, null, 1000).income, 9000); // 전년을 모르면 넣은 소득 그대로
  assert.deepEqual(inc(9000, 6000, null), { income: 7500, years: 2, need: true, gap: false });
  assert.deepEqual(inc(9000, 6000, 0), { income: 7500, years: 2, need: false, gap: true });
  assert.deepEqual(inc(9000, 0, 0), { income: 9000, years: 1, need: false, gap: true });
  assert.equal(inc(0, 0, 0).income, 0);
});

test('evaluate: 2027-01-25 신청부터 DSR에 평균 소득을 쓰고, 그 전에는 바뀐 뒤 한도를 함께 준다', () => {
  const s = me({ income: 6600, incomePrev: 5000, incomePrev2: 4000 });
  const o = { price: 80000, code: '11680', rate: 4 };
  const before = L.evaluate(s, { ...o, date: '2027-01-24' }), after = L.evaluate(s, { ...o, date: '2027-01-25' });
  near(before.dsrRoom, 6600 * 0.4);
  near(after.dsrRoom, 5200 * 0.4);
  assert.equal(before.nextLoan, after.loan);
  assert.ok(after.loan < before.loan);
  assert.equal(L.evaluate(me({ income: 6600 }), { ...o, date: '2027-01-25' }).loan, before.loan); // 지난 소득이 없으면 그대로
  assert.equal(L.evaluate(me({ income: 6600 }), { ...o, date: '2027-01-25' }).nextLoan, null);
});

test('dsrIncome: 부부 소득은 각자 산정해 더하고, 합산하지 않으면 배우자는 빼며 소득이 없으면 null', () => {
  const p = (x) => P.normalize({ income: 5000, incomePrev: 5000, spouseIncome: 6000, spousePrev: 4000, spousePrev2: 2000, ...x });
  assert.equal(L.dsrIncome(p({ joint: true }), '2027-02-01').now, 5000 + 4000);
  assert.equal(L.dsrIncome(p({ joint: true }), '2027-01-01').now, 11000);
  assert.equal(L.dsrIncome(p({}), '2027-02-01').now, 5000);
  assert.equal(L.dsrIncome(p({ income: null }), '2027-02-01'), null);
  assert.deepEqual(L.dsrIncome(p({ joint: true }), '2027-02-01').people.map((x) => [x.who, x.years]), [['본인', 1], ['배우자', 3]]);
  const miss = L.dsrIncome(p({ joint: true, spousePrev: null }), '2027-02-01');
  assert.deepEqual(miss.people.map((x) => x.noPrev), [false, true]); // 배우자의 전년 소득이 빠진 것도 알린다
  assert.equal(L.dsrIncome(p({ spousePrev: null }), '2027-02-01').noPrev, false); // 합산하지 않으면 묻지 않는다
});

test('매매 계산: 지금 전세대출을 갚고 남는 돈으로 보고, 그 상환액은 DSR에서 뺀다', () => {
  const P = require('../lib/profile');
  const base = { cash: 10000, deposit: 30000, income: 7000, homes: 0 }, opts = { price: 60000, code: '11680', rate: 4 };
  const clean = L.evaluate(P.summary(base), opts);
  const owed = L.evaluate(P.summary({ ...base, loans: [{ kind: 'jeonse', balance: 20000, monthly: 70 }] }), opts);
  assert.equal(owed.left, clean.left - 20000);
  assert.equal(owed.limits.dsr, clean.limits.dsr);
  assert.ok(L.maxPrice(P.summary({ ...base, loans: [{ kind: 'jeonse', balance: 20000 }] }), opts) < L.maxPrice(P.summary(base), opts));
});
