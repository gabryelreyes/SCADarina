// Keeps one draft of unsaved code in the browser, so a closed tab or a crash does
// not lose it. One draft in total, not one per file.
// No DOM access; the storage can be handed in, which the unit checks do (tests/unit).

const STORAGE_KEY = 'scadarina_draft';

// Browser storage can be missing, blocked or full. None of that may break the page.
function resolve(storage) {
  if (storage !== undefined) return storage;
  try {
    return globalThis.localStorage || null;
  } catch (e) {
    return null;
  }
}

// The stored draft as { code, path, name, savedAt }, or null when there is none
// or what is stored is not a draft. `path` is the file in /models the code
// belongs to (null if it was never saved), `name` what the title showed.
export function readDraft(storage) {
  try {
    const draft = JSON.parse(resolve(storage).getItem(STORAGE_KEY));
    const valid = draft && typeof draft === 'object'
      && typeof draft.code === 'string'
      && typeof draft.name === 'string'
      && (draft.path === null || typeof draft.path === 'string')
      && typeof draft.savedAt === 'number';
    return valid ? { code: draft.code, path: draft.path, name: draft.name, savedAt: draft.savedAt } : null;
  } catch (e) {
    return null;
  }
}

// Returns false when the draft could not be stored.
export function writeDraft({ code, path, name }, storage) {
  try {
    resolve(storage).setItem(STORAGE_KEY, JSON.stringify({
      code: String(code),
      path: path || null,
      name: String(name),
      savedAt: Date.now()
    }));
    return true;
  } catch (e) {
    return false;
  }
}

export function clearDraft(storage) {
  try {
    resolve(storage).removeItem(STORAGE_KEY);
  } catch (e) {
    // nothing to clear, or storage is not available
  }
}
