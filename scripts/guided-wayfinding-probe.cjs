const { chromium } = require('/home/simon/.config/yarn/global/node_modules/playwright-core');

// Candidate-linked content probe for the retained directory. The required labels
// follow GUIDED-EXPLORATION-PLOT.md §F2; the candidate is read from the live record store.
const required = [
  'CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / OPERATIONS / OPERATIONS CENTRE CONSOLE',
  'CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / BRIEFING / OPERATIONS DOCUMENTATION TERMINAL',
  'CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / COMMS / COMMS PROGRAMMING TERMINAL',
  'CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / FLIGHT DIRECTOR / FLIGHT DIRECTOR CONSOLE',
  'CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / SECTOR COMPUTERS / SECTOR COMPUTERS TERMINAL',
  'POWER · SECTOR 4 : RING DECK / MACHINE HALL 1 / CONTROL ROOM 1',
  'POWER · SECTOR 4 : RING DECK / SWITCHGEAR & STORAGE / SWITCHGEAR',
  'POWER · SECTOR 4 : RING DECK / SWITCHGEAR & STORAGE / SWITCHGEAR / POWER PROGRAMMING TERMINAL · SECTOR 4 BOARD STATION',
  'PANEL.POWER.CB.S4.HULL',
  'POWER · SECTOR 4 : RING DECK / POWER CONDITIONING / POWER CONTROL',
  'FABRICATION · SECTOR 6 : RING DECK / FABRICATION HALL / FABRICATION HALL / ROBOTICS PROGRAMMING TERMINAL',
  'FABRICATION · SECTOR 6 : DECK −2 / SPARES VAULT / RECEIVING · RFID',
  'ENTRY VIA: RING DECK / SECTOR 6 / SPARES VAULT · DECK −2 ↓',
  'HYDROPONICS · SECTOR 3 : RING DECK / AQUAPONICS & STORES / OFFICE / STORES TERMINAL',
  'FABRICATION · SECTOR 6 : RING DECK / HULL ACCESS / LOCK CONTROL / HULL ACCESS PROGRAMMING TERMINAL',
  'HULL ACCESS DOCUMENTATION TERMINAL',
  'SECTOR 4 RING DECK SERVICE-DOOR APPROACH · ROBOT AIRLOCK · NOT A HUMAN ROUTE TO THE LINK SLOTS',
  'LABS · SECTOR 2 : RING DECK / OBSERVATORY / CONTROL ROOM / OBSERVATORY PROGRAMMING TERMINAL',
  'SCIENCE DOCUMENTATION TERMINAL',
  'LABS · SECTOR 2 : RING DECK / SCIENCE WING / SCIENCE OFFICES / INFO LABS',
  'HYDROPONICS · SECTOR 3 : RING DECK / GROW HALL A / LED CONTROL · SEEDLINGS',
  'GROW HALL DOCUMENTATION TERMINAL',
  'LIFE SUPPORT · SECTOR 5 : RING DECK / WATER RECOVERY / PUMPS · FILTERS / WATER PROGRAMMING TERMINAL',
  'WATER DOCUMENTATION TERMINAL',
  'LIFE SUPPORT · SECTOR 5 : RING DECK / ECLSS-A / ATMOSPHERE CONTROL CENTRE',
  'LIFE SUPPORT DOCUMENTATION TERMINAL',
  'CREW & OPS · SECTOR 1 : HOME CORE / MEDICAL CENTRE / COUNSELING / MEDICAL RECORDS TERMINAL',
  'ENTRY VIA: HOME CORE LEVEL · CONNECTED HOME CORE HALL / MEDICAL ENTRANCE',
  'CREW & OPS · SECTOR 1 : HOME CORE / HAVEN A / SHELTER COMMONS / HAVEN A RECORDS TERMINAL',
  'POWER · SECTOR 4 : DECK −2 / HAVEN D / ALT OPS / ALTERNATE OPS CONSOLE',
  'ENTRY VIA: RING DECK / SECTOR 4 / HAVEN D · ALT OPS ↓',
  'GARDEN · SHARED LEVEL / EXISTING SPOKE LIFT / GARDEN STOP / KIOSK EXIT / PATHS / GREAT FOUNTAIN',
  'C-09 → HOME CORE PORTAL → A1 → OPERATIONS',
  'OPERATIONS → MACHINE HALL 1 → SWITCHGEAR & STORAGE → POWER CONDITIONING',
  'POWER FACILITIES → SECTOR 6 FABRICATION HALL → SPARES VAULT → FABRICATION HALL',
  'SECTOR 1 / SPOKE A APPROACH TO SECTOR 6',
  'FABRICATION → HULL ACCESS OR BACK TO OPERATIONS / COMMS',
  'OPERATIONS → SCIENCE OFFICES → OBSERVATORY',
  'OPERATIONS / SPOKE A → GARDEN AND RETURN',
  'RING PATHS → WATER RECOVERY AND GROW HALL',
  'OPERATIONS → HAVEN D ARCHIVE BRANCH AND RETURN',
  'OPERATIONS / OBSERVATORY → HAVEN A FOR THE WATCH',
];

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: '/opt/google/chrome/chrome', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  await page.goto('http://localhost:8788/endurance/?autostart=1&skipIntro=1', { waitUntil: 'load' });
  await page.waitForFunction(() => document.body.classList.contains('ready'), { timeout: 60000 });
  await page.waitForFunction(() => H.simThread?.mode !== 'worker' || H.simThread.ready, { timeout: 60000 });
  const record = await page.evaluate(() => {
    const entry = H.ops.records.get('records.ops.wayfinding');
    return entry ? { title: entry.title, text: entry.data?.text || '' } : null;
  });
  const text = String(record?.text || '').toUpperCase();
  const missing = required.filter((line) => !text.includes(line.toUpperCase()));
  const wrongRoom = /\/\s*ROBOT BAY\s*\//.test(text);
  const fakeRingGarden = text.includes('HYDROPONICS · SECTOR 3 : GARDEN');
  const lines = text.split('\n');
  const medicalStart = lines.findIndex((line) => line === 'MEDICAL CENTRE · HOME CORE LEVEL');
  const havenStart = lines.findIndex((line, index) => index > medicalStart && line === 'HAVEN A · REFUGE AND SHELTER COMMONS');
  const medicalSection = medicalStart >= 0 ? lines.slice(medicalStart, havenStart >= 0 ? havenStart : lines.length).join('\n') : '';
  const wronglyRoutesMedicalViaHaven = /ENTRY VIA:[^\n]*HAVEN A/.test(medicalSection);
  console.log('wayfinding record title:', record?.title || 'missing');
  console.log('required F2 entries:', required.length - missing.length + '/' + required.length);
  console.log('missing F2 entries:', JSON.stringify(missing, null, 2));
  console.log('ROBOT BAY used as a room address:', wrongRoom);
  console.log('Garden given a fictitious Ring sector:', fakeRingGarden);
  console.log('Medical route incorrectly equated with Haven A portal:', wronglyRoutesMedicalViaHaven);
  if (!record || missing.length || wrongRoom || fakeRingGarden || wronglyRoutesMedicalViaHaven) process.exitCode = 1;
  await browser.close();
})().catch((error) => { console.error(error); process.exitCode = 1; });
