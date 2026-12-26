import {
  initViewer,
  clearScene,
  displayGeometry,
  updateMeshColor,
  onResize,
  loader,
  objLoader,
  threeMFLoader
} from './viewer.js';

import {
  initEditor,
  getCode,
  setCode,
  setEditorDiagnostics,
  onCodeChange,
  markCodeSaved,
  isCodeModified,
  hasUnsavedEdits,
  isCodePanelOpen,
  setCodePanelOpen,
  showPeek,
  closePeek,
  isPeekOpen,
  getCursor,
  applyFormatEdit,
  undoEdit,
  redoEdit
} from './editor.js';
import { formatEdit } from './scad-format.js';

import { readDraft, writeDraft, clearDraft } from './draft.js';

import {
  initParamsPanel,
  refreshParameters,
  getCurrentParameters,
  setParamsMeshMode
} from './params-panel.js';

import {
  initModels,
  loadServerModels,
  setActiveLibraryFile,
  setActiveServerFile
} from './models.js';

import {
  initEngineLog,
  markEngineLogRunning,
  markEngineLogUnavailable,
  markEngineLogCancelled,
  loadEngineLog,
  isEngineLogOpen,
  setEngineLogOpen
} from './enginelog.js';

import { initMenuBar } from './menus.js';
import { loadSetting, saveSetting } from './storage.js';
import { initHelp, showHelp } from './help.js';

// DOM elements
const container = document.getElementById('viewport-container');
const editor = document.getElementById('editor');
const defaultCode = document.getElementById('default-code');
const controlsContainer = document.getElementById('controls-container');
const modelsList = document.getElementById('models-list');
const previewBtn = document.getElementById('previewBtn');
const renderBtn = document.getElementById('renderBtn');
const refreshModelsBtn = document.getElementById('refreshModelsBtn');
const newFolderBtn = document.getElementById('newFolderBtn');
const modelsFolderUploadInput = document.getElementById('modelsFolderUploadInput');
const modelsCurrentPath = document.getElementById('modelsCurrentPath');
const fileTitle = document.getElementById('file-title');
const sidebarRight = document.getElementById('sidebar-right');
const sidebarRightResizer = document.getElementById('sidebar-right-resizer');
const sidebarLeft = document.getElementById('sidebar-left');
const sidebarParams = document.getElementById('sidebar-params');
const sidebarLeftResizer = document.getElementById('sidebar-left-resizer');
const modelsPanel = document.getElementById('models-panel');
const resizer = document.getElementById('models-resizer');

const modeSolidBtn = document.getElementById('modeSolidBtn');
const modeEdgesBtn = document.getElementById('modeEdgesBtn');
const modeMeshBtn = document.getElementById('modeMeshBtn');
const modeWireframeBtn = document.getElementById('modeWireframeBtn');
const toggleGridBtn = document.getElementById('toggleGridBtn');
const toggleMeasureBtn = document.getElementById('toggleMeasureBtn');
const measureReadout = document.getElementById('measure-readout');
const toggleOrthoBtn = document.getElementById('toggleOrthoBtn');
const toggleUpAxisBtn = document.getElementById('toggleUpAxisBtn');
const scaleBar = document.getElementById('scale-bar');
const scaleLabel = document.getElementById('scale-label');
const fileInput = document.getElementById('fileInput');

// Choices that are remembered in the browser. Storage can be blocked: then they
// simply last until the page is closed.
const STORAGE_KEY_ENGINE = 'scadarina_engine';
const STORAGE_KEY_COPY_STL = 'scadarina_copy_stl';
const STORAGE_KEY_VIEW_PARAMETERS = 'scadarina_view_parameters';
const STORAGE_KEY_VIEW_CODE = 'scadarina_view_code';

let selectedEngine = loadSetting(STORAGE_KEY_ENGINE) === 'nightly' ? 'nightly' : 'stable';
let copyStlToModels = loadSetting(STORAGE_KEY_COPY_STL) === '1';
let menuBar = null;

// State
let loadedFileName = 'model';
let editorFilePath = null; // file in /models that the code in the editor belongs to, if any
let isSaving = false;
let isFullRenderAvailable = false;
// Identifies this tab to the server, so that it can stop this tab's render when a newer
// one replaces it. (Not crypto.randomUUID: that needs HTTPS, and this is served over http.)
const RENDER_CLIENT_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
let activeRender = null; // the render in flight: { body, controller, promise }
let isStlMode = false;
let latestStlBlob = null;
let statusTimeout = null;

// Shows a message in the status box. `text` and `detail` are shown as plain text,
// never as markup: they can carry file names and OpenSCAD output.
// `detail` is an optional second, smaller line.
export function setStatus(text, isError = false, persistent = false, detail = '') {
  const el = document.getElementById('status');
  if (statusTimeout) {
    clearTimeout(statusTimeout);
    statusTimeout = null;
  }
  if (!text) {
    el.style.display = 'none';
    return;
  }
  el.textContent = text;
  if (detail) {
    const detailEl = document.createElement('span');
    detailEl.className = 'status-detail';
    detailEl.textContent = detail;
    el.append(detailEl);
  }
  el.style.color = isError ? '#ff3b30' : '#ffffff';
  el.style.borderTopColor = isError ? '#ff3b30' : '#f09c2a';
  el.style.display = 'block';

  if (!isError && !persistent) {
    statusTimeout = setTimeout(() => {
      el.style.display = 'none';
    }, 3000);
  }
}

export function setStlMode(enabled, fileFormat = '3D') {
  isStlMode = enabled;
  closePeek(); // a file is being opened: show it, not a library file still on screen
  if (enabled) cancelRender(); // a mesh file is shown now: a render still on its way must not replace it
  previewBtn.disabled = enabled;
  renderBtn.disabled = enabled;
  if (menuBar) menuBar.refresh();
  setParamsMeshMode(enabled, fileFormat);
  updateModifiedMarker();
}

// Shows a dot after the file name while the code differs from its saved version.
function updateModifiedMarker() {
  const modified = !isStlMode && isCodeModified();
  fileTitle.classList.toggle('modified', modified);
  if (modified) fileTitle.setAttribute('data-tooltip', 'unsaved changes');
  else fileTitle.removeAttribute('data-tooltip');
}

// Asks before code typed into the editor is replaced by another file.
function confirmDiscardEdits(nextName) {
  if (!hasUnsavedEdits()) return true;
  const current = editorFilePath || 'the editor';
  return confirm(`Your changes to ${current} are not saved.\n\nDiscard them and open ${nextName}?`);
}

const isCodeFileName = (name) => !/\.(stl|obj|3mf)$/i.test(name);

// Marks the lines OpenSCAD complained about, unless the code changed while it was rendering.
function showDiagnostics(renderedCode, diagnostics) {
  if (getCode() !== renderedCode) return;
  setEditorDiagnostics(Array.isArray(diagnostics) ? diagnostics : []);
}

// Stops the render in flight, here and on the server.
function cancelRender(notifyServer = true) {
  if (!activeRender) return;
  activeRender.controller.abort();
  activeRender = null;
  markEngineLogCancelled();
  if (notifyServer) {
    // sendBeacon is still delivered while the page is being closed or reloaded.
    navigator.sendBeacon(`/render/cancel?client=${encodeURIComponent(RENDER_CLIENT_ID)}`);
  }
}

// Renders the code in the editor. Only the latest request counts: a render still in
// flight is cancelled, unless it is for exactly the same input, in which case this
// call waits for that one instead of starting over.
export function triggerRun(isPreview = false) {
  if (isStlMode) return Promise.resolve(false);
  const code = getCode();
  const body = JSON.stringify({
    code: code,
    params: getCurrentParameters(),
    preview: isPreview,
    engine: selectedEngine || 'stable',
    client: RENDER_CLIENT_ID
  });

  if (activeRender) {
    if (activeRender.body === body) return activeRender.promise;
    // The server stops the old OpenSCAD process when the new request arrives.
    cancelRender(false);
  }

  const run = { body, controller: new AbortController(), promise: null };
  activeRender = run;
  run.promise = runRender(run, code, isPreview);
  if (menuBar) menuBar.refresh();
  return run.promise;
}

async function runRender(run, code, isPreview) {
  const isCurrent = () => activeRender === run;
  setStatus(isPreview ? 'generating preview...' : 'rendering full model...', false, true);
  markEngineLogRunning(isPreview);
  let logRequested = false;

  try {
    const res = await fetch('/render', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: run.body,
      signal: run.controller.signal
    });

    if (!isCurrent()) return false;

    // The engine output is fetched on the side; the render result does not wait for it.
    logRequested = true;
    loadEngineLog(res.headers.get('X-Scad-Log-Id'));

    if (!res.ok) {
      const errData = await res.json().catch(() => ({ error: 'Unknown server error' }));
      if (!isCurrent()) return false;
      showDiagnostics(code, errData.diagnostics);
      throw new Error(errData.error || 'Server error');
    }

    let warnings = [];
    try {
      warnings = JSON.parse(res.headers.get('X-Scad-Diagnostics') || '[]');
    } catch (e) {
      warnings = [];
    }

    const stlBlob = await res.blob();
    const buffer = await stlBlob.arrayBuffer();
    if (!isCurrent()) return false;

    showDiagnostics(code, warnings);
    latestStlBlob = stlBlob;
    const geometry = loader.parse(buffer);
    displayGeometry(geometry, isPreview);

    isFullRenderAvailable = !isPreview;
    if (isPreview) {
      setStatus('PREVIEW ONLY', false, true, 'click `full render` for final quality');
    } else {
      setStatus('render completed.', false, false);
    }
    return true;
  } catch (err) {
    // A cancelled render stays silent: whatever replaced it owns the status line.
    if (!isCurrent()) return false;
    if (!logRequested) markEngineLogUnavailable();
    setStatus('Error: ' + err.message, true, true);
    return false;
  } finally {
    if (isCurrent()) activeRender = null;
    if (menuBar) menuBar.refresh();
  }
}

// Renders after reading the parameters again; what the buttons, menu entries and shortcuts do.
function startRender(isPreview) {
  if (isStlMode) return;
  refreshParameters();
  isFullRenderAvailable = false;
  triggerRun(isPreview);
}

function stopRender() {
  if (!activeRender) return;
  cancelRender();
  setStatus('render stopped.');
  if (menuBar) menuBar.refresh();
}

async function promptSaveFile() {
  if (!latestStlBlob) return;
  const defaultName = `${loadedFileName}.stl`;
  let fileName = prompt('Filename for STL download:', defaultName);
  if (!fileName) return;
  if (!fileName.toLowerCase().endsWith('.stl')) fileName += '.stl';

  // Download file to client
  const url = URL.createObjectURL(latestStlBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
  setStatus('STL successfully exported.');

  // If checked, save copy to /models/export
  if (copyStlToModels) {
    try {
      const formData = new FormData();
      formData.append('file', latestStlBlob, fileName);
      formData.append('filename', fileName);
      const res = await fetch('/api/models/export', {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (res.ok) {
        setStatus(`STL exported & copy saved to /models/_export/${data.filename}`);
      } else {
        setStatus(`Export copy error: ${data.error}`, true);
      }
    } catch (err) {
      setStatus(`Failed to save export copy: ${err.message}`, true);
    }
  }
}

async function openServerModel(relPath, displayFilename) {
  if (isCodeFileName(displayFilename) && !confirmDiscardEdits(displayFilename)) return;
  clearScene();
  setStatus(`opening ${displayFilename}...`, false, true);
  try {
    const res = await fetch(`/api/models/file?path=${encodeURIComponent(relPath)}`);
    if (!res.ok) throw new Error('Error retrieving file');

    loadedFileName = displayFilename.replace(/\.[^/.]+$/, '');
    setActiveServerFile(relPath);
    fileTitle.textContent = displayFilename;

    document.querySelectorAll('.file-entry').forEach((el) => {
      const nameSpan = el.querySelector('.file-name-label');
      el.classList.toggle('active', nameSpan && nameSpan.textContent === displayFilename);
    });

    const lowerName = displayFilename.toLowerCase();
    if (lowerName.endsWith('.stl')) {
      setStlMode(true, 'STL');
      latestStlBlob = await res.blob();
      const buffer = await latestStlBlob.arrayBuffer();
      const geometry = loader.parse(buffer);
      displayGeometry(geometry, false, true);
      isFullRenderAvailable = true;
      setStatus(`${displayFilename} loaded.`, false, false);
      return;
    } else if (lowerName.endsWith('.obj')) {
      setStlMode(true, 'OBJ');
      latestStlBlob = null;
      const text = await res.text();
      const group = objLoader.parse(text);
      displayGeometry(group, false, true);
      isFullRenderAvailable = false;
      setStatus(`${displayFilename} loaded.`, false, false);
      return;
    } else if (lowerName.endsWith('.3mf')) {
      setStlMode(true, '3MF');
      latestStlBlob = null;
      const buffer = await res.arrayBuffer();
      const group = threeMFLoader.parse(buffer);
      displayGeometry(group, false, true);
      isFullRenderAvailable = false;
      setStatus(`${displayFilename} loaded.`, false, false);
      return;
    }

    setStlMode(false);
    const data = await res.json();
    setCode(data.content);
    editorFilePath = relPath;

    isFullRenderAvailable = false;
    refreshParameters();
    await triggerRun(true);
  } catch (err) {
    setStatus('Error: ' + err.message, true);
  }
}

// Shows a library file read-only in the code panel. The model stays loaded:
// its code, unsaved edits, parameters and the viewport are not touched.
async function openLibraryFile(relPath, displayFilename) {
  try {
    const res = await fetch(`/api/libraries/file?path=${encodeURIComponent(relPath)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'the file could not be read');
    showPeek(`Library file, read-only: ${relPath}`, data.content);
    setActiveLibraryFile(relPath);
  } catch (err) {
    setStatus(`Could not open ${displayFilename}: ${err.message}`, true);
  }
}

// Format code: the server returns the code with tidy spacing and indentation (it
// refuses code it cannot read); the editor takes it over as one step to undo.
let isFormatting = false;
async function formatCode() {
  if (isFormatting || isStlMode) return;
  if (isPeekOpen()) {
    setStatus('not formatted: close the library file first, formatting works on your model.', true);
    return;
  }
  const code = getCode();
  isFormatting = true;
  setStatus('formatting...', false, true);
  try {
    const res = await fetch('/api/format', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `the server answered ${res.status}`);
    if (getCode() !== code) throw new Error('the code was changed in the meantime');
    const edit = formatEdit(code, data.code, getCursor());
    if (!edit) {
      setStatus('code is already formatted.');
      return;
    }
    applyFormatEdit(edit);
    refreshParameters();
    setStatus('code formatted.');
  } catch (err) {
    setStatus(`not formatted: ${err.message}`, true);
  } finally {
    isFormatting = false;
  }
}

// Downloads the model as STL; a preview is rendered in full quality first.
async function exportStl() {
  if (isStlMode) {
    await promptSaveFile();
    return;
  }
  if (!isFullRenderAvailable) {
    setStatus('No final render available. Rendering model first...', false, true);
    const success = await triggerRun(false);
    if (!success) return;
  }
  await promptSaveFile();
}

previewBtn.addEventListener('click', () => startRender(true));
renderBtn.addEventListener('click', () => startRender(false));

async function postModel(path, code, options) {
  const res = await fetch('/api/models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: path, code, overwrite: options.overwrite, must_exist: options.mustExist })
  });
  const data = await res.json().catch(() => ({ error: `Server error (${res.status})` }));
  return { ok: res.ok, status: res.status, data };
}

// Saves the code to /models. Plain save writes back to the file the code belongs to;
// "save as", or a save without such a file, asks for a name first.
async function saveToServer(saveAs = false) {
  if (isStlMode || isSaving) return;
  isSaving = true;
  try {
    const code = getCode();
    let target = saveAs ? null : editorFilePath;
    let result = null;

    if (target) {
      setStatus('Saving file to server...');
      result = await postModel(target, code, { overwrite: true, mustExist: true });
    }
    if (!target || result.status === 404) {
      const suggested = editorFilePath || `${loadedFileName}.scad`;
      const question = target
        ? `${target} no longer exists in /models. Save as:`
        : 'Save into /models as (a folder is allowed, e.g. parts/box.scad):';
      target = (prompt(question, suggested) || '').trim();
      if (!target) {
        setStatus('');
        return;
      }
      setStatus('Saving file to server...');
      result = await postModel(target, code, { overwrite: false, mustExist: false });
      if (result.status === 409) {
        const existing = result.data.path || target;
        if (existing !== editorFilePath && !confirm(`${existing} already exists in /models.\n\nOverwrite it?`)) {
          setStatus('');
          return;
        }
        result = await postModel(target, code, { overwrite: true, mustExist: false });
      }
    }
    if (!result.ok) throw new Error(result.data.error || 'Server error');

    const data = result.data;
    editorFilePath = data.path || data.filename;
    loadedFileName = data.filename.replace(/\.[^/.]+$/, '');
    setActiveServerFile(editorFilePath);
    fileTitle.textContent = data.filename;
    // Edits made while the request was on its way stay marked as unsaved.
    if (getCode() === code) markCodeSaved();
    setStatus(`Saved ${editorFilePath}`);
    loadServerModels();
  } catch (err) {
    setStatus('Save error: ' + err.message, true);
  } finally {
    isSaving = false;
  }
}

// Loads the template shipped with the app as a new, unnamed model: Save asks for a name.
async function newFromTemplate() {
  if (!confirmDiscardEdits('the template')) return;
  try {
    const res = await fetch('/static/template.scad', { cache: 'no-cache' });
    if (!res.ok) throw new Error('the template could not be loaded');
    const code = await res.text();
    clearScene();
    setActiveServerFile(null);
    document.querySelectorAll('.file-entry').forEach((el) => el.classList.remove('active'));
    loadedFileName = 'model';
    fileTitle.textContent = 'template';
    setStlMode(false);
    setCode(code);
    editorFilePath = null;
    isFullRenderAvailable = false;
    refreshParameters();
    triggerRun(true);
  } catch (err) {
    setStatus('Error: ' + err.message, true);
  }
}

fileInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  if (isCodeFileName(file.name) && !confirmDiscardEdits(file.name)) {
    fileInput.value = '';
    return;
  }
  clearScene();
  setStatus(`opening ${file.name}...`, false, true);
  setActiveServerFile(null);
  loadedFileName = file.name.replace(/\.[^/.]+$/, '');
  fileTitle.textContent = file.name;
  document.querySelectorAll('.file-entry').forEach((el) => el.classList.remove('active'));

  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.stl')) {
    setStlMode(true, 'STL');
    const reader = new FileReader();
    reader.onload = (evt) => {
      latestStlBlob = new Blob([evt.target.result], { type: 'application/sla' });
      const geometry = loader.parse(evt.target.result);
      displayGeometry(geometry, false, true);
      isFullRenderAvailable = true;
      setStatus(`${file.name} loaded.`, false, false);
    };
    reader.readAsArrayBuffer(file);
    return;
  } else if (lowerName.endsWith('.obj')) {
    setStlMode(true, 'OBJ');
    latestStlBlob = null;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const group = objLoader.parse(evt.target.result);
      displayGeometry(group, false, true);
      isFullRenderAvailable = false;
      setStatus(`${file.name} loaded.`, false, false);
    };
    reader.readAsText(file);
    return;
  } else if (lowerName.endsWith('.3mf')) {
    setStlMode(true, '3MF');
    latestStlBlob = null;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const group = threeMFLoader.parse(evt.target.result);
      displayGeometry(group, false, true);
      isFullRenderAvailable = false;
      setStatus(`${file.name} loaded.`, false, false);
    };
    reader.readAsArrayBuffer(file);
    return;
  }

  setStlMode(false);
  const reader = new FileReader();
  reader.onload = (evt) => {
    setCode(evt.target.result);
    editorFilePath = null;
    isFullRenderAvailable = false;
    refreshParameters();
    triggerRun(true);
  };
  reader.readAsText(file);
});

// Keyboard shortcuts, active wherever the focus is:
// Ctrl/Cmd+S save, Ctrl/Cmd+Shift+S save as, Ctrl/Cmd+Enter preview,
// Ctrl/Cmd+Shift+Enter full render, Shift+Alt+F format code.
window.addEventListener('keydown', (e) => {
  // Shift+Alt+F formats the code. The key is read by position: Alt changes the letter on a Mac.
  if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyF') {
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) formatCode();
    return;
  }
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const key = (e.key || '').toLowerCase();
  const isSave = key === 's';
  if (!isSave && key !== 'enter') return;

  // Capture phase: keep the browser's save dialog and the editor's own Ctrl+Enter out of it.
  e.preventDefault();
  e.stopPropagation();
  if (e.repeat || isStlMode) return;

  if (isSave) {
    saveToServer(e.shiftKey);
    return;
  }
  startRender(!e.shiftKey);
}, true);

// Unsaved changes: mark them next to the file name, and ask before the page is left
// with code typed into the editor that was never saved.
onCodeChange(updateModifiedMarker);

// Draft: while typed code is unsaved, a copy is kept in the browser. A draft found
// when the page loads is offered, never restored silently; until the user has
// answered, that stored draft is not replaced by new edits.
const DRAFT_DELAY_MS = 1000;
const draftBar = document.getElementById('draft-bar');
const draftBarText = document.getElementById('draft-bar-text');
let offeredDraft = readDraft(); // read before anything below can clear it
let draftTimer = null;
// Whether the stored draft is this tab's. Another tab's draft is never removed from here.
let ownsDraft = false;

function updateDraft() {
  if (offeredDraft) return;
  clearTimeout(draftTimer);
  draftTimer = null;
  if (!hasUnsavedEdits()) {
    if (ownsDraft) clearDraft();
    ownsDraft = false;
    return;
  }
  draftTimer = setTimeout(() => {
    draftTimer = null;
    if (offeredDraft || !hasUnsavedEdits()) return;
    if (writeDraft({ code: getCode(), path: editorFilePath, name: fileTitle.textContent })) ownsDraft = true;
  }, DRAFT_DELAY_MS);
}
onCodeChange(updateDraft);

function showDraftOffer() {
  if (!offeredDraft) return;
  const when = new Date(offeredDraft.savedAt).toLocaleString();
  draftBarText.textContent = `Unsaved draft of ${offeredDraft.name} from ${when}. `
    + 'New edits are not kept as a draft until you choose.';
  draftBar.hidden = false;
  setCodePanelOpen(true);
}

function closeDraftOffer() {
  offeredDraft = null;
  draftBar.hidden = true;
  onResize();
}

document.getElementById('draftRestoreBtn').addEventListener('click', () => {
  const draft = offeredDraft;
  if (!draft || !confirmDiscardEdits(`the draft of ${draft.name}`)) return;
  closeDraftOffer();
  ownsDraft = true; // the stored draft is now what this tab shows
  setStlMode(false);
  setCode(draft.code, { unsaved: true });
  // The draft belongs to the file it was typed in: Save writes there again.
  editorFilePath = draft.path;
  setActiveServerFile(draft.path);
  loadedFileName = draft.path ? draft.name.replace(/\.[^/.]+$/, '') : 'model';
  fileTitle.textContent = draft.name;
  updateModifiedMarker();
  isFullRenderAvailable = false;
  refreshParameters();
  triggerRun(true);
});

document.getElementById('draftDiscardBtn').addEventListener('click', () => {
  closeDraftOffer();
  clearDraft();
  updateDraft(); // edits typed while the offer was open are kept from now on
});
window.addEventListener('beforeunload', (e) => {
  if (!hasUnsavedEdits()) return;
  e.preventDefault();
  e.returnValue = '';
});

// App Initialization
initViewer({
  container,
  modeSolidBtn,
  modeEdgesBtn,
  modeMeshBtn,
  modeWireframeBtn,
  toggleGridBtn,
  toggleMeasureBtn,
  measureReadout,
  toggleOrthoBtn,
  toggleUpAxisBtn,
  scaleBar,
  scaleLabel
});

initEditor(
  {
    editor,
    initialCode: defaultCode ? defaultCode.value : '',
    sidebarRight,
    sidebarRightResizer,
    peekView: document.getElementById('peek-view'),
    peekBar: document.getElementById('peek-bar'),
    peekBarText: document.getElementById('peek-bar-text'),
    peekCloseBtn: document.getElementById('peekCloseBtn')
  },
  {
    onResize: onResize,
    onPeekClose: () => setActiveLibraryFile(null),
    onCodeBlur: () => {
      if (isStlMode) return;
      isFullRenderAvailable = false;
      refreshParameters();
    },
    // The panel follows the code while it is typed. No render starts from this.
    onCodeIdle: refreshParameters
  }
);

initParamsPanel(
  { container: controlsContainer },
  {
    onParamChange: () => {
      isFullRenderAvailable = false;
      triggerRun(true);
    },
    onColorChange: (hex) => {
      updateMeshColor(hex);
    }
  }
);

initEngineLog(
  {
    panel: document.getElementById('engine-log'),
    header: document.getElementById('engine-log-header'),
    summary: document.getElementById('engine-log-summary'),
    output: document.getElementById('engine-log-output'),
    resizer: document.getElementById('engine-log-resizer')
  },
  { onResize }
);

// Parameters and models panel (View menu)
function isParametersPanelOpen() {
  return !sidebarLeft.classList.contains('collapsed');
}

function setParametersPanelOpen(open) {
  sidebarLeft.classList.toggle('collapsed', !open);
  if (!open) sidebarLeft.style.removeProperty('width');
  saveSetting(STORAGE_KEY_VIEW_PARAMETERS, open ? '1' : '0');
  onResize();
  setTimeout(onResize, 160);
}

function setCodeEditorOpen(open) {
  setCodePanelOpen(open);
  saveSetting(STORAGE_KEY_VIEW_CODE, open ? '1' : '0');
}

// Resize parameters sidebar (sidebar-params)
let isResizingLeft = false;
sidebarLeftResizer.addEventListener('mousedown', (e) => {
  e.preventDefault();
  isResizingLeft = true;
  sidebarLeftResizer.classList.add('resizing');
  sidebarLeft.classList.add('resizing');
  document.body.style.cursor = 'ew-resize';
  document.body.style.userSelect = 'none';
});

window.addEventListener('mousemove', (e) => {
  if (!isResizingLeft) return;
  const newWidth = Math.max(200, e.clientX);
  sidebarLeft.style.width = `${newWidth}px`;
  onResize();
});

window.addEventListener('mouseup', () => {
  if (isResizingLeft) {
    isResizingLeft = false;
    sidebarLeftResizer.classList.remove('resizing');
    sidebarLeft.classList.remove('resizing');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  }
});

initModels(
  {
    modelsPanel,
    modelsList,
    modelsCurrentPath,
    refreshModelsBtn,
    newFolderBtn,
    modelsFolderUploadInput,
    resizer,
    sidebarLeft,
    browserModelsBtn: document.getElementById('browserModelsBtn'),
    browserLibrariesBtn: document.getElementById('browserLibrariesBtn')
  },
  {
    setStatus,
    onOpenModel: openServerModel,
    onOpenLibraryFile: openLibraryFile
  }
);

// Menu bar
const codeOnly = () => !isStlMode; // these entries need code in the editor, not a mesh file
const modelCodeShown = () => !isStlMode && !isPeekOpen(); // ... and not a library file shown over it

function chooseEngine(engine) {
  selectedEngine = engine;
  saveSetting(STORAGE_KEY_ENGINE, engine);
}

menuBar = initMenuBar(document.getElementById('menu-bar'), [
  {
    id: 'file',
    label: 'File',
    items: [
      { type: 'item', id: 'file-new-template', label: 'New from template', action: newFromTemplate },
      { type: 'item', id: 'file-open', label: 'Open local file...', action: () => fileInput.click() },
      { type: 'item', id: 'file-save', label: 'Save', shortcut: 'Ctrl+S', enabled: codeOnly, action: () => saveToServer(false) },
      { type: 'item', id: 'file-save-as', label: 'Save as...', shortcut: 'Ctrl+Shift+S', enabled: codeOnly, action: () => saveToServer(true) },
      { type: 'separator' },
      { type: 'item', id: 'file-export-stl', label: 'Export STL...', action: exportStl },
      {
        type: 'check',
        id: 'file-copy-stl',
        label: 'Copy STL to /models',
        checked: () => copyStlToModels,
        action: () => {
          copyStlToModels = !copyStlToModels;
          saveSetting(STORAGE_KEY_COPY_STL, copyStlToModels ? '1' : '0');
        }
      }
    ]
  },
  {
    id: 'edit',
    label: 'Edit',
    items: [
      { type: 'item', id: 'edit-undo', label: 'Undo', shortcut: 'Ctrl+Z', enabled: modelCodeShown, action: undoEdit },
      { type: 'item', id: 'edit-redo', label: 'Redo', shortcut: 'Ctrl+Y', enabled: modelCodeShown, action: redoEdit },
      { type: 'separator' },
      { type: 'item', id: 'edit-format', label: 'Format code', shortcut: 'Shift+Alt+F', enabled: modelCodeShown, action: formatCode }
    ]
  },
  {
    id: 'render',
    label: 'Render',
    items: [
      { type: 'item', id: 'render-preview', label: 'Preview', shortcut: 'Ctrl+Enter', enabled: codeOnly, action: () => startRender(true) },
      { type: 'item', id: 'render-full', label: 'Full render', shortcut: 'Ctrl+Shift+Enter', enabled: codeOnly, action: () => startRender(false) },
      { type: 'item', id: 'render-stop', label: 'Stop render', enabled: () => !!activeRender, action: stopRender },
      { type: 'separator' },
      { type: 'radio', id: 'render-engine-stable', label: 'Engine: stable', checked: () => selectedEngine === 'stable', action: () => chooseEngine('stable') },
      { type: 'radio', id: 'render-engine-nightly', label: 'Engine: nightly', checked: () => selectedEngine === 'nightly', action: () => chooseEngine('nightly') }
    ]
  },
  {
    id: 'view',
    label: 'View',
    items: [
      { type: 'check', id: 'view-parameters', label: 'Parameters', checked: isParametersPanelOpen, action: () => setParametersPanelOpen(!isParametersPanelOpen()) },
      { type: 'check', id: 'view-code', label: 'Code editor', checked: isCodePanelOpen, action: () => setCodeEditorOpen(!isCodePanelOpen()) },
      { type: 'check', id: 'view-engine-log', label: 'Engine log', checked: isEngineLogOpen, action: () => setEngineLogOpen(!isEngineLogOpen()) }
    ]
  },
  {
    id: 'help',
    label: 'Help',
    items: [
      { type: 'item', id: 'help-shortcuts', label: 'Shortcuts', action: () => showHelp('shortcuts') },
      { type: 'item', id: 'help-parameters', label: 'Parameter syntax', action: () => showHelp('parameters') },
      { type: 'item', id: 'help-about', label: 'About', action: () => showHelp('about') }
    ]
  }
]);
initHelp();

// Panels start the way they were left.
if (loadSetting(STORAGE_KEY_VIEW_PARAMETERS) === '0') setParametersPanelOpen(false);
if (loadSetting(STORAGE_KEY_VIEW_CODE) === '1') setCodePanelOpen(true);

// Custom Tooltips System matching SCADarina design
function initTooltips() {
  const tooltip = document.createElement('div');
  tooltip.id = 'custom-tooltip';
  document.body.appendChild(tooltip);

  let currentTarget = null;
  let showTimeout = null;

  document.addEventListener('mouseover', (e) => {
    const el = e.target.closest('[title], [data-tooltip]');
    if (!el) return;
    // The code editor replaces its own elements (fold markers etc.) while they are
    // hovered, which would leave this tooltip stuck. It keeps native tooltips instead.
    if (el.closest('.cm-editor')) return;

    if (el.hasAttribute('title')) {
      const text = el.getAttribute('title');
      if (text) {
        el.setAttribute('data-tooltip', text);
        el.removeAttribute('title');
      }
    }

    const text = el.getAttribute('data-tooltip');
    if (!text) return;

    currentTarget = el;
    tooltip.textContent = text;

    clearTimeout(showTimeout);
    showTimeout = setTimeout(() => {
      if (currentTarget !== el) return;
      tooltip.style.display = 'block';

      const rect = el.getBoundingClientRect();
      const tipRect = tooltip.getBoundingClientRect();

      let left = rect.left + (rect.width - tipRect.width) / 2;
      let top = rect.bottom + 6;

      if (left < 6) left = 6;
      if (left + tipRect.width > window.innerWidth - 6) {
        left = window.innerWidth - tipRect.width - 6;
      }
      if (top + tipRect.height > window.innerHeight - 6) {
        top = rect.top - tipRect.height - 6;
      }

      tooltip.style.left = `${Math.round(left)}px`;
      tooltip.style.top = `${Math.round(top)}px`;
      tooltip.classList.add('visible');
    }, 600);
  });

  document.addEventListener('mouseout', (e) => {
    if (!currentTarget) return;
    if (e.target.closest('[data-tooltip]') === currentTarget) {
      clearTimeout(showTimeout);
      currentTarget = null;
      tooltip.classList.remove('visible');
      tooltip.style.display = 'none';
    }
  });

  window.addEventListener('scroll', () => {
    if (currentTarget) {
      tooltip.classList.remove('visible');
      tooltip.style.display = 'none';
      currentTarget = null;
    }
  }, true);
}

// A render still running when the page is closed or reloaded is of no use to anyone.
window.addEventListener('pagehide', () => cancelRender());

// Initial bootstrap
showDraftOffer();
loadServerModels();
refreshParameters();
triggerRun(true);
initTooltips();
