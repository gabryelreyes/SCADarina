// OpenSCAD support for the CodeMirror editor: tokenizer (highlighting and
// indentation), folding of bracket blocks, and autocompletion.
import {
  StreamLanguage,
  HighlightStyle,
  syntaxHighlighting,
  syntaxTree,
  foldService,
  matchBrackets,
  snippetCompletion,
  tags as t
} from 'codemirror';

const KEYWORDS = new Set([
  'module', 'function', 'if', 'else', 'for', 'intersection_for', 'let', 'each', 'include', 'use'
]);
const ATOMS = new Set(['true', 'false', 'undef', 'PI']);

// name -> signature shown next to the completion
const BUILTIN_MODULES = {
  cube: '(size, center)',
  sphere: '(r | d)',
  cylinder: '(h, r | d, r1, r2, center)',
  polyhedron: '(points, faces, convexity)',
  square: '(size, center)',
  circle: '(r | d)',
  polygon: '(points, paths, convexity)',
  text: '(text, size, font, halign, valign, spacing)',
  import: '(file, convexity)',
  surface: '(file, center, invert, convexity)',
  projection: '(cut)',
  linear_extrude: '(height, center, convexity, twist, slices, scale)',
  rotate_extrude: '(angle, convexity)',
  translate: '(v)',
  rotate: '(a, v)',
  scale: '(v)',
  resize: '(newsize, auto)',
  mirror: '(v)',
  multmatrix: '(m)',
  color: '(c, alpha)',
  offset: '(r | delta, chamfer)',
  hull: '()',
  minkowski: '(convexity)',
  union: '()',
  difference: '()',
  intersection: '()',
  render: '(convexity)',
  children: '(index)',
  echo: '(...)',
  assert: '(condition, message)'
};

const BUILTIN_FUNCTIONS = {
  abs: '(x)', sign: '(x)', sin: '(degrees)', cos: '(degrees)', tan: '(degrees)',
  acos: '(x)', asin: '(x)', atan: '(x)', atan2: '(y, x)',
  floor: '(x)', round: '(x)', ceil: '(x)', ln: '(x)', log: '(x)',
  pow: '(base, exponent)', sqrt: '(x)', exp: '(x)',
  rands: '(min, max, count, seed)', min: '(...)', max: '(...)',
  norm: '(v)', cross: '(a, b)', len: '(x)', concat: '(...)',
  lookup: '(key, table)', str: '(...)', chr: '(code)', ord: '(char)',
  search: '(match, vector, num_returns, index_col)',
  version: '()', version_num: '()', parent_module: '(index)',
  is_undef: '(x)', is_bool: '(x)', is_num: '(x)', is_string: '(x)',
  is_list: '(x)', is_function: '(x)'
};

const SPECIAL_VARIABLES = [
  '$fn', '$fa', '$fs', '$t', '$children', '$preview', '$vpr', '$vpt', '$vpd', '$vpf'
];

const isBuiltin = (name) =>
  Object.prototype.hasOwnProperty.call(BUILTIN_MODULES, name) ||
  Object.prototype.hasOwnProperty.call(BUILTIN_FUNCTIONS, name);

function readString(stream, state) {
  let escaped = false;
  let ch;
  while ((ch = stream.next()) != null) {
    if (ch === '"' && !escaped) {
      state.inString = false;
      return 'string';
    }
    escaped = !escaped && ch === '\\';
  }
  state.inString = true;
  return 'string';
}

const scadParser = {
  name: 'openscad',

  startState() {
    return {
      inComment: false,
      inString: false,
      depth: 0,          // open brackets, drives indentation
      stmtStart: true,   // at the start of a statement (where * % ! are modifiers)
      expectDef: false,  // next identifier names a module/function being defined
      expectPath: false  // next token is the <path> of include/use
    };
  },

  token(stream, state) {
    if (state.inComment) {
      if (stream.match(/^.*?\*\//)) state.inComment = false;
      else stream.skipToEnd();
      return 'blockComment';
    }
    if (state.inString) return readString(stream, state);
    if (stream.eatSpace()) return null;

    if (stream.match('//')) {
      stream.skipToEnd();
      return 'lineComment';
    }
    if (stream.match('/*')) {
      if (!stream.match(/^.*?\*\//)) {
        stream.skipToEnd();
        state.inComment = true;
      }
      return 'blockComment';
    }

    const wasStmtStart = state.stmtStart;
    const expectDef = state.expectDef;
    const expectPath = state.expectPath;
    state.stmtStart = false;
    state.expectDef = false;
    state.expectPath = false;

    if (expectPath && stream.match(/^<[^>]*>?/)) return 'string';

    if (stream.eat('"')) return readString(stream, state);

    if (stream.match(/^(?:0x[0-9a-f]+|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/i)) return 'number';

    const word = stream.match(/^\$?[A-Za-z_][A-Za-z0-9_]*/);
    if (word) {
      const name = word[0];
      if (expectDef) return 'variableName.definition';
      if (KEYWORDS.has(name)) {
        if (name === 'module' || name === 'function') state.expectDef = true;
        if (name === 'include' || name === 'use') state.expectPath = true;
        return 'keyword';
      }
      if (ATOMS.has(name)) return 'atom';
      if (name[0] === '$') return 'variableName.special';
      const isCall = stream.match(/^\s*\(/, false);
      if (isCall && isBuiltin(name)) return 'variableName.standard';
      if (isCall) return 'variableName.function';
      return 'variableName';
    }

    const ch = stream.next();
    if (ch === '{' || ch === '[' || ch === '(') {
      state.depth++;
      state.stmtStart = ch === '{';
      return 'bracket';
    }
    if (ch === '}' || ch === ']' || ch === ')') {
      state.depth = Math.max(0, state.depth - 1);
      state.stmtStart = ch === '}';
      return 'bracket';
    }
    if (ch === ';') {
      state.stmtStart = true;
      return 'punctuation';
    }
    if (ch === ',') return 'punctuation';
    // Modifier characters: # is always one, the others only at statement start.
    if (ch === '#' || (wasStmtStart && (ch === '*' || ch === '%' || ch === '!'))) {
      state.stmtStart = wasStmtStart;
      return 'meta';
    }
    if ('+-*/%<>=!&|?:^.'.includes(ch)) {
      stream.eat(ch === '&' ? '&' : ch === '|' ? '|' : '=');
      return 'operator';
    }
    return null;
  },

  indent(state, textAfter, context) {
    if (state.inComment || state.inString) return null;
    const closing = /^\s*[\]})]/.test(textAfter);
    return Math.max(0, state.depth - (closing ? 1 : 0)) * context.unit;
  },

  languageData: {
    commentTokens: { line: '//', block: { open: '/*', close: '*/' } },
    closeBrackets: { brackets: ['(', '[', '{', '"'] },
    indentOnInput: /^\s*[\]})]$/,
    wordChars: '$'
  }
};

export const scadLanguage = StreamLanguage.define(scadParser);

// Colours follow the app's dark UI; modifiers use the app accent colour.
const scadHighlightStyle = HighlightStyle.define([
  { tag: t.keyword, color: '#569cd6' },
  { tag: [t.atom, t.bool], color: '#569cd6' },
  { tag: t.number, color: '#b5cea8' },
  { tag: t.string, color: '#ce9178' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: '#6a9955' },
  { tag: t.variableName, color: '#9cdcfe' },
  { tag: t.special(t.variableName), color: '#4fc1ff' },
  { tag: t.standard(t.variableName), color: '#dcdcaa' },
  { tag: [t.function(t.variableName), t.definition(t.variableName)], color: '#4ec9b0' },
  { tag: t.meta, color: '#f09c2a', fontWeight: '700' },
  { tag: [t.operator, t.bracket, t.punctuation], color: '#d4d4d4' }
]);

function isInCommentOrString(state, pos, side) {
  return /comment|string/i.test(syntaxTree(state).resolveInner(pos, side).name);
}

// Fold from the last bracket on a line that is closed on a later line.
const scadFolding = foldService.of((state, lineStart, lineEnd) => {
  const text = state.doc.sliceString(lineStart, lineEnd);
  for (let i = text.length - 1; i >= 0; i--) {
    const ch = text[i];
    if (ch !== '{' && ch !== '[' && ch !== '(') continue;
    const pos = lineStart + i;
    if (isInCommentOrString(state, pos, 1)) continue;
    const match = matchBrackets(state, pos, 1);
    if (match && match.matched && match.end && match.end.from > lineEnd) {
      return { from: pos + 1, to: match.end.from };
    }
  }
  return null;
});

const SNIPPETS = [
  snippetCompletion('module ${name}(${}) {\n\t${}\n}', { label: 'module', detail: 'definition', type: 'keyword' }),
  snippetCompletion('function ${name}(${}) = ${};', { label: 'function', detail: 'definition', type: 'keyword' }),
  snippetCompletion('for (${i} = [${start} : ${end}]) {\n\t${}\n}', { label: 'for', detail: 'loop', type: 'keyword' })
];
const SNIPPET_LABELS = new Set(SNIPPETS.map((c) => c.label));

const STATIC_COMPLETIONS = [
  ...SNIPPETS,
  ...[...KEYWORDS].filter((label) => !SNIPPET_LABELS.has(label)).map((label) => ({ label, type: 'keyword' })),
  ...[...ATOMS].map((label) => ({ label, type: 'constant' })),
  ...Object.entries(BUILTIN_MODULES).map(([label, detail]) => ({ label, detail, type: 'function' })),
  ...Object.entries(BUILTIN_FUNCTIONS).map(([label, detail]) => ({ label, detail, type: 'function' })),
  ...SPECIAL_VARIABLES.map((label) => ({ label, type: 'variable' }))
];
const STATIC_LABELS = new Set(STATIC_COMPLETIONS.map((c) => c.label));

// Modules, functions and variables defined in the document itself.
let scannedDoc = null;
let scannedOptions = [];
function documentCompletions(doc) {
  if (doc === scannedDoc) return scannedOptions;
  const text = doc.toString();
  const found = new Map();
  for (const m of text.matchAll(/\b(module|function)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/g)) {
    const params = m[3].replace(/\s+/g, ' ').trim();
    found.set(m[2], { label: m[2], detail: `(${params})`, type: 'function', boost: 1 });
  }
  for (const m of text.matchAll(/^[ \t]*(\$?[A-Za-z_]\w*)[ \t]*=(?!=)/gm)) {
    if (!found.has(m[1])) found.set(m[1], { label: m[1], type: 'variable', boost: 1 });
  }
  scannedDoc = doc;
  scannedOptions = [...found.values()].filter((c) => !STATIC_LABELS.has(c.label));
  return scannedOptions;
}

function scadCompletions(context) {
  const word = context.matchBefore(/[$\w]+/);
  if (!word && !context.explicit) return null;
  if (word && /^\d/.test(word.text)) return null;
  if (isInCommentOrString(context.state, context.pos, -1)) return null;
  const from = word ? word.from : context.pos;
  // Leave out the name being typed right now, which the scan picks up as a variable.
  const typed = word ? word.text : '';
  const own = documentCompletions(context.state.doc).filter(
    (c) => c.label !== typed || c.type === 'function'
  );
  return {
    from,
    options: [...own, ...STATIC_COMPLETIONS],
    validFor: /^[$\w]*$/
  };
}

export function openscad() {
  return [
    scadLanguage,
    scadLanguage.data.of({ autocomplete: scadCompletions }),
    syntaxHighlighting(scadHighlightStyle),
    scadFolding
  ];
}
