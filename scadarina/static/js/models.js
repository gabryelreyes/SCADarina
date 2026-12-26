import { loadSetting, saveSetting } from './storage.js';

let modelsPanel = null;
let modelsList = null;
let modelsCurrentPath = null;
let refreshModelsBtn = null;
let newFolderBtn = null;
let modelsFolderUploadInput = null;
let resizer = null;
let sidebarLeft = null;

let currentBrowserPath = '';
let activeServerFile = null;
let setStatus = null;
let onOpenModel = null;

// The panel shows either the models folder or the libraries folder. Libraries are
// only looked at: no upload, new folder, rename, delete, and a file opens read-only.
let showingLibraries = false;
let libraryPath = '';
let activeLibraryFile = null;
let onOpenLibraryFile = null;
let browserModelsBtn = null;
let browserLibrariesBtn = null;
let listRequest = 0;

export function initModels(elements, callbacks) {
  modelsPanel = elements.modelsPanel;
  modelsList = elements.modelsList;
  modelsCurrentPath = elements.modelsCurrentPath;
  refreshModelsBtn = elements.refreshModelsBtn;
  newFolderBtn = elements.newFolderBtn;
  modelsFolderUploadInput = elements.modelsFolderUploadInput;
  resizer = elements.resizer;
  sidebarLeft = elements.sidebarLeft;

  setStatus = callbacks.setStatus;
  onOpenModel = callbacks.onOpenModel;
  onOpenLibraryFile = callbacks.onOpenLibraryFile;

  browserModelsBtn = elements.browserModelsBtn;
  browserLibrariesBtn = elements.browserLibrariesBtn;
  if (browserModelsBtn && browserLibrariesBtn) {
    browserModelsBtn.addEventListener('click', () => showLibraries(false));
    browserLibrariesBtn.addEventListener('click', () => showLibraries(true));
  }

  const STORAGE_KEY_MODELS_HEIGHT = 'scadarina_models_panel_height';
  const savedHeight = loadSetting(STORAGE_KEY_MODELS_HEIGHT);
  if (savedHeight && modelsPanel) {
    const parsed = parseInt(savedHeight, 10);
    if (!isNaN(parsed) && parsed >= 60 && parsed <= (window.innerHeight - 200)) {
      modelsPanel.style.height = `${parsed}px`;
    }
  }

  let isResizing = false;
  resizer.addEventListener('mousedown', () => {
    isResizing = true;
    document.body.style.cursor = 'ns-resize';
    document.body.style.userSelect = 'none';
  });

  window.addEventListener('mousemove', (e) => {
    if (!isResizing) return;
    const sidebarRect = sidebarLeft.getBoundingClientRect();
    const newHeight = sidebarRect.bottom - e.clientY;
    if (newHeight >= 60 && newHeight <= (window.innerHeight - 200)) {
      modelsPanel.style.height = `${newHeight}px`;
    }
  });

  window.addEventListener('mouseup', () => {
    if (isResizing) {
      isResizing = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      if (modelsPanel) {
        saveSetting(STORAGE_KEY_MODELS_HEIGHT, parseInt(modelsPanel.style.height, 10) || modelsPanel.offsetHeight);
      }
    }
  });

  refreshModelsBtn.addEventListener('click', loadServerModels);

  newFolderBtn.addEventListener('click', async () => {
    const folderName = prompt('New folder name:');
    if (!folderName) return;
    try {
      const res = await fetch('/api/models/folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: currentBrowserPath, name: folderName })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      if (setStatus) setStatus(`Folder "${data.name}" created.`);
      loadServerModels();
    } catch (err) {
      if (setStatus) setStatus(`Folder error: ${err.message}`, true);
    }
  });

  modelsFolderUploadInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const targetDisplay = currentBrowserPath ? `/models/${currentBrowserPath}` : '/models';
    if (setStatus) setStatus(`Uploading ${file.name} to ${targetDisplay}...`);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('path', currentBrowserPath);
      formData.append('filename', file.name);
      const res = await fetch('/api/models/upload', {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      if (setStatus) setStatus(`Uploaded ${data.filename}`);
      loadServerModels();
    } catch (err) {
      if (setStatus) setStatus(`Upload error: ${err.message}`, true);
    } finally {
      modelsFolderUploadInput.value = '';
    }
  });
}

// Switches the panel between the models folder and the libraries folder.
export function showLibraries(show) {
  showingLibraries = show;
  modelsPanel.classList.toggle('read-only', show);
  browserModelsBtn.setAttribute('aria-pressed', String(!show));
  browserLibrariesBtn.setAttribute('aria-pressed', String(show));
  loadServerModels();
}

// The library file shown in the editor panel, if any, is highlighted in the list.
export function setActiveLibraryFile(file) {
  activeLibraryFile = file;
  if (!showingLibraries) return;
  modelsList.querySelectorAll('.file-entry').forEach((el) => {
    el.classList.toggle('active', !!file && el.dataset.path === file);
  });
}

export function getActiveServerFile() {
  return activeServerFile;
}

export function setActiveServerFile(file) {
  activeServerFile = file;
}

export function getCurrentBrowserPath() {
  return currentBrowserPath;
}

export function setCurrentBrowserPath(path) {
  currentBrowserPath = path;
}

function listEntry(className, iconSrc) {
  const li = document.createElement('li');
  li.className = className;
  if (iconSrc) {
    const icon = document.createElement('img');
    icon.src = iconSrc;
    icon.className = 'folder-icon';
    icon.alt = '';
    li.appendChild(icon);
  }
  return li;
}

function entryLabel(text, title, onClick) {
  const label = document.createElement('span');
  label.className = 'file-name-label';
  label.textContent = text;
  label.title = title;
  label.addEventListener('click', onClick);
  return label;
}

function actionButton(title, icon, onClick) {
  const button = document.createElement('button');
  button.className = 'file-action-btn';
  button.title = title;
  const span = document.createElement('span');
  span.className = 'btn-icon';
  span.style.webkitMaskImage = `url(/svg/${icon}.svg)`;
  span.style.maskImage = `url(/svg/${icon}.svg)`;
  button.appendChild(span);
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return button;
}

function listNotice(text, color = '#888888') {
  const li = document.createElement('li');
  const span = document.createElement('span');
  span.style.cssText = `color:${color}; font-size:11px; padding:4px;`;
  span.textContent = text;
  li.appendChild(span);
  return li;
}

// Draws the folder the panel currently shows: a models folder or a libraries folder.
export async function loadServerModels() {
  const inLibraries = showingLibraries;
  const rootName = inLibraries ? '/libraries' : '/models';
  const api = inLibraries ? '/api/libraries' : '/api/models';
  const path = inLibraries ? libraryPath : currentBrowserPath;
  const goTo = (newPath) => {
    if (inLibraries) libraryPath = newPath;
    else currentBrowserPath = newPath;
    loadServerModels();
  };
  const request = ++listRequest;

  try {
    const res = await fetch(`${api}${path ? `?path=${encodeURIComponent(path)}` : ''}`);
    const data = await res.json();
    if (request !== listRequest) return; // the panel has moved on since this was asked
    if (!res.ok && inLibraries && path) {
      goTo(''); // a library folder that is gone: start again at the top
      return;
    }
    modelsList.innerHTML = '';

    modelsCurrentPath.innerHTML = '';
    const rootLink = document.createElement('span');
    rootLink.textContent = rootName;
    rootLink.style.cursor = 'pointer';
    rootLink.title = 'root folder';
    rootLink.addEventListener('click', () => goTo(''));
    modelsCurrentPath.appendChild(rootLink);

    const parts = path.split('/').filter(Boolean);
    let accPath = '';
    parts.forEach((part) => {
      accPath += (accPath ? '/' : '') + part;
      const thisPath = accPath;
      const slashSpan = document.createElement('span');
      slashSpan.textContent = '/';
      slashSpan.style.color = '#666666';
      const partSpan = document.createElement('span');
      partSpan.textContent = part;
      partSpan.style.cursor = 'pointer';
      partSpan.title = `go to /${thisPath}`;
      partSpan.addEventListener('click', () => goTo(thisPath));
      modelsCurrentPath.appendChild(slashSpan);
      modelsCurrentPath.appendChild(partSpan);
    });

    if (path) {
      const upLi = listEntry('file-entry folder-entry', '/svg/folder.svg');
      upLi.title = 'up one folder';
      const upLabel = document.createElement('span');
      upLabel.className = 'file-name-label';
      upLabel.textContent = '/..';
      upLi.appendChild(upLabel);
      upLi.addEventListener('click', () => goTo(parts.slice(0, -1).join('/')));
      modelsList.appendChild(upLi);
    }

    const folders = data.folders || [];
    const files = data.files || [];

    if (folders.length === 0 && files.length === 0) {
      modelsList.appendChild(listNotice(inLibraries && !path ? 'no libraries installed' : 'folder is empty'));
      return;
    }

    folders.forEach((folder) => {
      const relFolder = path ? `${path}/${folder}` : folder;
      const li = listEntry('file-entry folder-entry', '/svg/folder.svg');
      li.appendChild(entryLabel(`/${folder}`, `enter folder /${folder}`, () => goTo(relFolder)));

      if (!inLibraries) {
        const actions = document.createElement('div');
        actions.className = 'file-actions';
        actions.appendChild(actionButton(`rename folder /${folder}`, 'rename', () => renameServerItem(relFolder, folder)));
        actions.appendChild(actionButton(`delete folder /${folder} permanently`, 'delete', () => deleteServerItem(relFolder, folder, true)));
        li.appendChild(actions);
      }
      modelsList.appendChild(li);
    });

    files.forEach((file) => {
      const relFile = path ? `${path}/${file}` : file;
      const li = listEntry('file-entry');
      li.dataset.path = relFile;

      if (inLibraries) {
        li.classList.toggle('active', activeLibraryFile === relFile);
        li.appendChild(entryLabel(file, `look at ${file} (read-only)`, () => {
          if (onOpenLibraryFile) onOpenLibraryFile(relFile, file);
        }));
        modelsList.appendChild(li);
        return;
      }

      if (activeServerFile && (activeServerFile === relFile || activeServerFile === file)) {
        li.classList.add('active');
      }
      li.appendChild(entryLabel(file, `open ${file} in viewer and editor`, () => {
        if (onOpenModel) onOpenModel(relFile, file);
      }));

      const actions = document.createElement('div');
      actions.className = 'file-actions';
      actions.appendChild(actionButton(`download ${file} to your computer`, 'download', () => {
        window.location.href = `/api/models/download?path=${encodeURIComponent(relFile)}`;
      }));
      actions.appendChild(actionButton(`rename ${file}`, 'rename', () => renameServerItem(relFile, file)));
      actions.appendChild(actionButton(`delete ${file} permanently`, 'delete', () => deleteServerItem(relFile, file, false)));
      li.appendChild(actions);
      modelsList.appendChild(li);
    });
  } catch (err) {
    if (request !== listRequest) return;
    modelsList.innerHTML = '';
    modelsList.appendChild(listNotice(`Error loading ${rootName}`, '#ff3b30'));
  }
}

export async function deleteServerItem(relPath, name, isFolder) {
  const typeLabel = isFolder ? 'folder' : 'file';
  if (!confirm(`Delete ${typeLabel} "${name}" from server?`)) return;
  try {
    const res = await fetch(`/api/models/item?path=${encodeURIComponent(relPath)}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    if (setStatus) setStatus(`Deleted: ${name}`);
    if (activeServerFile === relPath) activeServerFile = null;
    loadServerModels();
  } catch (err) {
    if (setStatus) setStatus(`Delete error: ${err.message}`, true);
  }
}

export async function renameServerItem(relPath, oldName) {
  const newName = prompt(`Rename "${oldName}" to:`, oldName);
  if (!newName || newName === oldName) return;
  try {
    const res = await fetch('/api/models/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldPath: relPath, newName: newName })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    if (setStatus) setStatus(`Renamed to "${data.newName}"`);
    if (activeServerFile === relPath) activeServerFile = null;
    loadServerModels();
  } catch (err) {
    if (setStatus) setStatus(`Rename error: ${err.message}`, true);
  }
}
