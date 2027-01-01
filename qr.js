// QR-код версии 3-M (29x29, до 42 байт): хватает для любого адреса вида http://192.168.x.x:порт/
const N = 29, DATA = 44, EC = 26;

function reedSolomon(data) {
  const exp = [], log = [];
  for (let i = 0, x = 1; i < 255; i++) { exp[i] = x; log[x] = i; x <<= 1; if (x > 255) x ^= 0x11d; }
  const mul = (a, b) => (a && b ? exp[(log[a] + log[b]) % 255] : 0);
  let gen = [1];
  for (let i = 0; i < EC; i++) {
    const next = new Array(gen.length + 1).fill(0);
    gen.forEach((g, j) => { next[j] ^= g; next[j + 1] ^= mul(g, exp[i]); });
    gen = next;
  }
  const rem = [...data, ...new Array(EC).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const f = rem[i];
    if (f) gen.forEach((g, j) => { rem[i + j] ^= mul(g, f); });
  }
  return rem.slice(data.length);
}

module.exports = function qr(text) {
  const bytes = [...Buffer.from(text, 'utf8')];
  if (bytes.length > 42) throw new Error('Адрес слишком длинный для QR');
  let bits = '0100' + bytes.length.toString(2).padStart(8, '0') + bytes.map(b => b.toString(2).padStart(8, '0')).join('') + '0000';
  while (bits.length % 8) bits += '0';
  const data = bits.slice(0, DATA * 8).match(/.{8}/g).map(b => parseInt(b, 2));
  for (let i = 0; data.length < DATA; i++) data.push(i % 2 ? 0x11 : 0xec);
  const stream = [...data, ...reedSolomon(data)].map(b => b.toString(2).padStart(8, '0')).join('') + '0000000';

  const m = Array.from({ length: N }, () => new Array(N).fill(null));
  const set = (r, c, v) => { if (r >= 0 && c >= 0 && r < N && c < N) m[r][c] = v ? 1 : 0; };
  for (const [r0, c0] of [[0, 0], [0, N - 7], [N - 7, 0]])
    for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
      const inside = r >= 0 && r <= 6 && c >= 0 && c <= 6;
      set(r0 + r, c0 + c, inside && (r % 6 === 0 || c % 6 === 0 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)));
    }
  for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) set(22 + r, 22 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  for (let i = 8; i < N - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }

  const fmt = '101010000010010'; // уровень M, маска 0
  for (let i = 0; i < 15; i++) {
    const v = fmt[i] === '1';
    if (i < 6) set(8, i, v); else if (i < 8) set(8, i + 1, v); else if (i === 8) set(7, 8, v); else set(14 - i, 8, v);
    if (i < 7) set(N - 1 - i, 8, v); else set(8, N - 15 + i, v);
  }
  set(N - 8, 8, 1);

  let k = 0, up = true;
  for (let c = N - 1; c > 0; c -= 2) {
    if (c === 6) c--;
    for (let i = 0; i < N; i++) {
      const r = up ? N - 1 - i : i;
      for (const cc of [c, c - 1]) if (m[r][cc] === null) m[r][cc] = (stream[k++] === '1' ? 1 : 0) ^ ((r + cc) % 2 === 0 ? 1 : 0);
    }
    up = !up;
  }
  return m.map(r => r.join(''));
};
