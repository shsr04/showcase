const { chromium } = require('/home/simon/.config/yarn/global/node_modules/playwright-core');

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: '/opt/google/chrome/chrome', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (error) => console.error('browser exception:', error.message));
  await page.goto('http://localhost:8788/endurance/?autostart=1&skipIntro=1', { waitUntil: 'load' });
  await page.waitForFunction(() => document.body.classList.contains('ready'), { timeout: 60000 });
  await page.waitForFunction(() => H.simThread?.mode !== 'worker' || H.simThread.ready, { timeout: 60000 });
  const live = await page.evaluate(async () => {
    const terminal = 'term.thermal.prog';
    const read = (id, field) => H.simThread.read('equip.observe', [id, field, { terminal }]).then((value) => ({ value }), (error) => ({ error: error.message }));
    const [path, flow, outlet] = await Promise.all([
      read('thermal.controller_b', 'link_status'),
      read('thermal.loop_b', 'flow'),
      read('thermal.loop_b', 'outlet_temperature'),
    ]);
    H.ops.ui.open(terminal);
    H.ops.ui.setView('work');
    const selected = H.ops.ui.view() === 'work';
    return { selected, path, flow, outlet };
  });
  await page.waitForTimeout(1200);
  const view = await page.locator('#ops-ws').innerText();
  const nav = await page.locator('#ops-ws [data-view="work"]').count();
  console.log('worker observations:', JSON.stringify(live, null, 2));
  console.log('Work view nav count:', nav);
  console.log('Work view text:\n' + view);
  const goodSample = (entry, expected) => entry.value?.reachable && entry.value.sample?.src === expected && Number.isFinite(entry.value.sample?.t) && ['good', 'stale', 'suspect', 'bad', 'none'].includes(entry.value.sample?.quality);
  const missing = [];
  if (!nav || !live.selected) missing.push('Thermal Work view is available and selectable');
  if (live.path.value?.reachable !== false || live.path.value?.sample !== null) missing.push('seeded controller-path unavailability remains observable');
  if (!goodSample(live.flow, 'thermal.loop_b') || !goodSample(live.outlet, 'thermal.loop_b')) missing.push('independent Loop B samples');
  if (!view.includes('CONTROLLER PATH') || !view.includes('thermal.controller_b.link_status') || !view.includes('NO CURRENT PATH')) missing.push('controller-path unavailability displayed separately');
  if (!view.includes('thermal.controller_b') || !view.includes('QUALITY') || !view.includes('QUALITY none')) missing.push('controller-path sample provenance/quality is explicit');
  if (!view.includes('thermal.loop_b.flow') || !view.includes('thermal.loop_b.outlet_temperature')) missing.push('Loop B measurements in Work');
  if (!view.includes('power.cb.s4.hull') || !view.includes('power.cable.s4.hull') || !view.includes('bnd.hull_door_4')) missing.push('hull-service supply dependency');
  if (!view.includes('Switchgear & Storage') || !view.includes('panel.power.cb.s4.hull') || !view.includes('POWER-SERVICE §3')) missing.push('physical CLOSE location and power manual reference');
  if (!view.includes('If the existing CLOSE succeeds, it restores robot-airlock power only; it does not repair either Loop B data link.')) missing.push('breaker reclose is distinct from link repair');
  if (!view.includes('THERM-SERVICE §6') || !view.includes('Machine Hall 1')) missing.push('Thermal manual and room reference');
  if (missing.length) { console.error('Missing candidate contracts:', missing.join('; ')); process.exitCode = 1; }
  await browser.close();
})().catch((error) => { console.error(error); process.exitCode = 1; });
