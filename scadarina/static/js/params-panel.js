// Draws the parameter panel from what scad-params.js reads out of the code, and
// writes changed values back into the code.

import { parseParameters, formatValue, valueEdit } from './scad-params.js';
import { getCode, applyValueEdit } from './editor.js';

let container = null;
let onParamChange = null;
let onColorChange = null;
let currentParameters = {};
let meshMode = false;

export function initParamsPanel(elements, callbacks = {}) {
  container = elements.container;
  onParamChange = callbacks.onParamChange || null;
  onColorChange = callbacks.onColorChange || null;
}

export function getCurrentParameters() {
  return currentParameters;
}

function showNotice(text) {
  const notice = document.createElement('span');
  notice.className = 'param-notice';
  notice.textContent = text;
  container.replaceChildren(notice);
}

// While a mesh file (STL / OBJ / 3MF) is shown there is no code to read parameters from.
export function setParamsMeshMode(enabled, format = '3D') {
  meshMode = enabled;
  if (enabled) showNotice(`${format.toUpperCase()} file loaded (no SCAD parameters).`);
}

export function createStepper(inputEl) {
  const wrapper = document.createElement('div');
  wrapper.className = 'number-stepper';
  wrapper.appendChild(inputEl);

  const btns = document.createElement('div');
  btns.className = 'stepper-btns';

  const addButton = (className, step) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `stepper-btn ${className}`;
    btn.tabIndex = -1;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      step();
      inputEl.dispatchEvent(new Event('input'));
      inputEl.dispatchEvent(new Event('change'));
    });
    btns.appendChild(btn);
  };
  addButton('stepper-up', () => inputEl.stepUp());
  addButton('stepper-down', () => inputEl.stepDown());

  wrapper.appendChild(btns);
  return wrapper;
}

// Stores the new value and writes it into the code.
function commit(param, value, input = value) {
  currentParameters[param.name] = value;
  const edit = valueEdit(getCode(), param, formatValue(param, input));
  if (edit) applyValueEdit(edit);
}

const notifyChange = () => {
  if (onParamChange) onParamChange();
};

// While a number is typed by hand its box is empty or half-typed ("-", "1e") for a
// moment. Nothing is written into the code until it holds a number again.
const holdsNumber = (input) => input.value.trim() !== '' && Number.isFinite(parseFloat(input.value));

function numberInput(value, step) {
  const input = document.createElement('input');
  input.type = 'number';
  input.value = value;
  input.step = step;
  return input;
}

function textControl(initialText, toValue, param) {
  const input = document.createElement('input');
  input.type = 'text';
  input.value = initialText;
  input.addEventListener('input', () => {
    const raw = input.value.trim();
    commit(param, toValue(raw), raw);
  });
  input.addEventListener('change', notifyChange);
  return input;
}

function buildControl(param) {
  if (param.type === 'color') {
    const input = document.createElement('input');
    input.type = 'color';
    input.value = param.value;
    input.addEventListener('input', () => {
      if (onColorChange) onColorChange(input.value);
      commit(param, input.value);
    });
    input.addEventListener('change', notifyChange);
    return [input];
  }

  if (param.type === 'bool') {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = param.value;
    input.addEventListener('change', () => {
      commit(param, input.checked);
      notifyChange();
    });
    return [input];
  }

  if (param.type === 'dropdown') {
    const select = document.createElement('select');
    param.options.forEach((opt) => {
      const el = document.createElement('option');
      el.value = opt.value;
      el.textContent = opt.label;
      if (String(opt.value) === String(param.value)) el.selected = true;
      select.appendChild(el);
    });
    select.addEventListener('change', () => {
      const written = formatValue(param, select.value);
      commit(param, written.startsWith('"') ? select.value : parseFloat(written), select.value);
      notifyChange();
    });
    return [select];
  }

  if (param.type === 'slider') {
    const number = numberInput(param.value, param.range.step || 'any');
    number.min = param.range.min;
    number.max = param.range.max;

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = param.range.min;
    slider.max = param.range.max;
    slider.step = param.range.step;
    slider.value = param.value;

    slider.addEventListener('input', () => {
      number.value = slider.value;
      commit(param, parseFloat(slider.value), slider.value);
    });
    slider.addEventListener('change', notifyChange);
    number.addEventListener('input', () => {
      if (!holdsNumber(number)) return;
      slider.value = number.value;
      commit(param, parseFloat(number.value), number.value);
    });
    number.addEventListener('change', () => {
      if (holdsNumber(number)) notifyChange();
      else number.value = slider.value; // left empty: the last value comes back
    });
    return [slider, createStepper(number)];
  }

  if (param.type === 'number') {
    const number = numberInput(param.value, param.step);
    number.addEventListener('input', () => {
      if (holdsNumber(number)) commit(param, parseFloat(number.value), number.value);
    });
    number.addEventListener('change', () => {
      if (holdsNumber(number)) notifyChange();
      else number.value = currentParameters[param.name]; // left empty: the last value comes back
    });
    return [createStepper(number)];
  }

  if (param.type === 'vector') {
    if (Array.isArray(param.value) && param.value.every((item) => typeof item === 'number')) {
      const box = document.createElement('div');
      box.className = 'param-vector';
      const inputs = param.value.map((num) => numberInput(num, param.step));
      inputs.forEach((input, index) => {
        input.addEventListener('input', () => {
          if (inputs.every(holdsNumber)) commit(param, inputs.map((el) => parseFloat(el.value)));
        });
        input.addEventListener('change', () => {
          if (holdsNumber(input)) notifyChange();
          else input.value = currentParameters[param.name][index]; // left empty: the last value comes back
        });
        box.appendChild(createStepper(input));
      });
      return [box];
    }
    // Anything else in square brackets is edited as text.
    const initialText = typeof param.value === 'string' ? param.value : JSON.stringify(param.value);
    const input = textControl(initialText, (raw) => {
      try {
        return JSON.parse(raw);
      } catch (e) {
        return raw;
      }
    }, param);
    input.classList.add('param-vector-text');
    return [input];
  }

  // string
  const isNumber = (raw) => !isNaN(parseFloat(raw)) && isFinite(raw);
  return [textControl(param.value, (raw) => (!param.quoted && isNumber(raw) ? parseFloat(raw) : raw), param)];
}

function buildItem(param) {
  const item = document.createElement('div');
  item.className = 'param-item';

  const desc = document.createElement('div');
  desc.className = 'param-desc';
  desc.textContent = param.label;
  desc.title = param.label;
  item.appendChild(desc);

  const row = document.createElement('div');
  row.className = 'param-row';

  const nameSpan = document.createElement('span');
  nameSpan.className = 'param-name';
  nameSpan.textContent = param.name;
  nameSpan.title = param.name;
  row.appendChild(nameSpan);

  buildControl(param).forEach((el) => row.appendChild(el));
  item.appendChild(row);
  return item;
}

// Reads the code in the editor and redraws the panel. Groups that were open stay
// open and the panel keeps its scroll position.
export function refreshParameters() {
  if (meshMode || !container) return;
  const openTitles = new Set(
    [...container.querySelectorAll('details.param-group[open] > summary')].map((el) => el.textContent)
  );
  const scrollTop = container.scrollTop;
  const { groups, color } = parseParameters(getCode());
  currentParameters = {};

  const nodes = [];
  let detected = 0;
  groups.forEach((group) => {
    const items = group.params.map((param) => {
      currentParameters[param.name] = param.value;
      detected++;
      return buildItem(param);
    });
    if (group.title === null) {
      nodes.push(...items);
      return;
    }
    const details = document.createElement('details');
    details.className = 'param-group';
    details.open = openTitles.has(group.title);
    const summary = document.createElement('summary');
    summary.className = 'param-group-summary';
    summary.textContent = group.title;
    const content = document.createElement('div');
    content.className = 'param-group-content';
    content.append(...items);
    details.append(summary, content);
    nodes.push(details);
  });

  if (detected === 0) {
    showNotice('no parameters detected.');
  } else {
    container.replaceChildren(...nodes);
    container.scrollTop = scrollTop;
  }
  if (color && onColorChange) onColorChange(color);
}
