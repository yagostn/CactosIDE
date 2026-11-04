const NERD = '"MesloLGM Nerd Font Mono", "MesloLGS Nerd Font Mono", "JetBrainsMono Nerd Font Mono", "FiraCode Nerd Font Mono", "Hack Nerd Font Mono", "Cascadia Code NF", "Symbols Nerd Font Mono", "MesloLGS NF", "MesloLGM Nerd Font Mono", "Fira Code", "Hack", "Cascadia Code"';
const stack = NERD + ', Geist Mono, monospace';
const out = { dpr: devicePixelRatio, innerWidth, innerHeight };
// 1) @font-face declaradas e estado
out.faces = [...document.fonts].map(f => `${f.family}|${f.weight}|${f.status}`);
const tryLoad = async (fam, sample) => { try { const r = await document.fonts.load(`12px "${fam}"`, sample); return r.length + ' faces; status=' + (r[0]?.status ?? '-'); } catch (e) { return 'ERRO ' + e.message; } };
out.loadMeslo = await tryLoad('MesloLGM Nerd Font Mono', '');
out.loadSymbols = await tryLoad('Symbols Nerd Font Mono', '');
out.loadGeistMono = await tryLoad('Geist Mono', 'abc');
out.facesDepois = [...document.fonts].map(f => `${f.family}|${f.status}`);
// 2) de onde vieram
out.recursosFonts = performance.getEntriesByType('resource').filter(r => /fonts\//.test(r.name)).map(r => `${r.name} ${Math.round(r.transferSize)}B ${Math.round(r.duration)}ms`);
// 3) canvas: largura/pixels dos glifos na pilha real vs monospace
const c = document.createElement('canvas'); c.width = 300; c.height = 40; const g = c.getContext('2d', { willReadFrequently: true });
const ink = (font, ch) => { g.clearRect(0,0,300,40); g.font = font; g.fillStyle = '#000'; g.textBaseline = 'top'; g.fillText(ch, 4, 4); const d = g.getImageData(0,0,300,40).data; let n=0; for (let i=3;i<d.length;i+=4) if (d[i]>20) n++; return { w: +g.measureText(ch).width.toFixed(2), ink: n }; };
const glyphs = { powerline: '', branch: '', folderIcon: '', apple: '', boxH: '─', boxV: '│', boxCorner: '╭', block: '█', braille: '⣿', bullet: '●', check: '✔', A: 'M' };
out.glifos = {};
for (const [k, ch] of Object.entries(glyphs)) { const a = ink(`12px ${stack}`, ch), b = ink('12px monospace', ch), geist = ink('12px "Geist Mono"', ch); out.glifos[k] = { pilha: a, monospace: b, geistMono: geist, mesmoQueMonospace: a.ink === b.ink && a.w === b.w }; }
out.larguraM = { geist: ink('12px "Geist Mono"', 'M').w, menlo: ink('12px Menlo', 'M').w, meslo: ink('12px "MesloLGM Nerd Font Mono"', 'M').w, pilha: ink(`12px ${stack}`, 'M').w };
return out;
