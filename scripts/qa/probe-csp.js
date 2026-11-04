const viol = []; const h = (e) => viol.push(`${e.violatedDirective} | ${e.blockedURI} | ${(e.sample||'').slice(0,50)}`); document.addEventListener('securitypolicyviolation', h);
// 1) <style> dinâmico (o que o renderizador DOM do xterm faz)
const d = document.createElement('div'); d.id = '__probe1'; document.body.appendChild(d);
const s = document.createElement('style'); s.textContent = '#__probe1{color:rgb(255,0,0)}'; document.head.appendChild(s);
await __qa.sleep(300);
const dynStyleApplied = getComputedStyle(d).color === 'rgb(255, 0, 0)';
// 2) mesma regra via CSSOM (insertRule em folha vazia)
const d2 = document.createElement('div'); d2.id = '__probe2'; document.body.appendChild(d2);
const s2 = document.createElement('style'); document.head.appendChild(s2); try { s2.sheet.insertRule('#__probe2{color:rgb(0,0,255)}'); } catch (e) { viol.push('insertRule: ' + e.message); }
await __qa.sleep(200);
const cssomApplied = getComputedStyle(d2).color === 'rgb(0, 0, 255)';
// 3) atributo style via setAttribute
const d3 = document.createElement('div'); d3.setAttribute('style', 'color:rgb(0,128,0)'); document.body.appendChild(d3); await __qa.sleep(100);
const attrApplied = getComputedStyle(d3).color === 'rgb(0, 128, 0)';
// 4) <style> existentes
const all = [...document.querySelectorAll('style')].map(x => ({ nonce: !!x.nonce || x.hasAttribute('nonce'), xterm: /xterm/.test(x.textContent), len: x.textContent.length, rules: (() => { try { return x.sheet?.cssRules.length } catch { return 'x' } })() }));
const xt = all.filter(x => x.xterm);
[d, d2, d3, s, s2].forEach(n => n.remove()); document.removeEventListener('securitypolicyviolation', h);
return { dynStyleApplied, cssomApplied, attrApplied, violacoes: viol, nStyles: all.length, xtermStyles: xt, outros: all.filter(x => !x.xterm).slice(0, 4) };
