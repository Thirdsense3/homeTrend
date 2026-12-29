// 임장 메모 형식 (로드맵 27번, lib/memo.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../lib/memo');
const V = require('../lib/vault');

test('메모 정리: 모르는 필드와 잘못된 값을 버리고 길이를 자른다', () => {
  const m = M.normalize({ note: 'a\r\nb\u0000c', extra: 1, updated: 'x', checks: [{ label: ' 동  층 ', rating: 'good', text: '101동' }, { label: '소음', rating: 'toString' }, { label: ' ' }, null, { text: '이름 없음' }] });
  assert.deepEqual(m, { v: 1, note: 'a\nb c', updated: null, checks: [{ label: '동 층', rating: 'good', text: '101동' }, { label: '소음', rating: null, text: '' }, { label: '항목', rating: null, text: '이름 없음' }] });
  assert.deepEqual(M.normalize(m), m);
  assert.deepEqual(M.normalize('x'), M.normalize(null));
  // 잘린 이모지 반쪽이 남지 않는다
  assert.equal(M.normalize({ note: `${'가'.repeat(M.NOTE_MAX - 1)}😀` }).note.length, M.NOTE_MAX - 1);
});

test('적은 내용이 없으면 항목 이름이 있어도 빈 메모다', () => {
  assert.equal(M.isEmpty(M.blank(M.DEFAULT_ITEMS)), true);
  assert.equal(M.isEmpty(M.normalize({ note: ' \n' })), true);
  assert.equal(M.isEmpty(M.normalize({ checks: [{ label: '소음', rating: 'bad' }] })), false);
  assert.equal(M.same({ note: 'a', updated: '2026-12-29T00:00:00Z' }, { note: 'a' }), true);
});

test('가득 채운 메모도 암호문 상한 안이다', async () => {
  const salt = V.newSalt();
  const k = { key: await V.deriveKey('correct horse', salt), salt, it: V.ITER };
  for (const ch of ['가', '"', '😀', '\n']) {
    const m = M.normalize({ note: ch.repeat(5000), updated: '2026-12-29T00:00:00.000Z', checks: Array.from({ length: 30 }, (_, i) => ({ label: `${ch === '\n' ? '가' : ch}`.repeat(50), rating: 'good', text: ch.repeat(500) + i })) });
    const box = await V.seal(k.key, k, 'x:memo:11110:동|단지', m);
    assert.ok(box.ct.length <= V.MAX_CT);
  }
});

test('비교표의 줄은 적은 내용이 있는 항목만, 처음 나온 순서로', () => {
  const a = M.normalize({ checks: [{ label: '소음', rating: 'ok' }, { label: '주차' }] });
  const b = M.normalize({ checks: [{ label: '학교', text: '5분' }, { label: '소음', text: '도로' }] });
  assert.deepEqual(M.rows([a, null, b]), ['소음', '학교']);
});
