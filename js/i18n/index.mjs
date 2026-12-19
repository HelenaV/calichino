import { SUPPORTED_LOCALES, normalizeLocale as normalizeDataLocale } from '../data/localize.mjs';
import de from './de.mjs';
import en from './en.mjs';

export { SUPPORTED_LOCALES };
export const DEFAULT_LOCALE = 'en';
export const normalizeLocale = locale => normalizeDataLocale(locale, DEFAULT_LOCALE);
export const DICTS = { de, en };

let currentLocale = DEFAULT_LOCALE;

export function getLocale() {
  return currentLocale;
}

export function setLocale(locale) {
  currentLocale = normalizeLocale(locale);
}

export function t(key, params = {}, locale = currentLocale) {
  const dict = DICTS[normalizeLocale(locale)];
  const entry = Object.hasOwn(dict, key) ? dict[key] : Object.hasOwn(de, key) ? de[key] : key;
  const message = typeof entry === 'string' ? entry : entry[Number(params.count ?? params.n) === 1 ? 'one' : 'other'];
  return message.replace(/\{(\w+)\}/g, (placeholder, name) =>
    Object.hasOwn(params, name) ? String(params[name]) : placeholder);
}

export function applyStaticI18n(root = document, locale = currentLocale) {
  const selector = '[data-i18n], [data-i18n-aria]';
  const elements = [...root.querySelectorAll(selector)];
  if (root.matches?.(selector)) elements.unshift(root);
  for (const element of elements) {
    const { i18n, i18nAria } = element.dataset;
    if (i18n) element.textContent = t(i18n, {}, locale);
    if (i18nAria) element.setAttribute('aria-label', t(i18nAria, {}, locale));
  }
  if (root === globalThis.document) root.documentElement.lang = normalizeLocale(locale);
}
