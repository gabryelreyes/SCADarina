# Menus, Fixes and Tests Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the top bar with menus, close the known server, parameter and editor gaps, and put a three-layer test set in place that runs locally with only Docker and on GitHub Actions.

**Architecture:** Tests come first: one script (`tests/run.sh`) builds the image under its own tag, starts it on port 5344 and runs server checks (Python), unit checks (Node) and browser checks (Playwright). Logic that can be pure moves into small import-free modules (`scad-params.js`, `scad-includes.js`, `draft.js`) so it is unit-testable; `editor.js` keeps the editor, a new `params-panel.js` draws the panel, a new `menus.js` draws the menu bar, and `app.js` wires them.

**Tech Stack:** Flask (Python 3, standard library only), plain ES modules, CodeMirror 6 bundle (`scadarina/editor-build/`), Docker, Node 24 `node --test`, Playwright (Chromium), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-26-menus-fixes-tests-design.md`

**One deviation from the spec's order of work:** the browser test harness is set up in Task 1 with two checks for behaviour that already exists, and each later task adds its own check. The spec listed "browser checks" as a late step; doing it this way keeps every page-side task test-first. The total stays at six browser checks.

## Global Constraints

- Branch `feature/menus-fixes-tests`. One topic per commit; each commit must make sense alone to a reviewer of `CameraRick/SCADarina`. Commit subjects use the repo's style: `feat: ...`, `fix: ...`, `test: ...`, `docs: ...`.
- No build step for the app's own JavaScript. New CodeMirror APIs are added to `scadarina/editor-build/entry.js` before use.
- No new runtime dependencies in the image. Test-only files live in `tests/` and `.github/`, never in `scadarina/`.
- Mount points do not change: `/app/models` and `/root/.local/share/OpenSCAD/libraries`.
- The host has Docker and Python 3 but no Node: `tests/run.sh` runs Node and Playwright in containers unless `SCADARINA_TEST_NATIVE_NODE=1`.
- Tests use image tag `scadarina:test`, container name `scadarina-test`, address `http://127.0.0.1:5344`. Never use, stop or rebuild the container `SCADarina` on port 5343 or the image `scadarina:latest`.
- Never write to `scadarina/models/` or `scadarina/libraries/` in the checkout (user data).
- Menus open on click, not hover. The menu bar spans the full window width.
- Help -> About links to `https://github.com/CameraRick/SCADarina`. The version stays `1.2`.
- Pushing `feature/menus-fixes-tests` to `origin` is approved for watching the workflow. If no workflow run starts, stop and ask the user to enable Actions on the fork.
- Run all checks with `tests/run.sh` (all layers) before every commit that changes code; expected last line: `ALL CHECKS PASSED`.

## Review Focus

Inputs the spec implies but does not spell out; each has a test in the task named.

1. A quoted parameter value containing `;` or `//` (`label = "a;b // c";`) is read whole and never half-rewritten. (Task 6)
2. Curly braces inside strings or comments in the parameter section do not hide the parameters after them. (Task 6)
3. A path that escapes through backslashes (`..\x.scad`) or into a sibling folder (`../models_evil/x.scad`) is refused. (Task 2)
4. Browser storage that is full, blocked or holds garbage never breaks the page: no draft is offered and editing works. (Task 11)
5. A symlink inside the models folder that points outside it does not get its target's owner changed at start-up. (Task 4)

---

## File Map

| File | Responsibility |
|---|---|
| `tests/run.sh` (new) | Build, start, run the three layers, clean up |
| `tests/server/test_server.py` (new) | Server checks over HTTP |
| `tests/fixtures/libraries/brokenlib/broken.scad` (new) | Library that produces a message with its own file and line |
| `tests/unit/*.test.js` (new) | Unit checks for the pure modules |
| `tests/browser/` (new) | `package.json`, `package-lock.json`, `playwright.config.js`, `helpers.js`, `app.spec.js` |
| `.github/workflows/tests.yml` (new) | Two jobs: `unit`, `container` |
| `scadarina/static/js/scad-params.js` (new) | Pure: code -> parameter description; value edits |
| `scadarina/static/js/scad-includes.js` (new) | Pure: which `include` / `use` line a library file belongs to |
| `scadarina/static/js/draft.js` (new) | Pure apart from storage: read, write, clear the draft |
| `scadarina/static/js/params-panel.js` (new) | Draws the parameter panel from a description |
| `scadarina/static/js/menus.js` (new) | Menu bar component |
| `scadarina/static/js/help.js` (new) | Help dialogs |
| `scadarina/static/template.scad` (new) | The template shipped with the app |
| `scadarina/static/js/editor.js` | Editor view, markers, saved state, code panel open state |
| `scadarina/static/js/app.js` | Wiring, actions, shortcuts |
| `scadarina/static/js/enginelog.js` | Adds open-state accessors |
| `scadarina/app.py` | Server fixes, `/api/version` |

---

### Task 1: Test harness, checks for existing behaviour, CI

**Files:**
- Create: `tests/run.sh`, `tests/server/test_server.py`, `tests/unit/smoke.test.js`, `tests/browser/package.json`, `tests/browser/package-lock.json`, `tests/browser/playwright.config.js`, `tests/browser/helpers.js`, `tests/browser/app.spec.js`, `.github/workflows/tests.yml`
- Modify: `.gitignore` (add `tests/browser/node_modules/`, `tests/browser/test-results/`, `tests/browser/playwright-report/`)

**Interfaces:**
- Produces: `tests/run.sh [unit] [server] [browser]` (no argument = all three). Environment it reads: `SCADARINA_TEST_NATIVE_NODE=1` (run Node and Playwright on the host), `SCADARINA_TEST_SKIP_BUILD=1` (image `scadarina:test` already exists). Environment it sets for the tests: `SCADARINA_URL`, `SCADARINA_MODELS_DIR` (host path of the throwaway models folder), `SCADARINA_CONTAINER=scadarina-test`.
- Produces in `tests/server/test_server.py`: helpers `request(method, path, body=None) -> (status, headers, bytes)`, `post_json(path, obj)`, `render(code, engine='stable', preview=True)`, `in_container(shell_command) -> str`; one `unittest.TestCase` per topic.
- Produces in `tests/browser/helpers.js`: `gotoApp(page)` (loads the page and waits for the first preview), `openCodeEditor(page)`, `openCode(page, name, code)` (loads code the way a user opens a local file: `page.setInputFiles('#fileInput', { name, mimeType: 'text/plain', buffer })`; the app then fills the editor and the panel and starts a preview), `typeAtEnd(page, text)` (must focus `.cm-content` with `page.focus`, never click it: a click after scrolling lands outside the editor), `getCode(page)` (reads it through `import('/static/js/editor.js')`), `waitForStatus(page, regex)`.

- [ ] **Step 1: Write `tests/run.sh`**

Behaviour, in order: `set -euo pipefail`; resolve the repo root from the script's location; `docker build -t scadarina:test scadarina/` unless skipped; create the models folder with `mktemp -d`; seed it using a throwaway container so the entries are root-owned: `docker run --rm -v "$MODELS":/m alpine sh -c 'echo "cube(1);" > /m/rooted.scad && ln -s /etc/passwd /m/outside-link'`; start `scadarina-test` with `-p 127.0.0.1:5344:5000 -v "$MODELS":/app/models -v "$ROOT/tests/fixtures/libraries":/root/.local/share/OpenSCAD/libraries:ro`; wait up to 30 s for HTTP 200 on `/`; run the requested layers; on exit (trap) stop the container and remove the models folder with `docker run --rm -v "$MODELS":/m alpine rm -rf /m/..?* /m/.[!.]* /m/*` followed by `rmdir`. Layer commands:

```bash
# unit
docker run --rm -v "$ROOT":/repo:ro -w /repo node:24-alpine node --test tests/unit/
# server
python3 -m unittest discover -s "$ROOT/tests/server" -v
# browser (image tag = exact @playwright/test version from tests/browser/package.json)
docker run --rm --network container:scadarina-test -e SCADARINA_URL=http://localhost:5000 \
  -v "$ROOT/tests/browser":/src:ro "mcr.microsoft.com/playwright:v${PW_VERSION}-noble" \
  sh -c 'cp -r /src /work && cd /work && npm ci --no-fund --no-audit && npx playwright test --reporter=list'
```

The browser files are mounted read-only and copied inside the container, so no root-owned `node_modules` appears in the checkout.

With `SCADARINA_TEST_NATIVE_NODE=1` the unit and browser commands run on the host instead (`node --test tests/unit/`; `cd tests/browser && npm ci && npx playwright install --with-deps chromium && npx playwright test`) with `SCADARINA_URL=http://127.0.0.1:5344`. Print `ALL CHECKS PASSED` as the last line only if every requested layer succeeded.

- [ ] **Step 2: Write the server checks for behaviour that already works**

```python
class PageTests(unittest.TestCase):
    def test_page_and_editor_bundle_are_served(self):
        status, _, body = request('GET', '/')
        self.assertEqual(status, 200); self.assertIn(b'id="editor"', body)
        status, headers, body = request('GET', '/static/js/vendor/codemirror.bundle.js')
        self.assertEqual(status, 200); self.assertGreater(len(body), 100_000)

class RenderTests(unittest.TestCase):
    def test_small_model_renders_on_both_engines(self):
        for engine in ('stable', 'nightly'):
            status, _, body = render('cube(5);\n', engine)
            self.assertEqual(status, 200, engine); self.assertGreater(len(body), 80, engine)
    def test_broken_model_reports_its_line(self):
        status, _, body = render('cube(10);\ntranslate([1,2,3]) {\n  sphere(r=5\n}\n')
        self.assertEqual(status, 500)
        self.assertEqual(json.loads(body)['diagnostics'][0], {'line': 4, 'severity': 'error', 'message': 'Parser error: syntax error'})
    def test_warnings_arrive_with_a_successful_render(self):
        status, headers, _ = render('x = undefinedfn(3);\ncube(y);\ncube(5);\n')
        self.assertEqual(status, 200)
        self.assertEqual([d['line'] for d in json.loads(headers['X-Scad-Diagnostics'])], [1, 2])

class SaveTests(unittest.TestCase):
    def test_save_create_then_flags(self):
        name = f'save-{uuid.uuid4().hex[:8]}'
        self.assertEqual(post_json('/api/models', {'filename': name, 'code': 'a', 'must_exist': True})[0], 404)
        status, _, body = post_json('/api/models', {'filename': name, 'code': 'a'})
        self.assertEqual((status, json.loads(body)['path']), (200, f'{name}.scad'))
        self.assertEqual(post_json('/api/models', {'filename': name, 'code': 'b', 'overwrite': False})[0], 409)
        self.assertEqual(post_json('/api/models', {'filename': name, 'code': 'c', 'must_exist': True})[0], 200)
    def test_save_into_subfolder(self):
        status, _, body = post_json('/api/models', {'filename': 'sub/deep', 'code': 'x'})
        self.assertEqual((status, json.loads(body)['path']), (200, 'sub/deep.scad'))
    def test_parent_path_is_refused(self):
        status, _, body = post_json('/api/models', {'filename': '../escape.scad', 'code': 'x'})
        self.assertNotEqual(status, 200); self.assertEqual(json.loads(body)['error'], 'Invalid path')
```

- [ ] **Step 3: Write the unit smoke test and the two browser checks**

`tests/unit/smoke.test.js`: one test asserting `1 + 1 === 2`, so the layer runs before real modules exist (deleted in Task 5).

`tests/browser/package.json`: private, `"type": "module"`, one dev dependency `@playwright/test` pinned to an exact version (no caret); generate the lock file in a `node:24-alpine` container. `playwright.config.js`: `use.baseURL = process.env.SCADARINA_URL`, Chromium only, `workers: 1`, `timeout: 180_000`, `retries: 0`.

```js
test('the page loads and the default model previews', async ({ page }) => {
  await gotoApp(page);
  await expect(page.locator('#status')).toContainText('PREVIEW ONLY');
  await expect(page.locator('.cm-editor')).toBeAttached();
});

test('typing marks the file modified and Ctrl+S saves it', async ({ page }) => {
  await gotoApp(page); await openCodeEditor(page);
  await typeAtEnd(page, '\n// browser edit');
  await expect(page.locator('#file-title')).toHaveClass(/modified/);
  page.once('dialog', (d) => d.accept('browser-save'));
  await page.keyboard.press('Control+s');
  await waitForStatus(page, /Saved browser-save\.scad/);
  await expect(page.locator('#file-title')).not.toHaveClass(/modified/);
  await expect(page.locator('#file-title')).toHaveText('browser-save.scad');
});
```

- [ ] **Step 4: Run everything**

Run: `tests/run.sh`
Expected: all three layers pass; last line `ALL CHECKS PASSED`.

- [ ] **Step 5: Write `.github/workflows/tests.yml`**

Triggers: `push`, `pull_request`. Job `unit`: checkout, setup-node 24, `SCADARINA_TEST_NATIVE_NODE=1 SCADARINA_TEST_SKIP_BUILD=1 tests/run.sh unit` (the `unit` layer must not need the image or the container: `run.sh` builds and starts only when `server` or `browser` is requested). Job `container`: checkout, setup-node 24, buildx with `docker/build-push-action` (`context: scadarina`, `load: true`, `tags: scadarina:test`, GitHub Actions cache), then `SCADARINA_TEST_NATIVE_NODE=1 SCADARINA_TEST_SKIP_BUILD=1 tests/run.sh server browser`; upload `tests/browser/test-results` as an artifact on failure. Use the current major versions of the actions.

- [ ] **Step 6: Commit, push, watch the run**

```bash
git add tests .github .gitignore
git commit -m "test: Add server, unit and browser checks with a GitHub Actions workflow"
git push
gh run watch --exit-status $(gh run list --branch feature/menus-fixes-tests --limit 1 --json databaseId -q '.[0].databaseId')
```

Expected: both jobs green. If `gh run list` is empty two minutes after the push, stop and ask the user to enable Actions on the fork.

---

### Task 2: Strict "inside /models" check

**Files:** Modify `scadarina/app.py` (`get_safe_path`), `tests/server/test_server.py`

- [ ] **Step 1: Write the failing tests**

```python
class PathTests(unittest.TestCase):
    def test_sibling_folder_is_refused(self):
        status, _, body = post_json('/api/models', {'filename': '../models_evil/x.scad', 'code': 'x'})
        self.assertNotEqual(status, 200); self.assertEqual(json.loads(body)['error'], 'Invalid path')
        self.assertEqual(in_container('test -e /app/models_evil && echo yes || echo no').strip(), 'no')
    def test_backslash_escape_is_refused(self):
        status, _, _ = post_json('/api/models', {'filename': '..\\x.scad', 'code': 'x'})
        self.assertNotEqual(status, 200)
        self.assertEqual(in_container('test -e /app/x.scad && echo yes || echo no').strip(), 'no')
    def test_listing_a_sibling_folder_is_refused(self):
        self.assertNotEqual(request('GET', '/api/models?path=../models_evil')[0], 200)
```

- [ ] **Step 2: Run** `tests/run.sh server` — expected: `test_sibling_folder_is_refused` fails (the file is created).
- [ ] **Step 3: Change `get_safe_path(rel_path) -> str`** so a path is accepted only if it equals the models folder or starts with the models folder plus a path separator; backslashes are treated as separators before the check. It still raises `ValueError("Invalid path")`.
- [ ] **Step 4: Run** `tests/run.sh server` — expected: pass.
- [ ] **Step 5: Commit** `fix: Refuse paths in sibling folders of the models folder`

---

### Task 3: Temporary render files

**Files:** Modify `scadarina/app.py` (`render_scad`, start-up), `tests/server/test_server.py`

- [ ] **Step 1: Write the failing tests**

```python
class CleanupTests(unittest.TestCase):
    def test_no_render_file_is_left_behind(self):
        for code in ('cube(5);\n', 'cube(\n'):
            render(code)
        self.assertEqual(in_container('ls /tmp/scad_work | wc -l').strip(), '0')
    def test_the_whole_stl_still_arrives(self):
        status, _, body = render('sphere(20, $fn=64);\n', 'stable', preview=False)
        self.assertEqual(status, 200)
        self.assertTrue(body.startswith(b'solid')); self.assertTrue(body.rstrip().endswith(b'endsolid OpenSCAD_Model'))
```

- [ ] **Step 2: Run** `tests/run.sh server` — expected: the first test fails with a count above 0.
- [ ] **Step 3: Implement.** In `render_scad`, the STL is deleted once its bytes have been handed to the response, on every exit path. At import time, after `os.makedirs(UPLOAD_DIR, ...)`, every file in `UPLOAD_DIR` is removed. Keep the headers `X-Scad-Log-Id` and `X-Scad-Diagnostics` and the `application/sla` type.
- [ ] **Step 4: Run** `tests/run.sh server` — expected: pass.
- [ ] **Step 5: Commit** `fix: Remove the render output once it has been sent`

---

### Task 4: Files owned by the owner of the models folder

**Files:** Modify `scadarina/app.py`, `tests/server/test_server.py`

**Interfaces:**
- Produces in `app.py`: `adopt_owner(path)` (gives one existing path the models folder's uid and gid) and `adopt_existing()` (start-up pass). Both do nothing unless the process runs as root and the models folder is owned by a non-root user, never follow symlinks (`follow_symlinks=False`), and swallow `OSError`.

- [ ] **Step 1: Write the failing tests** (`run.sh` already seeds a root-owned `rooted.scad` and the symlink `outside-link -> /etc/passwd`)

```python
class OwnershipTests(unittest.TestCase):
    def setUp(self):
        self.root = os.environ['SCADARINA_MODELS_DIR']; self.owner = os.stat(self.root).st_uid
    def owner_of(self, rel): return os.lstat(os.path.join(self.root, rel)).st_uid
    def test_saved_file_and_new_folders_belong_to_the_folder_owner(self):
        post_json('/api/models', {'filename': 'own/deeper/file', 'code': 'x'})
        for rel in ('own', 'own/deeper', 'own/deeper/file.scad'):
            self.assertEqual(self.owner_of(rel), self.owner, rel)
    def test_new_folder_and_stl_copy_belong_to_the_folder_owner(self):
        post_json('/api/models/folder', {'path': '', 'name': 'made'})
        upload('/api/models/export', 'copy.stl', b'solid x\nendsolid x\n')   # multipart helper, add it
        upload('/api/models/upload', 'up.scad', b'cube(1);', {'path': ''})
        for rel in ('made', '_export', '_export/copy.stl', 'up.scad'):
            self.assertEqual(self.owner_of(rel), self.owner, rel)
    def test_root_owned_entries_are_adopted_at_start_up(self):
        self.assertEqual(self.owner_of('rooted.scad'), self.owner)
    def test_symlink_target_outside_the_folder_keeps_its_owner(self):
        self.assertEqual(in_container('stat -c %u /etc/passwd').strip(), '0')
```

- [ ] **Step 2: Run** `tests/run.sh server` — expected: the first three fail (owner 0).
- [ ] **Step 3: Implement** `adopt_owner` and `adopt_existing`; call `adopt_owner` for every file and every folder created in `save_model_file`, `upload_to_folder`, `create_model_folder` and `save_exported_stl` (including folders `os.makedirs` created on the way, from the models folder downwards), and `adopt_existing()` once at import time.
- [ ] **Step 4: Run** `tests/run.sh server` — expected: pass.
- [ ] **Step 5: Commit** `fix: Give files written by the app the owner of the models folder`

---

### Task 5: Parameter reading as a pure module

Moves behaviour without changing it. The two fixes come in Task 6.

**Files:**
- Create: `scadarina/static/js/scad-params.js`, `scadarina/static/js/params-panel.js`, `scadarina/static/template.scad`, `tests/unit/scad-params.test.js`
- Modify: `scadarina/static/js/editor.js`, `scadarina/static/js/app.js`
- Delete: `tests/unit/smoke.test.js`

**Interfaces:**
- Produces in `scad-params.js` (no imports, no DOM):
  - `parseParameters(code: string) -> { groups: Group[], color: string | null }`
  - `Group = { title: string | null, params: Param[] }` (`title` is `null` for parameters before the first group header; that group is present only if it has parameters)
  - `Param = { name, type: 'number'|'slider'|'bool'|'string'|'dropdown'|'vector'|'color', value, raw: string, quoted: boolean, label: string, line: number (1-based), range?: {min, step, max}, step?: string, options?: {value, label}[] }`
  - `formatValue(param: Param, input: string | number | boolean | number[]) -> string` (the text to write into the code)
  - `valueEdit(code: string, param: Param, newRaw: string) -> { from: number, to: number, insert: string } | null`
  - `color` is the hex value of the last colour parameter, or `null`.
- Produces in `params-panel.js`: `initParamsPanel({ container }, { onParamChange, onColorChange })`, `refreshParameters()` (reads the code, redraws, calls `onColorChange(color)` when the description has one), `getCurrentParameters() -> object`, `setParamsMeshMode(enabled: boolean, format = '3D')` (while enabled the panel shows the "file loaded (no SCAD parameters)" notice and `refreshParameters()` does nothing).
- Produces in `editor.js`: `applyValueEdit(edit: {from, to, insert})` (dispatches the change flagged as a parameter edit, as `updateCodeText` did). Removed exports: `parseParameters`, `createStepper`, `updateCodeText`, `getCurrentParameters`, `setCurrentParameters`, `setStlMode`.
- `app.js` calls `refreshParameters()` wherever it called `parseParameters()`, and `setParamsMeshMode` where it called the editor's `setStlMode`. The `onParamChange` and `onColorChange` callbacks move from `initEditor` to `initParamsPanel`.

- [ ] **Step 1: Add the template.** Copy `/home/greyes/SCADarina/scadarina/models/template.scad` (git-ignored, exists only in the main checkout) to `scadarina/static/template.scad` unchanged.

- [ ] **Step 2: Write the failing tests** (`tests/unit/scad-params.test.js`)

```js
const flat = (code) => parseParameters(code).groups.flatMap((g) => g.params);
const one = (code) => flat(code)[0];

test('number: the decimals set the step', () => {
  assert.deepEqual(pick(one('wall = 2.4;'), 'name', 'type', 'value', 'step', 'line'),
    { name: 'wall', type: 'number', value: 2.4, step: '0.1', line: 1 });
  assert.equal(one('n = 3;').step, '1');
});
test('slider: min:max and min:step:max', () => {
  assert.deepEqual(one('w = 40; // [10:5:100]').range, { min: 10, step: 5, max: 100 });
  assert.deepEqual(one('w = 40; // [10:100]').range, { min: 10, step: 1, max: 100 });
  assert.equal(one('w = 40; // [10:100]').type, 'slider');
});
test('checkbox', () => assert.deepEqual(pick(one('on = true;'), 'type', 'value'), { type: 'bool', value: true }));
test('dropdown, plain and labelled', () => {
  assert.deepEqual(one('c = "round"; // [round, sharp]').options, [{ value: 'round', label: 'round' }, { value: 'sharp', label: 'sharp' }]);
  assert.deepEqual(one('q = 32; // [16:Draft, 32:Normal]').options, [{ value: '16', label: 'Draft' }, { value: '32', label: 'Normal' }]);
});
test('vector with a step', () => assert.deepEqual(pick(one('s = [40, 30, 15]; // 1'), 'type', 'value', 'step'), { type: 'vector', value: [40, 30, 15], step: '1' }));
test('colour', () => {
  assert.deepEqual(pick(one('c = "#f09c2a";'), 'type', 'value'), { type: 'color', value: '#f09c2a' });
  assert.equal(parseParameters('c = "#f09c2a";').color, '#f09c2a');
});
test('text', () => assert.deepEqual(pick(one('label = "box 1";'), 'type', 'value', 'quoted'), { type: 'string', value: 'box 1', quoted: true }));
test('label: comment above, then trailing comment, then the name', () => {
  assert.equal(one('// above\nx = 1; // after').label, 'above');
  assert.equal(one('x = 1; // after').label, 'after');
  assert.equal(one('x = 1;').label, 'x');
});
test('expressions, multi-line values and $ variables are not parameters', () =>
  assert.deepEqual(flat('a = b * 2;\n$fn = 64;\nv = [\n 1,\n 2\n];\n').map((p) => p.name), []));
test('the template gives 5 groups and 14 parameters, nothing from the hidden part', () => {
  const { groups } = parseParameters(readFileSync(new URL('../../scadarina/static/template.scad', import.meta.url), 'utf8'));
  assert.deepEqual(groups.map((g) => g.title), ['Part', 'Dimensions', 'Lid', 'Label', 'Appearance']);
  assert.equal(groups.flatMap((g) => g.params).length, 14);
  assert.ok(!groups.flatMap((g) => g.params).some((p) => ['eps', 'lip_wall', 'r'].includes(p.name)));
});
test('valueEdit replaces only the value', () => {
  const code = '// size\nsize = 10; // [1:50]\ncube(size);\n';
  const edit = valueEdit(code, one(code), '25');
  assert.equal(code.slice(0, edit.from) + edit.insert + code.slice(edit.to), '// size\nsize = 25; // [1:50]\ncube(size);\n');
});
```

(`pick(obj, ...keys)` is a three-line local helper.)

- [ ] **Step 3: Run** `tests/run.sh unit` — expected: fails, module not found.
- [ ] **Step 4: Implement `scad-params.js`** by moving the reading rules out of `parseParameters()` in `editor.js` (the block from "OpenSCAD Customizer" down to the `type === 'unknown'` check) without changing them.
- [ ] **Step 5: Run** `tests/run.sh unit` — expected: pass.
- [ ] **Step 6: Create `params-panel.js`** from the drawing half of `parseParameters()` and `createStepper()`; each control writes through `applyValueEdit(valueEdit(getCode(), param, formatValue(param, input)))`. Update `editor.js` and `app.js` as listed under Interfaces.
- [ ] **Step 7: Run** `tests/run.sh` — expected: all layers pass (the browser checks cover that the panel still renders and the page still works).
- [ ] **Step 8: Commit** `refactor: Split reading parameters from drawing the panel`

---

### Task 6: Parameter fixes

**Files:** Modify `scadarina/static/js/scad-params.js`, `tests/unit/scad-params.test.js`

- [ ] **Step 1: Write the failing tests**

```js
test('a quoted value stays text exactly as written', () => {
  const p = one('part_no = "0042"; // [text]');
  assert.deepEqual(pick(p, 'type', 'value', 'quoted'), { type: 'string', value: '0042', quoted: true });
  assert.equal(formatValue(p, '0007'), '"0007"');
});
test('an unquoted [text] value is shown as written', () => {
  const p = one('d = 42.0; // [text]');
  assert.deepEqual(pick(p, 'type', 'value', 'quoted'), { type: 'string', value: '42.0', quoted: false });
  assert.equal(formatValue(p, '43.5'), '43.5');
  assert.equal(formatValue(p, 'abc'), '"abc"');
});
test('only top-level assignments are parameters', () =>
  assert.deepEqual(flat('width = 4;\nmodule box() {\n    depth = 3;\n    cube(width);\n}\nheight = 2;\n').map((p) => p.name), ['width', 'height']));
test('braces inside strings and comments do not nest', () =>
  assert.deepEqual(flat('a = "{"; // {\n/* { */\nb = 2;\n').map((p) => p.name), ['a', 'b']));
test('a quoted value may contain ; and //', () => {
  const p = one('label = "a;b // c"; // note');
  assert.deepEqual(pick(p, 'value', 'label'), { value: 'a;b // c', label: 'note' });
  const code = 'label = "a;b // c"; // note';
  const edit = valueEdit(code, p, '"z"');
  assert.equal(code.slice(0, edit.from) + edit.insert + code.slice(edit.to), 'label = "z"; // note');
});
test('a change goes to the parameter line, not to a same-named line above it', () => {
  const code = 'module a() {\n    size = 1;\n}\nsize = 10;\n';
  const p = one(code); assert.equal(p.line, 4);
  const edit = valueEdit(code, p, '20');
  assert.equal(code.slice(0, edit.from) + edit.insert + code.slice(edit.to), 'module a() {\n    size = 1;\n}\nsize = 20;\n');
});
```

- [ ] **Step 2: Run** `tests/run.sh unit` — expected: the six new tests fail.
- [ ] **Step 3: Implement.** Track curly-brace depth while reading, skipping string and comment content; accept assignments only at depth 0. Read a value up to the first `;` that is outside a string. `quoted` values keep their text; `formatValue` re-quotes them. For an unquoted `[text]` value, `formatValue` writes numbers bare and anything else quoted (today's rule). `valueEdit` works from `param.line`.
- [ ] **Step 4: Run** `tests/run.sh` — expected: all layers pass.
- [ ] **Step 5: Commit** `fix: Keep quoted parameter values as text and ignore assignments inside modules`

---

### Task 7: Status messages are text

**Files:** Modify `scadarina/static/js/app.js` (`setStatus`, the preview notice), `scadarina/static/js/params-panel.js` (`setParamsMeshMode`), `scadarina/static/css/style.css`, `tests/browser/app.spec.js`

**Interfaces:**
- Produces: `setStatus(text, isError = false, persistent = false, detail = '')`. `text` and `detail` are set as text. `detail` is a second, smaller italic line (class `status-detail`).

- [ ] **Step 1: Extend the save check** (in 'typing marks the file modified and Ctrl+S saves it', after the first save):

```js
page.once('dialog', (d) => d.accept('<i>markup<i>'));
await page.keyboard.press('Control+Shift+s');
await waitForStatus(page, /Saved <i>markup<i>\.scad/);
await expect(page.locator('#status i')).toHaveCount(0);
```

- [ ] **Step 2: Run** `tests/run.sh browser` — expected: fails, `#status i` has 2 elements.
- [ ] **Step 3: Implement.** The preview notice becomes `setStatus('PREVIEW ONLY', false, true, 'click `full render` for final quality')`. `setParamsMeshMode` builds its notice with `textContent`.
- [ ] **Step 4: Run** `tests/run.sh browser` — expected: pass.
- [ ] **Step 5: Commit** `fix: Show status messages as text, not markup`

---

### Task 8: Markers clear when their line is edited

**Files:** Modify `scadarina/editor-build/entry.js` (export `forEachDiagnostic` from `@codemirror/lint`), `scadarina/static/js/editor.js`, `tests/browser/app.spec.js`

- [ ] **Step 1: Write the failing check**

```js
test('an error gets a marker that clears when its line is edited', async ({ page }) => {
  await gotoApp(page); await openCodeEditor(page);
  await openCode(page, 'broken.scad', 'cube(10);\ntranslate([1,2,3]) {\n  sphere(r=5\n}\n');   // OpenSCAD reports line 4
  await waitForStatus(page, /^Error/);
  await expect(page.locator('.cm-lint-marker-error')).toHaveCount(1);
  await typeAtEnd(page, ' ');                         // lands on the empty line 5: the marked line 4 is untouched
  await expect(page.locator('.cm-lint-marker-error')).toHaveCount(1);
  await page.keyboard.press('ArrowUp'); await page.keyboard.type(' ');   // now on the marked line
  await expect(page.locator('.cm-lint-marker-error')).toHaveCount(0);
});
```

- [ ] **Step 2: Run** `tests/run.sh browser` — expected: fails on the last line (count stays 1).
- [ ] **Step 3: Implement** in the editor's update listener: after a document change, drop every diagnostic whose line was touched by the change and keep the rest (`forEachDiagnostic` to read them, `setDiagnostics` to write).
- [ ] **Step 4: Run** `tests/run.sh` — expected: pass (the image is rebuilt because `entry.js` changed).
- [ ] **Step 5: Commit** `fix: Clear an error marker when its line is edited`

---

### Task 9: Errors inside library files

**Files:**
- Create: `scadarina/static/js/scad-includes.js`, `tests/unit/scad-includes.test.js`, `tests/fixtures/libraries/brokenlib/broken.scad`
- Modify: `scadarina/app.py` (`parse_diagnostics`), `scadarina/static/js/editor.js` (`setEditorDiagnostics`), `tests/server/test_server.py`

**Interfaces:**
- Server: a diagnostic about another file is `{ 'severity', 'message', 'file': str, 'fileLine': int }` with no `'line'`. `file` is the path as OpenSCAD printed it, cut after the last `libraries/` if that occurs, otherwise its base name. The limit of 15 diagnostics covers both kinds together.
- Produces in `scad-includes.js`: `includeLineFor(code: string, file: string) -> number | null` (1-based line of the `include <p>` / `use <p>` statement whose path `p` is a trailing part of `file`; if none matches, the first `include` / `use` line; `null` if the code has none).
- `setEditorDiagnostics(items)` accepts both kinds; for a library item the marker text is `` `${file} line ${fileLine}: ${message}` `` on the line `includeLineFor` returns, and no marker when it returns `null`.

- [ ] **Step 1: Write the fixture** `tests/fixtures/libraries/brokenlib/broken.scad`:

```scad
module broken_part() {
    cube(undefined_size);
}
```

For the model `use <brokenlib/broken.scad>\nbroken_part();\ncube(1);\n` both engines print (checked on the current image; the nightly engine quotes the name with `"`):

```
WARNING: Ignoring unknown variable 'undefined_size' in file ../root/.local/share/OpenSCAD/libraries/brokenlib/broken.scad, line 2
```

- [ ] **Step 2: Write the failing tests**

```python
def test_library_problem_is_reported_with_its_file(self):          # in RenderTests
    status, headers, _ = render('use <brokenlib/broken.scad>\nbroken_part();\ncube(1);\n')
    self.assertEqual(status, 200)
    items = [d for d in json.loads(headers['X-Scad-Diagnostics']) if 'file' in d]
    self.assertEqual([(d['file'], d['fileLine'], 'line' in d) for d in items], [('brokenlib/broken.scad', 2, False)])
```

```js
const code = '// box\ninclude <BOSL2/std.scad>\nuse <brokenlib/broken.scad>\ncube(1);\n';
test('matches the statement whose path ends the file path', () => assert.equal(includeLineFor(code, 'brokenlib/broken.scad'), 3));
test('falls back to the first include or use line', () => assert.equal(includeLineFor(code, 'other/deep.scad'), 2));
test('no include or use line: null', () => assert.equal(includeLineFor('cube(1);\n', 'x.scad'), null));
test('statements in comments are ignored', () => assert.equal(includeLineFor('// use <a.scad>\nuse <a.scad>\n', 'a.scad'), 2));
```

- [ ] **Step 3: Run** `tests/run.sh unit server` — expected: the new tests fail.
- [ ] **Step 4: Implement** the three pieces listed under Interfaces.
- [ ] **Step 5: Run** `tests/run.sh` — expected: pass.
- [ ] **Step 6: Commit** `feat: Mark problems inside library files on their include line`

---

### Task 10: Parameter panel follows typing

**Files:** Modify `scadarina/static/js/editor.js`, `scadarina/static/js/params-panel.js`, `scadarina/static/js/app.js`, `tests/browser/app.spec.js`

**Interfaces:**
- `initEditor` callbacks gain `onCodeIdle()`: called 500 ms after the last change typed into the editor; never for parameter edits (`applyValueEdit`) and never after `setCode`.
- `refreshParameters()` keeps the open or closed state of each group (by title) and the panel's scroll position across a rebuild.

- [ ] **Step 1: Write the failing check**

```js
test('the parameter panel follows typing without leaving the editor', async ({ page }) => {
  await gotoApp(page); await openCodeEditor(page);
  await openCode(page, 'live.scad', '// size\nsize = 10;\ncube(size);\n');
  await expect(page.locator('#controls-container .param-item')).toHaveCount(1);
  await page.focus('.cm-content'); await page.keyboard.press('Control+Home');
  await page.keyboard.type('// tall\nheight = 5;\n');
  await expect(page.locator('#controls-container .param-item')).toHaveCount(2);   // editor still focused
  await expect(page.locator('.cm-content')).toBeFocused();
});
```

- [ ] **Step 2: Run** `tests/run.sh browser` — expected: fails, count stays 1.
- [ ] **Step 3: Implement.** `app.js` passes `onCodeIdle: refreshParameters`. No render is started.
- [ ] **Step 4: Run** `tests/run.sh browser` — expected: pass.
- [ ] **Step 5: Commit** `feat: Update the parameter panel while typing`

---

### Task 11: Draft in the browser

**Files:**
- Create: `scadarina/static/js/draft.js`, `tests/unit/draft.test.js`
- Modify: `scadarina/static/js/editor.js`, `scadarina/static/js/app.js`, `scadarina/static/index.html`, `scadarina/static/css/style.css`, `tests/browser/app.spec.js`

**Interfaces:**
- Produces in `draft.js` (storage key `scadarina_draft`; `storage` defaults to `globalThis.localStorage`):
  - `readDraft(storage?) -> { code: string, path: string | null, name: string, savedAt: number } | null` (`null` for missing, unreadable or malformed data)
  - `writeDraft({ code, path, name }, storage?) -> boolean` (`false`, never an exception, when storage fails)
  - `clearDraft(storage?) -> void`
- `setCode(code, { unsaved = false } = {})` in `editor.js`: with `unsaved: true` the code counts as modified and as edited by hand.
- Markup: `#draft-bar` (hidden by default) above `#editor-container`, containing `#draft-bar-text`, `#draftRestoreBtn` ("restore draft"), `#draftDiscardBtn` ("discard").

Rules in `app.js`: on every change of the code or of its saved state (`onCodeChange`, which also fires after a save and after another file is loaded): if an offer is open do nothing; else if `hasUnsavedEdits()` write the draft 1 s after the last change (`path` = `editorFilePath`, `name` = the file title text); else cancel a pending write and clear the draft. On load, if `readDraft()` returns one: open the code editor panel and show the bar with `Unsaved draft of ${name} from ${time}. New edits are not kept as a draft until you choose.` Restore: `setCode(draft.code, { unsaved: true })`, `editorFilePath = draft.path`, file title = `draft.name`, refresh parameters, preview. Discard: `clearDraft()`. Both hide the bar.

- [ ] **Step 1: Write the failing unit tests**

```js
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
test('write, read, clear', () => {
  const s = memory();
  assert.equal(writeDraft({ code: 'cube(1);', path: 'a/b.scad', name: 'b.scad' }, s), true);
  assert.deepEqual(pick(readDraft(s), 'code', 'path', 'name'), { code: 'cube(1);', path: 'a/b.scad', name: 'b.scad' });
  assert.equal(typeof readDraft(s).savedAt, 'number');
  clearDraft(s); assert.equal(readDraft(s), null);
});
test('storage that throws never breaks the caller', () => {
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('blocked'); } };
  assert.equal(writeDraft({ code: 'x', path: null, name: 'n' }, broken), false);
  assert.equal(readDraft(broken), null); clearDraft(broken);
});
test('garbage in storage is not a draft', () => {
  for (const value of ['not json', '{"code":5}', 'null', '[]']) {
    const s = memory(); s.setItem('scadarina_draft', value); assert.equal(readDraft(s), null, value);
  }
});
```

- [ ] **Step 2: Write the failing browser check**

```js
test('a draft is offered after a reload and can be restored', async ({ page }) => {
  await gotoApp(page); await openCodeEditor(page);
  await typeAtEnd(page, '\n// keep me');
  await page.waitForTimeout(1500);                        // draft is written 1 s after the last change
  page.once('dialog', (d) => d.accept());                 // leave-page warning, if the browser shows one
  await page.reload(); await page.waitForSelector('.cm-editor');
  await expect(page.locator('#draft-bar')).toBeVisible();
  expect(await getCode(page)).not.toContain('// keep me');   // nothing restored silently
  await typeAtEnd(page, '\n// typed while the offer is open');
  await page.waitForTimeout(1500);
  const stored = await page.evaluate(() => localStorage.getItem('scadarina_draft'));
  expect(stored).toContain('// keep me'); expect(stored).not.toContain('typed while');
  await page.click('#draftRestoreBtn');
  expect(await getCode(page)).toContain('// keep me');
  await expect(page.locator('#draft-bar')).toBeHidden();
  await expect(page.locator('#file-title')).toHaveClass(/modified/);
});
```

- [ ] **Step 3: Run** `tests/run.sh unit browser` — expected: the new tests fail.
- [ ] **Step 4: Implement** `draft.js`, the `unsaved` option of `setCode`, the bar and the rules above.
- [ ] **Step 5: Run** `tests/run.sh` — expected: pass.
- [ ] **Step 6: Commit** `feat: Keep unsaved code as a draft in the browser`

---

### Task 12: Menu bar

**Files:**
- Create: `scadarina/static/js/menus.js`
- Modify: `scadarina/static/index.html`, `scadarina/static/css/style.css`, `scadarina/static/js/app.js`, `scadarina/static/js/editor.js`, `scadarina/static/js/enginelog.js`, `tests/browser/helpers.js`, `tests/browser/app.spec.js`

**Interfaces:**
- Produces in `menus.js`: `initMenuBar(barEl: HTMLElement, menus: Menu[]) -> { refresh(): void, close(): void }`
  - `Menu = { id: string, label: string, items: Item[] }`
  - `Item = { type: 'item'|'check'|'radio'|'separator', id?, label?, shortcut?, action?: () => void, checked?: () => boolean, enabled?: () => boolean }`
  - `checked` and `enabled` are evaluated every time a menu opens.
  - DOM contract (used by the tests): title buttons `button.menu-title[data-menu="<id>"]`; entries `button.menu-item[data-item="<id>"]` with `role` `menuitem` / `menuitemcheckbox` / `menuitemradio`, `aria-checked`, and the `disabled` attribute.
- Produces in `editor.js`: `setCodePanelOpen(open: boolean)`, `isCodePanelOpen() -> boolean`. `initEditor` no longer takes `toggleCodeBtn`.
- Produces in `enginelog.js`: `isEngineLogOpen() -> boolean`, `setEngineLogOpen(open: boolean)`.
- Entry ids: `file-new-template`, `file-open`, `file-save`, `file-save-as`, `file-export-stl`, `file-copy-stl`, `render-preview`, `render-full`, `render-stop`, `render-engine-stable`, `render-engine-nightly`, `view-parameters`, `view-code`, `view-engine-log`. Help entries come in Task 13.
- Bar buttons: `#previewBtn` (new), `#renderBtn` (kept).
- Storage keys: `scadarina_engine` (existing), `scadarina_log_open` (existing), `scadarina_copy_stl`, `scadarina_view_parameters`, `scadarina_view_code` (new; values `'1'` / `'0'`).
- Labels and shortcuts exactly as in the spec's menu table.

Removed: the second toolbar row, the engine dropdown, `#saveCopyServerChk`, `#saveServerBtn`, `#saveAsServerBtn`, `#downloadBtn`, the "open file" label (the hidden `#fileInput` stays and is clicked by `file-open`), `#code-toggle-bar` with both buttons, `alignCodeToggleBar()`.

Layout: one CSS variable `--menu-bar-height: 34px` on `:root`; `#top-header` spans `left: 0; right: 0` at that height; `#sidebar-left`, `#sidebar-right` and `#main-column` start below it and use `calc(100vh - var(--menu-bar-height))`.

Actions (functions in `app.js`): `newFromTemplate()` (asks via `confirmDiscardEdits('the template')`, fetches `/static/template.scad`, then as when opening a local file: not a mesh file, `setCode`, `editorFilePath = null`, no active server file, `loadedFileName = 'model'`, file title `template`, refresh parameters, preview); `exportStl()` (today's `downloadBtn` handler); `previewRender()` (what Ctrl+Enter does); `stopRender()` (`cancelRender()` then `setStatus('render stopped.')`); `setParametersPanelOpen(open)`. Greyed out: `file-save`, `file-save-as`, `render-preview`, `render-full` and both bar buttons while a mesh file is shown; `render-stop` unless `activeRender` is set.

- [ ] **Step 1: Update the helper and write the failing checks.** `openCodeEditor(page)` becomes: click `[data-menu="view"]`, then `[data-item="view-code"]` if its `aria-checked` is `false`. Add `menu(page, menuId, itemId)` (opens the menu, clicks the entry).

```js
test('File -> New from template fills the parameter panel, which follows typing', async ({ page }) => {
  await gotoApp(page);
  await menu(page, 'file', 'file-new-template');
  await waitForStatus(page, /PREVIEW ONLY/);
  await expect(page.locator('#controls-container details')).toHaveCount(5);
  await expect(page.locator('#controls-container .param-item')).toHaveCount(14);
  await expect(page.locator('#file-title')).toHaveText('template');
  await openCodeEditor(page);                                   // the panel follows typing (moved here from Task 10)
  await page.focus('.cm-content'); await page.keyboard.press('Control+Home');
  await page.keyboard.type('extra = 1;\n');
  await expect(page.locator('#controls-container .param-item')).toHaveCount(15);
  await expect(page.locator('.cm-content')).toBeFocused();
  page.once('dialog', (d) => d.accept('from-template'));        // unnamed file: Save asks for a name
  await page.keyboard.press('Control+s');
  await waitForStatus(page, /Saved from-template\.scad/);
});

test('Render menu: engine choice, full render, stop', async ({ page }) => {
  await gotoApp(page);
  await page.click('[data-menu="render"]');
  await expect(page.locator('[data-item="render-stop"]')).toBeDisabled();
  await page.click('[data-item="render-engine-nightly"]');
  await page.click('[data-menu="render"]');
  await expect(page.locator('[data-item="render-engine-nightly"]')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu-item:visible')).toHaveCount(0);
  await page.click('#renderBtn');
  await waitForStatus(page, /render completed/);
  await page.reload(); await page.waitForSelector('.cm-editor');
  await page.click('[data-menu="render"]');
  await expect(page.locator('[data-item="render-engine-nightly"]')).toHaveAttribute('aria-checked', 'true');
});
```

Delete the separate test 'the parameter panel follows typing without leaving the editor' from Task 10: the template check above now covers it. The suite then has six checks: page loads; typing and save; error marker; draft; template; Render menu.

- [ ] **Step 2: Run** `tests/run.sh browser` — expected: the two new checks fail, the others fail in `openCodeEditor`.
- [ ] **Step 3: Implement `menus.js`.** Click opens and closes; a click elsewhere, Escape, or choosing an entry closes; while one menu is open, pointing at another title switches to it; ArrowDown / ArrowUp move between enabled entries, Enter chooses.
- [ ] **Step 4: Rebuild the top bar** in `index.html` and `style.css`, wire the menus and actions in `app.js`, add the accessors in `editor.js` and `enginelog.js`, persist the ticks.
- [ ] **Step 5: Run** `tests/run.sh` — expected: pass, six browser checks.
- [ ] **Step 6: Commit** `feat: Replace the top bar with File, Render and View menus`

---

### Task 13: Help menu

**Files:**
- Create: `scadarina/static/js/help.js`
- Modify: `scadarina/app.py` (route `GET /api/version` -> `{"version": APP_VERSION}`), `scadarina/static/js/app.js`, `scadarina/static/index.html` (remove the "shortcuts" hint from the editor header, add `<dialog id="help-dialog">`), `scadarina/static/css/style.css`, `tests/server/test_server.py`, `tests/browser/app.spec.js`

**Interfaces:**
- Produces in `help.js`: `showHelp(kind: 'shortcuts' | 'parameters' | 'about') -> Promise<void>`; fills and opens `#help-dialog` (a native `<dialog>` with a close button `#help-close`); `about` fetches `/api/version`.
- Entry ids: `help-shortcuts`, `help-parameters`, `help-about`.
- Content: **Shortcuts** lists Ctrl+S, Ctrl+Shift+S, Ctrl+Enter, Ctrl+Shift+Enter, Ctrl+F, Ctrl+Space, Ctrl+Z / Ctrl+Y, Tab / Shift+Tab, and "Esc, then Tab: leave the editor". **Parameter syntax** restates the rules from the header comment of `scadarina/static/template.scad` plus "only top-level assignments" and "`/* [Hidden] */` ends the panel". **About** shows `SCADarina 1.2` and the link `https://github.com/CameraRick/SCADarina`.

- [ ] **Step 1: Write the failing tests**

```python
def test_version(self):                                  # in PageTests
    status, _, body = request('GET', '/api/version')
    self.assertEqual((status, json.loads(body)), (200, {'version': '1.2'}))
```

Add to the end of the 'Render menu' browser check (keeps the count at six):

```js
await menu(page, 'help', 'help-about');
await expect(page.locator('#help-dialog')).toContainText('SCADarina 1.2');
await expect(page.locator('#help-dialog a')).toHaveAttribute('href', 'https://github.com/CameraRick/SCADarina');
await page.click('#help-close');
await expect(page.locator('#help-dialog')).toBeHidden();
```

- [ ] **Step 2: Run** `tests/run.sh server browser` — expected: both additions fail.
- [ ] **Step 3: Implement** the route, `help.js`, the Help menu and the dialog.
- [ ] **Step 4: Run** `tests/run.sh` — expected: pass.
- [ ] **Step 5: Commit** `feat: Add a Help menu with shortcuts, parameter syntax and about`

---

### Task 14: README, final run

**Files:** Modify `README.md`

- [ ] **Step 1: Update the README** in the project's existing voice and with its existing links: feature list; a "Menus" paragraph; the editor (highlighting, completion, markers, shortcuts); save / save as and the draft; the engine log; a short "Writing parameters" section pointing to File -> New from template; a "Tests" section (`tests/run.sh`, needs only Docker and Python 3; the three layers; the GitHub Actions workflow); a note under the install section that the image build now has a Node stage and needs the npm registry on first build; an "Unreleased" changelog entry listing the changes of this branch and of `feature/codemirror-editor`, `feature/editor-save-unsaved-changes`, `feature/engine-log-panel`. Do not change the version number or the screenshots.
- [ ] **Step 2: Run** `tests/run.sh` — expected: `ALL CHECKS PASSED`.
- [ ] **Step 3: Commit and push**

```bash
git add README.md
git commit -m "docs: Describe the menus, the editor and the tests in the README"
git push
gh run watch --exit-status $(gh run list --branch feature/menus-fixes-tests --limit 1 --json databaseId -q '.[0].databaseId')
```

Expected: both jobs green.
