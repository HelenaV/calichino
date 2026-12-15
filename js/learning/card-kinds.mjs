export function kindOf(c) {
  if (c.deck === 'literatur') return 'literatur';
  return c.kind || (c.verb ? 'konjugation' : c.type === 'Wendung' ? 'wendung' : 'vokabel');
}

export function passiveOnly(c) { return !!(c && (c.passiveOnly || c.deck === 'literatur')); }
