// Десять нарисованных зверей-аватаров. face(i) возвращает готовый SVG.
(() => {
  const INK = '#24140f';
  const eyes = (y = 50, d = 15, r = 9, look = 1.5) => [50 - d, 50 + d].map((x, i) =>
    `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff"/><circle cx="${x + (i ? -look : look)}" cy="${y + 1.5}" r="${r * 0.45}" fill="${INK}" stroke="none"/>`).join('');
  const nose = (c, y = 63, w = 6) => `<ellipse cx="50" cy="${y}" rx="${w}" ry="${w * 0.72}" fill="${c}"/>`;
  const smile = (y = 70, w = 9) => `<path d="M${50 - w} ${y}q${w} ${w} ${w * 2} 0" fill="none"/>`;
  const cheeks = c => `<g fill="${c}" stroke="none" opacity=".75"><circle cx="24" cy="65" r="6"/><circle cx="76" cy="65" r="6"/></g>`;
  const head = (c, rx = 34, ry = 32, cy = 56) => `<ellipse cx="50" cy="${cy}" rx="${rx}" ry="${ry}" fill="${c}"/>`;
  const santa = `<path d="M22 32Q34 4 66 10Q84 14 88 30L78 32Q74 24 70 26L77 34Z" fill="#d8322f"/><rect x="18" y="28" width="62" height="11" rx="5.5" fill="#fff6e5"/><circle cx="87" cy="33" r="6.5" fill="#fff6e5"/>`;
  const party = (a, b) => `<path d="M34 30L51 1L66 30Q50 36 34 30Z" fill="${a}"/><path d="M41 19L58 14M37 26L63 23" stroke="${b}" stroke-width="4"/><circle cx="51" cy="4" r="4.5" fill="${b}"/>`;
  const bow = c => `<path d="M50 90L32 82V98ZM50 90L68 82V98Z" fill="${c}"/><circle cx="50" cy="90" r="4.5" fill="${c}"/>`;

  const F = [
    // Кот
    ['#7b5cd6', `<path d="M19 48L20 14L42 28ZM81 48L80 14L58 28Z" fill="#8d99a8"/>${head('#8d99a8')}<path d="M43 26v10M50 24v13M57 26v10" /><ellipse cx="50" cy="69" rx="16" ry="11" fill="#e9edf1"/>${eyes()}${nose('#ef7f8c', 63, 4)}${smile(68, 6)}<path d="M28 68L10 64M28 73L11 76M72 68L90 64M72 73L89 76"/>${bow('#e23b3b')}`],
    // Медведь
    ['#2d8f5b', `<circle cx="22" cy="32" r="12" fill="#9a5f35"/><circle cx="78" cy="32" r="12" fill="#9a5f35"/>${head('#9a5f35')}<ellipse cx="50" cy="69" rx="17" ry="13" fill="#e6bd8a"/>${eyes(49)}${nose(INK, 63, 6)}${smile(70, 7)}${santa}`],
    // Лиса
    ['#1f7fa6', `<path d="M16 50L17 10L43 28ZM84 50L83 10L57 28Z" fill="#ef7a26"/><path d="M14 44Q50 14 86 44Q84 74 50 92Q16 74 14 44Z" fill="#ef7a26"/><path d="M15 54Q36 54 50 72Q64 54 85 54Q80 76 50 92Q20 76 15 54Z" fill="#fff1de"/>${eyes(48, 16, 8)}${nose(INK, 74, 6)}${bow('#2fae74')}`],
    // Заяц
    ['#d6568c', `<path d="M34 34Q18 -6 32 2Q44 8 45 32ZM60 32Q62 -2 76 4Q84 16 66 36Z" fill="#fff"/><path d="M36 26Q28 6 33 9M65 26Q66 10 73 11" stroke="#f3a1b4" stroke-width="5"/>${head('#fff', 32, 31, 58)}${cheeks('#f7a8b8')}${eyes(52)}${nose('#ef7f8c', 65, 4)}<path d="M44 72h12v8h-12zM50 72v8" fill="#fff"/>${bow('#7b5cd6')}`],
    // Олень
    ['#b8402f', `<path d="M30 32Q12 26 12 6M20 25Q26 18 25 10M70 32Q88 26 88 6M80 25Q74 18 75 10" stroke="${INK}" stroke-width="9"/><path d="M30 32Q12 26 12 6M20 25Q26 18 25 10M70 32Q88 26 88 6M80 25Q74 18 75 10" stroke="#e2b46c" stroke-width="4"/><path d="M24 46L6 38Q8 56 24 56ZM76 46L94 38Q92 56 76 56Z" fill="#b57743"/>${head('#b57743', 29, 33, 58)}<ellipse cx="50" cy="75" rx="19" ry="14" fill="#efd2a4"/>${eyes(47, 12)}<circle cx="50" cy="68" r="9" fill="#ee2f36"/><circle cx="47" cy="65" r="2.5" fill="#fff" stroke="none"/>${smile(80, 7)}`],
    // Пингвин
    ['#e39a1c', `${head('#273247', 35, 35, 55)}<path d="M50 44Q40 26 25 40Q14 60 32 78Q50 92 68 78Q86 60 75 40Q60 26 50 44Z" fill="#fff"/>${cheeks('#ffb59e')}${eyes(50, 13)}<path d="M39 62Q50 54 61 62Q50 76 39 62Z" fill="#f5a01d"/>${party('#e23b3b', '#ffd64a')}`],
    // Сова
    ['#3d5bc4', `<path d="M18 44L16 14L40 28ZM82 44L84 14L60 28Z" fill="#8a6343"/>${head('#8a6343', 35, 34, 55)}<path d="M30 80q5 6 10 0q5 6 10 0q5 6 10 0q5 6 10 0"/><circle cx="34" cy="50" r="17" fill="#f7e2bd"/><circle cx="66" cy="50" r="17" fill="#f7e2bd"/>${eyes(50, 16, 10, 2)}<path d="M44 60L50 74L56 60Z" fill="#f5a01d"/>`],
    // Волк
    ['#4c8f9e', `<path d="M17 50L16 8L43 28ZM83 50L84 8L57 28Z" fill="#5d6a7d"/><path d="M14 46Q50 12 86 46L92 62L80 66Q74 88 50 92Q26 88 20 66L8 62Z" fill="#5d6a7d"/><path d="M28 64Q50 52 72 64Q70 86 50 90Q30 86 28 64Z" fill="#dfe5ec"/>${eyes(48, 16, 8)}<path d="M24 36l16 5M76 36l-16 5" stroke-width="5"/>${nose(INK, 65, 7)}<path d="M38 76Q50 84 62 76" fill="none"/><path d="M42 78l2 6l3-5M58 78l-2 6l-3-5" fill="#fff" stroke-width="2"/>`],
    // Тигр
    ['#17886f', `<circle cx="22" cy="32" r="12" fill="#f6a32b"/><circle cx="78" cy="32" r="12" fill="#f6a32b"/>${head('#f6a32b')}<path d="M50 25v13M40 27l3 10M60 27l-3 10M17 52l10 3M18 62l9 0M83 52l-10 3M82 62l-9 0" stroke-width="5"/><ellipse cx="50" cy="70" rx="17" ry="12" fill="#fff4df"/>${eyes()}${nose('#ef6d7a', 64, 5)}${smile(70, 7)}${bow('#3d5bc4')}`],
    // Коза, хозяйка 2027-го
    ['#a84fb0', `<path d="M34 30Q24 10 8 12Q12 30 28 40ZM66 30Q76 10 92 12Q88 30 72 40Z" fill="#d9b36a"/><path d="M26 50L4 50Q8 66 27 62ZM74 50L96 50Q92 66 73 62Z" fill="#f4eadb"/><path d="M42 82Q50 108 58 82Z" fill="#fff"/><path d="M24 44Q50 16 76 44Q76 70 62 84Q50 92 38 84Q24 70 24 44Z" fill="#fffaf0"/>${eyes(50, 13, 8)}<path d="M37 33q6-9 13-2q7-8 13 2q-13 8-26 0Z" fill="#f4eadb"/>${nose('#e58d98', 70, 6)}${smile(76, 6)}`],
  ];
  window.face = i => { const [bg, body] = F[i % F.length]; return `<svg viewBox="-4 -4 108 108" aria-hidden="true"><circle cx="50" cy="50" r="50" fill="${bg}" stroke="${INK}" stroke-width="4"/><g stroke="${INK}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" fill="none" transform="translate(9 10) scale(.82)">${body}</g></svg>`; };
  window.esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  window.pts = n => String(n).replace('-', '−').replace(/(\d)(?=(\d{3})+$)/g, '$1\u00a0');
  window.plural = (n, a, b, c) => { const d = n % 10, h = n % 100; return d === 1 && h !== 11 ? a : d >= 2 && d <= 4 && (h < 12 || h > 14) ? b : c; };
})();
