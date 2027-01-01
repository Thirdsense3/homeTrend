const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../lib/profile');

test('normalize: 모르는 필드는 버리고 숫자는 만원 정수로', () => {
  const p = P.normalize({ cash: '12,000', income: 6500.4, homes: '0', evil: '<script>', loans: [{ kind: 'credit', balance: '3000', monthly: 80, rate: '5.25' }] });
  assert.equal(p.cash, 12000);
  assert.equal(p.income, 6500);
  assert.equal(p.homes, 0);
  assert.equal('evil' in p, false);
  assert.deepEqual(p.loans, [{ kind: 'credit', balance: 3000, rate: 5.25, monthly: 80 }]);
  assert.equal(p.v, P.VERSION);
});

test('normalize: 잘못된 값은 입력 안 함(null)이나 기본값으로', () => {
  const p = P.normalize({ cash: -5, deposit: 'abc', homes: 99, term: 33, rateType: 'x', loans: [{ kind: 'zzz', balance: 100 }, {}, null], firstTime: 'true', live: undefined });
  assert.equal(p.cash, null);
  assert.equal(p.deposit, null);
  assert.equal(p.homes, 9);
  assert.equal(p.term, 30);
  assert.equal(p.rateType, 'mixed');
  assert.deepEqual(p.loans, [{ kind: 'other', balance: 100, rate: null, monthly: null }]);
  assert.equal(p.firstTime, false); // 문자열 'true'는 받지 않는다
  assert.equal(p.live, true);
  assert.deepEqual(P.normalize(null).loans, []);
  assert.equal(P.normalize({ loans: Array(20).fill({ balance: 1 }) }).loans.length, P.LOANS_MAX);
});

test('summary: 자금·소득·기존 상환 비율', () => {
  const s = P.summary({ cash: 30000, deposit: 25000, income: 6000, spouseIncome: 4000, joint: true, homes: 0, firstTime: true, loans: [{ kind: 'credit', balance: 2000, monthly: 50 }] });
  assert.equal(s.funds, 55000);
  assert.equal(s.income, 10000);
  assert.equal(s.debt, 2000);
  assert.equal(s.debtYear, 600);
  assert.equal(s.debtRatio, 0.06);
  assert.equal(s.supported, true);
  assert.equal(s.notes.length, 0);
});

test('summary: 합산하지 않은 배우자 소득은 빼고 알려 준다', () => {
  const s = P.summary({ income: 6000, spouseIncome: 4000, homes: 0 });
  assert.equal(s.income, 6000);
  assert.ok(s.notes.some((n) => n.level === 'info'));
});

test('summary: 비어 있거나 맞지 않는 입력의 확인할 점', () => {
  const empty = P.summary({});
  assert.equal(empty.empty, true);
  assert.equal(empty.funds, null);
  assert.equal(empty.income, null);
  assert.equal(empty.debtRatio, null);
  assert.equal(empty.supported, false);
  assert.ok(empty.notes.some((n) => /주택 수/.test(n.text)));

  const s = P.summary({ homes: 1, firstTime: true, income: 5000, loans: [{ balance: 1000 }] });
  assert.equal(s.supported, false);
  assert.deepEqual(s.notes.map((n) => n.level), ['warn', 'scope', 'need']);
});

test('normalize: 신혼가구는 예·아니오·입력 안 함을 구분하고, 저장한 값을 다시 읽어도 같다', () => {
  assert.equal(P.normalize({}).newlywed, null);
  assert.equal(P.normalize({ newlywed: '' }).newlywed, null);
  assert.equal(P.normalize({ newlywed: 'yes' }).newlywed, true);
  assert.equal(P.normalize({ newlywed: 'no' }).newlywed, false);
  const p = P.normalize({ newlywed: 'no', assets: '51,100' });
  assert.deepEqual(P.normalize(JSON.parse(JSON.stringify(p))), p);
  assert.equal(p.assets, 51100);
});

test('summary: 지금 전세대출은 돌려받을 보증금에서 갚는다. 이미 뺐다고 답하면 빼지 않는다', () => {
  const raw = { cash: 5000, deposit: 20000, income: 6000, homes: 0, loans: [{ kind: 'jeonse', balance: 15000, monthly: 50 }, { kind: 'credit', balance: 1000, monthly: 30 }] };
  let s = P.summary(raw);
  assert.equal(s.funds, 10000); assert.equal(s.repay, 15000); assert.equal(s.askNet, true);
  assert.equal(s.debtYear, 960); assert.equal(s.keepYear, 360); // 갚을 전세대출은 새 대출 심사에서 빠진다
  assert.equal(P.summary({ ...raw, depositNet: 'no' }).funds, 10000);
  s = P.summary({ ...raw, depositNet: 'yes' });
  assert.equal(s.funds, 25000); assert.equal(s.repay, 0); assert.equal(s.askNet, true); assert.equal(s.keepYear, 360);
  s = P.summary({ ...raw, deposit: null }); // 돌려받을 보증금을 넣지 않으면 예전처럼 본다
  assert.equal(s.funds, 5000); assert.equal(s.askNet, false); assert.equal(s.keepYear, 960);
});

test('summary: 전세대출 잔액을 모르면 빼지 않고 묻고, 보증금보다 많으면 알린다', () => {
  const s = P.summary({ deposit: 20000, income: 6000, homes: 0, loans: [{ kind: 'jeonse', monthly: 50 }] });
  assert.equal(s.funds, 20000); assert.equal(s.keepYear, 600);
  assert.ok(s.notes.some((n) => n.level === 'need' && /잔액/.test(n.text)));
  const over = P.summary({ deposit: 5000, income: 6000, homes: 0, loans: [{ kind: 'jeonse', balance: 15000 }] });
  assert.equal(over.funds, 0); // 음수가 되지 않는다
  assert.match(over.notes[1].text, /10,000만 원/);
  assert.deepEqual(over.notes.map((n) => n.level), ['need', 'warn']); // 다 못 갚으면 월 상환액도 필요하다
});

test('summary: 다 갚지 못하는 전세대출은 계속 갚는 대출로 보고, 보증금 0원도 입력값이다', () => {
  const loans = [{ kind: 'jeonse', balance: 20000, monthly: 80 }];
  let s = P.summary({ cash: 5000, deposit: 10000, income: 6000, homes: 0, loans });
  assert.equal(s.funds, 0); assert.equal(s.repay, 15000); assert.equal(s.keepYear, 960);
  s = P.summary({ cash: 20000, deposit: 0, depositNet: 'yes', income: 6000, homes: 0, loans });
  assert.equal(s.funds, 20000); assert.equal(s.askNet, true); assert.equal(s.keepYear, 0);
  s = P.summary({ deposit: 30000, homes: 0, loans: [{ kind: 'jeonse', balance: 5000, monthly: 20 }, { kind: 'jeonse', balance: 7000, monthly: 30 }] });
  assert.equal(s.funds, 18000); assert.equal(s.keepYear, 0);
  assert.equal(P.summary({ deposit: 30000, homes: 0, loans: [{ kind: 'jeonse', balance: 0, monthly: 80 }] }).keepYear, 960); // 잔액 0원이면 갚을 것이 없다
});
