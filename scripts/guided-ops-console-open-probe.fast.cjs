// Note: targeted probe for the Operations console opening view at 960x540: the Active faults heading and the first fault row must be visible without scrolling.
// Note: dev-loop layout probe; the player is placed at the console stand by the dev teleport and opens it with the interact press, so it proves the view, not the route.
const { probe } = require('./lib/harness.cjs');

probe({ file: __filename, log: 'guided-ops-console-open-run' }, async (h) => {
  const { page } = await h.page({ viewport: { width: 960, height: 540 } });
  const t = await page.evaluate(() => {
    const term = H.ops.ui.terminals().find((x) => x.id === 'term.ops.main');
    return { stand: term.stand, pos: term.screen || term.pos };
  });
  await page.evaluate((t) => {
    const X = window.__halcyon;
    X.teleport({ pos: t.stand, look: H.geo.tangent(t.stand) });
    X.step(2);
    window.__walk.aimAt(t.pos);
  }, t);
  const prompt = await page.evaluate(() => { const c = H.interact.current; return c ? { id: c.id, prompt: c.prompt } : null; });
  h.check('console prompt offered at the stand point', !!prompt, prompt);
  await page.evaluate(() => window.__walk.interact());
  await page.waitForFunction(() => H.app.console === 'term.ops.main', null, { timeout: 15000 }).catch(() => {});
  // Note: game frames and worker replies fill the console DOM; stepping lets the live view render its first data.
  await h.step(page, 60);
  await page.waitForFunction(() => /Active faults/i.test((document.getElementById('ops-ws') || {}).innerText || ''), null, { timeout: 15000 }).catch(() => {});
  const measure = () => page.evaluate(() => {
    const root = document.getElementById('ops-ws');
    const vw = window.innerWidth, vh = window.innerHeight;
    // Note: G21.6 panels title with a strong=title grid row (OPS.grid.title); older views used h3.
    const heading = [...root.querySelectorAll('h3, .og-pn > [data-strong="title"]')].find((e) => /^Active faults/i.test(e.textContent.trim()));
    const first = root.querySelector('[data-k^="fault:"]');
    const rect = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }; };
    const scrollers = [];
    for (let e = heading; e && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (e.scrollHeight > e.clientHeight + 1 && /(auto|scroll)/.test(cs.overflowY)) scrollers.push({ id: e.id || e.className || e.tagName, scrollTop: Math.round(e.scrollTop), clientHeight: e.clientHeight, scrollHeight: e.scrollHeight, rect: rect(e) });
    }
    // Note: visible = inside the viewport and inside every scrolling ancestor's box.
    const inside = (r) => {
      if (!r) return false;
      if (r.top < 0 || r.bottom > vh || r.left < 0 || r.right > vw) return false;
      return scrollers.every((s) => r.top >= s.rect.top - 1 && r.bottom <= s.rect.bottom + 1);
    };
    const hr = rect(heading), fr = rect(first);
    return { viewport: [vw, vh], consoleId: H.app.console, heading: hr, firstFault: fr, firstFaultText: first ? first.innerText.slice(0, 80) : null, scrollers, headingVisible: inside(hr), firstFaultVisible: inside(fr) };
  });
  const m = await measure();
  h.log(JSON.stringify(m));
  h.check('Operations console is open with the Active faults heading in the DOM', m.consoleId === 'term.ops.main' && !!m.heading, { console: m.consoleId });
  h.check('Active faults heading is visible without scrolling at 960x540', m.headingVisible, { heading: m.heading, scrollers: m.scrollers });
  h.check('first fault row is visible without scrolling at 960x540', m.firstFaultVisible, { firstFault: m.firstFault, text: m.firstFaultText });
  await h.shot(page, { file: 'ops-console-open-probe.png' });
  // Note: a live refresh (two simulated seconds) must not move the view away again.
  await h.step(page, 120);
  const m2 = await measure();
  h.check('still visible after two seconds of live refresh', m2.headingVisible && m2.firstFaultVisible, { heading: m2.heading, firstFault: m2.firstFault, scrollers: m2.scrollers });
});
