await __qa.click('Projeto QA', 'button, [role=button], li, span'); await __qa.sleep(600);
await __qa.click('Terminal', 'button, [role=tab], [role=radio], label'); await __qa.sleep(2500);
const x = document.querySelector('.xterm');
return { xterm: !!x, dom: !!document.querySelector('.xterm-rows'), canvases: document.querySelectorAll('.xterm canvas').length, text: __qa.text().slice(0, 300) };
