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
    window: { Analyze: an, Profile: require('../lib/profile'), Score: require('../lib/score'), Vault }, console, setTimeout, clearTimeout, fetch,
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
    globalThis.result = { sync, watch, regionLikes, sealed, profileStore, profileVault, weightStore, weightVault, vaultKey, vaults, SYNC_BATCH };`, ctx);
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
