# Menus, fixes and tests: design

Date: 2026-12-26
Branch: `feature/menus-fixes-tests`, on top of `feature/render-timeout` (`1bba2a3`)

## Intent

SCADarina grew four features in one day (CodeMirror editor, save / save as,
engine log, render timeout), built by several sessions in parallel and checked
only by hand. This work closes the known gaps those features left, replaces the
crowded top bar with menus, and puts a small automatic test set in place so the
next round of parallel changes is caught by a machine instead of by the user.

It is for a single user running the app at home in Docker (and for unRAID users
of the upstream project who follow `UNRAID_INSTALL.md`).

## Goals

1. **Top bar becomes a menu bar** with File, Render, View and Help, plus two
   always-visible buttons: preview and full render.
2. **Server fixes:** saved files are owned by the owner of the models folder,
   temporary render files are cleaned up, the "stay inside /models" check is
   strict, status messages cannot inject markup.
3. **Parameter panel fixes:** quoted values stay text (leading zeros survive),
   and only top-level assignments become parameters.
4. **Editor fixes:** markers clear when their line is edited, errors inside
   library files are shown in the editor, the parameter panel follows typing,
   and unsaved code is kept as a draft in the browser.
5. **Tests in three layers**, all runnable locally with only Docker and on
   GitHub Actions: server checks, parameter-reading checks, a small set of
   browser checks.
6. **README** describes what the app now does. **The template** ships with the
   app and opens from File -> New from template.

## Non-goals

- IntelliSense-style signature help (possible, deliberately left out of this round).
- Testing in Firefox or Safari.
- An Edit menu. Moving the viewport tools (solid / edges / mesh / wireframe,
  grid, measure, view cube) into menus.
- Running the container as a non-root user.
- Tests for the render timeout and for render cancellation by a second request.
- New screenshots for the README.
- Merging anything into `main` or `develop`.

## Anti-goals

- Tests that are slow or flaky enough to be ignored. The browser layer stays at
  about six checks.
- Menus that hide the two most used actions: preview and full render stay one click away.
- Any change to how unRAID or compose users install or mount things.
- Touching the contents of the user's models folder, other than file ownership.

## Constraints

- No build step for the app's own JavaScript: plain ES modules served as files.
  The only bundled dependency stays CodeMirror (`scadarina/editor-build/`). New
  CodeMirror APIs must be added to `editor-build/entry.js` before use.
- No new runtime dependencies in the image. Test-only dependencies live outside
  `scadarina/` so they never enter the Docker build context.
- Everything the image needs stays inside `scadarina/`, because the unRAID guide
  copies that folder and builds there. The mount points do not change.
- The host has Docker but no Node. Local test runs must work through containers.
- The user's running container on port 5343 is not used for tests. Tests start
  their own container on another port (5344) under another image tag.
- Other sessions may be working in parallel worktrees: keep each commit to one
  topic so rebasing stays easy.
- Menus must work by touch (open on click, not hover).
- The fork (`gabryelreyes/SCADarina`) is meant to go back to the original
  project (`CameraRick/SCADarina`) as pull requests eventually. Links, the
  README and the changelog are therefore written for the original project, and
  each commit should make sense by itself to a reviewer there.
- The menu bar must stay reachable when the parameters panel is hidden, since
  View is the only way to bring that panel back.

## Approaches

Two decisions had real alternatives. Both were put to the user, who picked.

**How the work is cut up**

- A. One branch, in sequence. No merging, nothing in parallel. **Picked.**
  The page-side pieces (menus, editor fixes, parameter fixes) all rewrite
  `app.js` and `editor.js`, and the browser checks must wait for the menus.
- B. Two branches (server + CI, page). Clean split by files, allows two sessions.
- C. One branch per group. Rejected: merge cost exceeds the time saved.

**How saved files stop being owned by root**

- A. The app gives everything it writes the owner of the models folder, and
  fixes existing root-owned entries once at start-up. No settings, no change
  for unRAID. The container still runs as root. **Picked.**
- B. Run as a user set by `PUID` / `PGID`. Cleaner, but moves the libraries
  mount (`/root/.local/share/OpenSCAD/libraries`) and so changes compose, the
  unRAID template and existing installs.
- C. `user:` in compose. Same mount move, fails quietly on mismatched ids.

## Design

### 1. Menu bar

One row replaces today's two-row top bar, the engine dropdown, the "save copy
to /models" checkbox and the floating "hide parameters / show code" bar.

```
 File   Render   View   Help                      [ preview ] [ full render ]
```

| Menu | Entries |
|---|---|
| File | New from template, Open local file..., Save (Ctrl+S), Save as... (Ctrl+Shift+S), separator, Export STL..., Copy STL to /models (tick) |
| Render | Preview (Ctrl+Enter), Full render (Ctrl+Shift+Enter), Stop render, separator, Engine: stable / nightly (one of two) |
| View | Parameters (tick), Code editor (tick), Engine log (tick) |
| Help | Shortcuts, Parameter syntax, About |

Rules:

- A menu opens on click and closes on a second click, a click elsewhere, Escape,
  or after an entry is chosen. While one menu is open, pointing at another title
  switches to it. Arrow keys and Enter work inside an open menu.
- Each entry shows its shortcut on the right where one exists.
- Entries that cannot act are greyed out: Save, Save as, Preview and Full render
  while a mesh file (STL / OBJ / 3MF) is shown; Stop render unless a render is running.
- Ticks and the engine choice reflect the real state and persist in the browser.
  `scadarina_engine` and the engine log's open state (`scadarina_log_open`)
  already do; "Copy STL to /models" and the visibility of the parameters panel
  and the code editor are new to persist, so the app can start with a panel
  hidden. *(The design author's call.)*
- **View -> Engine log** expands and collapses the log body, reusing the state
  the panel already stores. The panel's header strip with its error and warning
  summary stays visible either way. *(The design author's call.)*
- **New from template** asks before discarding unsaved typed edits, then loads
  the template as an unnamed file: Save asks for a name.
- **Stop render** calls the existing `cancelRender()` in `app.js` and reports
  "render stopped" in the status box.
- **Preview** (button and entry) does what Ctrl+Enter does today.
- **Help -> Shortcuts** and **Parameter syntax** open a simple dialog. They
  replace the "shortcuts" hint in the editor header. **About** shows the app
  version (`APP_VERSION` in `app.py`) and links to the original project,
  `https://github.com/CameraRick/SCADarina`.
- The bar spans the full window width so it stays visible whichever panels are
  hidden. The panels and the viewport start below it. *(The design author's
  call; the user has not seen this as a picture.)*

The template is the file written earlier today as `scadarina/models/template.scad`
(git-ignored, user data). A copy ships as `scadarina/static/template.scad`. The
user's own copy is left alone.

### 2. Server fixes (`scadarina/app.py`)

- **Ownership.** Every file or folder the app creates under the models folder
  (save, upload, new folder, STL copy in `_export`, and folders made on the way)
  gets the uid and gid of the models folder itself. At start-up, entries under
  the models folder owned by root get the same treatment. Both only apply when
  the app runs as root and the models folder is not itself owned by root.
  Failures to change ownership are ignored, never an error for the user.
- **Temporary files.** The STL of a successful render is removed once it has
  been sent. Anything left in the work folder (`/tmp/scad_work`) is removed at start-up.
- **Path check.** A path is inside the models folder only if it is that folder
  or lies below it; a sibling such as `models_backup` is refused. This is the
  single check used by every route that takes a path.
- **Status messages.** `setStatus` in `app.js` writes text, never markup. The
  two-line "PREVIEW ONLY" notice is the one place that needs structure and is
  built from elements. All other `innerHTML` uses were checked: they insert
  fixed strings, except `editor.js` (mesh-file notice), which gets the same treatment.

### 3. Parameter panel

Reading the code is split from drawing the panel:

- A new pure module, `scadarina/static/js/scad-params.js`, with no imports and
  no DOM access, turns code into a description of groups and parameters (name,
  kind of control, value as written, label, options or range, step, line
  number), and computes the text change for a new value.
- The panel code in `editor.js` only draws that description and forwards changes.

Behaviour changes:

- **Quoted stays text.** If the value in the code is quoted, the panel shows it
  exactly as written and writes it back quoted: `"0042"` stays `"0042"`. An
  unquoted value marked `[text]` is shown as written (`42.0` stays `42.0`).
- **Top level only.** An assignment is a parameter only outside all curly
  braces. Braces inside comments and strings do not count. `/* [Hidden] */`
  keeps working as before.
- **Changes go to the parameter's own line**, not to the first line that looks
  like it. (Today a same-named assignment earlier in the file would be rewritten instead.)
- Everything else keeps today's rules: control kinds, labels, groups, hidden section.

### 4. Editor fixes

- **Stale markers.** When a line carrying an error or warning marker is edited,
  the markers on that line are removed. Markers on other lines stay until the next render.
- **Library errors.** The server no longer drops messages about other files: it
  returns them with the file as OpenSCAD named it. The page puts each one on
  the `include <...>` / `use <...>` line whose path matches that file, with the
  library file and line in the message. If no line matches (the file was pulled
  in indirectly), it goes on the first `include` / `use` line. If the code has
  none, there is no marker; the message is still in the status box and engine log.
- **Live parameters.** About half a second after the user stops typing in the
  editor, the panel is rebuilt. Changes made through the panel itself do not
  trigger a rebuild. A rebuild keeps which groups are open and the scroll
  position. It does not start a render.
- **Draft.** While code typed into the editor is unsaved, a copy is kept in the
  browser (one draft, not one per file), together with the file it belongs to
  and the time. It is removed when the code is saved, when it returns to its
  saved state, or when the user chooses to discard edits. On page load, if a
  draft exists, the code editor panel opens and a bar offers "restore draft" or
  "discard"; nothing is restored silently. A restored draft counts as unsaved
  and belongs to its original file, so Save writes there.
  The bar stays until the user picks one of the two. Until then the stored
  draft is never overwritten: new edits made while the offer is open are not
  written as a draft (the leave-page warning still covers them), and the bar
  says so. *(The design author's call.)*

### 5. Tests

Layout: a `tests/` folder at the repo root, outside the Docker build context.
One script, `tests/run.sh`, runs everything locally using only Docker: it builds
the image under its own tag, starts it on port 5344 with a throwaway models
folder and a small fixture library, runs the three layers, and stops the container.

| Layer | Tool | What it covers |
|---|---|---|
| Server | Python standard library (`unittest`, `urllib`) against the running container | page and editor bundle are served; a small model renders on both engines; a broken model returns its line; warnings arrive; a broken fixture library is reported with its file; save, save as (`overwrite`, `must_exist`) and subfolders; paths outside /models are refused, including a sibling folder; no render file is left behind; a saved file has the models folder's owner |
| Parameters | Node's built-in test runner on `scad-params.js` | every control kind; the template gives its 5 groups and 14 controls; leading zeros; module-local assignments are left out; hidden section; label order; `$fn` is not a parameter; a value change touches only its own line |
| Browser | Playwright (Chromium) against the running container, about six checks | the page loads and the default model previews; File -> New from template fills the panel; typing marks the file modified and Ctrl+S saves it; an error gets a marker that clears when the line is edited; Render menu: switch engine, full render completes; a draft is offered after a reload |

GitHub Actions (`.github/workflows/tests.yml`), on push and pull request: one
quick job for the parameter checks, and one job that builds the image, starts
it and runs the server and browser checks. Locally the Node and Playwright
steps run inside containers, since the host has no Node.

### 6. README

Update the feature list and add: the menus, the editor (highlighting,
completion, shortcuts), save / save as and the draft, the engine log, how
parameters are written (short, pointing to the template), how to run the tests,
and a note that the image build now includes a Node stage. Add the changes to
the changelog as an unreleased section; the version number stays `1.2`. The
README keeps the original project's voice and links (see Constraints).

## Order of work

Each step leaves the checks passing.

1. Test scaffolding: `tests/run.sh`, server checks for behaviour that already
   works, the GitHub Actions workflow. Push the branch to `origin` (the fork)
   and watch the workflow run pass. The user approved pushing this branch for
   that purpose. If no run starts, Actions is probably switched off for the
   fork: stop and ask the user to enable it, do not work around it.
2. Server fixes, each with its check.
3. Parameter reading split out, parameter checks, then the two parameter fixes.
4. Editor fixes: status text, stale markers, library errors, live parameters, draft.
5. Menu bar, template, Stop render, preview button; the old bars go.
6. Browser checks.
7. README. Push again and confirm the final workflow run passes.

## Left to the builder

- File and function names beyond those named here, and whether the panel
  drawing moves out of `editor.js` into its own file.
- How the response is sent so the render file can be deleted afterwards.
- The exact markup, styling and keyboard handling of the menus and dialogs,
  following the app's existing dark look and its custom dropdown.
- Whether element ids of removed buttons are kept on their replacements.
- The storage format of the draft, and the wording of prompts and messages.
- The exact Playwright setup (image or install step) and action versions.
- Which additional CodeMirror exports are needed (`forEachDiagnostic` and
  `showPanel` exist in the installed versions).
