// Turning the code into its formatted version as one small, undoable edit.
// Pure: no DOM, no editor. The formatting itself is done by the server (scadformat),
// which only ever changes spacing; that is what lets the cursor be carried over.

const isSpace = (ch) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';

// Where a cursor at `offset` in `oldCode` belongs in `newCode`: behind the same piece
// of code, or directly in front of the one it was directly in front of.
function mapCursor(oldCode, newCode, offset) {
  if (offset >= oldCode.length) return newCode.length;
  let pieces = 0;
  for (let i = 0; i < offset; i++) {
    if (!isSpace(oldCode[i])) pieces++;
  }
  let position = 0;
  for (; position < newCode.length && pieces > 0; position++) {
    if (!isSpace(newCode[position])) pieces--;
  }
  if (!isSpace(oldCode[offset])) {
    while (position < newCode.length && isSpace(newCode[position])) position++;
  }
  return position;
}

// The change that turns `oldCode` into `newCode`, limited to the part that differs,
// as { from, to, insert, cursor }; null when the two are the same.
export function formatEdit(oldCode, newCode, cursor = 0) {
  if (oldCode === newCode) return null;
  const shorter = Math.min(oldCode.length, newCode.length);
  let from = 0;
  while (from < shorter && oldCode[from] === newCode[from]) from++;
  let to = oldCode.length;
  let newTo = newCode.length;
  while (to > from && newTo > from && oldCode[to - 1] === newCode[newTo - 1]) {
    to--;
    newTo--;
  }
  return { from, to, insert: newCode.slice(from, newTo), cursor: mapCursor(oldCode, newCode, cursor) };
}
