const fs = require('node:fs');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const html = fs.readFileSync('public/endurance/index.html', 'utf8');

const required = [
  ['Operations address', 'CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / OPERATIONS / OPERATIONS CENTRE CONSOLE'],
  ['Operations documentation address', 'CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / BRIEFING / OPERATIONS DOCUMENTATION TERMINAL'],
  ['Flight Director address', 'CREW & OPS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / FLIGHT DIRECTOR / FLIGHT DIRECTOR CONSOLE'],
  ['Thermal DOC address', 'POWER · SECTOR 4 : RING DECK / MACHINE HALL 1 / CONTROL ROOM 1 / THERMAL DOC'],
  ['Home Core address key', 'FUNCTION · SECTOR : LEVEL / FACILITY / ROOM / TERMINAL'],
  ['Garden address', 'HYDROPONICS · SECTOR 3 : GARDEN / SPOKE A / GARDEN KIOSK / —'],
  ['Observatory address', 'LABS · SECTOR 2 : RING DECK / OBSERVATORY / CONTROL ROOM / OBSERVATORY PROGRAMMING TERMINAL'],
  ['Stores address', 'HYDROPONICS · SECTOR 3 : RING DECK / AQUAPONICS & STORES / OFFICE / STORES'],
  ['Deck −2 address', 'FABRICATION · SECTOR 6 : DECK −2 / SPARES VAULT / — / STORES'],
  ['Deck −2 entry route', 'ENTRY VIA: RING DECK / SECTOR 6 / SPARES VAULT · DECK −2 ↓'],
  ['Fabrication address', 'FABRICATION · SECTOR 6 : RING DECK / FABRICATION HALL / ROBOT BAY / ROBOTICS PROGRAMMING TERMINAL'],
  ['Hull Access address', 'FABRICATION · SECTOR 6 : RING DECK / HULL ACCESS / LOCK CONTROL / HULL ACCESS PROGRAMMING TERMINAL'],
  ['Science Offices address', 'LABS · SECTOR 2 : RING DECK / SCIENCE WING / SCIENCE OFFICES / INFO LABS'],
  ['Medical address', 'CREW & OPS · SECTOR 1 : HOME CORE / MEDICAL CENTRE / COUNSELING / MEDICAL RECORDS TERMINAL'],
  ['Haven A address', 'CREW & OPS · SECTOR 1 : HOME CORE / HOME CORE / SHELTER COMMONS / HAVEN A INFO'],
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

assert.match(html, /H\.url\.get\('place'\)\s*\|\|\s*'home-cabin'/);
assert.match(html, /H\.ops\.advance\(remaining,\s*Math\.ceil\(remaining\s*\/\s*H\.ops\.clock\.DT\)\s*\+\s*2\)/);
assert.doesNotMatch(html, /PORT B · EXTERNAL SERVICE COVER · crawler camera/);
assert.doesNotMatch(html, /term\.ops\.haven/);
assert.doesNotMatch(html, /Haven A routine\/status console/i);
assert.doesNotMatch(html, /SURVEY_IMAGE/);
assert.doesNotMatch(html, /PORT B · EXTERNAL SERVICE COVER/);
assert.doesNotMatch(html, /image viewer/i);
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
