// Reads the parameters of an OpenSCAD model out of its code, in the style of the
// OpenSCAD Customizer, and works out the text change for a new value.
// No imports and no DOM access: this file also runs in the unit checks (tests/unit).
//
// parseParameters(code) returns
//   { groups: [{ title, params }], color }
// title is null for parameters written before the first group header.
// Each parameter:
//   name     variable name
//   type     'number' | 'slider' | 'bool' | 'string' | 'dropdown' | 'vector' | 'color'
//   value    the value for the control (number, boolean, string or array)
//   raw      the value as written in the code
//   quoted   true when it is written in quotes
//   label    comment above the line, else the comment after it, else the name
//   line     1-based line number
//   valueFrom, valueTo   where the value sits in the code (character offsets)
//   range    { min, step, max }       sliders
//   step     step of the arrow buttons  numbers and vectors
//   options  [{ value, label }]         dropdowns
// color is the value of the last colour parameter (the colour of the model), or null.
//
// Only assignments outside all curly braces are parameters: a variable set inside a
// module or function belongs to that module, not to the panel.

const stripQuotes = (text) => text.replace(/^["']|["']$/g, '');

// Text between quotes, as shown in a text field: an escaped quote (\") becomes a
// plain one. Other escapes (\n, \\) stay as written in the code.
const readText = (raw) => stripQuotes(raw).replace(/\\(\\|")/g, (pair, ch) => (ch === '"' ? '"' : pair));

// The reverse: text from a text field as an OpenSCAD string. A quote is escaped,
// escapes typed by the user stay as typed, and a lone backslash at the end is
// doubled so that it cannot swallow the closing quote.
function quoteText(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') {
      out += i + 1 < text.length ? ch + text[++i] : '\\\\';
    } else if (ch === '"') {
      out += '\\"';
    } else {
      out += ch;
    }
  }
  return `"${out}"`;
}
const isNumeric = (text) => !isNaN(parseFloat(text)) && isFinite(text);

// Moves over one line of code, keeping track of curly-brace depth and block comments.
// Braces inside strings and comments do not count.
function scanLine(text, state) {
  let inString = false; // a string never hides more than the rest of its line
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (state.inBlockComment) {
      if (ch === '*' && next === '/') {
        state.inBlockComment = false;
        i++;
      }
    } else if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '/' && next === '/') {
      return;
    } else if (ch === '/' && next === '*') {
      state.inBlockComment = true;
      i++;
    } else if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      state.depth++;
    } else if (ch === '}') {
      state.depth = Math.max(0, state.depth - 1);
    }
  }
}

// Reads `name = value; // comment` from one line. The value ends at the first
// semicolon outside a string. Returns null for anything else.
function readAssignment(text) {
  const head = /^\s*([a-zA-Z0-9_]+)\s*=\s*/.exec(text);
  if (!head) return null;
  const start = head[0].length;
  let end = -1;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
    } else if (ch === ';') {
      end = i;
      break;
    } else if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      return null;
    }
  }
  if (end === -1) return null;
  const raw = text.slice(start, end).trimEnd();
  if (!raw) return null;
  const comment = text.slice(end + 1).trim().replace(/^\/\//, '').trim();
  return { name: head[1], raw, comment, from: start, to: start + raw.length };
}

// Works out the kind of control from the value and the comment behind it.
function describe(name, rawVal, comment) {
  const param = { name, type: null, value: null, raw: rawVal, quoted: /^["']/.test(rawVal) };

  const isExplicitText = /^\[(text|string)\]$/i.test(comment);
  const rangeMatch = comment.match(/^\[([0-9.-]+):([0-9.-]+)(?::([0-9.-]+))?\]/);
  const dropdownMatch = comment.match(/^\[([^\]]+)\]/);
  const isColorComment = /\bcolor\b/i.test(comment) || /^\[color\]$/i.test(comment);
  const isHexColor = /^["']#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})["']$/.test(rawVal);

  if (isExplicitText) {
    // Shown exactly as written: "0042" keeps its zeros, 42.0 its decimal.
    param.type = 'string';
    param.value = param.quoted ? readText(rawVal) : rawVal;
    comment = comment.replace(/^\[(text|string)\]/i, '').trim();
  } else if (rangeMatch) {
    param.type = 'slider';
    param.range = rangeMatch[3]
      ? { min: parseFloat(rangeMatch[1]), step: parseFloat(rangeMatch[2]), max: parseFloat(rangeMatch[3]) }
      : { min: parseFloat(rangeMatch[1]), step: 1, max: parseFloat(rangeMatch[2]) };
    param.value = parseFloat(rawVal);
    comment = comment.replace(rangeMatch[0], '').trim();
  } else if (dropdownMatch && (dropdownMatch[1].includes(',') || dropdownMatch[1].includes(':'))) {
    param.type = 'dropdown';
    param.options = dropdownMatch[1].split(',').map((item) => {
      const rawItem = item.trim();
      const colonIdx = rawItem.indexOf(':');
      if (colonIdx !== -1) {
        return {
          value: stripQuotes(rawItem.substring(0, colonIdx).trim()),
          label: stripQuotes(rawItem.substring(colonIdx + 1).trim())
        };
      }
      const clean = stripQuotes(rawItem);
      return { value: clean, label: clean };
    });
    param.value = stripQuotes(rawVal);
    comment = comment.replace(dropdownMatch[0], '').trim();
  } else if (isColorComment || isHexColor) {
    param.type = 'color';
    let hex = stripQuotes(rawVal).trim();
    if (!hex.startsWith('#')) hex = '#' + hex;
    if (hex.length === 4) hex = '#' + hex[1] + hex[1] + hex[2] + hex[2] + hex[3] + hex[3];
    param.value = hex;
  } else if (/^(true|false)$/i.test(rawVal)) {
    param.type = 'bool';
    param.value = rawVal.toLowerCase() === 'true';
  } else if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
    param.type = 'vector';
    try {
      param.value = JSON.parse(rawVal);
    } catch (e) {
      param.value = rawVal;
    }
    const stepMatch = comment.match(/^([0-9.]+)/);
    param.step = stepMatch ? stepMatch[1] : 'any';
  } else if (isNumeric(rawVal)) {
    param.type = 'number';
    param.value = parseFloat(rawVal);
    const decMatch = rawVal.match(/\.([0-9]+)/);
    param.step = decMatch ? Math.pow(10, -decMatch[1].length).toString() : '1';
  } else if (/^["'].*["']$/.test(rawVal)) {
    param.type = 'string';
    param.value = readText(rawVal);
  }

  return param.type ? { param, comment } : null;
}

export function parseParameters(code) {
  const lines = String(code).split('\n');
  const groups = [];
  let current = null; // the group new parameters go into
  let color = null;
  let isHiddenSection = false;
  const state = { depth: 0, inBlockComment: false };
  let offset = 0; // of the current line in the code

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const lineOffset = offset;
    offset += rawLine.length + 1;
    const startedInBlockComment = state.inBlockComment;
    const depth = state.depth;
    scanLine(rawLine, state);

    const line = rawLine.trim();
    if (!line) continue;

    // OpenSCAD Customizer: /* [Hidden] */ or /*Hidden*/ hides everything after it.
    if (/\/\*\s*\[?hidden\]?\s*\*\//i.test(line)) {
      isHiddenSection = true;
      continue;
    }

    if (startedInBlockComment) continue;
    if (line.startsWith('/*')) {
      // Group header: /* [Name] */
      const tabMatch = line.match(/\/\*\s*\[([^\]]+)\]\s*\*\//);
      if (tabMatch) {
        const title = tabMatch[1].trim();
        if (/hidden/i.test(title)) {
          isHiddenSection = true;
        } else {
          isHiddenSection = false;
          current = { title, params: [] };
          groups.push(current);
        }
      }
      continue;
    }

    if (line.startsWith('//')) continue;
    if (isHiddenSection || depth !== 0) continue;

    const assignment = readAssignment(rawLine);
    if (!assignment) continue;

    const described = describe(assignment.name, assignment.raw, assignment.comment);
    if (!described) continue;
    const { param, comment } = described;

    let prevComment = '';
    if (i > 0 && lines[i - 1].trim().startsWith('//')) {
      prevComment = lines[i - 1].trim().replace(/^\/\/\s*/, '');
    }
    param.label = prevComment || comment || param.name;
    param.line = i + 1;
    param.valueFrom = lineOffset + assignment.from;
    param.valueTo = lineOffset + assignment.to;
    if (param.type === 'color') color = param.value;

    if (!current) {
      current = { title: null, params: [] };
      groups.push(current);
    }
    current.params.push(param);
  }

  return { groups, color };
}

// The text to write into the code for what a control of `param` holds.
export function formatValue(param, input) {
  switch (param.type) {
    case 'bool':
      return input ? 'true' : 'false';
    case 'color':
      return `"${input}"`;
    case 'vector':
      return Array.isArray(input) ? `[${input.join(', ')}]` : String(input).trim();
    case 'dropdown': {
      const text = String(input);
      return isNumeric(text) && !param.raw.startsWith('"') ? String(parseFloat(text)) : `"${text}"`;
    }
    case 'string': {
      // Written in quotes stays in quotes; an unquoted [text] value stays a bare number if it is one.
      const text = String(input).trim();
      return !param.quoted && isNumeric(text) ? text : quoteText(text);
    }
    default:
      return String(input);
  }
}

// Where the value of `name = value;` sits on one line, read as forgivingly as
// possible: the value may be empty or have an unbalanced quote, as it does for a
// moment while a control is being edited. null if the line does not assign `name`.
function looseValueRange(text, name) {
  const head = new RegExp(`^\\s*${name}\\s*=\\s*`).exec(text);
  if (!head) return null;
  const start = head[0].length;
  let end = -1;
  let inString = false;
  for (let i = start; i < text.length && end === -1; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
    } else if (ch === ';') {
      end = i;
    }
  }
  if (end === -1) end = text.lastIndexOf(';');
  if (end < start) return null;
  return { from: start, to: start + text.slice(start, end).trimEnd().length };
}

// Finds the value of `param` in `code`, which may have changed since `param` was
// read: its own line first, then any other line that sets the same name.
function locateValue(code, param) {
  const parsed = parseParameters(code).groups
    .flatMap((group) => group.params)
    .filter((candidate) => candidate.name === param.name);
  const onOwnLine = parsed.find((candidate) => candidate.line === param.line);
  if (onOwnLine) return { from: onOwnLine.valueFrom, to: onOwnLine.valueTo };

  // The line may not read as a parameter right now (emptied or half-typed value).
  const lines = code.split('\n');
  const offsetOf = (index) => lines.slice(0, index).reduce((sum, text) => sum + text.length + 1, 0);
  const loose = (index) => {
    const range = index >= 0 && index < lines.length ? looseValueRange(lines[index], param.name) : null;
    return range ? { from: offsetOf(index) + range.from, to: offsetOf(index) + range.to } : null;
  };
  const own = loose(param.line - 1);
  if (own) return own;
  if (parsed.length) return { from: parsed[0].valueFrom, to: parsed[0].valueTo };
  for (let index = 0; index < lines.length; index++) {
    const range = loose(index);
    if (range) return range;
  }
  return null;
}

// The change that replaces only the value of `param` in `code` with `newRaw`,
// as { from, to, insert }, or null when there is nothing to change.
export function valueEdit(code, param, newRaw) {
  const target = locateValue(code, param);
  if (!target) return null;
  const insert = String(newRaw);
  if (code.slice(target.from, target.to) === insert) return null;
  return { from: target.from, to: target.to, insert };
}
