'use strict';

// Loaded only in a temporary copy of index.html in CI.
(async function checkDashboard() {
  const get = id => document.getElementById(id);
  function check(ok, label) {
    if (!ok) throw new Error(label);
  }
  function choose(id, index) {
    get(id).selectedIndex = index;
    get(id).dispatchEvent(new Event('change'));
  }
  const root = document.documentElement;
  try {
    check(root.scrollWidth <= root.clientWidth, 'page overflow');
    check(get('selection').textContent.includes('5.875 s → 12.000 s'), 'demo receive gap');
    check(get('rows').rows.length === 8, 'highlight boundaries');
    document.querySelector('[data-metric="peak"]').click();
    check(get('rows').rows.length === 20, 'first peak page');
    get('next').click();
    check(get('rows').rows.length === 16, 'last peak page');
    get('range').click();
    choose('direction', 2);
    check(get('count').textContent.endsWith('of 32'), 'sent filter');
    choose('socket', 1);
    check(get('rows').rows.length === 3, 'second socket');

    const sample = { log: { entries: [{ _webSocketMessages: [
      { type: 'receive', time: 1, opcode: 1, data: 'fixture-secret' },
      { type: 'send', time: 1.2, opcode: 1, data: 'ok' },
      { type: 'receive', time: 3.23, opcode: 2, data: 'YQ==' }
    ] }] } };
    await openFile(new File([JSON.stringify(sample)], 'trace.har'));
    check(get('source').textContent.includes('Local capture'), 'HAR import');
    check(get('selection').textContent.includes('2.230 s'), 'imported gap');
    check(!document.body.innerText.includes('fixture-secret'), 'visible payload');
    await openFile(new File(['fixture-secret'], 'broken.har'));
    check(!get('error').hidden && !get('error').textContent.includes('fixture-secret'), 'safe errors');
    check(get('rows').rows.length === 3, 'keep previous capture on error');
    get('demo').click();
    check(get('error').hidden && get('rows').rows.length === 8, 'reset demo');
    root.dataset.test = 'passed';
  } catch (error) {
    root.dataset.test = 'failed ' + error.message;
  }
})();
