import en from './en.js';
import mr from './mr.js';
import hi from './hi.js';

const DICTS = { en, mr, hi };
const LANG_TAGS = { en: 'en-IN', mr: 'mr-IN', hi: 'hi-IN' };

let currentLang = localStorage.getItem('ks_lang') || 'en';
if (!DICTS[currentLang]) currentLang = 'en';
document.documentElement.lang = currentLang;

export function getLang() {
  return currentLang;
}

export function getLangTag() {
  return LANG_TAGS[currentLang] || 'en-IN';
}

export function setLang(lang) {
  if (!DICTS[lang]) return;
  currentLang = lang;
  localStorage.setItem('ks_lang', lang);
  document.documentElement.lang = lang;
}

export function t(path, vars = {}) {
  const parts = path.split('.');
  let node = DICTS[currentLang];
  for (const p of parts) {
    if (node && Object.prototype.hasOwnProperty.call(node, p)) {
      node = node[p];
    } else {
      node = undefined;
      break;
    }
  }
  if (typeof node !== 'string') {
    let fallback = DICTS.en;
    for (const p of parts) {
      fallback = fallback && fallback[p];
    }
    node = typeof fallback === 'string' ? fallback : path;
  }
  return node.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : `{${k}}`));
}
