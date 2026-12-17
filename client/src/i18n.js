// Trackr's languages. Text in the code is English and is its own key: tr('Save') is "Save" in English and the
// dictionary's entry for "Save" in Spanish (locales/es.js, loaded only for people who read Spanish). Values go in
// with {0}, {1}… or {name}: tr('{0} issues', [n]). Anything without an entry stays in English.
//
// The language is each person's (Profile → Language). The last one used is remembered in this browser, so the
// sign-in page is in it too.
const STORE = 'trackr.lang';
export const LANGUAGES = [['en', 'English'], ['es', 'Español']];

let lang = 'en';
let dict = {};
let patterns = []; // [RegExp, replacement] for server messages with values in them

export const getLang = () => lang;
/** The locale for dates and numbers: the browser's own variant of the language (en-GB, es-MX…), else en-US or es-ES. */
export const locale = () => {
  const nav = typeof navigator === 'undefined' ? '' : navigator.language ?? '';
  return nav.toLowerCase().startsWith(lang) ? nav : (lang === 'es' ? 'es-ES' : 'en-US');
};

/** Loads a language's dictionary (English needs none) and makes it the current one. */
export async function setLanguage(next) {
  const l = next === 'es' ? 'es' : 'en';
  if (l === 'es') {
    const m = await import('./locales/es.js');
    dict = m.default; patterns = m.patterns ?? [];
  } else { dict = {}; patterns = []; }
  lang = l;
  try { localStorage.setItem(STORE, l); } catch { /* storage blocked: this visit only */ }
  document.documentElement.lang = l;
  return l;
}
/** The language this browser used last (before anyone has signed in). */
export const rememberedLanguage = () => { try { return localStorage.getItem(STORE) === 'es' ? 'es' : 'en'; } catch { return 'en'; } };

const fill = (s, vars) => (vars == null ? s : s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m)));

/** The text in the current language. */
export function tr(s, vars) {
  if (typeof s !== 'string') return s;
  return fill(lang === 'en' ? s : (dict[s] ?? s), vars);
}

/**
 * The same English word in another sense: trc('activity', 'changed') is "changed" in English and the dictionary's
 * "activity|changed" in Spanish ("cambió", not the "cambiada" of a bulk change).
 */
export function trc(context, s, vars) {
  if (lang === 'en') return fill(s, vars);
  const k = `${context}|${s}`;
  return fill(dict[k] ?? dict[s] ?? s, vars);
}

/** One or many: trn(n, '{0} issue', '{0} issues'). */
export const trn = (n, one, many) => tr(n === 1 ? one : many, [n]);

/**
 * A message from the server (an error, a confirmation): its exact sentence from the dictionary, or a pattern for the
 * ones with values in them ("No project could be found with key 'ABC'."). Unknown ones stay as they came.
 */
export function trm(message) {
  if (typeof message !== 'string' || lang === 'en') return message;
  if (dict[message]) return dict[message];
  for (const [re, out] of patterns) if (re.test(message)) return message.replace(re, out);
  return message;
}
