window.__connect = async (fromId, toId) => {
  const P = document.querySelector('.orch-panel');
  const src = P.querySelector(`[data-testid="fb-node-${fromId}"] .react-flow__handle.source`) || P.querySelector(`[data-testid="fb-node-${fromId}"] .source`);
  const dst = P.querySelector(`[data-testid="fb-node-${toId}"] .react-flow__handle.target`) || P.querySelector(`[data-testid="fb-node-${toId}"] .target`);
  if (!src || !dst) throw new Error('alças não encontradas ' + fromId + '→' + toId);
  const c = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  const a = c(src), b = c(dst);
  const fire = (el, type, p, extra = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, view: window, buttons: 1, ...extra }));
  const firep = (el, type, p) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, pointerId: 1, isPrimary: true, buttons: 1, view: window }));
  const at = (p) => document.elementFromPoint(p.x, p.y) || document;
  firep(src, 'pointerdown', a); fire(src, 'mousedown', a); await new Promise(r => setTimeout(r, 80));
  for (let i = 1; i <= 6; i++) { const p = { x: a.x + (b.x - a.x) * i / 6, y: a.y + (b.y - a.y) * i / 6 }; firep(at(p), 'pointermove', p); fire(at(p), 'mousemove', p); await new Promise(r => setTimeout(r, 40)); }
  firep(at(b), 'pointerup', b); fire(at(b), 'mouseup', b, { buttons: 0 });
  await new Promise(r => setTimeout(r, 200));
  return P.querySelectorAll('.react-flow__edge').length;
};
