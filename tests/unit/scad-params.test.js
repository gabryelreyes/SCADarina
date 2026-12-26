import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseParameters, formatValue, valueEdit } from '../../scadarina/static/js/scad-params.js';

const flat = (code) => parseParameters(code).groups.flatMap((group) => group.params);
const one = (code) => flat(code)[0];
const pick = (obj, ...keys) => Object.fromEntries(keys.map((key) => [key, obj[key]]));
const apply = (code, edit) => code.slice(0, edit.from) + edit.insert + code.slice(edit.to);

test('number: the decimals set the step', () => {
  assert.deepEqual(
    pick(one('wall = 2.4;'), 'name', 'type', 'value', 'step', 'line'),
    { name: 'wall', type: 'number', value: 2.4, step: '0.1', line: 1 }
  );
  assert.equal(one('n = 3;').step, '1');
});

test('slider: min:max and min:step:max', () => {
  assert.deepEqual(one('w = 40; // [10:5:100]').range, { min: 10, step: 5, max: 100 });
  assert.deepEqual(one('w = 40; // [10:100]').range, { min: 10, step: 1, max: 100 });
  assert.equal(one('w = 40; // [10:100]').type, 'slider');
});

test('checkbox', () => {
  assert.deepEqual(pick(one('on = true;'), 'type', 'value'), { type: 'bool', value: true });
});

test('dropdown, plain and labelled', () => {
  assert.deepEqual(
    one('c = "round"; // [round, sharp]').options,
    [{ value: 'round', label: 'round' }, { value: 'sharp', label: 'sharp' }]
  );
  assert.deepEqual(
    one('q = 32; // [16:Draft, 32:Normal]').options,
    [{ value: '16', label: 'Draft' }, { value: '32', label: 'Normal' }]
  );
});

test('vector with a step', () => {
  assert.deepEqual(
    pick(one('s = [40, 30, 15]; // 1'), 'type', 'value', 'step'),
    { type: 'vector', value: [40, 30, 15], step: '1' }
  );
});

test('colour', () => {
  assert.deepEqual(pick(one('c = "#f09c2a";'), 'type', 'value'), { type: 'color', value: '#f09c2a' });
  assert.equal(parseParameters('c = "#f09c2a";').color, '#f09c2a');
  assert.equal(parseParameters('n = 3;').color, null);
});

test('text', () => {
  assert.deepEqual(
    pick(one('label = "box 1";'), 'type', 'value', 'quoted'),
    { type: 'string', value: 'box 1', quoted: true }
  );
});

test('label: comment above, then trailing comment, then the name', () => {
  assert.equal(one('// above\nx = 1; // after').label, 'above');
  assert.equal(one('x = 1; // after').label, 'after');
  assert.equal(one('x = 1;').label, 'x');
});

test('expressions, multi-line values and $ variables are not parameters', () => {
  assert.deepEqual(flat('a = b * 2;\n$fn = 64;\nv = [\n 1,\n 2\n];\n').map((p) => p.name), []);
});

test('groups: parameters before the first header come first, without a title', () => {
  const { groups } = parseParameters('a = 1;\n/* [Size] */\nb = 2;\n/* [Hidden] */\nc = 3;\n');
  assert.deepEqual(
    groups.map((group) => [group.title, group.params.map((p) => p.name)]),
    [[null, ['a']], ['Size', ['b']]]
  );
});

test('the template gives 5 groups and 14 parameters, nothing from the hidden part', () => {
  const template = readFileSync(new URL('../../scadarina/static/template.scad', import.meta.url), 'utf8');
  const { groups } = parseParameters(template);
  assert.deepEqual(groups.map((group) => group.title), ['Part', 'Dimensions', 'Lid', 'Label', 'Appearance']);
  const names = groups.flatMap((group) => group.params).map((p) => p.name);
  assert.equal(names.length, 14);
  assert.ok(!names.some((name) => ['eps', 'lip_wall'].includes(name)));
});

test('formatValue writes each kind the way OpenSCAD reads it', () => {
  assert.equal(formatValue(one('on = true;'), false), 'false');
  assert.equal(formatValue(one('s = [40, 30, 15]; // 1'), [1, 2.5, 3]), '[1, 2.5, 3]');
  assert.equal(formatValue(one('c = "#f09c2a";'), '#ffffff'), '"#ffffff"');
  assert.equal(formatValue(one('c = "round"; // [round, sharp]'), 'sharp'), '"sharp"');
  assert.equal(formatValue(one('q = 32; // [16:Draft, 32:Normal]'), '16'), '16');
  assert.equal(formatValue(one('w = 40; // [10:100]'), '55'), '55');
  assert.equal(formatValue(one('label = "box 1";'), 'box 2'), '"box 2"');
});

test('valueEdit replaces only the value', () => {
  const code = '// size\nsize = 10; // [1:50]\ncube(size);\n';
  assert.equal(apply(code, valueEdit(code, one(code), '25')), '// size\nsize = 25; // [1:50]\ncube(size);\n');
  assert.equal(valueEdit(code, one(code), '10'), null);
});

test('a quoted value stays text exactly as written', () => {
  const p = one('part_no = "0042"; // [text]');
  assert.deepEqual(pick(p, 'type', 'value', 'quoted'), { type: 'string', value: '0042', quoted: true });
  assert.equal(formatValue(p, '0007'), '"0007"');
  assert.equal(formatValue(one('label = "box 1";'), '42'), '"42"');
});

test('an unquoted [text] value is shown as written', () => {
  const p = one('d = 42.0; // [text]');
  assert.deepEqual(pick(p, 'type', 'value', 'quoted'), { type: 'string', value: '42.0', quoted: false });
  assert.equal(formatValue(p, '43.5'), '43.5');
  assert.equal(formatValue(p, 'abc'), '"abc"');
});

test('only top-level assignments are parameters', () => {
  const code = 'width = 4;\nmodule box() {\n    depth = 3;\n    cube(width);\n}\nheight = 2;\n';
  assert.deepEqual(flat(code).map((p) => p.name), ['width', 'height']);
});

test('braces inside strings and comments do not nest', () => {
  assert.deepEqual(flat('a = "{"; // {\n/* { */\nb = 2;\n').map((p) => p.name), ['a', 'b']);
});

test('a quoted value may contain ; and //', () => {
  const code = 'label = "a;b // c"; // note';
  const p = one(code);
  assert.deepEqual(pick(p, 'value', 'label'), { value: 'a;b // c', label: 'note' });
  assert.equal(apply(code, valueEdit(code, p, '"z"')), 'label = "z"; // note');
});

test('a change goes to the parameter line, not to a same-named line above it', () => {
  const code = 'module a() {\n    size = 1;\n}\nsize = 10;\n';
  const p = one(code);
  assert.equal(p.line, 4);
  assert.equal(apply(code, valueEdit(code, p, '20')), 'module a() {\n    size = 1;\n}\nsize = 20;\n');
});

test('a change still finds its parameter after lines were added above it', () => {
  const before = 'size = 10;\n';
  const after = '// new first line\nsize = 10;\n';
  assert.equal(apply(after, valueEdit(after, one(before), '20')), '// new first line\nsize = 20;\n');
});

test('a value can be emptied and typed again', () => {
  let code = 'wall = 1;\ncube(wall);\n';
  const p = one(code);
  code = apply(code, valueEdit(code, p, ''));
  assert.equal(code, 'wall = ;\ncube(wall);\n');
  code = apply(code, valueEdit(code, p, '25'));
  assert.equal(code, 'wall = 25;\ncube(wall);\n');
});

test('a value that broke its line can still be replaced', () => {
  const p = one('label = "box"; // note\n');
  const broken = 'label = "box 2""; // note\n';
  assert.equal(apply(broken, valueEdit(broken, p, '"fixed"')), 'label = "fixed"; // note\n');
});

test('a quote typed into a text value is escaped and read back', () => {
  const code = 'label = "box";\n';
  const written = formatValue(one(code), 'box 2"');
  assert.equal(written, '"box 2\\""');
  const after = apply(code, valueEdit(code, one(code), written));
  assert.equal(after, 'label = "box 2\\"";\n');
  assert.equal(one(after).value, 'box 2"');
});

test('a backslash at the end of a text value cannot swallow the closing quote', () => {
  assert.equal(formatValue(one('label = "box";'), 'a\\'), '"a\\\\"');
});

test('escapes already written in the code are left alone', () => {
  const p = one('s = "a\\nb\\\\c";');
  assert.equal(p.value, 'a\\nb\\\\c');
  assert.equal(formatValue(p, p.value), p.raw);
});
