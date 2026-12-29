import { getLangTag, t } from '../locales/index.js';

export function readAloudText(text) {
  if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
    return { ok: false, message: t('auth.speechUnavailable') };
  }
  try {
    window.speechSynthesis.cancel();
    const targetTag = getLangTag();
    const langPrefix = targetTag.split('-')[0].toLowerCase();
    const voices = window.speechSynthesis.getVoices();
    const match = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith(langPrefix));
    if (voices.length > 0 && !match) {
      return { ok: false, message: t('auth.speechUnavailable') };
    }
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = match ? match.lang : targetTag;
    if (match) utter.voice = match;
    utter.rate = 0.95;
    window.speechSynthesis.speak(utter);
    return { ok: true };
  } catch {
    return { ok: false, message: t('auth.speechUnavailable') };
  }
}
