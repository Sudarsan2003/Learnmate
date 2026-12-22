import { useCallback, useEffect, useRef, useState } from "react";

// Voice for the chat: speak a question (speech-to-text) and hear an answer
// (text-to-speech), both built into the browser. Recognition cannot detect the
// language by itself, so the student picks it next to the mic. The words come
// back in that language's script, which is what makes the tutor answer in it.

export const VOICE_LANGS = [
  { code: "en-IN", label: "English" },
  { code: "te-IN", label: "తెలుగు" },
  { code: "kn-IN", label: "ಕನ್ನಡ" },
  { code: "hi-IN", label: "हिन्दी" },
];

const LANG_KEY = "learnmate.voiceLang";

const ERRORS = {
  "not-allowed": "Microphone is blocked. Allow it in your browser's site settings.",
  "service-not-allowed": "Microphone is blocked. Allow it in your browser's site settings.",
  "audio-capture": "No microphone found.",
  "no-speech": "I didn't hear anything. Tap the mic and try again.",
  network: "Voice needs an internet connection. Try again.",
  "language-not-supported": "This browser can't listen in that language.",
};

/** Speak into the composer. `onText` gets everything heard so far. */
export function useVoiceInput(onText) {
  const Recognition = typeof window === "undefined" ? null : window.SpeechRecognition || window.webkitSpeechRecognition;
  const [lang, setLangState] = useState(() => {
    try { return localStorage.getItem(LANG_KEY) || "en-IN"; } catch { return "en-IN"; }
  });
  const [listening, setListening] = useState(false);
  const [error, setError] = useState("");
  const recRef = useRef(null);

  const setLang = useCallback((value) => {
    setLangState(value);
    try { localStorage.setItem(LANG_KEY, value); } catch { /* storage unavailable */ }
  }, []);

  // Drops the recognition without letting late results overwrite the composer.
  const cancel = useCallback(() => {
    const rec = recRef.current;
    recRef.current = null;
    rec?.abort();
    setListening(false);
  }, []);

  const stop = useCallback(() => recRef.current?.stop(), []);

  const start = useCallback(
    (already = "") => {
      if (!Recognition) return;
      cancel();
      window.speechSynthesis?.cancel(); // don't transcribe our own read-aloud
      const rec = new Recognition();
      rec.lang = lang;
      rec.interimResults = true;
      rec.onresult = (e) => {
        if (recRef.current !== rec) return;
        const heard = Array.from(e.results, (r) => r[0].transcript).join("");
        onText([already.trim(), heard.trim()].filter(Boolean).join(" "));
      };
      rec.onerror = (e) => {
        if (recRef.current === rec && e.error !== "aborted") {
          setError(ERRORS[e.error] ?? "Voice didn't work. Please type your question.");
        }
      };
      rec.onend = () => {
        if (recRef.current !== rec) return;
        recRef.current = null;
        setListening(false);
      };
      recRef.current = rec;
      setError("");
      setListening(true);
      rec.start();
    },
    [Recognition, lang, onText, cancel],
  );

  useEffect(() => cancel, [cancel]);

  return { supported: !!Recognition, lang, setLang, listening, error, start, stop, cancel };
}

// ------------------------------------------------------------------ read aloud

const scriptLang = (text) => {
  if (/[\u0C00-\u0C7F]/.test(text)) return "te-IN";
  if (/[\u0C80-\u0CFF]/.test(text)) return "kn-IN";
  if (/[\u0900-\u097F]/.test(text)) return "hi-IN";
  return "en-IN";
};

const plainText = (markdown) =>
  markdown
    .replace(/\*\*Sources:\*\*[\s\S]*$/i, "") // file names aren't worth hearing
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, "")
    .replace(/[#*_`>|]/g, " ");

// Long utterances are cut off by Chrome, so read a sentence or so at a time.
const pieces = (text) =>
  plainText(text)
    .split(/(?<=[.!?।])\s+|\n+/)
    .flatMap((s) => s.match(/.{1,180}(\s|$)|.{1,180}/g) ?? [])
    .map((s) => s.trim())
    .filter(Boolean);

let stopCurrent = null; // only one answer is read at a time

export function useReadAloud(text) {
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState("");
  const runRef = useRef(0);
  const supported = typeof window !== "undefined" && !!window.speechSynthesis;

  const stop = useCallback(() => {
    runRef.current++;
    window.speechSynthesis?.cancel();
    setSpeaking(false);
  }, []);

  function speak() {
    const synth = window.speechSynthesis;
    stopCurrent?.();
    stopCurrent = stop;
    const run = ++runRef.current;
    const voices = synth.getVoices();
    const voiceFor = (lang) =>
      voices.find((v) => v.lang?.replace("_", "-") === lang) ?? voices.find((v) => v.lang?.startsWith(lang.slice(0, 2)));
    const queue = pieces(text).map((piece) => ({ piece, lang: scriptLang(piece) }));
    const missing = voices.length > 0 && queue.find((q) => q.lang !== "en-IN" && !voiceFor(q.lang));
    if (missing) {
      const name = VOICE_LANGS.find((l) => l.code === missing.lang)?.label;
      setError(`This device has no ${name} voice. Add it in the device's speech settings.`);
      return;
    }
    setError("");
    setSpeaking(queue.length > 0);
    queue.forEach(({ piece, lang }, i) => {
      const u = new SpeechSynthesisUtterance(piece);
      u.lang = lang;
      const voice = voiceFor(lang);
      if (voice) u.voice = voice;
      u.rate = 0.9;
      u.onend = u.onerror = () => {
        if (runRef.current === run && i === queue.length - 1) setSpeaking(false);
      };
      synth.speak(u);
    });
    synth.resume();
  }

  useEffect(
    () => () => {
      if (stopCurrent === stop) {
        stop();
        stopCurrent = null;
      }
    },
    [stop],
  );

  return { supported, speaking, error, speak, stop };
}
