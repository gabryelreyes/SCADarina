import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatEdit } from '../../scadarina/static/js/scad-format.js';

const apply = (code, edit) => code.slice(0, edit.from) + edit.insert + code.slice(edit.to);

test('nothing to do when the code is already formatted', () => {
  assert.equal(formatEdit('cube(1);\n', 'cube(1);\n', 3), null);
});

test('only the part that differs is replaced', () => {
  const before = 'a = 1;\nb=2;\nc = 3;\n';
  const after = 'a = 1;\nb = 2;\nc = 3;\n';
  const edit = formatEdit(before, after, 0);
  assert.equal(apply(before, edit), after);
  assert.deepEqual([edit.from, edit.to, edit.insert], [8, 9, ' = ']);
});

test('the edit turns the old code into the new code, whatever changed', () => {
  const cases = [
    ['cube(1);', 'cube(1);\n'],
    ['\n\ncube(1);\n', 'cube(1);\n'],
    ['module m(){cube(1);}\n', 'module m() {\n  cube(1);\n}\n'],
    ['aaa', 'aa'],
    ['aa', 'aaa'],
    ['', 'x'],
    ['x', '']
  ];
  for (const [before, after] of cases) {
    assert.equal(apply(before, formatEdit(before, after, 0)), after, JSON.stringify([before, after]));
  }
});

test('the cursor stays behind the same piece of code', () => {
  const before = 'module m(){cube(1);sphere(2);}\n';
  const after = 'module m() {\n  cube(1);\n  sphere(2);\n}\n';
  // directly in front of "sphere": stays in front of it
  assert.equal(formatEdit(before, after, before.indexOf('sphere')).cursor, after.indexOf('sphere'));
  // behind "m()" with a blank after it: stays behind it
  const spaced = 'module m() {cube(1);}\n';
  const edit = formatEdit(spaced, 'module m() {\n  cube(1);\n}\n', spaced.indexOf(' {'));
  assert.equal(edit.cursor, 'module m()'.length);
  // at the very start and the very end
  assert.equal(formatEdit(before, after, 0).cursor, 0);
  assert.equal(formatEdit(before, after, before.length).cursor, after.length);
});

test('a cursor in front of an indented line stays on that line', () => {
  const before = 'module m(){\n        cube(1);\n}\n';
  const after = 'module m() {\n  cube(1);\n}\n';
  const edit = formatEdit(before, after, before.indexOf('cube'));
  assert.equal(edit.cursor, after.indexOf('cube'));
});
