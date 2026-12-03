import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import en from './en.js';
import ur from './ur.js';

const DICTS = { en, ur };
const KEY = 'lm.lang';
const LangCtx = createContext({ lang: 'en', t: (k) => en[k] ?? k, setLang() {} });

/** Fill {name} placeholders. */
export function format(text, vars = {}) {
  return String(text).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? `{${k}}`);
}

export function translate(lang, key, vars) {
  const text = DICTS[lang]?.[key] ?? en[key] ?? key;
  return format(text, vars);
}

function initial() {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && DICTS[saved]) return saved;
  } catch {
    /* storage blocked */
  }
  return typeof navigator !== 'undefined' && navigator.language?.startsWith('ur') ? 'ur' : 'en';
}

export function LangProvider({ children }) {
  const [lang, setLangState] = useState(initial);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ur' ? 'rtl' : 'ltr';
  }, [lang]);
  const setLang = useCallback((l) => {
    setLangState(l);
    try {
      localStorage.setItem(KEY, l);
    } catch {
      /* storage blocked */
    }
  }, []);
  const t = useCallback((key, vars) => translate(lang, key, vars), [lang]);
  return <LangCtx.Provider value={{ lang, t, setLang }}>{children}</LangCtx.Provider>;
}

export function useT() {
  return useContext(LangCtx);
}

export function LangToggle() {
  const { lang, setLang, t } = useT();
  return (
    <button
      className="link"
      onClick={() => setLang(lang === 'ur' ? 'en' : 'ur')}
      lang={lang === 'ur' ? 'en' : 'ur'}
    >
      {t('top.language')}
    </button>
  );
}
