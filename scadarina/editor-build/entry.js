// Everything the app imports from 'codemirror' (see static/js/editor.js and
// static/js/scad-language.js). Add an export here before using a new API.
export { EditorView, basicSetup } from 'codemirror';
export { EditorState, Prec, Compartment } from '@codemirror/state';
export { keymap } from '@codemirror/view';
export { indentWithTab, undo, redo, isolateHistory } from '@codemirror/commands';
export {
  StreamLanguage,
  HighlightStyle,
  syntaxHighlighting,
  syntaxTree,
  indentUnit,
  foldService,
  matchBrackets
} from '@codemirror/language';
export { snippetCompletion } from '@codemirror/autocomplete';
export { setDiagnostics, forEachDiagnostic, lintGutter } from '@codemirror/lint';
export { tags } from '@lezer/highlight';
