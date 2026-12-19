export const DEFAULT_LOCALE = 'de';
export const SUPPORTED_LOCALES = Object.freeze(['de', 'en']);

const sourceData = Symbol('sourceData');
const mcSlots = ['correct', 'near', 'wrong', 'wrong2'];

export function normalizeLocale(locale, fallback = DEFAULT_LOCALE) {
  const language = typeof locale === 'string' ? locale.trim().toLowerCase().split(/[-_]/)[0] : '';
  return SUPPORTED_LOCALES.includes(language) ? language : fallback;
}

function translation(value) {
  const text = typeof value === 'string' ? value : value?.t;
  return typeof text === 'string' && text.trim() ? text : undefined;
}

function localizeSentence(sentence, requested, german, locale, signal) {
  if (!sentence) return sentence;
  const translated = translation(requested);
  const native = translated ?? translation(german) ?? sentence.de;
  if (native === undefined) return sentence;
  const localized = { ...sentence, de: native, native, nativeLocale: translated === undefined ? DEFAULT_LOCALE : locale };
  if (sentence.sig && signal !== undefined) localized.sig = signal;
  return localized;
}

function mcOptions(entry, direction, alias) {
  return [entry?.[direction], entry?.[alias]].find(options =>
    mcSlots.every(slot => typeof options?.[slot] === 'string' && options[slot].trim()) &&
    (options.accept === undefined || (Array.isArray(options.accept) && options.accept.every(
      text => typeof text === 'string' && text.trim()
    )))
  );
}

export function localizeCard(card, locale = DEFAULT_LOCALE) {
  locale = normalizeLocale(locale);
  card = card[sourceData] ?? card;
  if (!card.i18n && locale === DEFAULT_LOCALE) return card;

  const requested = card.i18n?.[locale];
  const german = card.i18n?.de;
  const resolved = { ...card, contentLocale: requested?.meaning == null ? DEFAULT_LOCALE : locale };
  const term = translation(requested?.term);
  if (term !== undefined) resolved.term = term;
  for (const field of ['meaning', 'note', 'origin', 'synNotes', 'signalNote']) {
    const value = requested?.[field] ?? german?.[field];
    if (value != null) resolved[field] = value;
  }
  const literal = requested?.literal ?? german?.literal ?? card.literal ?? card.lit;
  if (literal != null) {
    resolved.literal = literal;
    resolved.lit = literal;
  }
  const sibTag = translation(requested?.sibTag);
  if (card.sib && sibTag !== undefined) resolved.sib = { ...card.sib, tag: sibTag };
  if (card.sig && (requested?.sigWhy || requested?.sigTriggers)) {
    const items = card.sig.items.map((item, i) => ({
      ...item,
      why: translation(requested.sigWhy?.[i]) ?? item.why,
      trigger: translation(requested.sigTriggers?.[i]) ?? item.trigger,
    }));
    resolved.sig = { ...card.sig, items };
  }
  if (card.syn && (requested?.synPrompt || requested?.synTags)) {
    const prompt = translation(requested.synPrompt) ?? card.syn.prompt;
    const fit = card.syn.fit.map((option, i) => ({
      ...option, tag: translation(requested.synTags?.[i]) ?? option.tag,
    }));
    resolved.syn = { ...card.syn, prompt, fit };
  }
  if (card.anchor) {
    resolved.anchor = localizeSentence(card.anchor, requested?.anchor, german?.anchor, locale,
      translation(requested?.anchorSig));
  }
  if (Array.isArray(card.alts)) {
    resolved.alts = card.alts.map((sentence, i) =>
      localizeSentence(sentence, requested?.alts?.[i], german?.alts?.[i], locale,
        translation(requested?.altsSig?.[i])));
  }
  if (card.build) {
    const buildTranslation = (entry, i) => Array.isArray(entry?.build) ? entry.build[i] :
      i === 0 ? entry?.build : undefined;
    const resolveBuild = (sentence, i) =>
      localizeSentence(sentence, buildTranslation(requested, i), buildTranslation(german, i), locale);
    resolved.build = Array.isArray(card.build) ? card.build.map(resolveBuild) : resolveBuild(card.build, 0);
  }

  const passive = mcOptions(requested?.mc, 'target_to_native', `es_${locale}`);
  const esDe = passive ?? mcOptions(german?.mc, 'target_to_native', 'es_de') ?? card.mc?.es_de;
  const deEs = card.mc?.de_es ?? mcOptions(requested?.mc, 'native_to_target', `${locale}_es`) ??
    mcOptions(german?.mc, 'native_to_target', 'de_es');
  if (esDe !== undefined || deEs !== undefined) {
    resolved.mc = { ...card.mc };
    if (esDe !== undefined) resolved.mc.es_de = esDe;
    if (deEs !== undefined) resolved.mc.de_es = deEs;
    if (esDe) resolved.mcLocale = passive ? locale : DEFAULT_LOCALE;
  }
  // A localized view can be resolved again using the original German fallback fields.
  Object.defineProperty(resolved, sourceData, { value: card });
  return resolved;
}

export function localizeTheme(theme, locale = DEFAULT_LOCALE) {
  theme = theme[sourceData] ?? theme;
  if (!theme.i18n) return theme;
  const requested = theme.i18n[normalizeLocale(locale)];
  const german = theme.i18n.de;
  const resolved = { ...theme };
  for (const field of ['title', 'focus']) {
    const value = requested?.[field] ?? german?.[field];
    if (value != null) resolved[field] = value;
  }
  Object.defineProperty(resolved, sourceData, { value: theme });
  return resolved;
}
