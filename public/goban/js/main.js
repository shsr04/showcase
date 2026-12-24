/**
 * Goban app controller: boots Phaser, owns the game flow (menu, play, counting,
 * result), talks to the CPU worker, and keeps the DOM side panel in sync.
 *
 * Modes (body[data-mode]): 'menu' | 'play' | 'scoring' | 'result'.
 * Test hooks (URL query):
 * - ?selftest=1 plays a short 9x9 game against level 1 through the real worker and
 *   sets document.title to 'GOBAN-SELFTEST-OK' or 'GOBAN-SELFTEST-FAIL:<reason>'.
 * - ?view=menu|game|thinking|score|result shows a fixed demo state; ?size=9|13|19 picks the board.
 * - ?worker=0 runs the CPU on the main thread (headless Chrome's virtual time starves workers).
 * - With ?selftest=1: ?handicap=auto|even (default even), ?rating=<n> player rating, ?level=1..5.
 * Both hooks use in-memory storage, so real profiles are never touched.
 */

import { Game, BLACK, WHITE, PASS, EMPTY } from './rules.js';
import { scoreJapanese, toggleDead } from './scoring.js';
import { LEVELS } from './ai.js';
import { gameSeedOf } from './cpu-knowledge.js';
import * as store from './elo.js';
import { formatRank, rankProgress, matchSetup, handicapPoints, describeSetup } from './rank.js';
import { playStone, playCapture, playChime, unlockAudio, setMuted } from './sound.js';
import { BootScene } from './scenes/boot.js';
import { MenuScene } from './scenes/menu.js';
import { GameScene } from './scenes/game.js';
import { wireDictionary } from './dictionary.js';
import { createTutor } from './tutor/tutor.js';
import { createJudge } from './tutor/judge.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(location.search);
const SELFTEST = query.get('selftest') === '1';
const VIEW = query.get('view');
const QSIZE = [9, 13, 19].includes(Number(query.get('size'))) ? Number(query.get('size')) : 0;
const storage = SELFTEST || VIEW ? new store.MemoryStorage() : undefined;
const MIN_THINK_MS = SELFTEST ? 0 : 450;

const app = {
  settings: store.loadSettings(storage),
  profile: store.loadProfile(storage),
  mode: 'menu',
  /** @type {Game|null} */
  game: null,
  id: '',
  seed: 0,
  human: BLACK,
  level: 1,
  /** Handicap of the current game; `compensation` is in ranks and feeds the rating update. */
  setup: { stones: 0, placed: 0, komi: 6.5, compensation: 0 },
  busy: false,
  dead: new Set(),
  /** @type {Set<number>|null} the CPU's own dead-stone reading, used to settle disputes */
  cpuDead: null,
  score: null,
  deadPending: false,
  result: null,
  phaser: null,
  scene: null,
  token: 0,
  /** The CPU's game account: its moves so far and the budget units they used (engine/time.js). */
  cpuAccount: { moves: 0, used: 0 },
};
const judge = createJudge({ rating: () => app.profile.rating });
const tutor = createTutor({ storage, debug: query.get('tutor') === 'demo', choose: judge.choose, onChange: () => saveGame() });

/* ------------------------------------------------------------------ */
/* CPU: module worker, with a main-thread fallback if it cannot start. */

let worker = null;
let workerBroken = query.get('worker') === '0';
let seq = 0;
const pending = new Map();

function startWorker() {
  if (worker || workerBroken) return;
  try {
    worker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
  } catch {
    workerBroken = true;
    return;
  }
  worker.onmessage = (e) => {
    const p = pending.get(e.data?.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.type === 'error') p.reject(new Error(e.data.message));
    else p.resolve(e.data);
  };
  worker.onerror = (e) => {
    // Note: a worker that fails to load (e.g. file:// rules) hands its queue to the main thread.
    e.preventDefault?.();
    workerBroken = true;
    worker?.terminate();
    worker = null;
    for (const [id, p] of pending) {
      pending.delete(id);
      localAI(p.msg).then(p.resolve, p.reject);
    }
  };
}

async function localAI(msg) {
  const ai = await import('./ai.js');
  if (msg.type !== 'move' && msg.type !== 'dead') throw new Error(`unknown type ${msg.type}`);
  const game = Game.fromJSON(msg.game);
  if (msg.type === 'move') {
    const r = ai.chooseMove(game, msg.level, { gameSeed: msg.gameSeed, account: msg.account });
    return { type: 'move', id: msg.id, move: r.move, winrate: r.winrate, missed: r.missed, used: r.used };
  }
  const dead = ai.estimateDead(game);
  return { type: 'dead', id: msg.id, dead: [...dead] };
}

/**
 * Sends one request to the CPU.
 * @param {object} msg `{type:'move', game, level}` or `{type:'dead', game}`
 * @returns {Promise<object>}
 */
function askAI(msg) {
  startWorker();
  msg.id = ++seq;
  document.documentElement.dataset.ai = worker ? 'worker' : 'local';
  if (!worker) return localAI(msg);
  return new Promise((resolve, reject) => {
    pending.set(msg.id, { resolve, reject, msg });
    worker.postMessage(msg);
  });
}

/* ------------------------------------------------------------------ */
/* Persistence */

function saveGame() {
  if (!app.game || app.mode === 'result' || app.mode === 'menu') return;
  store.saveSavedGame({
    id: app.id,
    level: app.level,
    seed: app.seed,
    human: app.human,
    setup: app.setup,
    phase: app.mode === 'scoring' ? 'scoring' : 'play',
    dead: [...app.dead],
    // Note: Distinguishes "estimate still pending" from an empty agreed dead set.
    deadKnown: app.mode === 'scoring' && !app.deadPending,
    cpuDead: app.cpuDead ? [...app.cpuDead] : null,
    game: app.game.toJSON(),
    tutor: tutor.toJSON(),
    at: Date.now(),
  }, storage);
}

/** Re-reads the profile, so a game rated in another tab is not overwritten or rated twice. */
function refreshProfile() {
  if (!VIEW) app.profile = store.loadProfile(storage);
}

function savedGame() {
  const s = store.loadSavedGame(storage);
  if (!s) return null;
  refreshProfile();
  // Note: a game whose result is already in the profile was rated; never offer it again.
  if (app.profile.games.some((g) => g.id === s.id)) {
    store.clearSavedGame(storage);
    return null;
  }
  return s;
}

/* ------------------------------------------------------------------ */
/* Panel rendering */

const fmtSize = (n) => `${n}×${n}`;
const cpuColor = () => 3 - app.human;
const levelOf = (i) => LEVELS[Math.max(0, Math.min(LEVELS.length - 1, i))];
const fmtDelta = (d) => (d > 0 ? `+${d}` : String(d));

/** Setup of a saved game; games saved before handicap support count as even. */
function setupOf(saved) {
  const s = saved?.setup;
  if (s && Number.isFinite(s.komi) && Number.isFinite(s.compensation)) return s;
  return { stones: 0, placed: 0, komi: saved?.game?.komi ?? 6.5, compensation: 0 };
}

/** The setup Start would use now, without the nigiri draw. */
function previewSetup() {
  const s = app.settings;
  return matchSetup({ size: s.size, player: app.profile.rating, cpu: levelOf(s.level).rating, mode: s.handicap, color: s.color, random: () => 0 });
}

/** Short terms line, e.g. '3 stones · komi 0.5' or 'Even · komi 6.5'. */
function termsText(setup) {
  const komi = `komi ${setup.komi}`;
  if (setup.placed >= 2) return `${setup.placed} stones · ${komi}`;
  return setup.stones === 0 && setup.komi === 6.5 ? `Even · ${komi}` : `No stones · ${komi}`;
}

let toastTimer = 0;
function toast(text, ms = 1900) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

function setMode(mode) {
  app.mode = mode;
  document.body.dataset.mode = mode;
}

function renderMenu() {
  const s = app.settings;
  for (const el of document.querySelectorAll('input[name="size"]')) el.checked = Number(el.value) === s.size;
  for (const el of document.querySelectorAll('input[name="color"]')) el.checked = el.value === s.color;
  for (const el of document.querySelectorAll('input[name="level"]')) el.checked = Number(el.value) === s.level;
  for (const el of document.querySelectorAll('input[name="handicap"]')) el.checked = el.value === s.handicap;
  for (const el of document.querySelectorAll('input[name="learning"]')) el.checked = (el.value === 'on') === s.learning;
  $('colorSeg').disabled = s.handicap === 'auto';
  $('colorNote').hidden = s.handicap !== 'auto';
  $('brandSub').textContent = 'Japanese rules · kyu/dan ranks';

  const saved = savedGame();
  const cont = $('continueBtn');
  cont.hidden = !saved;
  if (saved) {
    const moves = saved.game.moves?.length ?? 0;
    cont.textContent = `Continue ${fmtSize(saved.game.size)} · move ${moves + 1}`;
  }

  renderPreview();
  const rating = app.profile.rating;
  $('ratingVal').textContent = formatRank(rating);
  $('ratingVal').title = `Rating ${rating}`;
  const pct = Math.round(rankProgress(rating) * 100);
  $('rankBar').firstElementChild.style.width = `${pct}%`;
  $('rankBar').setAttribute('aria-valuenow', String(pct));
  const list = $('history');
  list.replaceChildren();
  for (const g of app.profile.games.slice(0, 8)) {
    const li = document.createElement('li');
    const dot = document.createElement('i');
    dot.className = `dot ${g.color === WHITE ? 'w' : 'b'}`;
    const res = document.createElement('span');
    res.className = 'txt';
    const lv = levelOf(g.level);
    const r = document.createElement('span');
    r.className = 'res';
    r.textContent = g.result === 'win' ? 'Win' : g.result === 'draw' ? 'Draw' : 'Loss';
    res.append(r, ` ${lv.name} · ${g.size}×${g.size}`);
    const sc = document.createElement('span');
    sc.className = 'sc';
    sc.textContent = g.score || '';
    if (g.stones >= 2) res.append(` · H${g.stones}`);
    const rk = document.createElement('span');
    rk.className = 'rk';
    const after = Number.isFinite(g.before) ? g.before + (g.delta || 0) : null;
    rk.textContent = after === null ? '' : formatRank(after);
    const d = document.createElement('span');
    d.className = `d ${g.delta > 0 ? 'up' : g.delta < 0 ? 'down' : ''}`;
    d.textContent = fmtDelta(g.delta || 0);
    li.append(dot, res, sc, rk, d);
    list.append(li);
  }
  $('historyEmpty').hidden = app.profile.games.length > 0;
}

function renderPreview() {
  const st = previewSetup();
  const s = app.settings;
  let text = describeSetup(st);
  if (s.handicap === 'even' && s.color === 'nigiri') text = `Nigiri decides colours, komi ${st.komi}`;
  else if (s.handicap === 'auto' && st.nigiri) text = `Same rank: nigiri decides colours, komi ${st.komi}`;
  $('preview').textContent = text;
}

function buildLevels() {
  const box = $('levelList');
  for (let i = 0; i < LEVELS.length; i++) {
    const lv = LEVELS[i];
    const label = document.createElement('label');
    label.innerHTML = `<input type="radio" name="level" value="${i}" /><span class="lv"><span class="n">${i + 1}</span><span class="nm"></span><span class="rk">${formatRank(lv.rating)}</span></span>`;
    label.querySelector('.nm').textContent = lv.name;
    box.append(label);
  }
}

function renderPlayer(el, color) {
  const isHuman = color === app.human;
  const lv = levelOf(app.level);
  el.querySelector('.name').textContent = isHuman ? 'You' : lv.name;
  const sub = el.querySelector('.sub');
  sub.textContent = isHuman ? formatRank(app.profile.rating) : `Level ${app.level + 1} · ${formatRank(lv.rating)}`;
  if (color === BLACK && app.setup.placed >= 2) sub.textContent += ` · ${app.setup.placed} stones`;
  if (!isHuman && app.busy) {
    const t = document.createElement('span');
    t.className = 'think';
    t.setAttribute('aria-hidden', 'true');
    t.innerHTML = '<i></i><i></i><i></i>';
    sub.append(t);
  }
  el.classList.toggle('is-turn', app.mode === 'play' && app.game.toPlay === color);
  el.querySelector('.cap').textContent = String(app.game.captures[color]);
}

function renderPlay() {
  const g = app.game;
  if (!g) return;
  renderPlayer($('pBlack'), BLACK);
  renderPlayer($('pWhite'), WHITE);
  const myTurn = app.mode === 'play' && !app.busy && g.toPlay === app.human;
  $('passBtn').disabled = !myTurn;
  $('resignBtn').disabled = app.mode !== 'play';
  let move = `Move ${g.moves.length + 1}`;
  let status = '';
  if (app.mode === 'play') {
    status = app.busy ? 'CPU is thinking…' : g.toPlay === app.human ? 'Your move' : 'CPU to move';
  } else if (app.mode === 'scoring') {
    move = `${g.moves.length} moves`;
    status = app.deadPending ? 'Reading the position…' : (app.score ? `${app.score.text} so far` : 'Counting');
  } else if (app.mode === 'result' && app.result) {
    move = `${g.moves.length} moves`;
    status = `${app.result.text} · ${app.result.headline}`;
  }
  $('moveNo').textContent = move;
  $('statusText').textContent = status;
  const terms = termsText(app.setup);
  $('terms').textContent = terms;
  $('brandSub').textContent = `Japanese rules · ${terms}`;
  renderTally();
}

function renderTally() {
  const dl = $('liveTally');
  const confirm = $('confirmBtn');
  confirm.disabled = app.mode !== 'scoring' || app.deadPending;
  $('resumeBtn').disabled = app.mode !== 'scoring';
  if (app.mode !== 'scoring' || !app.score) {
    dl.replaceChildren();
    return;
  }
  const s = app.score;
  const rows = [
    ['', 'Black', 'White', 'head'],
    ['Territory', s.black.territory, s.white.territory],
    ['Prisoners', s.black.prisoners, s.white.prisoners],
    ['Komi', '', s.white.komi],
    ['Total', s.black.total, s.white.total, 'total'],
  ];
  const out = [];
  for (const [k, b, w, cls] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = k;
    const db = document.createElement('dd');
    db.textContent = String(b);
    const dw = document.createElement('dd');
    dw.textContent = String(w);
    if (cls) for (const e of [dt, db, dw]) e.className = cls;
    out.push(dt, db, dw);
  }
  dl.replaceChildren(...out);
}

function bumpBowl(color) {
  const bowl = (color === BLACK ? $('pBlack') : $('pWhite')).querySelector('.bowl');
  bowl.classList.remove('bump');
  void bowl.offsetWidth;
  bowl.classList.add('bump');
}

/* ------------------------------------------------------------------ */
/* Flow */

function showMenu() {
  tutor.end();
  saveGame();
  app.token++;
  app.busy = false;
  setMode('menu');
  renderMenu();
  const size = app.settings.size;
  app.phaser.scene.stop('game');
  app.phaser.scene.start('menu', { size, still: !!VIEW });
  app.scene = null;
}

function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Starts a new game. An unfinished saved game with moves on it is only replaced after
 * the player confirms abandoning it, which is rated as a loss.
 * @param {boolean} [abandon] the player already confirmed abandoning the saved game
 */
function startNew(abandon = false) {
  const saved = savedGame();
  if (saved && (saved.game.moves?.length ?? 0) >= 2) {
    if (!abandon) {
      $('abandonDlg').showModal();
      return;
    }
    rateAbandoned(saved);
  }
  refreshProfile();
  const s = app.settings;
  const st = matchSetup({ size: s.size, player: app.profile.rating, cpu: levelOf(s.level).rating, mode: s.handicap, color: s.color });
  const game = new Game(s.size, st.komi);
  game.placeHandicap(handicapPoints(s.size, st.placed));
  const human = st.humanBlack ? BLACK : WHITE;
  const setup = { stones: st.stones, placed: st.placed, komi: st.komi, compensation: st.compensation };
  beginGame(game, { id: newId(), human, level: s.level, setup, seed: (Math.random() * 2 ** 32) >>> 0 });
  toast(st.nigiri ? `Nigiri: ${describeSetup(st)}` : describeSetup(st), 2600);
}

/** Rates an abandoned saved game as a loss by resignation. */
function rateAbandoned(saved) {
  refreshProfile();
  const cpu = 3 - saved.human;
  const setup = setupOf(saved);
  const rec = store.recordGame(app.profile, {
    id: saved.id, size: saved.game.size, level: saved.level, opp: levelOf(saved.level).rating,
    result: 'loss', score: `${cpu === BLACK ? 'B' : 'W'}+R`, color: saved.human,
    edge: store.handicapEdge(setup.compensation, saved.human === BLACK), stones: setup.placed, komi: setup.komi,
  });
  if (rec.applied) {
    app.profile = rec.profile;
    store.saveProfile(app.profile, storage);
    toast(`Abandoned game rated as a loss (${formatRank(rec.before)} → ${formatRank(rec.before + rec.delta)}, ${fmtDelta(rec.delta)})`);
  }
  store.clearSavedGame(storage);
}

/**
 * @param {Game} game
 * @param {{id: string, seed?: number, human: number, level: number, setup?: object, dead?: number[], cpuDead?: number[]|null, deadKnown?: boolean, phase?: string}} meta
 */
function beginGame(game, meta) {
  app.token++;
  app.game = game;
  app.setup = setupOf({ setup: meta.setup, game });
  app.id = meta.id;
  // Note: A loaded game starts a fresh account; the moves before it are not known.
  app.cpuAccount = { moves: 0, used: 0 };
  app.seed = Number.isInteger(meta.seed) ? meta.seed : gameSeedOf(meta.id);
  app.human = meta.human;
  app.level = meta.level;
  tutor.begin({ game, human: meta.human, saved: meta.tutor, enabled: !!app.settings.learning });
  app.busy = false;
  app.dead = new Set(meta.dead || []);
  app.cpuDead = meta.cpuDead ? new Set(meta.cpuDead) : null;
  app.deadKnown = !!meta.deadKnown || (app.dead.size > 0 && !!meta.cpuDead);
  app.score = null;
  app.result = null;
  app.resumeAsScoring = meta.phase === 'scoring' || game.over;
  setMode('play');
  renderPlay();
  app.phaser.scene.stop('menu');
  app.phaser.scene.start('game', { ctrl });
}

/** Scene callbacks; GameScene only talks to this object. */
const ctrl = {
  get game() { return app.game; },
  onSceneReady(scene) {
    app.scene = scene;
    tutor.attach(scene);
    if (app.resumeAsScoring) {
      app.resumeAsScoring = false;
      enterScoring(app.deadKnown && app.cpuDead ? [...app.dead] : null);
      return;
    }
    saveGame();
    renderPlay();
    nextTurn();
  },
  hoverColor(idx) {
    if (app.mode !== 'play' || app.busy || app.game.toPlay !== app.human) return 0;
    return app.game.isLegal(idx) ? app.human : 0;
  },
  pointerActive(idx) {
    if (app.mode === 'scoring') return !app.deadPending && app.game.board[idx] !== EMPTY;
    return this.hoverColor(idx) !== 0;
  },
  onPoint(idx) {
    unlockAudio();
    if (app.mode === 'scoring') return toggleAt(idx);
    if (app.mode !== 'play' || app.busy || app.game.toPlay !== app.human) return;
    const r = app.game.play(idx);
    if (!r.ok) {
      if (r.reason === 'ko') toast('Ko: play elsewhere first');
      else if (r.reason === 'suicide') toast('That stone would have no liberties');
      return;
    }
    afterMove(r);
  },
};

function afterMove(r) {
  const g = app.game;
  const last = g.lastMove;
  if (last.idx === PASS) {
    playChime(true);
  } else {
    playStone();
    if (r.captured.length) {
      playCapture(r.captured.length);
      bumpBowl(last.color);
    }
  }
  app.scene?.syncBoard({ animate: true });
  tutor.afterMove(g);
  if (g.over) {
    enterScoring(null);
    return;
  }
  saveGame();
  renderPlay();
  nextTurn();
}

function nextTurn() {
  if (app.mode !== 'play' || app.game.over) return;
  if (app.game.toPlay === cpuColor()) cpuMove();
  else if (SELFTEST) setTimeout(selftestMove, 20);
}

async function cpuMove() {
  const token = app.token;
  const game = app.game;
  app.busy = true;
  renderPlay();
  app.scene?.refreshHover();
  const t0 = performance.now();
  let res;
  const msg = { type: 'move', game: game.toJSON(), level: levelOf(app.level).id, gameSeed: app.seed, account: { ...app.cpuAccount } };
  try {
    res = await askAI(msg);
  } catch (err) {
    console.error('CPU failed', err);
    try {
      // Note: One retry on the main thread; a CPU error must never turn into a pass.
      res = await localAI({ ...msg, id: 0 });
    } catch (err2) {
      console.error('CPU failed again', err2);
      if (token !== app.token || app.game !== game) return;
      app.busy = false;
      renderPlay();
      toast('The CPU could not move. Open the menu and continue the game to retry.', 5000);
      return;
    }
  }
  const wait = MIN_THINK_MS - (performance.now() - t0);
  if (wait > 0) await new Promise((ok) => setTimeout(ok, wait));
  if (token !== app.token || app.game !== game || app.mode !== 'play') return;
  app.busy = false;
  if (Number.isFinite(res.used)) {
    app.cpuAccount.moves += 1;
    app.cpuAccount.used += res.used;
  }
  if (res.move === 'resign') {
    finish({ kind: 'resign', winner: app.human });
    return;
  }
  let r = res.move === PASS ? null : game.play(res.move);
  if (!r || !r.ok) {
    if (r && !r.ok) console.warn('CPU proposed an illegal move', res.move, r.reason);
    r = game.pass();
    toast(game.over ? 'CPU passes. Counting begins.' : 'CPU passes');
  }
  judge.noteMissed(game.moves.length, res.missed);
  afterMove(r);
}

function humanPass() {
  if (app.mode !== 'play' || app.busy || app.game.toPlay !== app.human) return;
  const r = app.game.pass();
  toast(app.game.over ? 'Both passed. Counting begins.' : 'You pass');
  afterMove(r);
}

function rescore() {
  app.score = scoreJapanese(app.game, app.dead);
  app.scene?.showScoring({ dead: app.dead, owner: app.score.owner });
  renderPlay();
}

/**
 * Starts counting: asks the CPU for dead stones unless they are already known.
 * @param {number[]|null} known
 */
async function enterScoring(known) {
  const token = ++app.token;
  setMode('scoring');
  app.busy = false;
  playChime();
  if (known) {
    app.dead = new Set(known);
    if (!app.cpuDead) app.cpuDead = new Set(known);
    app.deadPending = false;
    rescore();
    saveGame();
    selftestScoring();
    return;
  }
  app.dead = new Set();
  app.cpuDead = null;
  app.deadPending = true;
  rescore();
  let dead = [];
  try {
    dead = (await askAI({ type: 'dead', game: app.game.toJSON() })).dead || [];
  } catch (err) {
    console.error('Dead stone estimate failed', err);
  }
  if (token !== app.token || app.mode !== 'scoring') return;
  app.deadPending = false;
  app.dead = new Set(dead.filter((i) => app.game.board[i] !== EMPTY));
  app.cpuDead = new Set(app.dead);
  rescore();
  saveGame();
  selftestScoring();
}

function toggleAt(idx) {
  if (app.deadPending || app.game.board[idx] === EMPTY) return;
  app.dead = toggleDead(app.game, app.dead, idx);
  playStone();
  rescore();
  saveGame();
}

/**
 * Stones whose status the CPU does not accept: CPU stones marked dead that it reads as alive,
 * and your stones it reads as dead that you left alive. Concessions against yourself are accepted.
 * @returns {number[]}
 */
function disputedStones() {
  if (!app.cpuDead) return [];
  const cpu = cpuColor();
  const out = [];
  const b = app.game.board;
  for (let i = 0; i < b.length; i++) {
    if (b[i] === EMPTY) continue;
    const mine = app.dead.has(i);
    const theirs = app.cpuDead.has(i);
    if (b[i] === cpu ? mine && !theirs : theirs && !mine) out.push(i);
  }
  return out;
}

function confirmScore() {
  if (app.mode !== 'scoring' || app.deadPending) return;
  const disputed = disputedStones();
  if (disputed.length) {
    // Note: Japanese rules settle a life-and-death dispute by resuming play, not by one side's claim.
    toast(`The CPU disputes ${disputed.length} stone${disputed.length > 1 ? 's' : ''}. Undo the marks or resume play to settle it.`, 4200);
    return;
  }
  finish({ kind: 'score', score: scoreJapanese(app.game, app.dead) });
}

function resumePlay() {
  if (app.mode !== 'scoring') return;
  app.token++;
  // Note: The opponent of the player who asks to resume moves first (Japanese rules 1989, art. 9).
  app.game.resume(cpuColor());
  app.dead = new Set();
  app.cpuDead = null;
  app.score = null;
  app.deadPending = false;
  app.scene?.showScoring(null);
  setMode('play');
  toast('Play resumes');
  saveGame();
  renderPlay();
  nextTurn();
}

/**
 * Ends the game, applies Elo once and shows the result.
 * @param {{kind: 'score', score: object} | {kind: 'resign', winner: number}} end
 */
function finish(end) {
  tutor.end();
  app.token++;
  app.busy = false;
  const winner = end.kind === 'score' ? end.score.winner : end.winner;
  const text = end.kind === 'score' ? end.score.text : `${winner === BLACK ? 'B' : 'W'}+R`;
  const result = winner === 0 ? 'draw' : winner === app.human ? 'win' : 'loss';
  const lv = levelOf(app.level);
  refreshProfile();
  const rec = store.recordGame(app.profile, {
    id: app.id, size: app.game.size, level: app.level, opp: lv.rating, result, score: text, color: app.human,
    edge: store.handicapEdge(app.setup.compensation, app.human === BLACK), stones: app.setup.placed, komi: app.setup.komi,
  });
  if (rec.applied) {
    app.profile = rec.profile;
    store.saveProfile(app.profile, storage);
  }
  store.clearSavedGame(storage);
  const headline = result === 'win' ? 'You win' : result === 'draw' ? 'Jigo' : `${lv.name} wins`;
  app.result = { text, headline, result };
  setMode('result');
  if (end.kind === 'resign') app.scene?.showScoring(null);
  renderPlay();
  playChime(result !== 'win');

  $('resultKicker').textContent = end.kind === 'resign'
    ? (winner === app.human ? `${lv.name} resigns` : 'You resign')
    : `${fmtSize(app.game.size)} · ${app.game.moves.length} moves`;
  $('resultH').textContent = headline;
  $('resultScore').textContent = text === 'Jigo' ? 'Jigo' : text;
  const table = $('resultTable');
  table.hidden = end.kind !== 'score';
  if (end.kind === 'score') {
    const s = end.score;
    const rows = [['Territory', s.black.territory, s.white.territory], ['Prisoners', s.black.prisoners, s.white.prisoners], ['Komi', '–', s.white.komi], ['Total', s.black.total, s.white.total]];
    const body = table.tBodies[0];
    body.replaceChildren();
    for (const [k, b, w] of rows) {
      const tr = body.insertRow();
      if (k === 'Total') tr.className = 'total';
      for (const v of [k, b, w]) tr.insertCell().textContent = String(v);
    }
  }
  const eloEl = $('resultElo');
  const d = rec.delta;
  eloEl.innerHTML = '';
  const rb = formatRank(rec.before);
  const ra = formatRank(rec.before + d);
  eloEl.append(rb === ra ? `Rank ${ra} · rating ${rec.before + d} ` : `Rank ${rb} → ${ra} · rating ${rec.before + d} `);
  const b = document.createElement('b');
  b.className = d > 0 ? 'up' : d < 0 ? 'down' : '';
  b.textContent = `(${d > 0 ? '+' : ''}${d})`;
  eloEl.append(b);
  const dlg = $('resultDlg');
  if (!dlg.open) dlg.showModal();
  if (SELFTEST) document.title = text && rec.applied ? 'GOBAN-SELFTEST-OK' : `GOBAN-SELFTEST-FAIL:result ${text}`;
}

/* ------------------------------------------------------------------ */
/* Self-test and demo views */

function rand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A random legal move that does not fill the mover's own eye, or PASS. */
function randomMove(game, r) {
  const c = game.toPlay;
  const n = game.size * game.size;
  const start = Math.floor(r() * n);
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n;
    if (game.board[i] !== EMPTY) continue;
    if (game.neighbors(i).every((q) => game.board[q] === c)) continue;
    if (game.isLegal(i)) return i;
  }
  return PASS;
}

const testRand = rand(12345);
function selftestMove() {
  if (!SELFTEST || app.mode !== 'play' || app.busy || app.game.toPlay !== app.human) return;
  const mine = app.game.moves.filter((m) => m.color === app.human).length;
  const idx = mine >= 30 ? PASS : randomMove(app.game, testRand);
  if (idx === PASS) humanPass();
  else ctrl.onPoint(idx);
}

function selftestScoring() {
  if (!SELFTEST) return;
  setTimeout(() => {
    if (app.mode !== 'scoring') return;
    if (!app.score || !app.score.text) {
      document.title = 'GOBAN-SELFTEST-FAIL:no score';
      return;
    }
    $('confirmBtn').click();
  }, 200);
}

/** Builds a deterministic position for the screenshot views. */
function demoGame(size, plies, finish) {
  const r = rand(size * 101 + 7);
  const g = new Game(size, 6.5);
  while (g.moves.length < plies) {
    const m = randomMove(g, r);
    if (m === PASS) break;
    g.play(m);
  }
  if (finish) {
    g.pass();
    g.pass();
  }
  return g;
}

function demoProfile() {
  let p = store.newProfile();
  const res = [['win', 'B+12.5', 9, 1, 1], ['loss', 'W+R', 13, 2, 1], ['win', 'W+4.5', 9, 2, 2], ['win', 'B+R', 9, 1, 1], ['loss', 'B+7.5', 19, 3, 2], ['win', 'W+0.5', 13, 2, 2], ['loss', 'W+15.5', 13, 3, 1], ['win', 'B+2.5', 9, 2, 1], ['win', 'W+R', 9, 1, 2]];
  res.forEach(([result, score, size, level, color], i) => {
    p = store.recordGame(p, { id: `demo${i}`, size, level, opp: LEVELS[level].rating, result, score, color }, Date.now() - (10 - i) * 3600e3).profile;
  });
  return p;
}

function runView() {
  const size = QSIZE || (VIEW === 'menu' ? app.settings.size : 13);
  app.settings.size = size;
  if (VIEW === 'menu') {
    app.profile = demoProfile();
    store.saveSavedGame({ id: 'demo-save', level: 2, human: BLACK, phase: 'play', dead: [], game: demoGame(13, 33, false).toJSON() }, storage);
    showMenu();
    return;
  }
  app.profile = demoProfile();
  const plies = VIEW === 'score' || VIEW === 'result' ? 10000 : Math.round(size * size * 0.42);
  const g = demoGame(size, plies, VIEW === 'score' || VIEW === 'result');
  // Note: the CPU stays idle in the demo views unless the 'thinking' state is requested.
  const human = VIEW === 'thinking' ? 3 - g.toPlay : g.toPlay;
  beginGame(g, { id: 'demo-game', human, level: VIEW === 'thinking' ? 4 : 2, phase: g.over ? 'scoring' : 'play' });
  if (VIEW === 'result') {
    const wait = setInterval(() => {
      if (app.mode === 'scoring' && !app.deadPending) {
        clearInterval(wait);
        $('confirmBtn').click();
      }
    }, 100);
  }
}

/* ------------------------------------------------------------------ */
/* Wiring */

function wire() {
  buildLevels();
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement)) return;
    if (t.name === 'size') {
      app.settings.size = Number(t.value);
      app.phaser.scene.start('menu', { size: app.settings.size });
    } else if (t.name === 'color') app.settings.color = t.value;
    else if (t.name === 'level') app.settings.level = Number(t.value);
    else if (t.name === 'handicap') app.settings.handicap = t.value;
    else if (t.name === 'learning') app.settings.learning = t.value === 'on';
    else return;
    store.saveSettings(app.settings, storage);
    if (app.mode === 'menu') renderMenu();
  });
  $('startBtn').addEventListener('click', () => { unlockAudio(); startNew(); });
  $('abandonDlg').addEventListener('close', (e) => {
    const v = e.target.returnValue;
    e.target.returnValue = '';
    if (v === 'abandon') startNew(true);
  });
  $('continueBtn').addEventListener('click', () => {
    unlockAudio();
    const s = savedGame();
    if (!s) return renderMenu();
    beginGame(Game.fromJSON(s.game), s);
  });
  $('passBtn').addEventListener('click', () => { unlockAudio(); humanPass(); });
  $('resignBtn').addEventListener('click', () => $('resignDlg').showModal());
  $('menuBtn').addEventListener('click', showMenu);
  $('menuBtn2').addEventListener('click', showMenu);
  $('againBtn').addEventListener('click', () => startNew());
  $('confirmBtn').addEventListener('click', confirmScore);
  $('resumeBtn').addEventListener('click', resumePlay);
  $('resignDlg').addEventListener('close', (e) => {
    const v = e.target.returnValue;
    e.target.returnValue = '';
    if (v === 'resign' && app.mode === 'play') finish({ kind: 'resign', winner: cpuColor() });
  });
  $('resultDlg').addEventListener('close', (e) => {
    const v = e.target.returnValue;
    e.target.returnValue = '';
    if (v === 'again') startNew();
    else if (v === 'menu') showMenu();
    // Note: Esc keeps the finished board on screen; the panel offers Play again and Menu.
  });
  const soundBtn = $('soundBtn');
  const applySound = () => {
    setMuted(!app.settings.sound);
    soundBtn.textContent = app.settings.sound ? 'Sound on' : 'Sound off';
    soundBtn.setAttribute('aria-pressed', String(app.settings.sound));
  };
  soundBtn.addEventListener('click', () => {
    app.settings.sound = !app.settings.sound;
    store.saveSettings(app.settings, storage);
    applySound();
    unlockAudio();
  });
  applySound();

  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector('dialog[open]')) return;
    if ((e.key === 'p' || e.key === 'P') && app.mode === 'play') {
      e.preventDefault();
      unlockAudio();
      humanPass();
    } else if (e.key === 'Escape' && app.mode !== 'menu') {
      e.preventDefault();
      showMenu();
    }
  });
  addEventListener('pagehide', saveGame);
  addEventListener('beforeunload', saveGame);
  wireDictionary({ phaser: () => app.phaser, storage, back: showMenu });
}

function fatal(msg) {
  const el = $('fatal');
  el.textContent = msg;
  el.hidden = false;
  if (SELFTEST) document.title = `GOBAN-SELFTEST-FAIL:${msg}`;
}

function boot() {
  if (typeof Phaser === 'undefined') return fatal('Phaser failed to load.');
  const wrap = document.querySelector('.board-wrap');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.max(900, Math.min(2048, Math.round(wrap.clientWidth * dpr)));
  app.phaser = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'board',
    width: W,
    height: W,
    transparent: true,
    antialias: true,
    banner: false,
    audio: { noAudio: true },
    input: { keyboard: false, gamepad: false },
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    scene: [BootScene, MenuScene, GameScene],
    callbacks: {
      preBoot: (game) => game.registry.set('onReady', onReady),
    },
  });
}

function onReady() {
  document.body.classList.remove('is-loading');
  if (SELFTEST) {
    const qLevel = Number(query.get('level'));
    const qRating = Number(query.get('rating'));
    app.settings = {
      size: QSIZE || 9, level: qLevel >= 1 && qLevel <= LEVELS.length ? qLevel - 1 : 0, color: 'black',
      learning: query.get('learning') === '1',
      handicap: query.get('handicap') === 'auto' ? 'auto' : 'even', sound: false,
    };
    if (query.has('rating') && Number.isFinite(qRating)) store.saveProfile({ ...store.newProfile(), rating: qRating }, storage);
    setMuted(true);
    setTimeout(() => { if (!document.title.startsWith('GOBAN-SELFTEST')) document.title = 'GOBAN-SELFTEST-FAIL:timeout'; }, 170000);
    startNew();
    return;
  }
  if (VIEW) return runView();
  showMenu();
}

if (SELFTEST) {
  addEventListener('error', (e) => fatal(`error ${e.message}`));
  addEventListener('unhandledrejection', (e) => fatal(`rejection ${e.reason?.message || e.reason}`));
}

wire();
boot();
