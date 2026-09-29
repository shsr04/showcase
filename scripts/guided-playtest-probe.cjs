const { chromium } = require('/home/simon/.config/yarn/global/node_modules/playwright-core');

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: '/opt/google/chrome/chrome', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.on('console', (msg) => { if (msg.type() === 'error') console.error('browser console:', msg.text()); });
  page.on('pageerror', (error) => console.error('browser exception:', error.message));
  await page.goto('http://localhost:8788/endurance/?autostart=1&skipIntro=1', { waitUntil: 'load' });
  await page.waitForFunction(() => document.body.classList.contains('ready'), { timeout: 60000 });
  await page.waitForTimeout(2000);
  const state = await page.evaluate(() => ({
    title: document.title,
    ready: document.body.classList.contains('ready'),
    started: document.body.classList.contains('started'),
    bodyClass: document.body.className,
    fallbackHidden: document.getElementById('fallback')?.classList.contains('hidden'),
    clock: H.ops.clock.fmt(),
    running: H.ops.run.status,
    homeCabin: H.places.get('home-cabin'),
    playerPosition: H.player.pos,
    glReady: !!H.gl.ctx,
  }));
  console.log(JSON.stringify(state, null, 2));
  if (!state.ready || !state.started || !state.fallbackHidden || !state.glReady || !state.homeCabin || state.running !== 'active' || state.clock !== 'D214 10:05:01') process.exitCode = 1;
  await browser.close();
})().catch((error) => { console.error(error); process.exitCode = 1; });
