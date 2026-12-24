/**
 * Dictionary screen controller: builds the DOM view of every catalogue concept on
 * the first open, and drives the diagram scene for the open entry.
 */

import { CONCEPTS } from './knowledge/concepts.js';
import {
  BANDS, bandOf, filterConcepts, groupConcepts, readSeen, safeDiagramOf, seenLabel, visibleConcepts,
} from './dictionary-data.js';
import { DictionaryScene } from './scenes/dictionary.js';

// Note: hidden entries never reach the dictionary.
const SHOWN = visibleConcepts(CONCEPTS);

const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (v === true) node.setAttribute(k, '');
    else if (v !== false && v != null) node.setAttribute(k, v);
  }
  node.append(...kids);
  return node;
};

/**
 * Wires the menu's Dictionary button, Escape and the view.
 * @param {{phaser: () => (Phaser.Game|null), storage?: Storage, back: () => void}} deps
 *   `back` is main.js's showMenu; it sets the menu mode and restarts the menu scene.
 */
export function wireDictionary({ phaser, storage, back }) {
  const openBtn = document.getElementById('dictBtn');
  if (!openBtn) return;

  /** @type {HTMLElement|null} */ let view = null;
  /** @type {Map<string, {concept: object, node: HTMLDetailsElement, group: HTMLElement}>} */
  const entries = new Map();
  /** @type {Map<string, HTMLElement>} */ const groups = new Map();
  let lastId = null;
  let seen = {};
  let band = 'all';
  let q = null;
  let heading = null;
  let countEl = null;
  let emptyEl = null;

  const inMode = () => document.body.dataset.mode === 'dictionary';

  function buildEntry(concept) {
    const dot = el('span', { class: 'dict-seen', hidden: true }, el('span', { class: 'sr-only' }));
    const summary = el('summary', {},
      el('i', { class: 'dict-name', text: concept.name }),
      el('span', { class: 'dict-band', text: bandOf(concept).short }),
      dot);
    const body = el('div', { class: 'dict-body' });
    const note = el('p', { class: 'fine dict-nodiagram', hidden: true, text: 'No diagram for this entry.' });
    if (concept.aliases?.length) body.append(el('p', { class: 'fine', text: `Also called ${concept.aliases.join(', ')}` }));
    body.append(el('p', { class: 'fine', text: `Band: ${bandOf(concept).label}` }));
    const seenLine = el('p', { class: 'fine dict-seen-line', hidden: true });
    body.append(seenLine, note, el('p', { class: 'dict-text', text: concept.dictionary.explanation }));
    const node = el('details', { name: 'dict-entry', 'data-id': concept.id }, summary, body);
    node._dot = dot;
    node._seenLine = seenLine;
    node._note = note;
    return node;
  }

  function build() {
    const list = el('div', { id: 'dictList' });
    for (const g of groupConcepts(SHOWN)) {
      const section = el('section', { class: 'dict-cat' }, el('h3', { text: g.label }));
      for (const concept of g.items) {
        try {
          const node = buildEntry(concept);
          section.append(node);
          entries.set(concept.id, { concept, node, group: section });
        } catch (err) {
          console.warn(`dictionary: skipped entry ${concept?.id}`, err);
        }
      }
      groups.set(g.category, section);
      list.append(section);
    }

    heading = el('h2', { id: 'dictH', tabindex: '-1', text: 'Dictionary of shapes' });
    const backBtn = el('button', { id: 'dictBack', class: 'btn ghost', type: 'button' }, 'Menu ', el('kbd', { text: 'Esc' }));
    q = el('input', {
      id: 'dictQ', name: 'dictq', type: 'search', placeholder: 'Search by name',
      'aria-label': 'Search by name', autocomplete: 'off',
    });
    const bands = el('fieldset', { class: 'seg dict-bands', id: 'dictBands' }, el('legend', { text: 'Rank band' }));
    const options = [{ id: 'all', text: 'All' }, ...BANDS.map((b) => ({ id: b.id, text: b.short }))];
    for (const o of options) {
      const input = el('input', { type: 'radio', name: 'dictband', value: o.id });
      input.checked = o.id === 'all';
      bands.append(el('label', {}, input, el('span', { text: o.text })));
    }
    countEl = el('p', { id: 'dictCount', class: 'fine', 'aria-live': 'polite' });
    emptyEl = el('p', { id: 'dictEmpty', class: 'fine', hidden: true, text: 'Nothing matches. Try another name or pick All.' });

    view = el('section', { id: 'dictionary', class: 'view view-dictionary', 'aria-labelledby': 'dictH' },
      el('div', { class: 'dict-head' }, heading, backBtn), q, bands, countEl, emptyEl, list);
    document.querySelector('.panel').insertBefore(view, document.querySelector('.panel-foot'));

    backBtn.addEventListener('click', close);
    q.addEventListener('input', applyFilter);
    bands.addEventListener('change', (e) => {
      band = e.target.value;
      applyFilter();
    });
    // Note: toggle does not bubble, so the list listens in the capture phase.
    list.addEventListener('toggle', (e) => {
      const node = e.target;
      if (node instanceof HTMLDetailsElement && node.open) draw(node);
    }, true);
    applyFilter();
  }

  function applyFilter() {
    const shown = new Set(filterConcepts(SHOWN, { band, query: q.value }).map((k) => k.id));
    for (const [id, e] of entries) e.node.hidden = !shown.has(id);
    for (const section of groups.values()) {
      section.hidden = ![...section.querySelectorAll('details')].some((d) => !d.hidden);
    }
    const total = SHOWN.length;
    const filtered = band !== 'all' || q.value.trim() !== '';
    const noun = (n) => (n === 1 ? '1 entry' : `${n} entries`);
    countEl.textContent = total === 0 ? 'No entries yet.' : filtered ? `${shown.size} of ${total}` : noun(total);
    emptyEl.hidden = total === 0 || shown.size > 0;
  }

  function refreshSeen() {
    seen = readSeen(storage);
    for (const [id, e] of entries) {
      const label = seenLabel(seen[id] ?? 0);
      e.node._dot.hidden = !label;
      e.node._dot.title = label;
      e.node._dot.firstChild.textContent = label;
      e.node._seenLine.hidden = !label;
      e.node._seenLine.textContent = label;
    }
  }

  function draw(node) {
    const game = phaser();
    if (!game || !inMode()) return;
    const concept = entries.get(node.dataset.id)?.concept;
    if (!concept) return;
    lastId = concept.id;
    const diagram = safeDiagramOf(concept);
    node._note.hidden = !!diagram;
    game.scene.stop('menu');
    if (!diagram) {
      // Note: a bad entry must never reach Phaser's create().
      game.scene.stop('dictionary');
      return;
    }
    game.scene.start('dictionary', { diagram });
  }

  function openEntry(node) {
    if (node.open) draw(node);
    else node.open = true; // Note: the toggle event draws the diagram.
    node.scrollIntoView({ block: 'nearest' });
  }

  function open() {
    const game = phaser();
    if (document.body.classList.contains('is-loading') || !game) return;
    if (!view) build();
    document.body.dataset.mode = 'dictionary';
    refreshSeen();
    if (!game.scene.getScene('dictionary')) game.scene.add('dictionary', DictionaryScene, false);
    const last = lastId && entries.get(lastId)?.node;
    const target = last && !last.hidden ? last : [...entries.values()].map((e) => e.node).find((n) => !n.hidden);
    if (target) openEntry(target);
    game.scale.refresh();
    heading.focus();
  }

  function close() {
    const game = phaser();
    game?.scene.stop('dictionary');
    back();
    game?.scale.refresh();
    openBtn.focus();
  }

  openBtn.addEventListener('click', open);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !inMode() || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    // Note: Escape in a filled search field only clears it.
    if (e.target === q && q.value) {
      q.value = '';
      applyFilter();
      return;
    }
    close();
  }, true);

  // Warning: browsers without the name attribute on details keep several entries open.
  if (!Object.hasOwn(HTMLDetailsElement.prototype, 'name')) {
    document.addEventListener('toggle', (e) => {
      const d = e.target;
      if (!(d instanceof HTMLDetailsElement) || !d.open || d.getAttribute('name') !== 'dict-entry') return;
      for (const other of document.querySelectorAll('details[name="dict-entry"]')) if (other !== d) other.open = false;
    }, true);
  }
}
