// Small choices remembered in the browser (panel sizes, open panels, engine).
// Storage can be blocked or full: then a choice simply lasts until the page is
// closed. Nothing here may ever throw.

export function loadSetting(key) {
  try {
    return localStorage.getItem(key);
  } catch (e) {
    return null;
  }
}

export function saveSetting(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch (e) {
    // not remembered, nothing else to do
  }
}
