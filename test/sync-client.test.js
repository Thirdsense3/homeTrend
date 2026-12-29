// 브라우저의 동기화 로직(public/app.js의 sync)을 Node VM에서 실행하고, 서버는 sync.mjs 규칙으로 흉내 낸다
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const an = require('../lib/analyze');

const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');

// 내 조건 암호화 동기화 (profileStore·profileVault)는 app.js 뒤쪽에 있어 그 부분만 잘라 붙인다. IndexedDB는 없어 키는 메모리에만 둔다
const profileSource = source.slice(source.indexOf('// 내 재무 프로필 (로드맵 22번)'), source.indexOf('const pfMoney'));

function browser(fetch, { Vault = require('../lib/vault') } = {}) {
  const storage = {};
  const ctx = {
    window: { Analyze: an, Profile: require('../lib/profile'), Score: require('../lib/score'), Memo: require('../lib/memo'), Vault }, console, setTimeout, clearTimeout, fetch,
    document: { getElementById: () => null, addEventListener: () => {}, dispatchEvent: () => {} },
    localStorage: { getItem: (k) => storage[k] ?? null, setItem: (k, v) => { storage[k] = String(v); }, removeItem: (k) => { delete storage[k]; } },
    location: { hash: '#/' }, route: () => {}, regionOf: () => null, Event: class { constructor(t) { this.type = t; } },
  };
  // 좋아요한 지역(regionLikes)은 app.js 뒤쪽에 있어 같은 동작으로 둔다
  vm.runInNewContext(`${source.slice(0, source.indexOf('function sparkline'))}
    const regionLikes = {
      list() { try { const v = JSON.parse(localStorage.getItem('homeTrend.regionLikes')); return Array.isArray(v) ? v : []; } catch (_) { return []; } },
      save(list, quiet) { localStorage.setItem('homeTrend.regionLikes', JSON.stringify(list)); if (!quiet) sync.schedule(); },
    };
    ${profileSource}
    state.meta = { api: 'https://api.test', buildNo: 100 };
    globalThis.result = { sync, watch, regionLikes, sealed, profileStore, profileVault, weightStore, weightVault, vaultKey, vaults, memoStore, memoVaults, memoId, SYNC_BATCH };`, ctx);
  return { ...ctx.result, storage };
}

// sync.mjs 규칙으로 동작하는 메모리 서버
async function server() {
  const S = await import('../infra/functions/sync/sync.mjs');
  const db = new Map();
  const sizes = [];
  const hooks = []; // 요청을 처리하기 전에 한 번씩 부른다 (요청 중 다른 기기·이 기기 변경 흉내)
  const fetch = async (url, { body }) => {
    await hooks.shift()?.();
    const op = url.split('/').pop();
    const reply = (status, j) => ({ ok: status < 300, status, statusText: String(status), json: async () => j });
    try {
      const r = S.parseRequest(body, { needCode: op !== 'create' });
      sizes.push(r.changes.length);
      if (op === 'create') { const { doc } = S.apply(S.emptyDoc(), r.changes); const code = S.newCode(); db.set(code, doc); return reply(200, { code, ...S.view(doc) }); }
      const doc = db.get(r.code);
      if (!doc) return reply(404, { error: 'code' });
      if (r.changes.length && S.isStale(doc, r.base)) return reply(200, { stale: true, ...S.view(doc) });
      const { doc: next, conflicts } = S.apply(doc, r.changes);
      db.set(r.code, next);
      return reply(200, { ...S.view(next), conflicts });
    } catch (e) {
      return reply(e.status || 500, { error: e.message });
    }
  };
  return { S, db, sizes, hooks, fetch };
}

const likes = (from, n) => Array.from({ length: n }, (_, i) => String(from + i));
const live = (doc) => Object.entries(doc.items).filter(([, it]) => !it.d).map(([id]) => id).sort();
const settle = async (b) => { while (b.sync.busy) await b.sync.busy; };

test('이전 코드의 늦은 404는 새로 연결한 코드를 끊지 않는다', async () => {
  let release;
  const b = browser((url, { body }) => {
    if (JSON.parse(body).code === 'old') return new Promise((ok) => { release = () => ok({ ok: false, status: 404, statusText: '404', json: async () => ({ error: 'code' }) }); });
    throw new Error('unexpected');
  });
  b.storage['homeTrend.sync'] = JSON.stringify({ code: 'old', rev: 1, snap: {} });
  const running = b.sync.run();
  // 요청이 끝나기 전에 다른 코드로 연결
  b.storage['homeTrend.sync'] = JSON.stringify({ code: 'new', rev: 3, snap: {} });
  release();
  await running;
  assert.equal(b.sync.conf()?.code, 'new');
});

test('변경이 서버 한도를 넘으면 삭제부터 나눠 보내고, 아직 보내지 않은 변경은 지키며 끝까지 맞춘다', async () => {
  const srv = await server();
  const b = browser(srv.fetch);
  b.regionLikes.save(likes(10000, 150), true);
  await b.sync.create();
  // 오프라인에서 150개를 모두 지우고 새 151개로 바꿈 → 변경 301건 (서버 MAX_CHANGES 300 초과)
  b.regionLikes.save(likes(20000, 151), true);
  assert.equal(b.sync.pending(b.sync.conf()).length, 301);
  srv.sizes.length = 0;
  await b.sync.run();
  await settle(b);
  const [code] = srv.db.keys();
  assert.deepEqual(live(srv.db.get(code)), likes(20000, 151).map((c) => `r:${c}`).sort());
  assert.deepEqual([...b.regionLikes.list()].sort(), likes(20000, 151));
  assert.equal(b.sync.pending(b.sync.conf()).length, 0);
  assert.ok(srv.sizes.every((n) => n <= b.SYNC_BATCH), `요청별 변경 수 ${srv.sizes}`);
  assert.ok(srv.sizes.length >= 4);
});

test('오래된 기기: 나눠 보내야 할 만큼 변경이 많아도 남은 묶음까지 모두 확인을 받는다', async () => {
  const srv = await server();
  const b = browser(srv.fetch);
  b.regionLikes.save(['11110'], true);
  await b.sync.create();
  const [code] = srv.db.keys();
  const doc = srv.db.get(code);
  srv.db.set(code, { ...doc, purged: doc.rev + 5, rev: doc.rev + 5 }); // 그 뒤 다른 기기가 지운 삭제 표시가 정리됨
  b.regionLikes.save(['11110', ...likes(30000, 150)], true);
  await b.sync.run();
  await settle(b);
  assert.equal(b.sync.held()?.reason, 'stale');
  assert.equal(b.sync.held().changes.length, 150);
  assert.deepEqual([...b.regionLikes.list()], ['11110']); // 서버 목록을 먼저 받고, 확인 전에는 보내지 않음
  assert.deepEqual(live(srv.db.get(code)), ['r:11110']);
});

const apt = (i, area) => ({ code: '11110', key: `동|단지${String(i).padStart(3, '0')}`, name: `단지${String(i).padStart(3, '0')}`, area });
const wid = (i) => `w:11110:동|단지${String(i).padStart(3, '0')}`;
// 다른 기기의 변경: 서버에 직접 적용
const otherDevice = (srv, id, v) => {
  const [code] = srv.db.keys();
  const doc = srv.db.get(code);
  srv.db.set(code, srv.S.apply(doc, [{ id, v, from: doc.items[id]?.r || 0 }]).doc);
};

test('나눠 보낼 때 남은 묶음도 원래 기준 리비전으로 보내 다른 기기의 변경을 덮어쓰지 않는다', async () => {
  const srv = await server();
  const b = browser(srv.fetch);
  b.watch.save(Array.from({ length: 101 }, (_, i) => apt(i, '84')), true);
  await b.sync.create();
  otherDevice(srv, wid(100), { name: '단지100', area: '120' });
  b.watch.save(Array.from({ length: 101 }, (_, i) => apt(i, '60')), true);
  await b.sync.run();
  await settle(b);
  const [code] = srv.db.keys();
  assert.equal(srv.db.get(code).items[wid(100)].v.area, '120');
  assert.equal(srv.db.get(code).items[wid(0)].v.area, '60');
  assert.equal(b.sync.held()?.reason, 'conflict');
  assert.deepEqual(JSON.parse(JSON.stringify(b.sync.held().changes.map((x) => [x.id, x.v.area]))), [[wid(100), '60']]);
  assert.equal(b.watch.list().find((w) => w.name === '단지100').area, '120'); // 서버 값을 보여 줌
  assert.equal(b.sync.pending(b.sync.conf()).length, 0);
  // 다시 적용하면 지금 서버 리비전으로 보내 적용된다
  b.sync.applyHeld();
  await settle(b);
  assert.equal(srv.db.get(code).items[wid(100)].v.area, '60');
});

test('요청 중에 이 기기에서 바꾼 항목도 원래 기준으로 보내 충돌을 판정한다', async () => {
  const srv = await server();
  const b = browser(srv.fetch);
  b.watch.save([apt(1, '84'), apt(2, '84')], true);
  await b.sync.create();
  otherDevice(srv, wid(2), { name: '단지002', area: '120' }); // 다른 기기가 먼저 바꿈
  b.watch.save([apt(1, '60'), apt(2, '84')], true);
  srv.hooks.push(() => { b.watch.setArea('11110', '동|단지002', '59'); }); // 첫 요청이 오가는 동안 이 기기에서도 바꿈
  await b.sync.run();
  await settle(b);
  await b.sync.run(); // 요청 중 바꾼 값은 저장 뒤 잠시 모았다 보낸다
  await settle(b);
  const [code] = srv.db.keys();
  assert.equal(srv.db.get(code).items[wid(1)].v.area, '60');
  assert.equal(srv.db.get(code).items[wid(2)].v.area, '120');
  assert.deepEqual(JSON.parse(JSON.stringify(b.sync.held()?.changes.map((x) => [x.id, x.v.area]))), [[wid(2), '59']]);
});

// 암호문 항목 (로드맵 22번 2단계): 브라우저 동기화는 상자를 다른 항목처럼 맞추기만 하고, 여는 일은 onSealed에 넘긴다
const sbox = (c) => ({ v: 1, it: 600000, salt: 'A'.repeat(22), iv: 'B'.repeat(16), ct: c.repeat(30) });

test('암호문 항목: 이 기기 상자를 보내고, 다른 기기 상자를 받으면 onSealed로 알린다', async () => {
  const srv = await server();
  const b = browser(srv.fetch);
  b.storage['homeTrend.profile'] = JSON.stringify({ cash: 35000 }); // 평문은 동기화 목록에 들어가지 않는다
  b.sealed.set('x:profile', sbox('A'), true);
  await b.sync.create();
  const [code] = srv.db.keys();
  assert.deepEqual(srv.db.get(code).items['x:profile'].v, sbox('A'));
  assert.ok(!JSON.stringify(srv.db.get(code)).includes('35000'));
  const seen = [];
  b.sync.onSealed = (ids) => seen.push(...ids);
  otherDevice(srv, 'x:profile', sbox('B'));
  await b.sync.run();
  await settle(b);
  assert.deepEqual([...seen], ['x:profile']);
  assert.deepEqual(JSON.parse(JSON.stringify(b.sealed.get('x:profile'))), sbox('B'));
  assert.equal(b.sync.pending(b.sync.conf()).length, 0);
});

test('암호문 항목: 같은 상자를 두 기기가 바꾸면 충돌로 확인을 받고, 연결을 끊으면 받은 상자를 지운다', async () => {
  const srv = await server();
  const b = browser(srv.fetch);
  b.sealed.set('x:profile', sbox('A'), true);
  await b.sync.create();
  otherDevice(srv, 'x:profile', sbox('B'));
  b.sealed.set('x:profile', sbox('C'));
  await b.sync.run();
  await settle(b);
  assert.equal(b.sync.held()?.reason, 'conflict');
  assert.equal(b.sync.held().changes[0].name, '내 조건 (암호화)');
  assert.deepEqual(JSON.parse(JSON.stringify(b.sealed.get('x:profile'))), sbox('B')); // 서버 값을 보여 준다
  b.sync.applyHeld();
  await settle(b);
  const [code] = srv.db.keys();
  assert.deepEqual(srv.db.get(code).items['x:profile'].v, sbox('C'));
  b.sync.unlink();
  assert.equal(b.sealed.get('x:profile'), null);
});

test('본문 크기로도 나눠 보낸다', async () => {
  const srv = await server();
  const b = browser(srv.fetch);
  await b.sync.create();
  const big = (c) => ({ ...sbox(c), ct: c.repeat(16 * 1024) });
  for (const c of 'ABCDE') b.sealed.set(`x:memo:11110:단지${c}`, big(c), true);
  srv.sizes.length = 0;
  await b.sync.run();
  await settle(b);
  assert.ok(srv.sizes.length >= 2, `요청별 변경 수 ${srv.sizes}`);
  assert.equal(b.sync.pending(b.sync.conf()).length, 0);
});

// 리뷰 #71: 암호화가 끝나기 전에 다른 기기 상자를 받는 경우, 연결 해제 뒤 모두 지우기
const V = require('../lib/vault');
const plain = (x) => JSON.parse(JSON.stringify(x));
// 같은 비밀번호로 연결한 두 기기 중 이 기기(b). seal을 멈춰 둘 수 있다
async function vaultDevice() {
  const srv = await server();
  let gate = null;
  const Vault = { ...V, seal: async (...a) => { if (gate) await gate(); return V.seal(...a); } };
  const b = browser(srv.fetch, { Vault });
  const salt = V.newSalt();
  const k = { key: await V.deriveKey('correct horse', salt, V.ITER), salt, it: V.ITER };
  b.profileVault.key = k;
  b.profileStore.set({ cash: 100 }); // 연결 전이라 암호화하지 않는다
  await b.sync.create(); // onConnected → 암호화한다
  await b.profileVault.chain;
  await b.sync.run(); // 1.5초 모으기를 기다리지 않고 바로 보낸다
  await settle(b);
  const pause = () => {
    let entered, release;
    const inside = new Promise((ok) => { entered = ok; });
    gate = () => { gate = null; entered(); return new Promise((ok) => { release = ok; }); };
    return { inside, release: () => release() };
  };
  const serverProfile = async () => {
    const [code] = srv.db.keys();
    const it = srv.db.get(code).items['x:profile'];
    return it && !it.d ? V.open(k.key, 'x:profile', it.v) : null;
  };
  const sealFor = (p) => V.seal(k.key, k, 'x:profile', p);
  return { srv, b, k, pause, serverProfile, sealFor };
}

test('암호화하는 동안 다른 기기의 내 조건을 받으면 덮어쓰지 않고 충돌로 보류한다', async () => {
  const { srv, b, pause, serverProfile, sealFor } = await vaultDevice();
  assert.equal((await serverProfile()).cash, 100);
  const p = pause();
  b.profileStore.set({ cash: 200 }); // 리비전 1을 보고 고침. 암호화가 끝나기 전에 멈춘다
  await p.inside;
  otherDevice(srv, 'x:profile', await sealFor({ cash: 300 })); // 다른 기기가 리비전 2로 바꿈
  await b.sync.run(); // 받음 → 상자 교체, absorb가 대기열에 들어감
  await settle(b);
  p.release();
  await b.profileVault.chain;
  await settle(b);
  assert.equal((await serverProfile()).cash, 300); // 서버의 다른 기기 값은 그대로
  assert.equal(b.profileStore.get().cash, 300); // 받은 값을 보여 준다
  assert.equal(b.sync.pending(b.sync.conf()).length, 0); // 확인 없이 보낼 변경이 없다
  const held = b.sync.held();
  assert.equal(held?.reason, 'conflict');
  assert.deepEqual(plain(held.changes.map((c) => c.id)), ['x:profile']);
  assert.equal((await V.open(b.profileVault.key.key, 'x:profile', plain(held.changes[0].v))).cash, 200);
  // 다시 적용하면 지금 서버 리비전으로 보내 이 기기 값이 된다
  b.sync.applyHeld();
  await b.profileVault.chain;
  await settle(b);
  assert.equal((await serverProfile()).cash, 200);
  assert.equal(b.profileStore.get().cash, 200);
});

test('이 기기가 보낸 상자가 받아들여지는 동안 또 고쳐도 충돌로 보지 않는다', async () => {
  const { b, pause, serverProfile } = await vaultDevice();
  b.profileStore.set({ cash: 200 });
  await b.profileVault.chain;
  const p = pause();
  b.profileStore.set({ cash: 250 });
  await p.inside;
  await b.sync.run(); // 200 상자를 보냄 → 리비전만 오르고 상자는 그대로
  await settle(b);
  p.release();
  await b.profileVault.chain;
  await settle(b);
  await b.sync.run();
  await settle(b);
  assert.equal(b.sync.held(), null);
  assert.equal((await serverProfile()).cash, 250);
});

test('모두 지우기: 연결을 끊은 뒤에도 마지막으로 맞춘 사본까지 지운다', async () => {
  const { b } = await vaultDevice();
  assert.ok(b.storage['homeTrend.vaultBase']?.includes('100'));
  b.sync.unlink();
  b.profileStore.clear();
  await b.profileVault.chain;
  assert.equal(b.storage['homeTrend.profile'], undefined);
  // 평문 사본은 없고, 남는 건 암호문 기준 상자뿐이다
  const base = JSON.parse(b.storage['homeTrend.vaultBase'] || 'null');
  assert.equal(base?.p ?? null, null);
  assert.ok(!Object.keys(base || {}).some((k) => !['p', 'box'].includes(k)));
});

test('모두 지우기: 동기화가 켜져 있으면 빈 내 조건을 다른 기기에도 보낸다', async () => {
  const { b, serverProfile } = await vaultDevice();
  b.profileStore.clear();
  await b.profileVault.chain;
  await b.sync.run();
  await settle(b);
  const got = await serverProfile();
  assert.equal(got.cash, null);
  assert.ok(require('../lib/profile').isEmpty(got));
  assert.equal(JSON.parse(b.storage['homeTrend.vaultBase']).p.cash, null);
  assert.equal(b.sync.held(), null);
});

// 리뷰 #71 두 번째: 100 → 200 암호화를 멈춘 사이 다른 기기가 300을 저장하고, 이 기기에서 250을 더 입력하는 두 순서
async function typedDuringConflict(order) {
  const d = await vaultDevice();
  const { srv, b, pause, sealFor } = d;
  const p = pause();
  b.profileStore.set({ cash: 200 });
  await p.inside;
  otherDevice(srv, 'x:profile', await sealFor({ cash: 300 }));
  if (order === 'before') { b.profileStore.set({ cash: 250 }); await b.sync.run(); await settle(b); }
  else { await b.sync.run(); await settle(b); b.profileStore.set({ cash: 250 }); }
  p.release();
  await b.profileVault.chain;
  await b.sync.run();
  await settle(b);
  await b.profileVault.chain;
  return d;
}
for (const [order, label] of [['before', '서버 응답 전에'], ['after', '서버 응답 뒤에']]) {
  test(`암호화를 기다리는 동안 다른 기기 값을 받고 ${label} 또 입력해도, 확인 전에는 서버 값을 지키고 마지막 입력을 보류한다`, async () => {
    const { b, serverProfile } = await typedDuringConflict(order);
    assert.equal((await serverProfile()).cash, 300);
    assert.equal(b.sync.pending(b.sync.conf()).length, 0);
    const held = b.sync.held();
    assert.deepEqual(plain(held?.changes.map((c) => c.id)), ['x:profile']);
    assert.equal((await V.open(b.profileVault.key.key, 'x:profile', plain(held.changes[0].v))).cash, 250);
    b.sync.applyHeld();
    await b.profileVault.chain;
    await b.sync.run();
    await settle(b);
    await b.profileVault.chain;
    assert.equal((await serverProfile()).cash, 250);
    assert.equal(b.profileStore.get().cash, 250);
    assert.equal(b.sync.held(), null);
  });
}

test('다른 기기 없이 연달아 입력하면 암호화가 밀려도 충돌 없이 마지막 값을 보낸다', async () => {
  const { b, pause, serverProfile } = await vaultDevice();
  const p = pause();
  b.profileStore.set({ cash: 200 });
  await p.inside;
  b.profileStore.set({ cash: 250 });
  b.profileStore.set({ cash: 275 });
  p.release();
  await b.profileVault.chain;
  await b.sync.run();
  await settle(b);
  assert.equal(b.sync.held(), null);
  assert.equal((await serverProfile()).cash, 275);
});

// 로드맵 26번: 점수 가중치도 같은 비밀번호로 맞춘다
const serverWeights = (srv, k) => { const [code] = srv.db.keys(); const it = srv.db.get(code).items['x:weights']; return it && !it.d ? V.open(k.key, 'x:weights', it.v) : null; };
const flush = async (b) => { await b.vaultKey.chain; await b.sync.run(); await settle(b); await b.vaultKey.chain; };

test('가중치: 고친 뒤에만 암호화해 보내고, 다른 기기 값을 받는다', async () => {
  const { srv, b, k } = await vaultDevice();
  assert.equal(serverWeights(srv, k), null);
  b.weightStore.set({ price: 5 });
  await flush(b);
  assert.equal((await serverWeights(srv, k)).price, 5);
  assert.ok(!JSON.stringify([...srv.db.values()]).includes('jeonse'));
  otherDevice(srv, 'x:weights', await V.seal(k.key, k, 'x:weights', { price: 1 }));
  await flush(b);
  assert.equal(b.weightStore.get().price, 1);
  assert.equal(b.sync.held(), null);
  assert.equal(b.profileStore.get().cash, 100);
});

test('가중치: 두 기기가 따로 고치면 받은 값을 두고 확인을 기다린다', async () => {
  const { srv, b, k } = await vaultDevice();
  b.weightStore.set({ price: 5 });
  await flush(b);
  otherDevice(srv, 'x:weights', await V.seal(k.key, k, 'x:weights', { price: 1 }));
  b.weightStore.set({ price: 4 });
  await flush(b);
  assert.equal((await serverWeights(srv, k)).price, 1);
  assert.deepEqual(plain(b.sync.held().changes.map((c) => c.id)), ['x:weights']);
  b.sync.applyHeld();
  await flush(b);
  assert.equal((await serverWeights(srv, k)).price, 4);
});

test('비밀번호 바꾸기: 두 상자를 새 키로 바꾸고, 다른 기기는 새 비밀번호로 둘 다 받는다', async () => {
  const { srv, b } = await vaultDevice();
  b.weightStore.set({ price: 5 });
  await flush(b);
  await b.vaults.setPassword('new password 1');
  await flush(b);
  const c = browser(srv.fetch);
  await c.sync.link([...srv.db.keys()][0]);
  await c.vaultKey.chain;
  assert.equal(c.vaults.locked(), true);
  await assert.rejects(c.vaults.unlock('correct horse'), /맞지 않아요/);
  await c.vaults.unlock('new password 1');
  await flush(c);
  assert.equal(c.vaults.locked(), false);
  assert.equal(c.weightStore.get().price, 5);
  assert.equal(c.profileStore.get().cash, 100);
});

test('한쪽 상자만 새 비밀번호로 바뀐 경우(예전 화면을 연 기기): 새 비밀번호를 넣으면 다른 상자도 새 키로 맞춘다', async () => {
  const { srv, b } = await vaultDevice();
  b.weightStore.set({ price: 5 });
  await flush(b);
  const salt = V.newSalt();
  const k2 = { key: await V.deriveKey('new password 2', salt, V.ITER), salt, it: V.ITER };
  otherDevice(srv, 'x:profile', await V.seal(k2.key, k2, 'x:profile', { cash: 300 }));
  await flush(b);
  assert.equal(b.vaults.locked(), true);
  await b.vaults.unlock('new password 2');
  await flush(b);
  assert.equal(b.vaults.locked(), false);
  assert.equal(b.profileStore.get().cash, 300);
  assert.equal(b.weightStore.get().price, 5);
  assert.equal((await serverWeights(srv, k2)).price, 5);
});

// 리뷰 #83: 비밀번호를 바꾼 뒤 예전 키가 되살아나거나, 이전 코드의 키로 새 코드에 보내는 경우
const heldBox = (b, id) => plain(b.sync.held()?.changes.find((c) => c.id === id)?.v);
// 두 기기가 가중치를 따로 고쳐 4가 보류된 상태 (서버는 1)
async function heldWeights() {
  const d = await vaultDevice();
  const { srv, b, k } = d;
  b.weightStore.set({ price: 5 });
  await flush(b);
  otherDevice(srv, 'x:weights', await V.seal(k.key, k, 'x:weights', { price: 1 }));
  b.weightStore.set({ price: 4 });
  await flush(b);
  assert.ok(heldBox(b, 'x:weights'));
  return d;
}

test('비밀번호를 바꾸면 기다리던 암호문도 새 키로 바꿔, 적용해도 예전 비밀번호가 되살아나지 않는다', async () => {
  const { srv, b, k } = await heldWeights();
  await b.vaults.setPassword('new password 1');
  await flush(b);
  assert.notEqual(heldBox(b, 'x:weights').salt, k.salt);
  b.sync.applyHeld();
  await flush(b);
  assert.equal(b.vaults.locked(), false);
  assert.equal(b.sync.held(), null);
  assert.equal(b.weightStore.get().price, 4);
  assert.equal((await serverWeights(srv, b.vaultKey.key)).price, 4);
  await assert.rejects(b.vaults.unlock('correct horse'));
});

test('다른 기기가 비밀번호를 바꿨으면 예전 키로 만든 보류 값은 보내지 않고, 새 비밀번호를 넣은 뒤 적용된다', async () => {
  const { srv, b } = await heldWeights();
  const c = browser(srv.fetch);
  await c.sync.link([...srv.db.keys()][0]);
  await c.vaults.unlock('correct horse');
  await flush(c);
  await c.vaults.setPassword('new password 1');
  await flush(c);
  await flush(b);
  assert.equal(b.vaults.locked(), true);
  b.sync.applyHeld();
  await flush(b);
  assert.ok(heldBox(b, 'x:weights'), '계속 기다린다');
  assert.equal((await serverWeights(srv, c.vaultKey.key)).price, 1);
  await b.vaults.unlock('new password 1');
  b.sync.applyHeld();
  await flush(b);
  assert.equal((await serverWeights(srv, c.vaultKey.key)).price, 4);
  assert.equal(b.sync.held(), null);
});

test('비밀번호를 바꾼 상자가 서버에서 충돌하면, 바꾼 기기는 확인한 뒤 새 비밀번호를 적용할 수 있다', async () => {
  const { srv, b, sealFor, serverProfile } = await vaultDevice();
  otherDevice(srv, 'x:profile', await sealFor({ cash: 300 })); // 아직 받지 못한 다른 기기의 변경
  await b.vaults.setPassword('new password 1');
  await flush(b);
  assert.equal((await serverProfile()).cash, 300);
  assert.equal(b.vaults.locked(), true);
  b.sync.applyHeld();
  await flush(b);
  assert.equal(b.vaults.locked(), false);
  assert.equal(b.sync.held(), null);
  await assert.rejects(serverProfile());
});

test('키를 만드는 동안 다른 기기의 상자를 받으면 비밀번호를 바꾸지 않고 다시 하게 한다', async () => {
  const { srv, b, k, pause, sealFor } = await vaultDevice();
  const p = pause();
  const changing = b.vaults.setPassword('new password 1');
  await p.inside;
  otherDevice(srv, 'x:profile', await sealFor({ cash: 300 }));
  await b.sync.run();
  await settle(b);
  p.release();
  await assert.rejects(changing, /다시 해 주세요/);
  await flush(b);
  assert.equal(b.vaultKey.key.salt, k.salt);
  assert.equal(b.vaults.locked(), false);
  assert.equal(b.profileStore.get().cash, 300);
});

test('가중치만 예전 비밀번호로 잠겼으면, 예전 비밀번호를 넣어도 지금 비밀번호를 지킨다', async () => {
  const { srv, b, k } = await vaultDevice();
  await b.vaults.setPassword('new password 1');
  await flush(b);
  const now = b.vaultKey.key;
  otherDevice(srv, 'x:weights', await V.seal(k.key, k, 'x:weights', { price: 1 })); // 비밀번호가 바뀐 걸 모르는 기기
  await flush(b);
  assert.equal(b.vaults.locked(), true);
  await b.vaults.unlock('correct horse');
  await flush(b);
  assert.equal(b.vaults.locked(), false);
  assert.equal(b.vaultKey.key.salt, now.salt);
  assert.equal((await serverWeights(srv, now)).price, 1);
  assert.equal(b.weightStore.get().price, 1);
});

// 다른 비밀번호를 쓰는 다른 코드
async function otherCode(srv, items) {
  const salt = V.newSalt();
  const k = { key: await V.deriveKey('other password', salt, V.ITER), salt, it: V.ITER };
  const changes = [];
  for (const [id, p] of Object.entries(items)) changes.push({ id, v: await V.seal(k.key, k, id, p), from: 0 });
  const code = srv.S.newCode();
  srv.db.set(code, srv.S.apply(srv.S.emptyDoc(), changes).doc);
  return { k, code };
}

test('다른 코드로 연결하면 비밀번호를 넣기 전에는 이전 키로 아무것도 보내지 않고, 넣은 뒤에는 바뀌는 값을 묻는다', async () => {
  const { srv, b } = await vaultDevice();
  b.weightStore.set({ price: 5 });
  await flush(b);
  const { k, code } = await otherCode(srv, { 'x:profile': { cash: 300 } });
  b.sync.unlink();
  await b.sync.link(code);
  await flush(b);
  b.weightStore.set({ price: 4 });
  await flush(b);
  assert.equal(b.vaults.locked(), true);
  assert.deepEqual(live(srv.db.get(code)), ['x:profile']);
  await b.vaults.unlock('other password');
  await flush(b);
  assert.equal((await V.open(k.key, 'x:weights', srv.db.get(code).items['x:weights'].v)).price, 4);
  assert.equal(b.profileStore.get().cash, 300);
  assert.equal((await V.open(k.key, 'x:profile', heldBox(b, 'x:profile'))).cash, 100); // 이전 코드에서 쓰던 값은 확인을 기다린다
});

test('암호화하는 동안 다른 코드로 연결하면 이전 입력을 새 코드로 보내지 않는다', async () => {
  const { srv, b, pause } = await vaultDevice();
  const { code } = await otherCode(srv, { 'x:weights': { price: 2 } });
  const p = pause();
  b.profileStore.set({ cash: 777 });
  await p.inside;
  b.sync.unlink();
  await b.sync.link(code);
  p.release();
  await flush(b);
  assert.deepEqual(live(srv.db.get(code)), ['x:weights']);
});

test('코드를 재발급하는 동안 고친 값도 새 코드로 보낸다', async () => {
  const { srv, b, k, pause } = await vaultDevice();
  const p = pause();
  b.profileStore.set({ cash: 200 });
  await p.inside;
  const conf = JSON.parse(b.storage['homeTrend.sync']);
  const [old] = srv.db.keys();
  const next = srv.S.newCode();
  srv.db.set(next, srv.db.get(old));
  srv.db.delete(old);
  b.storage['homeTrend.sync'] = JSON.stringify({ ...conf, code: next });
  b.sync.onRotated();
  p.release();
  await flush(b);
  assert.equal((await V.open(k.key, 'x:profile', srv.db.get(next).items['x:profile'].v)).cash, 200);
});

test('가중치: 잠긴 동안 기본값으로 되돌린 것도 이 기기에서 고친 값으로 보고 확인을 받는다', async () => {
  const { srv, b, k } = await vaultDevice();
  b.weightStore.set({ price: 5 });
  await flush(b);
  await b.vaults.forget();
  b.weightStore.set(require('../lib/score').normalizeWeights(null));
  await b.vaults.unlock('correct horse');
  await flush(b);
  assert.equal(b.weightStore.get().price, 5);
  assert.equal((await V.open(k.key, 'x:weights', heldBox(b, 'x:weights'))).price, 3);
  b.sync.applyHeld();
  await flush(b);
  assert.equal((await serverWeights(srv, k)).price, 3);
});

// 로드맵 27번: 임장 메모는 단지마다 항목 하나
const M1 = 'x:memo:11110:동|가', M2 = 'x:memo:11110:동|나';
const serverBox = (srv, id) => { const it = srv.db.get([...srv.db.keys()].pop()).items[id]; return it && !it.d ? it.v : null; };
const serverMemo = async (srv, k, id) => { const v = serverBox(srv, id); return v && V.open(k.key, id, v); };
const write = async (b, id, note) => { b.memoStore.save(id, { note }); b.memoStore.flush(); await flush(b); };
// 같은 코드·비밀번호를 쓰는 두 번째 기기
async function second(srv, pw = 'correct horse') {
  const c = browser(srv.fetch);
  await c.sync.link([...srv.db.keys()][0]);
  await c.vaultKey.chain;
  await c.vaults.unlock(pw);
  await flush(c);
  return c;
}

test('메모: 암호문만 보내고, 다른 기기에서 받아 고치면 되돌아온다', async () => {
  const { srv, b, k } = await vaultDevice();
  await write(b, M1, '남향 1층');
  assert.equal((await serverMemo(srv, k, M1)).note, '남향 1층');
  assert.ok(!JSON.stringify([...srv.db.values()]).includes('남향'));
  const c = await second(srv);
  assert.equal(c.memoStore.get(M1).note, '남향 1층');
  await write(c, M1, '남향 2층');
  await write(c, M2, '새 메모');
  await flush(b);
  assert.equal(b.memoStore.get(M1).note, '남향 2층');
  assert.equal(b.memoStore.get(M2).note, '새 메모');
  assert.equal(b.sync.held(), null);
});

test('메모: 비밀번호를 정하지 않았으면 이 브라우저에만 두고, 정하면 함께 보낸다', async () => {
  const srv = await server();
  const b = browser(srv.fetch);
  await b.sync.create();
  await write(b, M1, '나중에 보낼 메모');
  assert.deepEqual(live([...srv.db.values()][0]), []);
  await b.vaults.setPassword('correct horse');
  await flush(b);
  assert.deepEqual(live([...srv.db.values()][0]), [M1, 'x:profile']);
  assert.equal((await serverMemo(srv, b.vaultKey.key, M1)).note, '나중에 보낼 메모');
});

test('메모: 지우면 서버와 다른 기기에서도 항목이 없어지고, 평문 사본도 남지 않는다', async () => {
  const { srv, b } = await vaultDevice();
  await write(b, M1, '지울 메모');
  await write(b, M2, '남길 메모');
  const c = await second(srv);
  await b.memoStore.remove(M1);
  await flush(b);
  assert.equal(serverBox(srv, M1), null);
  assert.ok(!JSON.stringify(b.storage).includes('지울 메모'));
  await flush(c);
  assert.equal(c.memoStore.get(M1).note, '');
  assert.ok(!JSON.stringify(c.storage).includes('지울 메모'));
  assert.equal(c.memoStore.get(M2).note, '남길 메모');
  assert.equal(c.sync.held(), null);
  // 지운 뒤 다시 쓸 수 있다
  await write(c, M1, '다시 쓴 메모');
  await flush(b);
  assert.equal(b.memoStore.get(M1).note, '다시 쓴 메모');
});

test('메모: 내용을 모두 비우는 것도 지우는 것과 같다', async () => {
  const { srv, b } = await vaultDevice();
  await write(b, M1, '내용');
  await write(b, M1, '  ');
  assert.equal(serverBox(srv, M1), null);
});

test('메모: 다른 기기가 고친 메모를 지우면 확인을 받고, 적용하면 지워진다', async () => {
  const { srv, b, k } = await vaultDevice();
  await write(b, M1, '처음');
  otherDevice(srv, M1, await V.seal(k.key, k, M1, { note: '다른 기기' }));
  await b.memoStore.remove(M1);
  await flush(b);
  assert.equal((await serverMemo(srv, k, M1)).note, '다른 기기');
  assert.equal(b.memoStore.get(M1).note, '다른 기기');
  assert.deepEqual(plain(b.sync.held().changes), [{ id: M1, v: null, name: '가 임장 메모 (암호화)' }]);
  b.sync.applyHeld();
  await flush(b);
  assert.equal(serverBox(srv, M1), null);
  assert.equal(b.memoStore.get(M1).note, '');
});

test('메모: 다른 기기가 지운 메모를 이 기기에서 고쳤으면 고친 내용을 잃지 않는다', async () => {
  const { srv, b, k } = await vaultDevice();
  await write(b, M1, '처음');
  otherDevice(srv, M1, null);
  await write(b, M1, '고친 메모');
  const held = heldBox(b, M1);
  if (held) { // 서버가 충돌로 돌려줬다: 확인하면 되살아난다
    assert.equal((await V.open(k.key, M1, held)).note, '고친 메모');
    b.sync.applyHeld();
    await flush(b);
  }
  assert.equal((await serverMemo(srv, k, M1)).note, '고친 메모');
  assert.equal(b.memoStore.get(M1).note, '고친 메모');
});

test('메모: 두 기기가 따로 고치면 메모마다 확인을 받는다', async () => {
  const { srv, b, k } = await vaultDevice();
  await write(b, M1, '처음');
  await write(b, M2, '둘째');
  otherDevice(srv, M1, await V.seal(k.key, k, M1, { note: '다른 기기' }));
  b.memoStore.save(M1, { note: '이 기기' });
  await write(b, M2, '둘째 고침');
  assert.equal(b.memoStore.get(M1).note, '다른 기기');
  assert.equal((await serverMemo(srv, k, M2)).note, '둘째 고침');
  assert.equal((await V.open(k.key, M1, heldBox(b, M1))).note, '이 기기');
  // 기다리는 메모도 비밀번호를 바꾸면 새 키로 바뀐다
  await b.vaults.setPassword('new password 1');
  await flush(b);
  b.sync.applyHeld();
  await flush(b);
  assert.equal(b.vaults.locked(), false);
  assert.equal((await serverMemo(srv, b.vaultKey.key, M1)).note, '이 기기');
  const c = await second(srv, 'new password 1');
  assert.equal(c.memoStore.get(M1).note, '이 기기');
  assert.equal(c.memoStore.get(M2).note, '둘째 고침');
});

test('메모: 비밀번호를 잊어 새로 정하면 이 기기에 없는 메모의 암호문은 지운다', async () => {
  const { srv, b } = await vaultDevice();
  await write(b, M1, '다른 기기에만 있는 메모');
  const c = browser(srv.fetch);
  await c.sync.link([...srv.db.keys()][0]);
  c.memoStore.save(M2, { note: '이 기기 메모' });
  await flush(c);
  await c.vaults.setPassword('new password 1');
  await flush(c);
  assert.equal(c.vaults.locked(), false);
  assert.equal(serverBox(srv, M1), null);
  assert.equal((await serverMemo(srv, c.vaultKey.key, M2)).note, '이 기기 메모');
});

test('메모: 연결을 끊거나 다른 코드로 연결해도 이 기기의 메모는 남는다', async () => {
  const { srv, b } = await vaultDevice();
  await write(b, M1, '남아야 하는 메모');
  const { k, code } = await otherCode(srv, { 'x:profile': { cash: 300 }, [M2]: { note: '새 코드 메모' } });
  await b.sync.link(code); // 끊지 않고 바로 바꾼다
  await flush(b);
  assert.equal(b.memoStore.get(M1).note, '남아야 하는 메모');
  assert.equal(srv.db.get(code).items[M1], undefined);
  await b.vaults.unlock('other password');
  await flush(b);
  assert.equal(b.memoStore.get(M2).note, '새 코드 메모');
  assert.equal((await V.open(k.key, M1, srv.db.get(code).items[M1].v)).note, '남아야 하는 메모');
  b.sync.unlink();
  await b.vaultKey.chain;
  assert.equal(b.memoStore.get(M1).note, '남아야 하는 메모');
});

test('메모: 깨진 암호문 하나가 다른 항목을 잠그지 않는다', async () => {
  const { srv, b, k, serverProfile } = await vaultDevice();
  await write(b, M1, '처음');
  otherDevice(srv, M1, { ...(await V.seal(k.key, k, M2, { note: 'x' })) }); // 다른 항목의 암호문
  await flush(b);
  assert.equal(b.memoStore.get(M1).note, '처음');
  b.profileStore.set({ cash: 200 });
  await flush(b);
  assert.equal((await serverProfile()).cash, 200);
});

test('메모: 합계가 서버 상한을 넘으면 넘는 메모만 보내지 않고 나머지 동기화는 이어진다', async () => {
  const { srv, b, serverProfile } = await vaultDevice();
  for (let i = 0; i < 30; i++) {
    b.memoStore.save(`x:memo:11110:동|단지${i}`, { note: '가'.repeat(1500), checks: Array.from({ length: 16 }, (_, n) => ({ label: `항목${n}`, text: '가'.repeat(80) })) });
  }
  b.memoStore.flush();
  await flush(b);
  await flush(b);
  const [doc] = srv.db.values();
  const sent = live(doc).filter((id) => id.startsWith('x:memo:')).length;
  assert.ok(sent > 5 && sent < 30, `보낸 메모 ${sent}`);
  assert.equal(b.memoStore.list().length, 30);
  b.profileStore.set({ cash: 200 });
  await flush(b);
  assert.equal((await serverProfile()).cash, 200);
  await b.vaults.setPassword('new password 1');
  await flush(b);
  await flush(b);
  assert.equal(b.vaults.locked(), false);
  assert.equal(b.sync.status, 'ok');
  assert.equal(b.memoStore.list().length, 30);
});

test('메모: 암호화하기 전에 화면을 닫았으면 다음에 열 때 보낸다', async () => {
  const { srv, b, k } = await vaultDevice();
  await write(b, M1, '처음');
  b.memoStore.save(M1, { note: '닫기 직전' });
  clearTimeout(b.memoStore.timers.get(M1));
  b.memoStore.timers.clear();
  await b.vaults.resume();
  await flush(b);
  assert.equal((await serverMemo(srv, k, M1)).note, '닫기 직전');
});

// 리뷰 (27번): 지우는 도중에 화면을 닫거나, 잠겼거나, 비밀번호를 바꾸는 경우
// 같은 저장소로 화면을 다시 연다. 키(IndexedDB)는 손으로 옮긴다
const reopen = (srv, b) => { const c = browser(srv.fetch); Object.assign(c.storage, b.storage); c.vaultKey.key = b.vaultKey.key; return c; };

test('메모: 지우자마자 화면을 닫아도 다음에 열 때 이어서 지운다', async () => {
  const { srv, b, pause } = await vaultDevice();
  await write(b, M1, '지울 메모');
  const p = pause();
  b.profileStore.set({ cash: 200 }); // 앞선 암호화가 끝나지 않아 지우기가 기다린다
  await p.inside;
  b.memoStore.remove(M1);
  const c = reopen(srv, b);
  await c.vaults.resume();
  await flush(c);
  assert.equal(serverBox(srv, M1), null);
  assert.equal(c.memoStore.get(M1).note, '');
  assert.ok(!JSON.stringify(c.storage).includes('지울 메모'));
  p.release();
});

test('메모: 화면을 닫은 사이 다른 기기가 고쳤으면 지우기 전에 묻는다', async () => {
  const { srv, b, k, pause } = await vaultDevice();
  await write(b, M1, '지울 메모');
  const p = pause();
  b.profileStore.set({ cash: 200 });
  await p.inside;
  b.memoStore.remove(M1);
  otherDevice(srv, M1, await V.seal(k.key, k, M1, { note: '다른 기기' }));
  const c = reopen(srv, b);
  await flush(c); // 받기가 먼저 끝난 경우
  await c.vaults.resume();
  await flush(c);
  assert.equal((await serverMemo(srv, k, M1)).note, '다른 기기');
  assert.equal(c.memoStore.get(M1).note, '다른 기기');
  assert.equal(heldBox(c, M1), null);
  p.release();
});

test('메모: 잠긴 동안 지운 메모는 비밀번호를 넣으면 지우고, 그사이 바뀌었으면 묻는다', async () => {
  for (const changed of [false, true]) {
    const { srv, b, k } = await vaultDevice();
    await write(b, M1, '지울 메모');
    if (changed) otherDevice(srv, M1, await V.seal(k.key, k, M1, { note: '다른 기기' }));
    await b.vaults.forget();
    b.memoStore.save(M1, { note: '잠긴 동안' }); // 잊은 뒤에는 기준이 없다
    await b.memoStore.remove(M1);
    await flush(b);
    await b.vaults.unlock('correct horse');
    await flush(b);
    assert.ok(serverBox(srv, M1), '모르는 값은 확인 없이 지우지 않는다');
    assert.equal(heldBox(b, M1), null);
    b.sync.applyHeld();
    await flush(b);
    assert.equal(serverBox(srv, M1), null);
    assert.equal(b.memoStore.get(M1).note, '');
  }
  // 기준을 아는 채로 잠긴 경우: 다른 기기가 내 조건만 새 비밀번호로 바꿨다
  const { srv, b } = await vaultDevice();
  await write(b, M1, '지울 메모');
  await write(b, M2, '남길 메모'); // 지울 메모보다 뒤에 풀리는 상자가 있어도 지운다
  const salt = V.newSalt();
  const k2 = { key: await V.deriveKey('new password 2', salt, V.ITER), salt, it: V.ITER };
  otherDevice(srv, 'x:profile', await V.seal(k2.key, k2, 'x:profile', { cash: 300 }));
  await flush(b);
  await b.memoStore.remove(M1);
  assert.ok(serverBox(srv, M1));
  await b.vaults.unlock('new password 2');
  await flush(b);
  assert.equal(serverBox(srv, M1), null);
  assert.equal(b.memoStore.get(M1).note, '');
  assert.equal(b.memoStore.get(M2).note, '남길 메모');
  assert.equal(b.sync.held(), null);
});

test('메모: 비밀번호를 바꾸는 동안 다른 기기가 지우면 되살리지 않고 다시 하게 한다', async () => {
  const { srv, b, pause } = await vaultDevice();
  await write(b, M1, '지울 메모');
  const p = pause();
  const changing = b.vaults.setPassword('new password 1');
  await p.inside;
  otherDevice(srv, M1, null);
  await b.sync.run();
  await settle(b);
  p.release();
  await assert.rejects(changing, /다시 해 주세요/);
  await flush(b);
  assert.equal(serverBox(srv, M1), null);
  assert.equal(b.memoStore.get(M1).note, '');
});

test('메모: 비밀번호를 바꾸는 동안 고치거나 지운 메모도 새 키로 맞는다', async () => {
  const { srv, b, pause } = await vaultDevice();
  await write(b, M1, '처음');
  await write(b, M2, '지울 메모');
  const p = pause();
  const changing = b.vaults.setPassword('new password 1');
  await p.inside;
  b.memoStore.save(M1, { note: '마지막 입력' });
  b.memoStore.flush();
  b.memoStore.remove(M2);
  p.release();
  await changing;
  await flush(b);
  await flush(b);
  assert.equal((await serverMemo(srv, b.vaultKey.key, M1)).note, '마지막 입력');
  assert.equal(b.memoStore.get(M1).note, '마지막 입력');
  assert.equal(serverBox(srv, M2), null);
  assert.equal(b.memoStore.get(M2).note, '');
  assert.equal(b.sync.held(), null);
});

// 점수 기록 (homeTrend.scoreLog)
test('점수 기록: 형식이 잘못된 저장값은 화면에 넣지 않는다', () => {
  const a = source.indexOf('const scoreLog = {');
  const ctx = { window: { Finder: require('../lib/finder'), Score: require('../lib/score') }, localStorage: { getItem: () => ctx.saved }, LOG_KEY: 'x' };
  vm.runInNewContext(`${source.slice(a, source.indexOf('\n};', a) + 3)} globalThis.log = scoreLog;`, ctx);
  const ok = { at: '2026-12-29T00:00:00Z', ym: '202611', weights: {}, band: '84', scope: 'all', region: '', only: true, regions: [['11110', 50, 3000]], apts: [['11110', '동|가', '84', 60, 90000]] };
  const read = (v) => { ctx.saved = JSON.stringify(v); return plain(ctx.log.list()); };
  assert.equal(read([ok])[0].apts.length, 1);
  assert.deepEqual(read([{ ...ok, regions: [['11110', 50]] }])[0].regions, [['11110', 50, null]]); // 평당가를 남기기 전 기록
  assert.deepEqual(read([{ ...ok, band: 'x' }, { ...ok, at: '<b>' }, { ...ok, scope: '<b>' }, null]), []);
  const bad = read([{ ...ok, ym: '<b>', regions: [['11110', '<b>x</b>']], apts: [['11110', '동|가', '84', '<b>', 1], ['11110', '동|가', '없음', 1, 1]] }])[0];
  assert.deepEqual([bad.ym, bad.regions, bad.apts], [null, [], []]);
});
