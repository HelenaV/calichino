import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanSpeechText, pickSpanishVoice, speakSpanish, stopSpeech } from '../../js/audio/speech.mjs';

test('cleans highlights and whitespace without changing accents or punctuation', () => {
  assert.equal(cleanSpeechText(' \n ¿Dónde está [[la\t parada]]?  [[Aquí]].  '), '¿Dónde está la parada? Aquí.');
  assert.equal(cleanSpeechText(' [[ ]] '), '');
  assert.equal(cleanSpeechText(undefined), '');
});

test('prefers Mexican Spanish, then the other Latin American locales', () => {
  const spain = { lang: 'es-ES', name: 'Enhanced', localService: true };
  const mexico = { lang: 'ES_mx' };
  const salvador = { lang: 'es-SV' };
  const latinAmerica = { lang: 'es-419' };
  const colombia = { lang: 'es-CO' };
  const argentina = { lang: 'es-AR' };
  const other = { lang: 'es-GQ' };
  assert.equal(pickSpanishVoice([spain, salvador, latinAmerica, colombia, mexico]), mexico);
  assert.equal(pickSpanishVoice([latinAmerica, salvador]), salvador);
  assert.equal(pickSpanishVoice([colombia, latinAmerica]), latinAmerica);
  assert.equal(pickSpanishVoice([argentina, colombia]), colombia);
  assert.equal(pickSpanishVoice([spain, other, argentina]), argentina);
  assert.equal(pickSpanishVoice([spain, other]), other);
  assert.equal(pickSpanishVoice([{ lang: 'es-Latn-ES' }, other]), other);
  assert.equal(pickSpanishVoice([spain]), spain);
  const spanish = { lang: 'es' };
  assert.equal(pickSpanishVoice([{ lang: 'en-US' }, spanish]), spanish);
  assert.equal(pickSpanishVoice([{ lang: 'en-US' }]), null);
  assert.equal(pickSpanishVoice([]), null);
});

test('prefers local and enhanced voices within the same locale', () => {
  const online = { lang: 'es-MX', name: 'Voice' };
  const local = { ...online, localService: true };
  const enhancedOnline = { ...online, name: 'Voice (Enhanced)' };
  const enhancedLocal = { ...local, name: 'Voice (Enhanced)' };
  assert.equal(pickSpanishVoice([online, enhancedOnline]), enhancedOnline);
  assert.equal(pickSpanishVoice([online, enhancedOnline, local]), local);
  assert.equal(pickSpanishVoice([online, local, enhancedLocal]), enhancedLocal);
});

function mockSpeech(t, initialVoices) {
  const events = [];
  let voices = initialVoices;
  const synthesis = new EventTarget();
  Object.assign(synthesis, {
    getVoices: () => voices,
    cancel: () => events.push('cancel'),
    speak: utterance => events.push(utterance)
  });
  globalThis.speechSynthesis = synthesis;
  globalThis.SpeechSynthesisUtterance = class {
    constructor(text) { this.text = text; }
  };
  t.after(() => {
    stopSpeech();
    delete globalThis.SpeechSynthesisUtterance;
    delete globalThis.speechSynthesis;
  });
  return {
    events,
    synthesis,
    changeVoices(next) {
      voices = next;
      synthesis.dispatchEvent(new Event('voiceschanged'));
    }
  };
}

test('cancels before speaking, applies the rate and voice, and skips empty text', t => {
  const voice = { lang: 'es-SV' };
  const { events, changeVoices } = mockSpeech(t, [voice]);
  speakSpanish('  [[Buenos]] días. ', { slow: true });
  assert.equal(events[0], 'cancel');
  assert.deepEqual({ ...events[1] }, { text: 'Buenos días.', lang: 'es-SV', voice, rate: 0.6 });
  changeVoices([{ lang: 'en-US' }]);
  speakSpanish('Hola.');
  assert.equal(events[2], 'cancel');
  assert.deepEqual({ ...events[3] }, { text: 'Hola.', lang: 'es-MX', rate: 0.95 });
  speakSpanish(' [[   ]] ');
  assert.equal(events.length, 4);
  stopSpeech();
  assert.equal(events[4], 'cancel');
});

test('retries once when Spanish voices arrive before the fallback starts', t => {
  const { events, changeVoices } = mockSpeech(t, []);
  speakSpanish('Hola.');
  assert.equal(events[1].lang, 'es-MX');
  changeVoices([{ lang: 'es-SV' }]);
  assert.equal(events[2], 'cancel');
  assert.deepEqual({ ...events[3] }, { text: 'Hola.', lang: 'es-SV', voice: { lang: 'es-SV' }, rate: 0.95 });
  changeVoices([{ lang: 'es-MX' }]);
  assert.equal(events.length, 4);
});

test('clears pending retries when speech starts or is stopped', t => {
  const { events, changeVoices } = mockSpeech(t, []);
  speakSpanish('Hola.');
  events[1].onstart();
  changeVoices([{ lang: 'es-SV' }]);
  assert.equal(events.length, 2);

  changeVoices([]);
  speakSpanish('Adiós.');
  stopSpeech();
  changeVoices([{ lang: 'es-SV' }]);
  assert.equal(events.length, 5);
  assert.equal(events.at(-1), 'cancel');
});

test('missing or throwing speech APIs are safe', t => {
  assert.doesNotThrow(() => speakSpanish('Hola.'));
  assert.doesNotThrow(stopSpeech);
  const { synthesis, events } = mockSpeech(t, []);
  delete globalThis.SpeechSynthesisUtterance;
  assert.doesNotThrow(() => speakSpanish('Hola.'));
  assert.doesNotThrow(stopSpeech);
  assert.deepEqual(events, []);

  globalThis.SpeechSynthesisUtterance = class {};
  synthesis.cancel = () => { throw new Error('unavailable'); };
  assert.doesNotThrow(() => speakSpanish('Hola.'));
  assert.doesNotThrow(stopSpeech);
  assert.deepEqual(events, []);
});
