// 저장된 자료로 배포하기 (lib/saved.js)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const saved = require('../lib/saved');

const need = { codes: ['11680', '11650'], yms: ['202611', '202612', '202701'], ym: '202701', has: () => true };
const data = { at: '2027-01-02T00:30:00.000Z', date: '2027-01-02', ym: '202701', missing: [], reb: null, macro: null };

test('read·write: 그대로 읽고, 없거나 깨졌거나 형식이 다르면 null', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'saved-')), file = path.join(dir, 'cache', 'saved.json');
  try {
    assert.strictEqual(saved.read(file), null);
    saved.write(data, file);
    assert.deepStrictEqual(saved.read(file), { v: saved.VERSION, ...data });
    for (const bad of ['{"v":1', 'null', JSON.stringify({ ...data, v: 99 }), JSON.stringify({ v: saved.VERSION })]) {
      fs.writeFileSync(file, bad);
      assert.strictEqual(saved.read(file), null, bad);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('unusable: 필요한 달이 모두 있으면 쓴다', () => {
  assert.strictEqual(saved.unusable(data, need), null);
});

test('unusable: 저장된 자료가 없거나 달이 바뀌면 새로 받는다', () => {
  assert.match(saved.unusable(null, need), /저장된 자료가 없음/);
  assert.match(saved.unusable(data, { ...need, ym: '202702' }), /달이 바뀜/);
});

test('unusable: 받아 두지 않은 달이 있으면 새로 받고, 그때 받지 못한 달로 적혀 있으면 그대로 쓴다', () => {
  const has = (kind, code, ym) => !(kind === 'rent' && code === '11650' && ym === '202612');
  assert.match(saved.unusable(data, { ...need, has }), /11650\/rent\/202612/);
  assert.strictEqual(saved.unusable({ ...data, missing: ['11650/rent/202612'] }, { ...need, has }), null);
});
