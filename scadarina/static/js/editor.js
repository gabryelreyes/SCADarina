import {
  EditorView,
  EditorState,
  Compartment,
  basicSetup,
  keymap,
  indentWithTab,
  undo,
  redo,
  isolateHistory,
  indentUnit,
  setDiagnostics,
  forEachDiagnostic,
  lintGutter
} from 'codemirror';
import { openscad } from './scad-language.js';
import { includeLineFor } from './scad-includes.js';

let view = null;
// A library file shown read-only over the model's code. The model's own editor
// stays alive underneath: parameters, markers, save and render keep using it.
let peekView = null;
let editorEl = null;
let peekEl = null;
let peekBar = null;
let peekBarText = null;
let onPeekCloseCb = null;
let sidebarRight = null;
let sidebarRightResizer = null;

let onResizeCb = null;
let onCodeBlurCb = null;
let onCodeIdleCb = null;
let idleTimer = null;
const IDLE_DELAY_MS = 500;

// Saved-state tracking: the document as last loaded or saved, and whether the
// user has edited the code by hand since then (parameter widgets do not count).
let savedDoc = null;
let editedByHand = false;
let applyingParamEdit = false;
const changeListeners = [];

// Editor chrome matching the app's dark UI (token colours live in scad-language.js).
const editorTheme = EditorView.theme({
  '&': { height: '100%', fontSize: '12px', color: '#d4d4d4', backgroundColor: '#1e1e1e' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'Consolas, monospace', lineHeight: '1.4', overflow: 'auto' },
  '.cm-content': { padding: '10px 0', caretColor: '#ffffff' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#ffffff' },
  '.cm-gutters': { backgroundColor: '#1e1e1e', color: '#555555', border: 'none', borderRight: '1px solid #282828' },
  '.cm-activeLineGutter': { backgroundColor: '#252525', color: '#aaaaaa' },
  '.cm-activeLine': { backgroundColor: '#25252580' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: '#264f78'
  },
  '.cm-selectionMatch': { backgroundColor: '#3a3d41' },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: '#444444', outline: '1px solid #666666' },
  '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: '#5a1d1d' },
  '.cm-foldPlaceholder': { backgroundColor: '#333333', border: 'none', color: '#aaaaaa', padding: '0 4px' },
  '.cm-searchMatch': { backgroundColor: '#f09c2a55', outline: '1px solid #f09c2a88' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: '#f09c2aaa' },
  '.cm-panels': { backgroundColor: '#141414', color: '#d4d4d4' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid #333333' },
  '.cm-panel.cm-search': { padding: '6px 8px', fontSize: '11px' },
  '.cm-panel.cm-search label': { fontSize: '11px', fontWeight: '400', textTransform: 'none', letterSpacing: '0' },
  '.cm-textfield': { backgroundColor: '#1e1e1e', color: '#ffffff', border: '1px solid #3d3d3d', borderRadius: '2px', fontSize: '11px' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: '#2a2a2a', color: '#ffffff', border: '1px solid #3d3d3d', borderRadius: '2px', fontSize: '11px' },
  '.cm-tooltip': { backgroundColor: '#141414', color: '#d4d4d4', border: '1px solid #3d3d3d' },
  '.cm-tooltip-autocomplete > ul': { fontFamily: 'Consolas, monospace', fontSize: '12px' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: '#f09c2a', color: '#141414' },
  '.cm-completionDetail': { color: '#888888', fontStyle: 'normal' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected] .cm-completionDetail': { color: '#141414' }
}, { dark: true });

// Indent with whatever the loaded file already uses: tabs, or its smallest space indent.
function detectIndentUnit(text) {
  if (/^\t/m.test(text)) return '\t';
  let smallest = 0;
  for (const m of text.matchAll(/^( +)\S/gm)) {
    if (!smallest || m[1].length < smallest) smallest = m[1].length;
  }
  return ' '.repeat(smallest >= 2 && smallest <= 8 ? smallest : 4);
}

// The indent unit can change while a document is open: formatting re-indents it.
const indentSetting = new Compartment();

function createState(doc) {
  return EditorState.create({
    doc,
    extensions: [
      basicSetup,
      keymap.of([indentWithTab]),
      indentSetting.of(indentUnit.of(detectIndentUnit(doc))),
      EditorState.tabSize.of(4),
      openscad(),
      lintGutter(),
      editorTheme,
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          if (!applyingParamEdit) {
            editedByHand = true;
            scheduleIdle();
          }
          dropEditedDiagnostics(update);
          notifyCodeChange();
        }
        if (update.focusChanged && !update.view.hasFocus) handleEditorBlur();
      })
    ]
  });
}

// A marker describes a line as OpenSCAD last saw it. Once that line is edited the
// marker is out of date and goes; markers on other lines stay until the next render.
function dropEditedDiagnostics(update) {
  const { state } = update;
  const edited = new Set();
  update.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    const last = state.doc.lineAt(toB).number;
    for (let line = state.doc.lineAt(fromB).number; line <= last; line++) edited.add(line);
  });

  const kept = [];
  let dropped = false;
  forEachDiagnostic(state, (diagnostic, from, to) => {
    if (edited.has(state.doc.lineAt(from).number)) dropped = true;
    else kept.push({ ...diagnostic, from, to });
  });
  if (dropped) update.view.dispatch(setDiagnostics(state, kept));
}

// Calls onCodeIdle once typing has paused. Values set through the parameter panel
// and freshly loaded code do not count: the panel is already up to date then.
function scheduleIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (onCodeIdleCb) onCodeIdleCb();
  }, IDLE_DELAY_MS);
}

function notifyCodeChange() {
  changeListeners.forEach((listener) => listener());
}

function handleEditorBlur() {
  if (onCodeBlurCb) onCodeBlurCb();
}

export function initEditor(elements, callbacks) {
  sidebarRight = elements.sidebarRight;
  sidebarRightResizer = elements.sidebarRightResizer;

  onResizeCb = callbacks.onResize;
  onCodeBlurCb = callbacks.onCodeBlur;
  onCodeIdleCb = callbacks.onCodeIdle;
  onPeekCloseCb = callbacks.onPeekClose;

  editorEl = elements.editor;
  peekEl = elements.peekView;
  peekBar = elements.peekBar;
  peekBarText = elements.peekBarText;
  if (elements.peekCloseBtn) elements.peekCloseBtn.addEventListener('click', closePeek);

  view = new EditorView({
    state: createState(elements.initialCode || ''),
    parent: elements.editor
  });
  savedDoc = view.state.doc;


  // Resizing for editor (sidebar-right)
  let isResizingRight = false;
  if (sidebarRightResizer) {
    sidebarRightResizer.addEventListener('mousedown', (e) => {
      e.preventDefault();
      isResizingRight = true;
      sidebarRightResizer.classList.add('resizing');
      sidebarRight.classList.add('resizing');
      document.body.style.cursor = 'ew-resize';
      document.body.style.userSelect = 'none';
    });

    window.addEventListener('mousemove', (e) => {
      if (!isResizingRight) return;
      const rect = sidebarRight.getBoundingClientRect();
      const newWidth = Math.max(0, e.clientX - rect.left);
      sidebarRight.style.width = `${newWidth}px`;
      if (onResizeCb) onResizeCb();
    });

    window.addEventListener('mouseup', () => {
      if (isResizingRight) {
        isResizingRight = false;
        sidebarRightResizer.classList.remove('resizing');
        sidebarRight.classList.remove('resizing');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      }
    });
  }
}

// Shows `code` read-only in place of the model's editor, under a bar reading `label`.
export function showPeek(label, code) {
  if (peekView) peekView.destroy();
  peekView = new EditorView({
    state: EditorState.create({
      doc: code,
      extensions: [
        basicSetup,
        EditorState.readOnly.of(true),
        EditorView.contentAttributes.of({ 'aria-readonly': 'true' }),
        indentUnit.of(detectIndentUnit(code)),
        EditorState.tabSize.of(4),
        openscad(),
        editorTheme
      ]
    }),
    parent: peekEl
  });
  peekBarText.textContent = label;
  peekBar.hidden = false;
  peekEl.hidden = false;
  editorEl.parentElement.classList.add('peeking');
  setCodePanelOpen(true);
  if (onResizeCb) onResizeCb();
}

export function isPeekOpen() {
  return !!peekView;
}

// Back to the model's code, exactly as it was left.
export function closePeek() {
  if (!peekView) return;
  peekView.destroy();
  peekView = null;
  peekBar.hidden = true;
  peekEl.hidden = true;
  editorEl.parentElement.classList.remove('peeking');
  view.requestMeasure();
  if (onResizeCb) onResizeCb();
  if (onPeekCloseCb) onPeekCloseCb();
}

export function getCode() {
  return view.state.doc.toString();
}

export function isCodePanelOpen() {
  return sidebarRight.classList.contains('open');
}

// Shows or hides the code editor panel.
export function setCodePanelOpen(open) {
  if (open === isCodePanelOpen()) return;
  sidebarRight.classList.toggle('open', open);
  if (!open) sidebarRight.style.width = '';
  if (onResizeCb) setTimeout(onResizeCb, 160);
}

// Loads new content as a fresh document: undo history and error markers start over.
// With `unsaved` the content counts as typed and not saved yet (a restored draft).
export function setCode(newCode, { unsaved = false } = {}) {
  clearTimeout(idleTimer);
  idleTimer = null;
  view.setState(createState(newCode));
  if (!unsaved) {
    markCodeSaved();
    return;
  }
  savedDoc = null;
  editedByHand = true;
  notifyCodeChange();
}

// Calls `listener` whenever the code or its saved state changes.
export function onCodeChange(listener) {
  changeListeners.push(listener);
}

// Declares the current code as the saved version.
export function markCodeSaved() {
  savedDoc = view.state.doc;
  editedByHand = false;
  notifyCodeChange();
}

// True when the code differs from the version last loaded or saved.
export function isCodeModified() {
  // savedDoc is null for a restored draft: no saved version is known for it.
  return !!view && (savedDoc === null || !view.state.doc.eq(savedDoc));
}

// True when that difference includes edits typed into the editor. Values changed
// only through the parameter panel are quick to redo and do not count.
export function hasUnsavedEdits() {
  return editedByHand && isCodeModified();
}

// Marks lines reported by OpenSCAD. Each item is { severity, message } with either
// `line` (1-based, in this code) or `file` and `fileLine` (a problem inside a library
// file): that one is shown on the include / use line that pulls the library in.
export function setEditorDiagnostics(items) {
  const doc = view.state.doc;
  const code = doc.toString();
  const diagnostics = [];
  (items || []).forEach((item) => {
    let lineNumber = item.line;
    let message = item.message || 'OpenSCAD reported a problem on this line';
    if (item.file) {
      lineNumber = includeLineFor(code, item.file);
      message = `${item.file} line ${item.fileLine}: ${message}`;
    }
    if (!Number.isInteger(lineNumber) || lineNumber < 1) return;
    const line = doc.line(Math.min(lineNumber, doc.lines));
    const indent = line.text.length - line.text.trimStart().length;
    diagnostics.push({
      from: line.from + indent,
      to: line.to,
      severity: item.severity === 'warning' ? 'warning' : 'error',
      message
    });
  });
  diagnostics.sort((a, b) => a.from - b.from);
  view.dispatch(setDiagnostics(view.state, diagnostics));
}

export function getCursor() {
  return view.state.selection.main.head;
}

// Applies a change computed by scad-format.js: the whole re-formatting is one step
// to undo, on its own, and the cursor goes where the edit says.
export function applyFormatEdit(edit) {
  view.dispatch({
    changes: { from: edit.from, to: edit.to, insert: edit.insert },
    selection: { anchor: edit.cursor },
    annotations: isolateHistory.of('full'),
    scrollIntoView: true
  });
  // New lines follow the indentation the code has now.
  view.dispatch({
    effects: indentSetting.reconfigure(indentUnit.of(detectIndentUnit(view.state.doc.toString())))
  });
}

export function undoEdit() {
  undo(view);
}

export function redoEdit() {
  redo(view);
}

// Applies a change computed by scad-params.js (a value set through the parameter
// panel), so undo history and cursor survive. It does not count as typed by hand.
export function applyValueEdit(edit) {
  applyingParamEdit = true;
  try {
    view.dispatch({ changes: { from: edit.from, to: edit.to, insert: edit.insert } });
  } finally {
    applyingParamEdit = false;
  }
}
