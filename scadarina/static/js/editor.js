import {
  EditorView,
  EditorState,
  basicSetup,
  keymap,
  indentWithTab,
  indentUnit,
  setDiagnostics,
  lintGutter
} from 'codemirror';
import { openscad } from './scad-language.js';

let view = null;
let controlsContainer = null;
let toggleCodeBtn = null;
let sidebarRight = null;
let sidebarRightResizer = null;

let currentParameters = {};
let onParamChange = null;
let onColorChange = null;
let onResizeCb = null;
let onCodeBlurCb = null;
let isStlMode = false;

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

function createState(doc) {
  return EditorState.create({
    doc,
    extensions: [
      basicSetup,
      keymap.of([indentWithTab]),
      indentUnit.of(detectIndentUnit(doc)),
      EditorState.tabSize.of(4),
      openscad(),
      lintGutter(),
      editorTheme,
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          if (!applyingParamEdit) editedByHand = true;
          notifyCodeChange();
        }
        if (update.focusChanged && !update.view.hasFocus) handleEditorBlur();
      })
    ]
  });
}

function notifyCodeChange() {
  changeListeners.forEach((listener) => listener());
}

function handleEditorBlur() {
  if (isStlMode) return;
  if (onCodeBlurCb) onCodeBlurCb();
  parseParameters();
}

export function initEditor(elements, callbacks) {
  controlsContainer = elements.controlsContainer;
  toggleCodeBtn = elements.toggleCodeBtn;
  sidebarRight = elements.sidebarRight;
  sidebarRightResizer = elements.sidebarRightResizer;

  onParamChange = callbacks.onParamChange;
  onColorChange = callbacks.onColorChange;
  onResizeCb = callbacks.onResize;
  onCodeBlurCb = callbacks.onCodeBlur;

  view = new EditorView({
    state: createState(elements.initialCode || ''),
    parent: elements.editor
  });
  savedDoc = view.state.doc;

  toggleCodeBtn.addEventListener('click', () => {
    sidebarRight.classList.toggle('open');
    const isOpen = sidebarRight.classList.contains('open');
    if (!isOpen) {
      sidebarRight.style.width = '';
    }
    toggleCodeBtn.textContent = isOpen ? 'hide code' : 'show code';
    if (onResizeCb) {
      setTimeout(onResizeCb, 160);
    }
  });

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

export function setStlMode(enabled, fileFormat = '3D') {
  isStlMode = enabled;
  if (enabled) {
    controlsContainer.innerHTML = `<span style="color:#888888; font-size:11px; padding: 4px;">${fileFormat.toUpperCase()} file loaded (no SCAD parameters).</span>`;
  }
}

export function getCode() {
  return view.state.doc.toString();
}

// Loads new content as a fresh document: undo history and error markers start over.
export function setCode(newCode) {
  view.setState(createState(newCode));
  markCodeSaved();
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
  return !!view && !view.state.doc.eq(savedDoc);
}

// True when that difference includes edits typed into the editor. Values changed
// only through the parameter panel are quick to redo and do not count.
export function hasUnsavedEdits() {
  return editedByHand && isCodeModified();
}

// Marks lines reported by OpenSCAD. items: [{ line, severity, message }], line is 1-based.
export function setEditorDiagnostics(items) {
  const doc = view.state.doc;
  const diagnostics = (items || [])
    .filter((item) => Number.isInteger(item.line) && item.line >= 1)
    .map((item) => {
      const line = doc.line(Math.min(item.line, doc.lines));
      const indent = line.text.length - line.text.trimStart().length;
      return {
        from: line.from + indent,
        to: line.to,
        severity: item.severity === 'warning' ? 'warning' : 'error',
        message: item.message || 'OpenSCAD reported a problem on this line'
      };
    })
    .sort((a, b) => a.from - b.from);
  view.dispatch(setDiagnostics(view.state, diagnostics));
}

export function getCurrentParameters() {
  return currentParameters;
}

export function setCurrentParameters(params) {
  currentParameters = params;
}

export function createStepper(inputEl) {
  const wrapper = document.createElement('div');
  wrapper.className = 'number-stepper';
  wrapper.appendChild(inputEl);

  const btns = document.createElement('div');
  btns.className = 'stepper-btns';

  const upBtn = document.createElement('button');
  upBtn.type = 'button';
  upBtn.className = 'stepper-btn stepper-up';
  upBtn.tabIndex = -1;
  upBtn.addEventListener('click', (e) => {
    e.preventDefault();
    inputEl.stepUp();
    inputEl.dispatchEvent(new Event('input'));
    inputEl.dispatchEvent(new Event('change'));
  });

  const downBtn = document.createElement('button');
  downBtn.type = 'button';
  downBtn.className = 'stepper-btn stepper-down';
  downBtn.tabIndex = -1;
  downBtn.addEventListener('click', (e) => {
    e.preventDefault();
    inputEl.stepDown();
    inputEl.dispatchEvent(new Event('input'));
    inputEl.dispatchEvent(new Event('change'));
  });

  btns.appendChild(upBtn);
  btns.appendChild(downBtn);
  wrapper.appendChild(btns);
  return wrapper;
}

// Replaces only the value of `varName = value;` so undo history and cursor survive.
export function updateCodeText(varName, newValStr) {
  const pattern = new RegExp(`^([ \\t]*${varName}[ \\t]*=[ \\t]*)([^;\\r\\n]+)([ \\t]*;.*)$`, 'm');
  const match = pattern.exec(getCode());
  if (!match) return;
  const insert = String(newValStr);
  if (match[2] === insert) return;
  const from = match.index + match[1].length;
  applyingParamEdit = true;
  try {
    view.dispatch({ changes: { from, to: from + match[2].length, insert } });
  } finally {
    applyingParamEdit = false;
  }
}

export function parseParameters() {
  if (isStlMode) return;
  const lines = getCode().split('\n');
  controlsContainer.innerHTML = '';
  currentParameters = {};
  let detected = 0;
  let isHiddenSection = false;

  let inBlockComment = false;
  let currentGroupContent = controlsContainer;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.trim();
    if (!line) continue;

    // OpenSCAD Customizer: /* [Hidden] */ or /*Hidden*/ marks everything after as hidden
    if (/\/\*\s*\[?hidden\]?\s*\*\//i.test(line)) {
      isHiddenSection = true;
      continue;
    }

    // Handle multiline comments
    if (inBlockComment) {
      if (line.includes('*/')) {
        inBlockComment = false;
      }
      continue;
    }
    if (line.startsWith('/*')) {
      if (!line.includes('*/')) {
        inBlockComment = true;
      }
      // Section header /* [Tab Name] */ - check if it's not hidden
      const tabMatch = line.match(/\/\*\s*\[([^\]]+)\]\s*\*\//);
      if (tabMatch) {
        const tabTitle = tabMatch[1].trim();
        if (/hidden/i.test(tabTitle)) {
          isHiddenSection = true;
        } else {
          isHiddenSection = false;
          const groupDetails = document.createElement('details');
          groupDetails.className = 'param-group';

          const groupSummary = document.createElement('summary');
          groupSummary.className = 'param-group-summary';
          groupSummary.textContent = tabTitle;

          const groupContent = document.createElement('div');
          groupContent.className = 'param-group-content';

          groupDetails.appendChild(groupSummary);
          groupDetails.appendChild(groupContent);
          controlsContainer.appendChild(groupDetails);

          currentGroupContent = groupContent;
        }
      }
      continue;
    }

    if (line.startsWith('//')) continue;
    if (isHiddenSection) continue;

    const match = line.match(/^([a-zA-Z0-9_]+)\s*=\s*([^;]+)\s*;\s*(?:\/\/)?\s*(.*)?$/);
    if (!match) continue;

    const varName = match[1];
    let rawVal = match[2].trim();
    let comment = (match[3] || '').trim();

    let prevComment = '';
    if (i > 0 && lines[i - 1].trim().startsWith('//')) {
      prevComment = lines[i - 1].trim().replace(/^\/\/\s*/, '');
    }

    let type = 'unknown';
    let initialVal = null;
    let options = null;
    let range = null;

    const isExplicitText = /^\[(text|string)\]$/i.test(comment);
    const rangeMatch = comment.match(/^\[([0-9.-]+):([0-9.-]+)(?::([0-9.-]+))?\]/);
    const dropdownMatch = comment.match(/^\[([^\]]+)\]/);
    const isColorComment = /\bcolor\b/i.test(comment) || /^\[color\]$/i.test(comment);
    const isHexColor = /^["']#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})["']$/.test(rawVal);

    if (isExplicitText) {
      type = 'string';
      const clean = rawVal.replace(/^["']|["']$/g, '');
      const isNum = !isNaN(parseFloat(clean)) && isFinite(clean);
      initialVal = isNum ? parseFloat(clean) : clean;
      comment = comment.replace(/^\[(text|string)\]/i, '').trim();
    } else if (rangeMatch) {
      type = 'slider';
      if (rangeMatch[3]) {
        range = { min: parseFloat(rangeMatch[1]), step: parseFloat(rangeMatch[2]), max: parseFloat(rangeMatch[3]) };
      } else {
        range = { min: parseFloat(rangeMatch[1]), step: 1, max: parseFloat(rangeMatch[2]) };
      }
      initialVal = parseFloat(rawVal);
      comment = comment.replace(rangeMatch[0], '').trim();
    } else if (dropdownMatch && (dropdownMatch[1].includes(',') || dropdownMatch[1].includes(':'))) {
      type = 'dropdown';
      options = dropdownMatch[1].split(',').map(item => {
        const rawItem = item.trim();
        const colonIdx = rawItem.indexOf(':');
        if (colonIdx !== -1) {
          const val = rawItem.substring(0, colonIdx).trim().replace(/^["']|["']$/g, '');
          const lbl = rawItem.substring(colonIdx + 1).trim().replace(/^["']|["']$/g, '');
          return { value: val, label: lbl };
        }
        const clean = rawItem.replace(/^["']|["']$/g, '');
        return { value: clean, label: clean };
      });
      initialVal = rawVal.replace(/^["']|["']$/g, '');
      comment = comment.replace(dropdownMatch[0], '').trim();
    } else if (isColorComment || isHexColor) {
      type = 'color';
      let hex = rawVal.replace(/^["']|["']$/g, '').trim();
      if (!hex.startsWith('#')) hex = '#' + hex;
      if (hex.length === 4) {
        hex = '#' + hex[1] + hex[1] + hex[2] + hex[2] + hex[3] + hex[3];
      }
      initialVal = hex;
      if (onColorChange) onColorChange(hex);
    } else if (/^(true|false)$/i.test(rawVal)) {
      type = 'bool';
      initialVal = rawVal.toLowerCase() === 'true';
    } else if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      type = 'vector';
      try {
        initialVal = JSON.parse(rawVal);
      } catch (e) {
        initialVal = rawVal;
      }
    } else if (!isNaN(parseFloat(rawVal)) && isFinite(rawVal)) {
      type = 'number';
      initialVal = parseFloat(rawVal);
    } else if (/^["'].*["']$/.test(rawVal)) {
      type = 'string';
      initialVal = rawVal.replace(/^["']|["']$/g, '');
    }

    if (type === 'unknown') continue;

    detected++;
    currentParameters[varName] = initialVal;

    const displayTitle = prevComment || comment || varName;

    const item = document.createElement('div');
    item.className = 'param-item';

    const desc = document.createElement('div');
    desc.className = 'param-desc';
    desc.textContent = displayTitle;
    desc.title = displayTitle;
    item.appendChild(desc);

    const row = document.createElement('div');
    row.className = 'param-row';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'param-name';
    nameSpan.textContent = varName;
    nameSpan.title = varName;
    row.appendChild(nameSpan);

    if (type === 'color') {
      const colorInput = document.createElement('input');
      colorInput.type = 'color';
      colorInput.value = initialVal;
      colorInput.addEventListener('input', () => {
        currentParameters[varName] = colorInput.value;
        if (onColorChange) onColorChange(colorInput.value);
        updateCodeText(varName, `"${colorInput.value}"`);
      });
      colorInput.addEventListener('change', () => {
        if (onParamChange) onParamChange();
      });
      row.appendChild(colorInput);
    } else if (type === 'bool') {
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = initialVal;
      chk.addEventListener('change', () => {
        currentParameters[varName] = chk.checked;
        updateCodeText(varName, chk.checked ? 'true' : 'false');
        if (onParamChange) onParamChange();
      });
      row.appendChild(chk);
    } else if (type === 'dropdown') {
      const select = document.createElement('select');
      options.forEach(opt => {
        const el = document.createElement('option');
        el.value = opt.value;
        el.textContent = opt.label;
        if (String(opt.value) === String(initialVal)) el.selected = true;
        select.appendChild(el);
      });
      select.addEventListener('change', () => {
        const isNum = !isNaN(parseFloat(select.value)) && isFinite(select.value) && !rawVal.startsWith('"');
        const parsedVal = isNum ? parseFloat(select.value) : select.value;
        currentParameters[varName] = parsedVal;
        const repr = typeof parsedVal === 'string' ? `"${parsedVal}"` : parsedVal;
        updateCodeText(varName, repr);
        if (onParamChange) onParamChange();
      });
      row.appendChild(select);
    } else if (type === 'slider') {
      const numInput = document.createElement('input');
      numInput.type = 'number';
      numInput.value = initialVal;
      numInput.min = range.min;
      numInput.max = range.max;
      numInput.step = range.step || 'any';

      const slider = document.createElement('input');
      slider.type = 'range';
      slider.min = range.min;
      slider.max = range.max;
      slider.step = range.step;
      slider.value = initialVal;

      slider.addEventListener('input', () => {
        numInput.value = slider.value;
        currentParameters[varName] = parseFloat(slider.value);
        updateCodeText(varName, slider.value);
      });
      slider.addEventListener('change', () => {
        if (onParamChange) onParamChange();
      });

      numInput.addEventListener('input', () => {
        slider.value = numInput.value;
        currentParameters[varName] = parseFloat(numInput.value);
        updateCodeText(varName, numInput.value);
      });
      numInput.addEventListener('change', () => {
        if (onParamChange) onParamChange();
      });

      row.appendChild(slider);
      row.appendChild(createStepper(numInput));
    } else if (type === 'number') {
      const numInput = document.createElement('input');
      numInput.type = 'number';
      numInput.value = initialVal;
      const strVal = String(rawVal);
      const decMatch = strVal.match(/\.([0-9]+)/);
      numInput.step = decMatch ? Math.pow(10, -decMatch[1].length).toString() : '1';
      numInput.addEventListener('input', () => {
        currentParameters[varName] = parseFloat(numInput.value);
        updateCodeText(varName, numInput.value);
      });
      numInput.addEventListener('change', () => {
        if (onParamChange) onParamChange();
      });
      row.appendChild(createStepper(numInput));
    } else if (type === 'vector') {
      if (Array.isArray(initialVal) && initialVal.every(item => typeof item === 'number')) {
        const vecContainer = document.createElement('div');
        vecContainer.style.display = 'flex';
        vecContainer.style.gap = '4px';
        vecContainer.style.flexWrap = 'wrap';

        const inputs = [];
        initialVal.forEach((num, idx) => {
          const numInput = document.createElement('input');
          numInput.type = 'number';
          numInput.value = num;
          const stepMatch = comment.match(/^([0-9.]+)/);
          numInput.step = stepMatch ? stepMatch[1] : 'any';

          numInput.addEventListener('input', () => {
            const currentArr = inputs.map(inp => parseFloat(inp.value) || 0);
            currentParameters[varName] = currentArr;
            updateCodeText(varName, `[${currentArr.join(', ')}]`);
          });
          numInput.addEventListener('change', () => {
            if (onParamChange) onParamChange();
          });

          inputs.push(numInput);
          vecContainer.appendChild(createStepper(numInput));
        });

        row.appendChild(vecContainer);
      } else {
        const textInput = document.createElement('input');
        textInput.type = 'text';
        textInput.style.flex = '1.2';
        textInput.style.width = 'auto';
        textInput.value = typeof initialVal === 'string' ? initialVal : JSON.stringify(initialVal);
        textInput.addEventListener('input', () => {
          const raw = textInput.value.trim();
          try {
            currentParameters[varName] = JSON.parse(raw);
          } catch (e) {
            currentParameters[varName] = raw;
          }
          updateCodeText(varName, raw);
        });
        textInput.addEventListener('change', () => {
          if (onParamChange) onParamChange();
        });
        row.appendChild(textInput);
      }
    } else if (type === 'string') {
      const textInput = document.createElement('input');
      textInput.type = 'text';
      textInput.value = initialVal;
      textInput.addEventListener('input', () => {
        const raw = textInput.value.trim();
        const isNum = !isNaN(parseFloat(raw)) && isFinite(raw);
        currentParameters[varName] = isNum ? parseFloat(raw) : raw;
        const repr = isNum ? raw : `"${raw}"`;
        updateCodeText(varName, repr);
      });
      textInput.addEventListener('change', () => {
        if (onParamChange) onParamChange();
      });
      row.appendChild(textInput);
    }

    item.appendChild(row);
    currentGroupContent.appendChild(item);
  }

  if (detected === 0) {
    controlsContainer.innerHTML = '<span style="color:#888888; font-size:11px; padding: 4px;">no parameters detected.</span>';
  }
}
