const test = require('node:test');
const assert = require('node:assert/strict');
const J = require('../lib/jeonse');
const P = require('../lib/profile');

const sum = (raw = {}) => P.summary({ homes: 0, kids: 0, cash: 20000, income: 6000, newlywed: 'no', assets: 30000, ...raw });
const near = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);

test('임대차 중개보수 상한: 구간 경계와 한도액', () => {
  assert.equal(J.brokerageFee(4900).fee, 20);
  assert.equal(J.brokerageFee(9000).fee, 30);
  assert.equal(J.brokerageFee(10000).fee, 30);
  near(J.brokerageFee(59000).fee, 177);
  assert.equal(J.brokerageFee(60000).fee, 240);
  assert.equal(J.brokerageFee(120000).fee, 600);
  assert.equal(J.brokerageFee(150000).fee, 900);
});

test('은행 한도: 보증금 80%·4억·이자 40% 중 작은 금액', () => {
  const lim = (raw, o) => J.bankLimit(sum(raw), { rate: 4, ...o });
  let b = lim({}, { deposit: 40000 });
  assert.equal(b.loan, 32000); assert.equal(b.binding, 'ratio');
  b = lim({}, { deposit: 60000 });
  assert.equal(b.loan, 40000); assert.equal(b.binding, 'cap');
  b = lim({ income: 3000 }, { deposit: 50000 }); // 1,200만 ÷ 4% = 3억
  assert.equal(b.loan, 30000); assert.equal(b.binding, 'interest');
  assert.equal(lim({ income: 0 }, { deposit: 50000 }).loan, 0);
  assert.equal(lim({ income: null }, { deposit: 50000 }).loan, 40000);
  assert.equal(lim({}, { deposit: 50000, rate: 0 }).loan, 40000);
  assert.equal(lim({}, { deposit: 70000 }).loan, 40000);
  assert.equal(lim({}, { deposit: 70100 }).loan, null);
});

test('기존 대출 이자만큼 소득 기준이 줄고, 전세대출은 갚는다고 본다', () => {
  const loan = (l) => J.bankLimit(sum({ income: 3000, loans: [l] }), { deposit: 50000, rate: 4 });
  assert.equal(loan({ kind: 'credit', balance: 4000, rate: 5, monthly: 100 }).loan, 25000); // 이자 200만
  assert.equal(loan({ kind: 'credit', monthly: 50 }).loan, 15000); // 이자를 모르면 월 상환액 전부
  assert.equal(loan({ kind: 'jeonse', balance: 10000, rate: 4 }).loan, 30000);
  assert.equal(loan({ kind: 'credit', balance: 4000 }).debt.missing, true);
});

test('신혼·청년 우대 90%·4.5억은 확인된 값으로만', () => {
  const who = (raw, age) => J.bankLimit(sum(raw), { deposit: 30000, rate: 4, age });
  assert.equal(who({ income: 5000 }, 'u35').loan, 27000);
  assert.equal(who({ income: 5001 }, 'u25').who, null);
  assert.equal(who({ income: 5000 }, null).who, null);
  assert.equal(who({ newlywed: 'yes', income: 3000, spouseIncome: 3000 }).who, '신혼부부');
  assert.equal(who({ newlywed: 'yes', income: 3000, spouseIncome: 3001 }).who, null);
  assert.equal(who({ married: true, income: 3000 }, 'u35').who, null); // 배우자 소득을 모름
  assert.equal(J.bankLimit(sum({ income: 5000 }), { deposit: 60000, rate: 4, age: 'u35' }).loan, 45000);
});

test('필요한 내 돈·빌릴 돈·이자', () => {
  let r = J.evaluate(sum(), { deposit: 40000, rate: 4 });
  assert.equal(r.plan.own, 8120); // 4억 − 3.2억 + 수수료 120만
  assert.equal(r.plan.loan, 20120);
  assert.equal(r.plan.left, 11880);
  near(r.plan.interest, 67.0667);
  r = J.evaluate(sum({ cash: 5000 }), { deposit: 40000, rate: 4 });
  assert.equal(r.plan.left, -3120); assert.equal(r.plan.loan, 32000);
  r = J.evaluate(sum({ cash: 50000 }), { deposit: 40000, rate: 4 });
  assert.equal(r.plan.loan, 0); assert.equal(r.plan.interest, 0);
  r = J.evaluate(sum({ cash: null }), { deposit: 40000, rate: 4 });
  assert.equal(r.plan.left, null); assert.equal(r.plan.loan, 32000);
});

test('들어갈 수 있는 가장 비싼 전세: 100만 원 더 비싸면 모자란다', () => {
  for (const raw of [{ cash: 5000 }, { cash: 12000, income: 3000 }, { cash: 25000 }]) {
    const s = sum(raw), o = { rate: 4 };
    const top = J.maxDeposit(s, o);
    assert.ok(J.evaluate(s, { ...o, deposit: top.deposit }).plan.left >= 0);
    assert.ok(J.evaluate(s, { ...o, deposit: top.deposit + 100 }).plan.left < 0);
  }
  assert.equal(J.maxDeposit(sum({ cash: 40000 }), { rate: 4 }).deposit, 89600); // 5억 + 4억 − 수수료 358.4만
  assert.equal(J.maxDeposit(sum({ cash: null }), { rate: 4 }), null);
  assert.equal(J.maxDeposit(sum({ cash: 0 }), { rate: 4 }).deposit, 0);
});

const fund = (raw, o = {}) => Object.fromEntries(J.funds(sum(raw), { deposit: 30000, ...o }).map((x) => [x.id, x]));

test('버팀목(수도권): 일반 70%·1.2억, 신혼·2자녀 80%·2.5억, 소득·보증금 경계', () => {
  let g = fund({ income: 5000 }).general;
  assert.equal(g.status, 'yes'); assert.equal(g.limit, 12000); assert.equal(g.rate, 3.2);
  assert.equal(fund({ income: 5000 }, { deposit: 10000 }).general.limit, 7000);
  assert.equal(fund({ income: 5001 }).general.status, 'no');
  assert.equal(fund({ income: 6000, kids: 2 }).general.status, 'yes');
  assert.equal(fund({ income: 5000 }, { deposit: 30001 }).general.status, 'no');
  g = fund({ newlywed: 'yes', income: 7500, spouseIncome: 0 }, { deposit: 40000 }).general;
  assert.equal(g.status, 'yes'); assert.equal(g.limit, 25000);
  assert.equal(fund({ income: 5000, assets: 37400 }).general.status, 'yes');
  assert.equal(fund({ income: 5000, assets: 37401 }).general.status, 'no');
  assert.equal(fund({ income: 5000 }, { size: 'l' }).general.status, 'no');
  assert.equal(fund({ income: 5000, loans: [{ kind: 'jeonse', balance: 100 }] }).general.status, 'need');
  assert.equal(fund({ income: 5000, loans: [{ kind: 'mortgage', balance: 100 }] }).general.status, 'no');
});

test('청년전용: 나이를 모르면 묻고, 1.5억·80%', () => {
  const y = (age, o) => fund({ income: 3500 }, { age, ...o }).youth;
  assert.equal(y(null).status, 'need');
  assert.match(y(null).checks.find((c) => c.label === '나이').text, /나이 입력 필요/);
  assert.equal(y('no').status, 'no');
  assert.equal(y('u35').status, 'yes'); assert.equal(y('u35').limit, 15000); assert.equal(y('u35').rate, 2.5);
  assert.equal(y('u35', { deposit: 10000 }).limit, 8000);
});

test('신혼부부전용: 합산이 넘어도 한 사람이 5천만 이하면 되고 금리 0.3%p 가산', () => {
  const w = fund({ newlywed: 'yes', income: 6000, spouseIncome: 5000 }, { deposit: 40000 }).newlywed;
  assert.equal(w.status, 'yes'); near(w.rate, 3.6); assert.equal(w.limit, 25000);
  assert.equal(fund({ newlywed: 'yes', income: 6000, spouseIncome: 5001 }).newlywed.status, 'no');
  assert.equal(fund({ newlywed: 'no' }).newlywed.status, 'no');
});

test('신생아 특례: 맞벌이 2억, 보증금 5억, 2.4억', () => {
  const n = (raw, o) => fund({ newborn: true, married: true, ...raw }, { deposit: 50000, ...o }).newborn;
  const a = n({ income: 10000, spouseIncome: 10000 });
  assert.equal(a.status, 'yes'); assert.equal(a.limit, 24000); assert.equal(a.rate, 4.3);
  assert.equal(n({ income: 13100, spouseIncome: 1000 }).status, 'no');
  assert.equal(n({ income: 13100, spouseIncome: 0 }).status, 'no');
  assert.equal(n({ income: 5000, spouseIncome: 0 }, { deposit: 50001 }).status, 'no');
  assert.equal(n({ income: 5000, spouseIncome: 0 }, { deposit: 5000 }).rate, 1.9);
});

test('버팀목으로 들어갈 때의 내 돈과 이자', () => {
  const g = fund({ income: 5000, cash: 20000 }).general; // 3억 + 수수료 90만 − 2억
  assert.equal(g.plan.loan, 10090); near(g.plan.interest, (10090 * 0.032) / 12);
  assert.equal(fund({ income: null }).general.plan, null);
});

test('지금 전세대출을 갚고 남는 돈으로 새 전세를 계산한다', () => {
  const s = sum({ cash: 0, deposit: 20000, income: 5000, loans: [{ kind: 'jeonse', balance: 15000, rate: 4 }] });
  assert.equal(J.evaluate(s, { deposit: 30000, rate: 4 }).plan.left, -1090);
});

test('만 25세 미만 단독세대주의 청년전용 버팀목: 1.2억, 60㎡', () => {
  const y = (size, raw = {}) => fund({ income: 3000, ...raw }, { age: 'u25', size, deposit: 20000 }).youth;
  assert.equal(y('s').status, 'yes'); assert.equal(y('s').limit, 12000);
  assert.equal(y('m').status, 'need');
  assert.equal(y('m', { married: true, spouseIncome: 0 }).limit, 15000);
});

test('일반 버팀목 한도: 신혼 여부를 몰라도 자격이 되는 경우만 본다', () => {
  const raw = { income: 5000, married: true, newlywed: null, spouseIncome: 0 };
  const a = fund(raw, { deposit: 35000 }).general; // 3억 초과라 신혼이어야만 된다
  assert.equal(a.status, 'need'); assert.equal(a.limit, 25000); assert.equal(a.limitPlus, null);
  const b = fund(raw, { deposit: 30000 }).general;
  assert.equal(b.status, 'yes'); assert.equal(b.limit, 12000); assert.equal(b.limitPlus, 24000);
});

test('신생아 특례: 혼인신고 전이라도 다른 부모 소득을 모르면 금리를 정하지 않는다', () => {
  const n = fund({ newborn: true, income: 5000 }).newborn;
  assert.equal(n.status, 'need'); assert.equal(n.rate, null); assert.equal(n.plan, null);
  assert.equal(fund({ newborn: true, income: 5000, spouseIncome: 5000 }).newborn.rate, 2.85);
});

test('신혼부부전용: 배우자만 5천만 이하면 배우자가 신청해야 한다고 알린다', () => {
  const w = (income, spouseIncome) => fund({ newlywed: 'yes', income, spouseIncome }).newlywed;
  assert.match(w(8000, 4000).note, /배우자가 신청/);
  assert.equal(w(4000, 8000).note, undefined);
  assert.equal(w(5500, 2000).note, undefined); // 합산 7.5천만 이하
});

test('만원 미만이 모자라도 모자란 것으로 본다', () => {
  const r = J.evaluate(sum({ cash: 6110, income: 5000 }), { deposit: 30100, rate: 4 });
  assert.equal(r.plan.own, 6111); assert.equal(r.plan.left, -1);
});

test('서울보증보험 보증 대출: 7억 초과도 80%·5억·본인 소득 40% 중 작은 금액', () => {
  const at = (raw, deposit, rate = 4) => J.evaluate(sum(raw), { deposit, rate }).bank;
  let b = at({}, 120000);
  assert.equal(b.id, 'sgi'); assert.equal(b.loan, 50000); assert.equal(b.binding, 'cap');
  b = at({ income: 4000 }, 120000); // 1,600만 ÷ 4%
  assert.equal(b.loan, 40000); assert.equal(b.binding, 'interest');
  assert.equal(at({ joint: true, married: true, income: 4000, spouseIncome: 4000 }, 120000).loan, 40000); // 배우자 소득은 더하지 않는다
  assert.equal(at({ income: null }, 120000).incomeMissing, true);
  const r = J.evaluate(sum({ cash: 30000 }), { deposit: 120000, rate: 4 }).plan;
  assert.equal(r.own, 70600); assert.equal(r.left, -40600);
});

test('7억 이하: 주택도시보증공사로 충분하면 그것을, 모자라면 더 많이 빌릴 수 있는 쪽을 쓴다', () => {
  const id = (raw, deposit) => J.evaluate(sum(raw), { deposit, rate: 4 }).bank.id;
  assert.equal(id({ cash: 30260 }, 65000), 'bank');
  assert.equal(id({ cash: 20000 }, 65000), 'sgi');
  assert.equal(id({ cash: 1000 }, 40000), 'bank'); // 한도가 같다
  assert.equal(id({ cash: 20000, income: 3000 }, 65000), 'bank');
});

test('보증금을 월세로: 기준금리 + 2%p(10%까지), 낮춘 보증금에서 가진 돈이 맞는다', () => {
  assert.equal(J.rentRate(3.25), 5.25); assert.equal(J.rentRate(9), 10); assert.equal(J.rentRate(null), null);
  const s = sum({ cash: 30000 });
  const h = J.halfRent(s, { deposit: 120000, rate: 4, conv: 5.25 });
  assert.equal(h.deposit, 79400); assert.equal(h.cut, 40600); near(h.rent, (40600 * 0.0525) / 12);
  near(h.monthly, h.rent + (50000 * 0.04) / 12);
  assert.equal(J.halfRent(sum({ cash: 0 }), { deposit: 120000, rate: 4, conv: 5.25 }), null);
  // 7억 넘는 집은 보증금을 7억 아래로 낮춰도 HUG 보증을 쓰지 않는다
  assert.equal(J.halfRent(sum({ cash: 5000 }), { deposit: 80000, rate: 4, conv: 5.25 }).bank.id, 'sgi');
});

test('신용대출: 연소득까지, 이자만큼 전세대출 소득 기준이 준다', () => {
  const o = { deposit: 120000, rate: 4 };
  let c = J.withCredit(sum({ cash: 30000, income: 10000 }), o);
  assert.equal(c.credit, 10000); assert.equal(c.left, -30600);
  c = J.withCredit(sum({ cash: 30000, income: 10000, loans: [{ kind: 'credit', balance: 7000, rate: 5 }] }), o);
  assert.equal(c.room, 3000); assert.equal(c.credit, 3000);
  assert.equal(J.withCredit(sum({ cash: 30000, income: 4000 }), o).credit, 0); // 소득 기준에 걸려 있으면 늘지 않는다
  c = J.withCredit(sum({ cash: 69000, income: 10000 }), o); // 1,600만만 모자란다
  assert.equal(c.credit, 1600); assert.equal(c.left, 0);
  assert.equal(J.withCredit(sum({ cash: 30000, income: null }), o), null);
});

test('모자란 돈 마련 방법: 모자랄 때만, 신용대출 뒤 남은 돈은 월세로', () => {
  const o = { deposit: 120000, rate: 4, base: 3.25 };
  assert.equal(J.ways(sum({ cash: 80000 }), o), null);
  assert.equal(J.ways(sum({ cash: null }), o), null);
  const w = J.ways(sum({ cash: 30000, income: 10000 }), o);
  assert.equal(w.short, 40600); assert.equal(w.both.cut, 30600);
  near(w.both.monthly, (30600 * 0.0525) / 12 + (50000 * 0.04) / 12 + 50);
  assert.equal(J.ways(sum({ cash: 30000 }), { ...o, base: null }).rent, null);
});

test('가족에게 무이자로 빌려도 증여로 보지 않는 금액: 4.6% 이자가 1천만 미만', () => {
  const v = J.familyLoan();
  assert.ok(v * 0.046 < 1000 && (v + 1) * 0.046 >= 1000);
});

test('신용대출 금액은 만원 단위로 정확하다: 모두 넣어 본 결과와 같다', () => {
  let c = J.withCredit(sum({ cash: 30300, income: 5003 }), { deposit: 80000, rate: 4 }); // 20만 원만 모자란다
  assert.equal(c.credit, 20); assert.equal(c.left, 0);
  for (const [cash, income, deposit, rate, loans] of [[30300, 5003, 80000, 4], [30000, 5200, 120000, 4], [33000, 4000, 80000, 8], [20000, 4500, 65000, 7.5], [9000, 3000, 45000, 3, [{ kind: 'credit', balance: 500, rate: 7 }]], [37000, 5003, 88000, 7]]) {
    const s = sum({ cash, income, loans }), o = { deposit, rate };
    c = J.withCredit(s, o);
    let best = { credit: 0, left: J.evaluate(s, o).plan.left };
    for (let x = 1; x <= c.room && best.left < 0; x++) {
      const left = J.evaluate({ ...s, funds: s.funds + x }, { ...o, extraInterest: x * 0.06 }).plan.left;
      if (left > best.left) best = { credit: x, left };
    }
    // 반올림 때문에 충분하지 않을 때의 최댓값은 1만 원까지 다를 수 있다
    if (best.left >= 0) assert.equal(c.credit, best.credit); else assert.ok(best.left - c.left <= 1, `${best.left} ${c.left}`);
  }
});

test('모르는 값을 확정해 말하지 않는다: 신용대출 잔액, 본인 소득', () => {
  const c = J.withCredit(sum({ cash: 30000, income: 10000, loans: [{ kind: 'credit', monthly: 30 }] }), { deposit: 80000, rate: 4 });
  assert.equal(c.unknown, true); assert.equal(c.credit, 0);
  const s = sum({ married: true, joint: true, income: null, spouseIncome: 2000, cash: 30000 });
  assert.equal(J.evaluate(s, { deposit: 40000, rate: 4 }).incomeMissing, false); // 주택도시보증공사는 합산 소득으로 본다
  assert.equal(J.maxDeposit(s, { rate: 4 }).incomeMissing, true); // 서울보증보험은 본인 소득이 필요하다
});

test('집이 1채면 두 보증 모두 2억까지, 전세대출 이자가 DSR에 들어간다', () => {
  const one = (raw = {}) => sum({ homes: 1, ...raw });
  let r = J.evaluate(one(), { deposit: 50000, rate: 4 });
  assert.equal(r.bank.loan, 20000); assert.equal(r.bank.binding, 'cap'); assert.equal(r.other.loan, 20000);
  // 우대(90%·4.5억)는 넣지 않는다
  assert.equal(J.bankLimit(one({ income: 5000 }), { deposit: 20000, rate: 4, age: 'u35' }).loan, 16000);
  // 월 100만 원(원리금)을 갚는 대출: DSR 2,400만 − 1,200만 = 1,200만, 5%면 2.4억. 월 150만이면 600만 → 1.2억
  const loans = (monthly) => [{ kind: 'mortgage', balance: 10000, rate: 4, monthly }];
  assert.equal(J.bankLimit(one({ loans: loans(100) }), { deposit: 50000, rate: 5 }).loan, 20000);
  const b = J.bankLimit(one({ loans: loans(150) }), { deposit: 50000, rate: 5 });
  assert.equal(b.loan, 12000); assert.equal(b.binding, 'dsr');
  assert.equal(J.bankLimit(sum({ loans: loans(150) }), { deposit: 50000, rate: 5 }).limits.dsr, undefined); // 무주택은 DSR이 없다
  assert.equal(J.bankLimit(one({ income: null, spouseIncome: 5000, joint: true }), { deposit: 50000, rate: 4 }).incomeMissing, true);
});

test('전세대출이 막히는 집: 2채 이상, 세를 주고 산 적 없는 집', () => {
  assert.equal(J.access({ homes: 0 }, true), 'ok');
  assert.equal(J.access({ homes: null }, true), 'ok');
  assert.equal(J.access({ homes: 1 }, null), 'ok');
  assert.equal(J.access({ homes: 1 }, true), 'rented');
  assert.equal(J.access({ homes: 2 }, false), 'many');
});

const renew = (raw, o) => { const { s, balance } = J.renewal(sum(raw)); return { s, o: { rate: 4, balance, ...o } }; };
const held = (balance) => [{ kind: 'jeonse', balance, rate: 4, monthly: 70 }];

test('갱신: 오른 만큼만 더 내고, 추가 대출은 한도 − 지금 대출과 오른 보증금 중 작은 쪽', () => {
  let { s, o } = renew({ cash: 500, deposit: 30000, loans: held(20000) }, { current: 30000, deposit: 33000 });
  assert.equal(s.funds, 500); // 돌려받을 보증금은 넣지 않는다
  let r = J.evaluate(s, o);
  assert.equal(r.broker.fee, 0);
  assert.equal(r.plan.raise, 3000); assert.equal(r.plan.room, 3000); // 2.64억 − 2억 > 3천
  assert.equal(r.plan.more, 2500); assert.equal(r.plan.loan, 22500); assert.equal(r.plan.left, 500);
  near(r.plan.interest, 75);
  ({ s, o } = renew({ cash: 500, loans: held(24000) }, { current: 30000, deposit: 33000 }));
  r = J.evaluate(s, o); // 2.64억 − 2.4억 = 2,400만
  assert.equal(r.plan.room, 2400); assert.equal(r.plan.own, 600); assert.equal(r.plan.left, -100);
  const w = J.ways(s, { ...o, base: 3 });
  assert.equal(w.short, 100); assert.ok(w.rent.deposit >= 30000 && w.rent.deposit < 33000);
  const top = J.maxDeposit(s, o).deposit;
  const at = (deposit) => J.evaluate(s, { ...o, deposit }).plan.left;
  assert.ok(at(top) >= 0 && at(top + 1) < 0);
});

test('갱신: 그대로이거나 내려가면 더 낼 돈이 없고, 한도가 지금 대출보다 적어도 늘리지만 않는다', () => {
  let { s, o } = renew({ homes: 1, cash: 1000, loans: held(25000) }, { current: 40000, deposit: 40000 });
  let P = J.evaluate(s, o).plan;
  assert.equal(P.raise, 0); assert.equal(P.loan, 25000); assert.equal(P.left, 1000);
  P = J.evaluate(s, { ...o, deposit: 42000 }).plan;
  assert.equal(P.room, 0); assert.equal(P.left, -1000); assert.equal(P.loan, 25000);
  const h = J.halfRent(s, { ...o, deposit: 42000, conv: 5 });
  assert.equal(h.deposit, 41000); near(h.rent, 1000 * 0.05 / 12);
  assert.equal(J.renewal(sum({ loans: [{ kind: 'jeonse', monthly: 50 }] })).balance, null);
  assert.equal(J.renewal(sum()).balance, 0);
});

test('1주택자·갱신의 신용대출: 만원 단위로 모두 넣어 본 결과와 같다', () => {
  const cases = [
    [sum({ homes: 1, cash: 3000, income: 3000 }), { deposit: 26000, rate: 5 }],
    [sum({ homes: 1, cash: 2000, income: 2500, loans: [{ kind: 'mortgage', balance: 3000, rate: 4, monthly: 25 }] }), { deposit: 21500, rate: 4.7 }],
    (() => { const x = renew({ cash: 100, income: 2600, loans: held(18000) }, { current: 25000, deposit: 29000 }); return [x.s, x.o]; })(),
    (() => { const x = renew({ homes: 1, cash: 0, income: 2300, loans: held(15000) }, { current: 25000, deposit: 28000 }); return [x.s, x.o]; })(),
  ];
  for (const [s, o] of cases) {
    const got = J.withCredit(s, o);
    let best = null;
    const dsrLeft = s.profile.income * 0.4 - s.keepYear - ((o.balance || 0) * o.rate) / 100;
    for (let c = 0; c <= s.profile.income; c++) {
      if (s.profile.homes === 1 && c * 0.26 > dsrLeft + 1e-6) break;
      const left = J.evaluate({ ...s, funds: s.funds + c }, { ...o, extraInterest: c * 0.06, extraDsr: c * 0.26 }).plan.left;
      if (!best || (best.left < 0 && left > best.left)) best = { c, left };
      if (left >= 0) break;
    }
    assert.ok(Math.abs(got.left - best.left) <= 1, `${got.credit}/${got.left} vs ${best.c}/${best.left}`);
    if (best.left >= 0) assert.equal(got.credit, best.c);
  }
});

test('1주택자 갱신: 신용대출까지 더해 DSR 40%를 넘지 않는다', () => {
  const { s, o } = renew({ homes: 1, cash: 0, income: 2000, loans: held(20000) }, { current: 30000, deposit: 31500 });
  const c = J.withCredit(s, o); // 지금 전세대출 이자 800만이 이미 DSR 40%
  assert.equal(c.credit, 0); assert.equal(c.room, 0); assert.equal(c.byDsr, true); assert.equal(c.left, -1500);
});

test('1주택자 DSR: 크게 늘어난 소득은 은행이 인정하는 소득으로, 빠진 월 상환액은 알린다', () => {
  const L = require('../lib/loan');
  const p = { homes: 1, income: 5000, incomePrev: 4000, loans: [{ kind: 'mortgage', balance: 20000, rate: 4, monthly: 100 }] };
  const b = J.bankLimit(sum(p), { deposit: 30000, rate: 5 });
  assert.equal(b.dsrIncome, L.dsrIncome({ ...sum(p).profile, joint: false }).now);
  assert.equal(b.dsrMissing, false);
  const q = { ...p, loans: [{ kind: 'mortgage', balance: 20000, rate: 4 }] };
  assert.equal(J.bankLimit(sum(q), { deposit: 30000, rate: 5 }).dsrMissing, true);
  assert.equal(J.bankLimit(sum({ ...q, homes: 0 }), { deposit: 30000, rate: 5 }).dsrMissing, false);
});

test('갱신은 만원 단위로 찾는다', () => {
  const { s, o } = renew({ homes: 1, cash: 80, income: 5000, loans: held(20000) }, { current: 30000, deposit: 30100 });
  assert.equal(J.maxDeposit(s, o).deposit, 30080);
  const h = J.halfRent(s, { ...o, conv: 5 });
  assert.equal(h.cut, 20); near(h.rent, 20 * 0.05 / 12);
});
