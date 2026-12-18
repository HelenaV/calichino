const PREFERRED_LOCALES = ['mx', 'sv', '419', 'gt', 'hn', 'cr', 'ni', 'co', 'us'];
const OTHER_LATIN_AMERICAN_REGIONS = new Set([
  'ar', 'bo', 'br', 'bz', 'cl', 'cu', 'do', 'ec', 'pa', 'pe', 'pr', 'py', 'uy', 've'
]);

export function cleanSpeechText(raw) {
  return String(raw ?? '').replace(/\[\[|\]\]/g, '').replace(/\s+/g, ' ').trim();
}

function localeRank(lang) {
  const [language, first, second] = lang.toLowerCase().replaceAll('_', '-').split('-');
  if (language !== 'es') return Infinity;
  const region = first?.length === 4 ? second : first;
  const rank = PREFERRED_LOCALES.indexOf(region);
  if (rank !== -1) return rank;
  if (OTHER_LATIN_AMERICAN_REGIONS.has(region)) return PREFERRED_LOCALES.length;
  return PREFERRED_LOCALES.length + (region && region !== 'es' ? 1 : 2);
}

export function pickSpanishVoice(voices) {
  let best = null;
  let bestScore = Infinity;
  for (const voice of voices) {
    const rank = localeRank(voice.lang || '');
    const enhanced = /\b(enhanced|premium|natural|neural)\b/i.test(voice.name || '');
    // Voice quality only breaks ties within a locale priority.
    const score = 4 * rank - 2 * Number(!!voice.localService) - Number(enhanced);
    if (score < bestScore) {
      best = voice;
      bestScore = score;
    }
  }
  return best;
}

let pendingVoiceRetry;

function clearVoiceRetry() {
  const remove = pendingVoiceRetry;
  pendingVoiceRetry = undefined;
  remove?.();
}

export function stopSpeech() {
  try {
    clearVoiceRetry();
    if (typeof globalThis.SpeechSynthesisUtterance === 'function') globalThis.speechSynthesis?.cancel();
  } catch {}
}

export function speakSpanish(text, { slow = false } = {}) {
  try {
    const synthesis = globalThis.speechSynthesis;
    const Utterance = globalThis.SpeechSynthesisUtterance;
    if (!synthesis || typeof Utterance !== 'function') return false;
    const cleaned = cleanSpeechText(text);
    if (!cleaned) return;

    clearVoiceRetry();
    synthesis.cancel();
    const voices = synthesis.getVoices();
    const say = voice => {
      const utterance = new Utterance(cleaned);
      utterance.lang = voice?.lang || 'es-MX';
      if (voice) utterance.voice = voice;
      utterance.rate = slow ? 0.6 : 0.95;
      return utterance;
    };
    const utterance = say(pickSpanishVoice(voices));
    if (!voices.length && typeof synthesis.addEventListener === 'function') {
      const retry = () => {
        if (pendingVoiceRetry !== remove) return;
        try {
          clearVoiceRetry();
          const voice = pickSpanishVoice(synthesis.getVoices());
          if (voice) {
            synthesis.cancel();
            synthesis.speak(say(voice));
          }
        } catch {}
      };
      const remove = () => synthesis.removeEventListener('voiceschanged', retry);
      pendingVoiceRetry = remove;
      // The default voice can already be usable while the voice list loads.
      utterance.onstart = () => {
        try {
          if (pendingVoiceRetry === remove) clearVoiceRetry();
        } catch {}
      };
      synthesis.addEventListener('voiceschanged', retry);
    }
    synthesis.speak(utterance);
  } catch {
    try { clearVoiceRetry(); } catch {}
  }
}
