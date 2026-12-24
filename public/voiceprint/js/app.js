// Note: UI wiring: capture (microphone, file, demo voice), playback, legend, gallery, comparison and export.
import { analyzeVoice, compareProfiles } from './analyze.js';
import { SigilRenderer, renderStill } from './render.js';
import { buildSigil, describeSigil } from './sigil.js';
import { DEMO_PHRASES, DEMO_VOICES, synthVoice } from './synth.js';

const MAX_RECORD_SECONDS = 20;
const $ = (id) => document.getElementById(id);
const el = {
  canvas: $('sigil'), wrap: $('canvasWrap'), hint: $('hint'), prompt: $('prompt'), play: $('play'), name: $('sampleName'),
  time: $('sampleTime'), png: $('exportPng'), json: $('exportJson'), wav: $('exportWav'), gallery: $('gallery'), record: $('record'), open: $('open'),
  file: $('file'), voices: $('demoVoices'), phrase: $('demoPhrase'), status: $('status'), legend: $('legend'), compare: $('compare'),
};

const renderer = new SigilRenderer(el.canvas);
// Note: `?still` freezes all motion, for screenshots and for people who prefer a calm page.
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches || new URLSearchParams(location.search).has('still');
const state = { items: [], current: null, versus: null, nextId: 1, takes: 0, lockedLayer: null, audio: null, source: null, playStart: 0, recording: null };

function setStatus(text, error = false) {
  el.status.textContent = text;
  el.status.classList.toggle('error', error);
}

function audioContext() {
  if (!state.audio) state.audio = new AudioContext();
  if (state.audio.state === 'suspended') state.audio.resume();
  return state.audio;
}

function mixdown(buffer) {
  const mono = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i] += data[i] / buffer.numberOfChannels;
  }
  return mono;
}

// Note: Analysis blocks the thread for a fraction of a second, so the status line is painted first.
function addSample(name, samples, sampleRate) {
  setStatus('Measuring…');
  return new Promise((resolve) => {
    setTimeout(() => {
      const started = performance.now();
      const profile = analyzeVoice(samples, sampleRate);
      if (!profile.ok) {
        setStatus(profile.reason, true);
        resolve(null);
        return;
      }
      const sigil = buildSigil(profile);
      const item = { id: state.nextId++, name, profile, sigil, samples, sampleRate, thumb: renderStill(sigil, profile, 168).toDataURL() };
      state.items.push(item);
      const took = Math.round(performance.now() - started);
      setStatus([`Measured ${profile.frames.n} frames in ${took} ms.`, ...profile.warnings].join(' '), profile.warnings.length > 0);
      show(item, true);
      resolve(item);
    }, 30);
  });
}

function show(item, animate) {
  stopPlayback();
  if (state.current && state.current !== item) state.versus = state.current;
  if (state.versus === item) state.versus = state.items.find((other) => other !== item) || null;
  state.current = item;
  state.lockedLayer = null;
  renderer.highlight = null;
  renderer.setSigil(item ? item.sigil : null, item ? item.profile : null, animate && !reducedMotion);
  el.hint.hidden = Boolean(item);
  el.play.disabled = el.png.disabled = el.json.disabled = el.wav.disabled = !item;
  el.name.textContent = item ? item.name : '—';
  el.canvas.setAttribute('aria-label', item ? `Sigil of ${item.name}: ${describeSigil(item.profile, item.sigil).map((l) => `${l.title} ${l.value}`).join('; ')}` : 'No voice sample yet');
  if (item) document.documentElement.style.setProperty('--hue', item.sigil.palette.hue.toFixed(0));
  renderLegend();
  renderGallery();
  renderCompare();
  updateTime(0);
}

function renderLegend() {
  el.legend.replaceChildren();
  const item = state.current;
  if (!item) return;
  for (const layer of describeSigil(item.profile, item.sigil)) {
    const li = document.createElement('li');
    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'legend-head';
    head.setAttribute('aria-expanded', 'false');
    const title = document.createElement('span');
    title.className = 'title';
    title.textContent = layer.title;
    const value = document.createElement('span');
    value.className = 'value';
    value.textContent = layer.value;
    head.append(title, value);
    const body = document.createElement('div');
    body.className = 'legend-body';
    const rule = document.createElement('p');
    rule.style.margin = '0';
    rule.textContent = layer.rule;
    const facts = document.createElement('ul');
    for (const fact of layer.facts) {
      const row = document.createElement('li');
      row.textContent = fact;
      facts.append(row);
    }
    body.append(rule, facts);
    li.append(head, body);
    el.legend.append(li);
    const preview = (on) => {
      renderer.highlight = on ? layer.id : state.lockedLayer;
    };
    head.addEventListener('pointerenter', () => preview(true));
    head.addEventListener('pointerleave', () => preview(false));
    head.addEventListener('focus', () => preview(true));
    head.addEventListener('blur', () => preview(false));
    head.addEventListener('click', () => {
      const open = state.lockedLayer !== layer.id;
      state.lockedLayer = open ? layer.id : null;
      renderer.highlight = state.lockedLayer;
      for (const other of el.legend.children) {
        const active = open && other === li;
        other.classList.toggle('open', active);
        other.classList.toggle('active', active);
        other.firstElementChild.setAttribute('aria-expanded', String(active));
      }
    });
  }
}

function renderGallery() {
  el.gallery.replaceChildren();
  for (const item of state.items) {
    const card = document.createElement('div');
    card.className = 'thumb';
    if (item === state.current) card.setAttribute('aria-current', 'true');
    card.classList.toggle('versus', item === state.versus);
    const view = document.createElement('button');
    view.type = 'button';
    view.className = 'view';
    view.setAttribute('aria-label', `Show ${item.name}`);
    const img = document.createElement('img');
    img.src = item.thumb;
    img.alt = '';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = item.name;
    const match = document.createElement('span');
    match.className = 'match';
    match.textContent = item === state.current ? 'shown' : `${Math.round(compareProfiles(state.current.profile, item.profile).overall * 100)} % alike`;
    view.append(img, name, match);
    view.addEventListener('click', () => show(item, false));
    card.append(view);
    if (item !== state.current) {
      const vs = document.createElement('button');
      vs.type = 'button';
      vs.className = 'mini vs';
      vs.textContent = 'vs';
      vs.setAttribute('aria-label', `Compare with ${item.name}`);
      vs.addEventListener('click', () => {
        state.versus = item;
        renderGallery();
        renderCompare();
      });
      card.append(vs);
    }
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'mini remove';
    remove.textContent = '×';
    remove.setAttribute('aria-label', `Remove ${item.name}`);
    remove.addEventListener('click', () => {
      state.items = state.items.filter((other) => other !== item);
      if (state.versus === item) state.versus = null;
      if (state.current === item) {
        state.current = null;
        show(state.items[state.items.length - 1] || null, false);
      } else {
        renderGallery();
        renderCompare();
      }
    });
    card.append(remove);
    el.gallery.append(card);
  }
}

function renderCompare() {
  el.compare.replaceChildren();
  const a = state.current;
  const b = state.versus;
  if (!a || !b || !state.items.includes(b)) {
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = 'Add a second sample to compare voices.';
    el.compare.append(note);
    return;
  }
  const result = compareProfiles(a.profile, b.profile);
  const pair = document.createElement('p');
  pair.className = 'pair';
  const left = document.createElement('b');
  left.textContent = a.name;
  const right = document.createElement('b');
  right.textContent = b.name;
  pair.append(left, ' vs ', right);
  const overall = document.createElement('p');
  overall.className = 'overall';
  overall.textContent = `${Math.round(result.overall * 100)} %`;
  const unit = document.createElement('small');
  unit.textContent = 'alike';
  overall.append(unit);
  el.compare.append(pair, overall);
  for (const group of result.groups) {
    const row = document.createElement('div');
    row.className = 'bar';
    const label = document.createElement('span');
    label.textContent = group.label;
    const track = document.createElement('i');
    const fill = document.createElement('b');
    fill.style.width = `${Math.round(group.similarity * 100)}%`;
    track.append(fill);
    const value = document.createElement('span');
    value.textContent = `${Math.round(group.similarity * 100)}`;
    row.append(label, track, value);
    el.compare.append(row);
  }
}

function updateTime(seconds) {
  const total = state.current ? state.current.profile.duration : 0;
  el.time.textContent = `${Math.min(seconds, total).toFixed(1)} / ${total.toFixed(1)} s`;
}

function stopPlayback() {
  if (state.source) {
    state.source.onended = null;
    state.source.stop();
    state.source = null;
  }
  renderer.playTime = null;
  el.play.textContent = '▶';
  el.play.setAttribute('aria-label', 'Play sample');
}

function togglePlayback() {
  const item = state.current;
  if (!item) return;
  if (state.source) {
    stopPlayback();
    updateTime(0);
    return;
  }
  const ctx = audioContext();
  const buffer = ctx.createBuffer(1, item.samples.length, item.sampleRate);
  buffer.copyToChannel(item.samples, 0);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.onended = () => {
    stopPlayback();
    updateTime(0);
  };
  source.start();
  state.source = source;
  state.playStart = ctx.currentTime;
  el.play.textContent = '■';
  el.play.setAttribute('aria-label', 'Stop playback');
}

async function decode(arrayBuffer, name) {
  try {
    const buffer = await audioContext().decodeAudioData(arrayBuffer);
    return await addSample(name, mixdown(buffer), buffer.sampleRate);
  } catch {
    setStatus('This file could not be decoded as audio.', true);
    return null;
  }
}

async function startRecording() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setStatus('Recording needs HTTPS or localhost. Open a file or pick a demo voice instead.', true);
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch (error) {
    setStatus(error && error.name === 'NotAllowedError' ? 'Microphone access was denied.' : 'No microphone is available.', true);
    return;
  }
  stopPlayback();
  const ctx = audioContext();
  const node = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  node.connect(analyser);
  const recorder = new MediaRecorder(stream);
  const chunks = [];
  recorder.ondataavailable = (event) => chunks.push(event.data);
  recorder.onstop = async () => {
    clearTimeout(state.recording.timer);
    stream.getTracks().forEach((track) => track.stop());
    node.disconnect();
    state.recording = null;
    el.record.setAttribute('aria-pressed', 'false');
    el.record.textContent = 'Record';
    el.prompt.hidden = true;
    el.hint.hidden = Boolean(state.current);
    const blob = new Blob(chunks, { type: recorder.mimeType });
    await decode(await blob.arrayBuffer(), `Take ${++state.takes}`);
  };
  recorder.start();
  state.recording = {
    recorder, analyser, wave: new Float32Array(analyser.fftSize), started: performance.now(),
    timer: setTimeout(() => recorder.stop(), MAX_RECORD_SECONDS * 1000),
  };
  el.record.setAttribute('aria-pressed', 'true');
  el.record.textContent = 'Stop';
  el.prompt.hidden = false;
  el.hint.hidden = true;
}

function loadDemo(voice) {
  const phrase = DEMO_PHRASES[el.phrase.selectedIndex] || DEMO_PHRASES[0];
  const { samples, sampleRate } = synthVoice(voice, phrase);
  return addSample(`${voice.name} · ${phrase.label}`, samples, sampleRate);
}

function download(blob, filename) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'voice';

function exportJson() {
  const { profile, sigil, name } = state.current;
  const plain = (value) => JSON.parse(JSON.stringify(value, (key, v) => (ArrayBuffer.isView(v) ? Array.from(v, (x) => Math.round(x * 1e4) / 1e4) : v)));
  const { frames, ...summary } = profile;
  const data = {
    name,
    measures: plain(summary),
    legend: describeSigil(profile, sigil),
    tracks: plain({ hopSeconds: 0.01, pitchHz: frames.f0, levelDb: frames.db, f1: frames.f1, f2: frames.f2, f3: frames.f3 }),
  };
  download(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }), `voiceprint-${slug(name)}.json`);
}

for (const voice of DEMO_VOICES) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = voice.name;
  button.addEventListener('click', () => loadDemo(voice));
  el.voices.append(button);
}
for (const phrase of DEMO_PHRASES) el.phrase.append(new Option(phrase.label));

el.record.addEventListener('click', () => {
  if (state.recording) state.recording.recorder.stop();
  else startRecording();
});
el.open.addEventListener('click', () => el.file.click());
el.file.addEventListener('change', async () => {
  const file = el.file.files[0];
  el.file.value = '';
  if (file) await decode(await file.arrayBuffer(), file.name.replace(/\.[^.]+$/, ''));
});
el.play.addEventListener('click', togglePlayback);
el.png.addEventListener('click', () => {
  const { sigil, profile, name } = state.current;
  renderStill(sigil, profile, 2048).toBlob((blob) => download(blob, `voiceprint-${slug(name)}.png`));
});
el.json.addEventListener('click', exportJson);
el.wav.addEventListener('click', () => {
  // Note: 16-bit mono PCM WAV of the take exactly as it was analysed.
  const { samples, sampleRate, name } = state.current;
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (offset, value) => [...value].forEach((ch, i) => view.setUint8(offset + i, ch.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  download(new Blob([view], { type: 'audio/wav' }), `voiceprint-${slug(name)}.wav`);
});
addEventListener('keydown', (event) => {
  if (event.code !== 'Space' || event.target.closest('button, select, input, a')) return;
  event.preventDefault();
  togglePlayback();
});
addEventListener('dragover', (event) => {
  event.preventDefault();
  document.body.classList.add('dragging');
});
addEventListener('dragleave', () => document.body.classList.remove('dragging'));
addEventListener('drop', async (event) => {
  event.preventDefault();
  document.body.classList.remove('dragging');
  const file = event.dataTransfer.files[0];
  if (file) await decode(await file.arrayBuffer(), file.name.replace(/\.[^.]+$/, ''));
});

function fit() {
  const side = el.wrap.clientWidth;
  renderer.resize(Math.max(200, Math.min(1800, Math.round(side * Math.min(2, devicePixelRatio || 1)))));
}
new ResizeObserver(fit).observe(el.wrap);
fit();

function tick(now) {
  const time = now / 1000;
  if (state.recording) {
    const rec = state.recording;
    rec.analyser.getFloatTimeDomainData(rec.wave);
    renderer.drawListening(rec.wave, time);
    const elapsed = (now - rec.started) / 1000;
    setStatus(`Recording ${elapsed.toFixed(1)} s of ${MAX_RECORD_SECONDS} s. Press Stop when done.`);
  } else {
    if (state.source) {
      renderer.playTime = state.audio.currentTime - state.playStart;
      updateTime(renderer.playTime);
    }
    renderer.draw(reducedMotion ? 0 : time);
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

// Note: Deep link, `?demo=alto&phrase=1` loads a demo voice; a comma-separated list fills the gallery.
const params = new URLSearchParams(location.search);
if (params.has('demo')) {
  el.phrase.selectedIndex = Math.max(0, Math.min(DEMO_PHRASES.length - 1, Number(params.get('phrase')) || 0));
  (async () => {
    for (const id of params.get('demo').split(',')) {
      const voice = DEMO_VOICES.find((v) => v.id === id);
      if (voice) await loadDemo(voice);
    }
  })();
}
