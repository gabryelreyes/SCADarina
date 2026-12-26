// Collapsible panel under the viewport showing what OpenSCAD printed during the last render.

import { loadSetting, saveSetting } from './storage.js';

const STORAGE_KEY_LOG_OPEN = 'scadarina_log_open';
const STORAGE_KEY_LOG_HEIGHT = 'scadarina_log_height';
const MIN_HEIGHT = 80;
const MIN_VIEWPORT_HEIGHT = 160;

let panel = null;
let header = null;
let summary = null;
let output = null;
let resizer = null;
let onResizeCb = null;
let requestSeq = 0;

function maxHeight() {
  return Math.max(MIN_HEIGHT, window.innerHeight - MIN_VIEWPORT_HEIGHT);
}

function setOpen(open) {
  panel.classList.toggle('open', open);
  header.setAttribute('aria-expanded', open ? 'true' : 'false');
  saveSetting(STORAGE_KEY_LOG_OPEN, open ? '1' : '0');
  if (onResizeCb) onResizeCb();
}

function summaryGroup(className, parts) {
  const group = document.createElement('span');
  group.className = className;
  parts.forEach((part, index) => {
    if (index > 0) group.append(' · ');
    const span = document.createElement('span');
    span.textContent = part.text;
    if (part.className) span.className = part.className;
    group.append(span);
  });
  return group;
}

// details: engine, mode, duration (cut off first when space is tight).
// problems: failure and error/warning counts (always shown in full).
function setSummary(details, problems = []) {
  summary.replaceChildren(summaryGroup('engine-log-details', details));
  if (problems.length) summary.append(' ', summaryGroup('engine-log-problems', problems));
}

function lineClass(line) {
  if (/^\s*ERROR\b/.test(line)) return 'log-error';
  if (/^\s*(WARNING|DEPRECATED)\b/.test(line)) return 'log-warning';
  if (/^\s*ECHO:/.test(line)) return 'log-echo';
  if (/^\s*TRACE:/.test(line)) return 'log-dim';
  return '';
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function appendLine(text, className) {
  const el = document.createElement('div');
  el.textContent = text || ' ';
  if (className) el.className = className;
  output.append(el);
  return el;
}

function showEntry(entry) {
  output.replaceChildren();
  let errors = 0;
  let warnings = 0;
  let firstProblem = null;

  if (entry.command) appendLine(`$ ${entry.command}`, 'log-dim');

  const text = entry.log || '';
  if (text) {
    for (const line of text.split('\n')) {
      const className = lineClass(line);
      const el = appendLine(line, className);
      if (className === 'log-error') errors += 1;
      if (className === 'log-warning') warnings += 1;
      if (!firstProblem && (className === 'log-error' || className === 'log-warning')) firstProblem = el;
    }
  } else {
    appendLine('(no output)', 'log-dim');
  }

  const failed = entry.success === false;
  appendLine(
    `${failed ? 'failed' : 'finished'} in ${entry.seconds} s, exit code ${entry.exitCode}`,
    failed ? 'log-error' : 'log-dim'
  );

  const problems = [];
  if (failed) problems.push({ text: 'failed', className: 'log-error' });
  if (errors) problems.push({ text: plural(errors, 'error'), className: 'log-error' });
  if (warnings) problems.push({ text: plural(warnings, 'warning'), className: 'log-warning' });
  setSummary(
    [
      { text: entry.engine || 'openscad' },
      { text: entry.preview ? 'preview' : 'full render' },
      { text: `${entry.seconds} s` }
    ],
    problems
  );

  // Start at the first problem; a clean log starts at the top.
  output.scrollTop = firstProblem ? Math.max(0, firstProblem.offsetTop - 4) : 0;
}

export function isEngineLogOpen() {
  return !!panel && panel.classList.contains('open');
}

// Expands or collapses the log. Its header with the summary stays visible either way.
export function setEngineLogOpen(open) {
  if (panel) setOpen(open);
}

export function initEngineLog(elements, callbacks = {}) {
  panel = elements.panel;
  header = elements.header;
  summary = elements.summary;
  output = elements.output;
  resizer = elements.resizer;
  onResizeCb = callbacks.onResize || null;

  const savedHeight = parseInt(loadSetting(STORAGE_KEY_LOG_HEIGHT), 10);
  if (savedHeight >= MIN_HEIGHT) {
    panel.style.setProperty('--engine-log-height', `${Math.min(savedHeight, maxHeight())}px`);
  }
  // Closed unless the user left it open: the header alone already reports errors and warnings.
  setOpen(loadSetting(STORAGE_KEY_LOG_OPEN) === '1');

  header.addEventListener('click', () => setOpen(!panel.classList.contains('open')));
  header.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    setOpen(!panel.classList.contains('open'));
  });

  let isResizing = false;
  resizer.addEventListener('mousedown', (e) => {
    e.preventDefault();
    isResizing = true;
    resizer.classList.add('resizing');
    document.body.style.cursor = 'ns-resize';
    document.body.style.userSelect = 'none';
  });

  window.addEventListener('mousemove', (e) => {
    if (!isResizing) return;
    const bottom = panel.getBoundingClientRect().bottom;
    const newHeight = Math.min(maxHeight(), Math.max(MIN_HEIGHT, bottom - e.clientY));
    panel.style.setProperty('--engine-log-height', `${Math.round(newHeight)}px`);
    if (onResizeCb) onResizeCb();
  });

  window.addEventListener('mouseup', () => {
    if (!isResizing) return;
    isResizing = false;
    resizer.classList.remove('resizing');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    saveSetting(STORAGE_KEY_LOG_HEIGHT, String(Math.round(panel.getBoundingClientRect().height)));
  });
}

// Called when a render starts; the previous output stays visible until the new one arrives.
export function markEngineLogRunning(isPreview) {
  if (!panel) return;
  requestSeq += 1;
  setSummary([{ text: isPreview ? 'generating preview...' : 'rendering...' }]);
}

// Fetches the output of the render the server answered with this id (X-Scad-Log-Id).
export async function loadEngineLog(logId) {
  if (!panel) return;
  const seq = requestSeq;
  try {
    if (!logId) throw new Error('no log id');
    const res = await fetch(`/render/log/${encodeURIComponent(logId)}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const entry = await res.json();
    if (seq !== requestSeq) return; // a newer render has started meanwhile
    showEntry(entry);
  } catch (err) {
    if (seq !== requestSeq) return;
    setSummary([{ text: 'log unavailable', className: 'log-dim' }]);
  }
}

// For a render that was stopped before it answered; the previous output stays visible.
export function markEngineLogCancelled() {
  if (!panel) return;
  requestSeq += 1;
  setSummary([{ text: 'render cancelled', className: 'log-dim' }]);
}

// For a render that never reached the engine (e.g. the server could not be contacted).
export function markEngineLogUnavailable() {
  if (!panel) return;
  setSummary([{ text: 'log unavailable', className: 'log-dim' }]);
}
