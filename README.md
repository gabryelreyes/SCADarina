# ![SCADarina](img/logo/png/scadarina_64.png) SCADarina

a self-hosted docker container for your personal OpenSCAD generator and model viewer

---

<img src="img/screenshots/scadarina_01.png"
style="max-width: 70%;" />
<img src="img/screenshots/scadarina_02.png"
style="max-width: 70%;" />

_you can find more screenshots under `[/img/screenshots](img/screenshots/)`_

---

`SCADarina` is the attempt to have your own, self-hosted OpenSCAD local offline generator as the likes of Thingiverse, Printables, or MakerWorld.
It parses OpenSCAD controls (like you'd see on one of those online generators), but you can also open and alter code directly; I wouldn't setup a document in there though :)

- a viewport with different shading options, grid layouts (I tried to mimic the OpenSCAD axis as well), a switch between orthogonal and perspective view, and a basic viewcube as known from most CAD packages
- can make use of OpenSCAD libraries / dependencies (like e.g. [BOSL2](https://github.com/BelfrySCAD/BOSL2/))
- you can also open .stl, .obj, and .3mf files to e.g. roughly inspect or measure them
- that said: a measuring function, snapping to vertices, with delta readings
- a rudimentary file browser: you can create folders, upload and delete files, or save your current settings
- a look into the installed libraries: browse them and read their files next to your model
- a code editor with OpenSCAD syntax highlighting, suggestions, find and replace, code formatting, and markers on the lines OpenSCAD complains about
- a menu bar (`File`, `Render`, `View`, `Help`), with `preview` and `full render` always one click away
- an engine log under the viewport that shows what OpenSCAD printed during the last render
- works on mobile browsers (but I probably have to spend some time improving on that, haha)
- has no online dependencies: you can use it offline
- while you can expose it to the web, there's no safery measures implemented AT ALL; do at your own risk

`SCADarina` is **not** WASM. Under the hood, it uses a real `OpenSCAD` backend which runs entirely on the server. This means full support for external libraries, and no bottlenecks from your browser (even on mobile).
.scad files are sent to a `python-flask-backend`, `OpenSCAD` renders it to a mesh, and this result gets dislayed in the `Three.js` viewport in your browser.

~~Since **v1.1**, you can choose between `stable` and `nightly` builds of `OpenSCAD`. With `nightly`, the very fast `manifold engine` is used. As this can lead to issues with non-manifold designs, this is not the default; as it is really much faster, I would at least try it out. Switching back to `stable` is as easy as changing the variable in the docker, if you have issues :)~~
Since **v1.2** you can choose between render engines: `stable` and `nightly` builds of `OpenSCAD`. With `nightly`, the very fast `manifold engine` is used. You can adjust directly in the UI, so if `nightly` throws an error, try `stable` instead :)

---

## Using it

**Menus**

| Menu | What is in it |
|---|---|
| `File` | new model from the built-in template, open a local file, `Save` / `Save as...` to `/models`, export the STL (optionally with a copy in `/models/_export`) |
| `Edit` | undo, redo, `Format code` |
| `Render` | preview, full render, stop a running render, choice of the render engine (`stable` / `nightly`) |
| `View` | show or hide the parameters, the code editor and the engine log; your choice is remembered |
| `Help` | shortcuts, how parameters are written, about |

**Code editor**

Syntax highlighting, folding, bracket matching, suggestions for the built-in modules and functions and for your own (`Ctrl+Space`), find and replace (`Ctrl+F`).
Errors and warnings from OpenSCAD are marked on their line; a problem inside a library file is marked on the `include` / `use` line that pulls the library in.
The parameter panel follows the code while you type.

`Edit -> Format code` (`Shift+Alt+F`) tidies spacing and indentation with [scadformat](https://github.com/hugheaves/scadformat). Only spacing changes: comments stay where they are, so parameters keep their labels and controls. Formatting is one step to undo. Code with a syntax error is left as it is, and the line is named.

**Library files**

The file panel has two tabs, `models` and `libraries`. `libraries` shows the folder OpenSCAD takes `include` / `use` files from. It can only be looked at: nothing there is uploaded, renamed or deleted through the UI.
A click on a library file shows it read-only in the code editor. Your model stays loaded, with its unsaved changes; parameters, `Save` and rendering keep acting on the model. `back to my model` closes the library file again.

| Shortcut | |
|---|---|
| `Ctrl+Enter` | preview |
| `Ctrl+Shift+Enter` | full render |
| `Ctrl+S` | save to `/models` (asks for a name if the model has none yet) |
| `Shift+Alt+F` | format code |
| `Ctrl+Shift+S` | save as |

**Saving**

A dot after the file name means there are unsaved changes, and you are asked before they would be lost.
While typed code is unsaved, a draft of it is kept in your browser: if the tab gets closed or the browser crashes, the next visit offers to restore it. Nothing is restored without asking.
Files written by `SCADarina` get the owner of your `models` folder, so you can edit and delete them from outside the container.

**Writing parameters**

Parameters are plain OpenSCAD variables at the top of a model, with comments that pick the control:

```scad
/* [Dimensions] */
// outer width (mm)
width = 40;        // [10:5:100]
// corner style
corner = "round";  // [round, sharp]
// add a lid?
with_lid = true;

/* [Hidden] */
$fn = 64;
```

Only assignments outside modules and functions are picked up, and everything below `/* [Hidden] */` stays out of the panel.
`File -> New from template` opens a model that uses every kind of control, and `Help -> Parameter syntax` lists them.

---

## Changelog
**unreleased**
- **New Feature:** menu bar (`File`, `Render`, `View`, `Help`) replaces the two rows of buttons; `preview` and `full render` stay as buttons, a running render can be stopped
- **New Feature:** new code editor (CodeMirror) with syntax highlighting, suggestions, find and replace, and error / warning markers, also for problems inside library files
- **New Feature:** `Save` / `Save as...` with a marker for unsaved changes, and a draft of unsaved code kept in the browser
- **New Feature:** engine log panel, render timeout (`RENDER_TIMEOUT`), a new render stops the one still running
- **New Feature:** a template model (`File -> New from template`)
- **New Feature:** the file panel can show the libraries folder; library files open read-only next to the model
- **New Feature:** `Edit` menu with undo, redo and `Format code` (scadformat)
- the parameter panel follows the code while typing; text parameters keep leading zeros; variables inside modules no longer show up as parameters
- files saved from the UI get the owner of the `models` folder instead of `root`
- temporary render files are removed again; paths outside `/models` are refused more strictly; status messages are shown as text
- automated tests (see [Tests](#tests)), also run by GitHub Actions
- the image build now has a Node stage (it bundles the editor), so the first build needs access to the npm registry

**v1.2** - 08.10.2026
- fixed visibility of arrays in `paramaters`
- enabled support for labeled sub menus from .scad files
- selection for `render engine` (introduced in v1.1) is moved into the UI (dropdown, upper left); status is saved in `localStorage`
  - variable `OPENSCAD_VERSION` removed from [docker compose](docker-compose.yml) (the new UI choice overrides the variable, you don't _have to_ manually delete it)
- size of filebrowser gets also saved in `localStorage`
- fixed some UI related discrepancies (chevron colour, tooltips, slider controls...)
- fixed deprecated code calls

**v1.1** - 25.09.2026
- **New Feature:** Toggle the "up"-axis (choose between `Z is up` / `Y is up`) to correct models created in different systems
- **New Feature:** support for faster `manifold engine` rendering through `OpenSCAD Nightly`; ~~you can adjust this in the [docker compose](docker-compose.yml)~~
- mesh-models (STL, OBJ, 3MF) are now automatically grounded onto the grid / axis

**v1 - initial release** - 21.09.2026

---

## install with docker compose

Clone the repository and run:

```bash
docker compose up -d --build
```

Access the WebUI at `http://<your-ip>:5343`.

The build bundles the code editor in a Node stage and downloads the code formatter, so building the image needs internet access (Debian packages, the OpenSCAD nightly repository, the npm registry, the scadformat release on GitHub). Once built, nothing is loaded from the internet.

The formatter is only published for x86-64 Linux. On other platforms (e.g. a Raspberry Pi) the image is built without it: everything else works, `Format code` says that it is not available.

A render that takes longer than `RENDER_TIMEOUT` seconds (default `300`, set in the [docker compose](docker-compose.yml); `0` disables the limit) is stopped. Starting a new render also stops the one that is still running for that browser tab.

---

## unRAID Installation

`SCADarina` is not yet part of the community apps plugin: I assembled [UNRAID_INSTALL.md](UNRAID_INSTALL.md) for a step-by-step instruction how to integrate the docker into unRAID with native WebUI, and template support.

---

## Tests

```bash
tests/run.sh                 # everything
tests/run.sh unit server     # only the layers you name: unit, server, browser
```

You only need Docker and Python 3. The script builds the image under its own tag (`scadarina:test`), starts it on port `5344` with a throwaway models folder, and removes both again; a running `SCADarina` on port `5343` is left alone.

- `unit`: the parts that read parameters, find `include` lines and store drafts, with Node's built-in test runner (runs in a container)
- `server`: rendering, saving, paths, file ownership and clean-up, over HTTP with Python's `unittest`
- `browser`: a handful of click-through checks with Playwright (runs in a container)

GitHub Actions runs the same script on every push and pull request ([workflow](.github/workflows/tests.yml)).

---

## Disclaimer

This project relied on vibe-coding; please use another solution if you are not comfortable with this.
It's not an ideal solution. But it solves an issue for me, maybe it will solve one for you.

---

## Third-Party Licenses & Credits

This project relies on the following projects:

- [**OpenSCAD**](https://openscad.org/)
  - License: [GPLv2](https://github.com/openscad/openscad/blob/master/COPYING)
  - Used in the backend container for model compilation and rendering
- [**Three.js**](https://github.com/mrdoob/three.js)
  - License: [MIT License](https://github.com/mrdoob/three.js/blob/master/LICENSE)
  - Copyright © 2010-2024 Three.js Authors
- [**CodeMirror**](https://codemirror.net/)
  - License: [MIT License](https://github.com/codemirror/dev/blob/main/LICENSE)
  - Copyright © 2018-2021 Marijn Haverbeke and others
  - Bundled into the image at build time (see [editor-build](scadarina/editor-build/))
- [**scadformat**](https://github.com/hugheaves/scadformat)
  - License: [GPLv2](https://github.com/hugheaves/scadformat/blob/main/LICENSE)
  - Copyright © 2023 Hugh Eaves
  - Its released binary is downloaded into the image at build time and run by the backend for `Format code`
- [**fflate**](https://github.com/101arrowz/fflate)
  - License: [MIT License](https://github.com/101arrowz/fflate/blob/master/LICENSE)
  - Copyright © 2020-2023 Arjun Barrett
- [**Lucide Icons**](https://lucide.dev/)
  - License: [ISC / MIT License](https://lucide.dev/license)
  - Copyright © 2026 Lucide Icons and Contributors, 2013-present Cole Bemis
