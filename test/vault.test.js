// 내 조건 암호화 (로드맵 22번 2단계, lib/vault.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../lib/vault');

const ID = 'x:profile';
const PROFILE = { v: 1, cash: 35000, deposit: 20000, income: 7200, loans: [{ kind: 'credit', balance: 3000, rate: 5.1, monthly: 60 }], homes: 0, firstTime: true };
// 테스트는 반복 횟수를 낮춰 빠르게 돈다 (isBox는 ITER 미만을 거부하므로 open 검사 전에 상자만 따로 만든다)
const setup = async (pw = 'correct horse', it = V.ITER) => {
  const salt = V.newSalt();
  return { key: await V.deriveKey(pw, salt, it), salt, it };
};

test('왕복: 같은 비밀번호·salt면 다른 기기(새로 만든 키)에서도 열린다', async () => {
  const k = await setup();
  const box = await V.seal(k.key, k, ID, PROFILE);
  assert.ok(V.isBox(box));
  assert.deepEqual(Object.keys(box).sort(), ['ct', 'it', 'iv', 'salt', 'v']);
  const other = await V.deriveKey('correct horse', box.salt, box.it);
  assert.deepEqual(await V.open(other, ID, box), PROFILE);
});

test('평문이 암호문 상자에 드러나지 않고, 같은 값도 매번 다른 암호문이 된다', async () => {
  const k = await setup();
  const a = await V.seal(k.key, k, ID, PROFILE);
  const b = await V.seal(k.key, k, ID, PROFILE);
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.ct, b.ct);
  const text = JSON.stringify(a);
  for (const s of ['35000', '7200', 'credit', 'cash', 'correct horse']) assert.ok(!text.includes(s), s);
});

test('틀린 비밀번호, 바뀐 암호문, 다른 항목 id로는 열리지 않는다', async () => {
  const k = await setup();
  const box = await V.seal(k.key, k, ID, PROFILE);
  const wrong = await V.deriveKey('wrong horse', box.salt, box.it);
  await assert.rejects(V.open(wrong, ID, box), /열 수 없음/);
  const flip = (s, i) => s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A') + s.slice(i + 1);
  await assert.rejects(V.open(k.key, ID, { ...box, ct: flip(box.ct, 3) }), /열 수 없음/);
  await assert.rejects(V.open(k.key, ID, { ...box, iv: flip(box.iv, 0) }), /열 수 없음/);
  await assert.rejects(V.open(k.key, 'x:weights', box), /열 수 없음/);
});

test('상자 형식: 반복 횟수·길이·글자를 검사한다', async () => {
  const k = await setup();
  const box = await V.seal(k.key, k, ID, PROFILE);
  assert.ok(V.isBox(box));
  for (const bad of [
    { ...box, v: 2 }, { ...box, it: 1000 }, { ...box, it: V.ITER_MAX + 1 }, { ...box, salt: box.salt + 'A' },
    { ...box, iv: '!'.repeat(16) }, { ...box, ct: 'A'.repeat(V.MAX_CT + 1) }, { ...box, ct: 'AAAA' }, null, [box],
  ]) assert.equal(V.isBox(bad), false, JSON.stringify(bad)?.slice(0, 40));
  await assert.rejects(V.open(k.key, ID, { ...box, it: 1000 }), /형식/);
});

test('너무 큰 값은 암호화하지 않는다', async () => {
  const k = await setup();
  await assert.rejects(V.seal(k.key, k, ID, { memo: 'x'.repeat(V.MAX_CT) }), /너무 커요/);
});

test('키는 내보낼 수 없다', async () => {
  const k = await setup();
  assert.equal(k.key.extractable, false);
  await assert.rejects(globalThis.crypto.subtle.exportKey('raw', k.key));
});
