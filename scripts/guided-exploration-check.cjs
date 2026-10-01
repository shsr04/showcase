const fs = require('node:fs');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { INCIDENT_T, EPOCH_HOUR, IMPACT_CLOCK } = require('./lib/opening.cjs');

const html = fs.readFileSync('public/endurance/index.html', 'utf8');

const required = [
  ['Operations address', 'CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / OPERATIONS / OPERATIONS CENTRE CONSOLE'],
  ['Operations documentation address', 'CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / BRIEFING / OPERATIONS DOCUMENTATION TERMINAL'],
  ['Flight Director address', 'CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / FLIGHT DIRECTOR / FLIGHT DIRECTOR CONSOLE'],
  ['Comms address', 'CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / COMMS / COMMS PROGRAMMING TERMINAL'],
  ['Sector Computers address', 'CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / SECTOR COMPUTERS / SECTOR COMPUTERS TERMINAL'],
  ['Thermal DOC address', 'POWER · SECTOR 4 : RING DECK / MACHINE HALL 1 / CONTROL ROOM 1 / THERMAL PLANT PROGRAMMING TERMINAL · THERMAL DOC · THERMAL STATION'],
  ['Home Core address key', 'FUNCTION · SECTOR : LEVEL / FACILITY / ROOM / TERMINAL'],
  ['Garden address', 'GARDEN · SHARED LEVEL / EXISTING SPOKE LIFT / GARDEN STOP / KIOSK EXIT / PATHS / GREAT FOUNTAIN'],
  ['Observatory address', 'LABS · SECTOR 2 : RING DECK / OBSERVATORY / CONTROL ROOM / OBSERVATORY PROGRAMMING TERMINAL'],
  ['Stores address', 'HYDROPONICS · SECTOR 3 : RING DECK / AQUAPONICS & STORES / OFFICE / STORES'],
  ['Deck −2 address', 'FABRICATION · SECTOR 6 : DECK −2 / SPARES VAULT / RECEIVING · RFID / STORES TERMINAL'],
  ['Deck −2 entry route', 'ENTRY VIA: RING DECK / SECTOR 6 / SPARES VAULT · DECK −2 ↓'],
  ['Fabrication address', 'FABRICATION · SECTOR 6 : RING DECK / FABRICATION HALL / FABRICATION HALL / ROBOTICS PROGRAMMING TERMINAL'],
  ['Power Conditioning address', 'POWER · SECTOR 4 : RING DECK / POWER CONDITIONING / POWER CONTROL / POWER DOCUMENTATION TERMINAL'],
  ['Hull Access address', 'FABRICATION · SECTOR 6 : RING DECK / HULL ACCESS / LOCK CONTROL / HULL ACCESS PROGRAMMING TERMINAL'],
  ['Hull service door approach', 'NOT A HUMAN ROUTE TO THE LINK SLOTS'],
  ['Science Offices address', 'LABS · SECTOR 2 : RING DECK / SCIENCE WING / SCIENCE OFFICES / INFO LABS'],
  ['Medical address', 'CREW & OPS · SECTOR 1 : HOME CORE / MEDICAL CENTRE / COUNSELING / MEDICAL RECORDS TERMINAL'],
  ['Medical entry', 'ENTRY VIA: HOME CORE LEVEL · CONNECTED HOME CORE HALL / MEDICAL ENTRANCE'],
  ['Haven A address', 'CREW & OPS · SECTOR 1 : HOME CORE / HAVEN A / SHELTER COMMONS / HAVEN A RECORDS TERMINAL'],
  ['Haven D address', 'POWER · SECTOR 4 : DECK −2 / HAVEN D / ALT OPS / ALTERNATE OPS CONSOLE'],
  ['Haven D entry route', 'ENTRY VIA: RING DECK / SECTOR 4 / HAVEN D · ALT OPS ↓'],
  ['provenance labels', 'CONSULT AT:'],
  ['source label', 'SOURCE:'],
  ['copy-holder label', 'COPY HELD:'],
  ['G-2 external source', 'external moored buoy gateway G-2'],
];

for (const [name, value] of required) {
  assert.ok(html.includes(value), `${name} is missing`);
}

// Note: the run epoch is D214 10:04:59 at t=0, so the t=1 opening incident reads 10:05:00 and control at t=2 reads 10:05:01.
// Note: the epoch is checked by numeric value, so a literal, a constant expression or a named constant of the bundle all pass.
const clockStart = html.indexOf('    epochHour:');
const epochMatch = clockStart >= 0 ? /^\s*epochHour:\s*([^,\n]+),/.exec(html.slice(clockStart, clockStart + 200)) : null;
// Note: H.C.RUN_EPOCH_SHIFT_S is resolved to its literal definition in the bundle, so the epoch is still compared by value.
const shiftMatch = /RUN_EPOCH_SHIFT_S:\s*(\d+(?:\.\d+)?)\s*,/.exec(html);
const evalEpoch = (expr, depth = 0) => {
  const text = expr.replace(/\/\/.*$/, '').replace(/\bH\.C\.RUN_EPOCH_SHIFT_S\b/g, shiftMatch ? shiftMatch[1] : 'NaN').trim();
  const named = /^[A-Za-z_$][\w$]*$/.exec(text);
  if (named && depth < 3) {
    const def = new RegExp('(?:const|let|var)\\s+' + named[0].replace(/\$/g, '\\$') + '\\s*=\\s*([^;\\n]+);').exec(html);
    return def ? evalEpoch(def[1], depth + 1) : NaN;
  }
  return /^[\d\s.+\-*/()]+$/.test(text) ? vm.runInNewContext(text) : NaN;
};
const epochHour = epochMatch ? evalEpoch(epochMatch[1]) : NaN;
assert.ok(Math.abs(epochHour - EPOCH_HOUR) < 1e-9, `the world clock epoch must be D214 10:04:59 (epochHour ${EPOCH_HOUR}) so the t=${INCIDENT_T} opening incident reads ${IMPACT_CLOCK.slice(5)}; found ${epochMatch ? epochMatch[1].trim() : 'no epochHour entry'} = ${epochHour}`);
const newAttemptStart = html.indexOf('O.newAttempt =');
const newAttemptEnd = html.indexOf('// ------------------------------------------------------------ restore', newAttemptStart);
assert.ok(newAttemptStart >= 0 && newAttemptEnd > newAttemptStart, 'new-attempt handler is missing');
const newAttempt = html.slice(newAttemptStart, newAttemptEnd);
assert.match(newAttempt, /H\.simThread\.restart/, 'new attempts must restart the simulation worker in place');
assert.doesNotMatch(newAttempt, /location\.reload\s*\(/, 'new-attempt handling must not reload the scene and textures');
// Note: E-008 removed the debris report; the surviving wayfinding record keeps the opening event clock stamp D214 10:05.
const wayfStart = html.indexOf("id: 'records.ops.wayfinding'");
assert.ok(wayfStart >= 0 && /provenance:[^\n]*t: at\(214, 10, 5\)/.test(html.slice(wayfStart, wayfStart + 900)), 'the wayfinding record must match the opening event clock');

assert.match(html, /H\.url\.get\('place'\)\s*\|\|\s*'home-cabin'/);
assert.match(html, /H\.ops\.advance\(remaining,\s*Math\.ceil\(remaining\s*\/\s*H\.ops\.clock\.DT\)\s*\+\s*2\)/);
const overviewStart = html.indexOf('  RENDER.overview = (main, t, full) => {');
const overviewEnd = html.indexOf('\n  // -- runs and traces', overviewStart);
assert.ok(overviewStart >= 0 && overviewEnd > overviewStart, 'Operations overview renderer is missing');
const overview = html.slice(overviewStart, overviewEnd);
assert.ok(!overview.includes('records.ops.active_debris_report'), 'Operations overview must work without the convenience debris record');
// Note: E-008 removed the debris report record from the whole bundle, not only from the overview.
assert.ok(!html.includes('records.ops.active_debris_report'), 'bundle must not contain the removed records.ops.active_debris_report');
assert.match(overview, /overviewData\(t\)/, 'Operations overview must render the shared live snapshot');
assert.match(overview, /data\.active/, 'Operations overview must render active C&W faults');
assert.match(overview, /data\.runs/, 'Operations overview must render current work from real runs');
assert.match(overview, /Recent C&W history/, 'Operations overview must retain timestamped C&W history');
assert.match(html, /read\('cw\.active', \[\]\)/, 'Operations live snapshot must read worker-authoritative active faults');
assert.match(html, /read\('cw\.history', \[30\]\)/, 'Operations live snapshot must read worker-authoritative C&W history');
assert.match(html, /read\('runs\.list', \[\{ limit: 60 \}\]\)/, 'Operations live snapshot must read worker-authoritative current work');
assert.match(html, /read\('equip\.observe'/, 'Operations live snapshot must read worker-authoritative equipment samples');
assert.match(html, /observe\(id, field, context\)/, 'Equipment observation view must be network-aware and read-only');
assert.doesNotMatch(html, /PORT B · EXTERNAL SERVICE COVER · crawler camera/);
// Note: E-007 restored the Haven A console (H10); its roster entry and ack mapping must exist.
assert.match(html, /\['term\.ops\.haven', 'altops',/, 'term.ops.haven roster entry is missing');
assert.match(html, /'term\.ops\.haven':\s*'cw\.ack\.haven_a'/, 'term.ops.haven must map to cw.ack.haven_a');
assert.doesNotMatch(html, /SURVEY_IMAGE/);
assert.doesNotMatch(html, /PORT B · EXTERNAL SERVICE COVER/);
assert.doesNotMatch(html, /image viewer/i);
for (const [label, phrase] of [
  ['first story stop', /FIRST STORY STOP/i],
  ['first-stop destination prompt', /FIRST STOP\s*·\s*OPERATIONS/i],
  ['deferred Fabrication repair stage', /Fabrication Hall is a later robot repair stage/i],
  ['instruction to avoid Fabrication', /Do not go there for this report/i],
  ['report-gated Fabrication/Hull Access', /Do not go to Fabrication Hall or Hull Access for this report/i],
  ['opening-destination label', /not the opening fault destination/i],
  ['forced Thermal order', /Go to Thermal DOC first/i],
  ['first diagnostic stop label', /FIRST DIAGNOSTIC STOP/i],
]) assert.ok(!phrase.test(html), `superseded route guidance remains: ${label}`);
assert.match(html, /H\.url\.flag\('debug'\) \|\| H\.url\.flag\('gputime'\).*EXT_disjoint_timer_query_webgl2/);
for (const pass of ['prepare', 'shadow', 'statics', 'modules', 'sky', 'copy', 'transp', 'post']) {
  assert.ok(html.includes(`H.gl.gpuTime.mark('${pass}')`), `GPU timer is missing the ${pass} pass`);
}
assert.match(html, /H\.gl\.gpuTime\.line\(\)/);
assert.match(html, /gpu: H\.gl\.gpuTime\.results\(\)/);
assert.match(html, /R\.stats\.frames % 120/);
assert.match(html, /if \(ms > 16\)/);
assert.match(html, /Math\.max\(0\.3, \+\(R\.renderScale - 0\.1\)\.toFixed\(2\)\)/);
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).filter((s) => s.trim());
assert.ok(scripts.length, 'bundled JavaScript is missing');
for (const [index, source] of scripts.entries()) new vm.Script(source, { filename: `inline-script-${index + 1}.js` });
console.log(`guided exploration checks passed (${required.length} content assertions, ${scripts.length} script parse checks)`);
