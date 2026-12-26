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
//   range    { min, step, max }       sliders
//   step     step of the arrow buttons  numbers and vectors
//   options  [{ value, label }]         dropdowns
// color is the value of the last colour parameter (the colour of the model), or null.

const stripQuotes = (text) => text.replace(/^["']|["']$/g, '');
const isNumeric = (text) => !isNaN(parseFloat(text)) && isFinite(text);

const ASSIGNMENT_RE = /^([a-zA-Z0-9_]+)\s*=\s*([^;]+)\s*;\s*(?:\/\/)?\s*(.*)?$/;

// Works out the kind of control from the value and the comment behind it.
function describe(name, rawVal, comment) {
  const param = { name, type: null, value: null, raw: rawVal, quoted: /^["']/.test(rawVal) };

  const isExplicitText = /^\[(text|string)\]$/i.test(comment);
  const rangeMatch = comment.match(/^\[([0-9.-]+):([0-9.-]+)(?::([0-9.-]+))?\]/);
  const dropdownMatch = comment.match(/^\[([^\]]+)\]/);
  const isColorComment = /\bcolor\b/i.test(comment) || /^\[color\]$/i.test(comment);
  const isHexColor = /^["']#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})["']$/.test(rawVal);

  if (isExplicitText) {
    param.type = 'string';
    const clean = stripQuotes(rawVal);
    param.value = isNumeric(clean) ? parseFloat(clean) : clean;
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
    param.value = stripQuotes(rawVal);
  }

  return param.type ? { param, comment } : null;
}

export function parseParameters(code) {
  const lines = String(code).split('\n');
  const groups = [];
  let current = null; // the group new parameters go into
  let color = null;
  let isHiddenSection = false;
  let inBlockComment = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    // OpenSCAD Customizer: /* [Hidden] */ or /*Hidden*/ hides everything after it.
    if (/\/\*\s*\[?hidden\]?\s*\*\//i.test(line)) {
      isHiddenSection = true;
      continue;
    }

    if (inBlockComment) {
      if (line.includes('*/')) inBlockComment = false;
      continue;
    }
    if (line.startsWith('/*')) {
      if (!line.includes('*/')) inBlockComment = true;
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
    if (isHiddenSection) continue;

    const match = line.match(ASSIGNMENT_RE);
    if (!match) continue;

    const described = describe(match[1], match[2].trim(), (match[3] || '').trim());
    if (!described) continue;
    const { param, comment } = described;

    let prevComment = '';
    if (i > 0 && lines[i - 1].trim().startsWith('//')) {
      prevComment = lines[i - 1].trim().replace(/^\/\/\s*/, '');
    }
    param.label = prevComment || comment || param.name;
    param.line = i + 1;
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
      const text = String(input).trim();
      return isNumeric(text) ? text : `"${text}"`;
    }
    default:
      return String(input);
  }
}

// The change that replaces only the value of `param` in `code` with `newRaw`,
// as { from, to, insert }, or null when there is nothing to change.
export function valueEdit(code, param, newRaw) {
  const pattern = new RegExp(`^([ \\t]*${param.name}[ \\t]*=[ \\t]*)([^;\\r\\n]+)([ \\t]*;.*)$`, 'm');
  const match = pattern.exec(code);
  if (!match) return null;
  const insert = String(newRaw);
  if (match[2] === insert) return null;
  const from = match.index + match[1].length;
  return { from, to: from + match[2].length, insert };
}
