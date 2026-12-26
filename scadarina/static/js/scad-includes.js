// Finds the line of the code that pulls in a library file, so that a problem
// OpenSCAD reports inside that file can be shown where the user can act on it.
// No imports and no DOM access: this file also runs in the unit checks (tests/unit).

const STATEMENT_RE = /\b(?:include|use)\s*<([^>]+)>/g;

const normalise = (path) => path.trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '');

// 1-based line of the `include <...>` / `use <...>` statement whose path is the end
// of `file` (the library file as OpenSCAD named it). A file that was pulled in
// indirectly matches no statement: then the first include / use line is returned.
// null when the code has none.
export function includeLineFor(code, file) {
  const target = normalise(String(file));
  const lines = String(code).split('\n');
  let first = null;
  let inBlockComment = false;

  for (let i = 0; i < lines.length; i++) {
    let text = lines[i];
    if (inBlockComment) {
      const end = text.indexOf('*/');
      if (end === -1) continue;
      inBlockComment = false;
      text = text.slice(end + 2);
    }
    // Drop comments: statements inside them pull nothing in.
    text = text.replace(/\/\*.*?\*\//g, '');
    const blockStart = text.indexOf('/*');
    const lineComment = text.indexOf('//');
    if (blockStart !== -1 && (lineComment === -1 || blockStart < lineComment)) {
      inBlockComment = true;
      text = text.slice(0, blockStart);
    } else if (lineComment !== -1) {
      text = text.slice(0, lineComment);
    }

    for (const match of text.matchAll(STATEMENT_RE)) {
      const path = normalise(match[1]);
      if (target === path || target.endsWith('/' + path)) return i + 1;
      if (first === null) first = i + 1;
    }
  }
  return first;
}
