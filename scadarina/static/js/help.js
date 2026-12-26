// Help dialogs: keyboard shortcuts, how parameters are written, about.
// The content is built from text, never from markup.

const PROJECT_URL = 'https://github.com/CameraRick/SCADarina';

const SHORTCUTS = [
  ['Ctrl+Enter', 'preview'],
  ['Ctrl+Shift+Enter', 'full render'],
  ['Ctrl+S', 'save to /models'],
  ['Ctrl+Shift+S', 'save as'],
  ['Ctrl+F', 'find and replace'],
  ['Ctrl+Space', 'suggestions'],
  ['Ctrl+Z / Ctrl+Y', 'undo / redo'],
  ['Shift+Alt+F', 'format code'],
  ['Tab / Shift+Tab', 'indent / unindent'],
  ['Esc, then Tab', 'leave the editor']
];

const PARAMETER_RULES = [
  ['name = value;', 'one parameter per line, outside all modules and functions'],
  ['// label', 'the comment line directly above a parameter is its label'],
  ['// [min:max]', 'slider'],
  ['// [min:step:max]', 'slider with a step'],
  ['// [a, b, c]', 'dropdown'],
  ['// [value:Label, value:Label]', 'dropdown with labels'],
  ['// [text]', 'text field, shown exactly as written'],
  ['size = [40, 30, 15]; // 1', 'vector; the number is the step of the arrow buttons'],
  ['wall = 2.0;', 'the decimals of a number set its step: 2.0 steps by 0.1'],
  ['on = true;', 'checkbox'],
  ['tint = "#f09c2a";', 'colour picker'],
  ['/* [Group name] */', 'starts a group'],
  ['/* [Hidden] */', 'ends the panel: nothing below it is shown']
];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function table(rows) {
  const tableEl = el('table', 'help-table');
  rows.forEach(([key, meaning]) => {
    const row = el('tr');
    const keyCell = el('td');
    keyCell.appendChild(el('code', null, key));
    row.append(keyCell, el('td', null, meaning));
    tableEl.appendChild(row);
  });
  return tableEl;
}

async function aboutContent() {
  let version = '';
  try {
    const res = await fetch('/api/version');
    if (res.ok) version = (await res.json()).version || '';
  } catch (e) {
    version = '';
  }
  const link = el('a', null, PROJECT_URL);
  link.href = PROJECT_URL;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return [
    el('p', 'help-lead', `SCADarina ${version}`.trim()),
    el('p', null, 'A self-hosted OpenSCAD editor and viewer for the browser.'),
    el('p', null, 'Models are rendered by OpenSCAD on the server and shown here.'),
    link
  ];
}

const PAGES = {
  shortcuts: {
    title: 'Shortcuts',
    content: async () => [
      table(SHORTCUTS),
      el('p', 'help-note', 'On a Mac, use Cmd instead of Ctrl.')
    ]
  },
  parameters: {
    title: 'Parameter syntax',
    content: async () => [
      el('p', null, 'Values written like this at the top of a model appear in the parameter panel:'),
      table(PARAMETER_RULES),
      el('p', 'help-note', 'File > New from template opens a model that uses all of these.')
    ]
  },
  about: { title: 'About', content: aboutContent }
};

export async function showHelp(kind) {
  const page = PAGES[kind];
  const dialog = document.getElementById('help-dialog');
  if (!page || !dialog) return;
  const content = await page.content();
  document.getElementById('help-title').textContent = page.title;
  document.getElementById('help-body').replaceChildren(...content);
  if (!dialog.open) dialog.showModal();
}

export function initHelp() {
  const dialog = document.getElementById('help-dialog');
  if (!dialog) return;
  document.getElementById('help-close').addEventListener('click', () => dialog.close());
  // A click on the dimmed area around the dialog closes it too.
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
}
