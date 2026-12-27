// 재무 정보 암호화 (로드맵 22번 2단계): 비밀번호 → PBKDF2-SHA256 → AES-GCM 256
// 서버에는 { v, it, salt, iv, ct }만 보낸다. 비밀번호·평문·키는 브라우저 밖으로 나가지 않는다.
// 키는 내보낼 수 없는 CryptoKey로 만든다(브라우저는 IndexedDB에 그대로 둔다).
// 항목 id(x:profile 등)를 추가 인증 데이터로 묶어, 다른 항목의 암호문으로 바꿔치기해도 열리지 않게 한다.
// Node(테스트)와 브라우저 양쪽에서 쓴다 → analyze.js처럼 IIFE로 감쌈. 서버 검사 규칙은 infra/functions/sync/sync.mjs(cleanBox)와 같다
(function (root) {
  const VERSION = 1;
  const ITER = 600000; // PBKDF2 반복 횟수 (OWASP 2023 권장 SHA-256 기준)
  const ITER_MAX = 5000000; // 받은 암호문의 반복 횟수 상한 (조작된 값으로 브라우저를 오래 붙잡지 않게)
  const MIN_PASSWORD = 8;
  const MAX_CT = 16 * 1024; // 암호문 base64url 글자 수 상한 (서버 MAX_SECRET과 같다)
  const B64 = /^[A-Za-z0-9_-]+$/;

  const subtle = () => {
    const c = root.crypto || globalThis.crypto;
    if (!c?.subtle) throw new Error('이 브라우저는 암호화(WebCrypto)를 지원하지 않아요');
    return c.subtle;
  };
  const random = (n) => (root.crypto || globalThis.crypto).getRandomValues(new Uint8Array(n));
  const enc = (s) => new TextEncoder().encode(s);

  function b64(bytes) {
    const u8 = new Uint8Array(bytes);
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64(s) {
    const t = s.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  // 형식 검사만 한다(내용은 열어 봐야 안다). salt 16바이트 = 22자, iv 12바이트 = 16자, 암호문은 인증 태그 16바이트 이상
  function isBox(b) {
    return !!b && typeof b === 'object' && !Array.isArray(b)
      && b.v === VERSION
      && Number.isInteger(b.it) && b.it >= ITER && b.it <= ITER_MAX
      && typeof b.salt === 'string' && b.salt.length === 22 && B64.test(b.salt)
      && typeof b.iv === 'string' && b.iv.length === 16 && B64.test(b.iv)
      && typeof b.ct === 'string' && b.ct.length >= 22 && b.ct.length <= MAX_CT && B64.test(b.ct);
  }

  const newSalt = () => b64(random(16));

  // 비밀번호 → 키. 같은 비밀번호·salt·반복 횟수면 어느 기기에서나 같은 키가 된다
  async function deriveKey(password, salt, it = ITER) {
    if (typeof password !== 'string' || !password) throw new Error('비밀번호');
    const base = await subtle().importKey('raw', enc(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    return subtle().deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: unb64(salt), iterations: it },
      base,
      { name: 'AES-GCM', length: 256 },
      false, // 내보낼 수 없다
      ['encrypt', 'decrypt'],
    );
  }

  const aad = (id) => enc(`homeTrend:${id}:v${VERSION}`);

  // 값(JSON) → 암호문 상자. 매번 새 IV
  async function seal(key, { salt, it }, id, value) {
    const iv = random(12);
    const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aad(id) }, key, enc(JSON.stringify(value)));
    const box = { v: VERSION, it, salt, iv: b64(iv), ct: b64(ct) };
    if (box.ct.length > MAX_CT) throw new Error('암호화할 내용이 너무 커요');
    return box;
  }

  // 암호문 상자 → 값. 비밀번호가 틀렸거나, 암호문이 바뀌었거나, 다른 항목의 암호문이면 실패한다(셋을 구별하지 않는다)
  async function open(key, id, box) {
    if (!isBox(box)) throw new Error('암호문 형식');
    let plain;
    try {
      plain = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(box.iv), additionalData: aad(id) }, key, unb64(box.ct));
    } catch (_) {
      throw new Error('열 수 없음');
    }
    return JSON.parse(new TextDecoder().decode(plain));
  }

  const api = { VERSION, ITER, ITER_MAX, MIN_PASSWORD, MAX_CT, isBox, newSalt, deriveKey, seal, open };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Vault = api;
})(typeof window !== 'undefined' ? window : globalThis);
