import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { jaJP, zhCN, type MessageKey } from './messages';
import { visitorLocales, visitorMessages, type VisitorLocale, type VisitorMessageKey } from './visitorMessages';

export type Locale = VisitorLocale;
type Translate = (key: MessageKey | VisitorMessageKey, values?: Record<string, string | number>) => string;
type I18nContextValue = { locale: Locale; setLocale: (locale: Locale) => void; t: Translate };
const LANGUAGE_KEY = 'exhibition-audio-language-v2';
const I18nContext = createContext<I18nContextValue | null>(null);

function storedLocale(key: string): Locale {
  try {
    const saved = localStorage.getItem(key);
    if (visitorLocales.includes(saved as Locale)) return saved as Locale;
  } catch { /* Language selection still works without storage. */ }
  return 'ja-JP';
}

export function I18nProvider({ children, preferenceKey }: { children: ReactNode; preferenceKey?: string }) {
  const [locale, updateLocale] = useState(() => storedLocale(preferenceKey ?? LANGUAGE_KEY));
  useEffect(() => {
    if (preferenceKey) return;
    try { localStorage.setItem(LANGUAGE_KEY, locale); } catch { /* Optional preference. */ }
  }, [locale, preferenceKey]);
  const setLocale = useCallback((nextLocale: Locale) => {
    updateLocale(nextLocale);
    if (preferenceKey) {
      try { localStorage.setItem(preferenceKey, nextLocale); } catch { /* Optional preference. */ }
    }
  }, [preferenceKey]);
  const value = useMemo<I18nContextValue>(() => {
    const dictionary = { ...(locale === 'zh-CN' ? zhCN : jaJP), ...visitorMessages[locale] };
    return {
      locale,
      setLocale,
      t: (key, values = {}) => Object.entries(values).reduce(
        (message, [name, replacement]) => message.replaceAll(`{{${name}}}`, String(replacement)),
        dictionary[key],
      ),
    };
  }, [locale, setLocale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const context = useContext(I18nContext);
  if (!context) throw new Error('useI18n must be used inside I18nProvider');
  return context;
}

export function operatorLocale(locale: Locale): 'zh-CN' | 'ja-JP' {
  return locale === 'zh-CN' || locale === 'zh-TW' ? 'zh-CN' : 'ja-JP';
}

export function useOperatorI18n() {
  const context = useI18n();
  const locale = operatorLocale(context.locale);
  const dictionary = locale === 'zh-CN' ? zhCN : jaJP;
  const t: Translate = (key, values = {}) => {
    const message = key in dictionary ? dictionary[key as MessageKey] : context.t(key);
    return Object.entries(values).reduce((text, [name, replacement]) => text.replaceAll(`{{${name}}}`, String(replacement)), message);
  };
  return { ...context, locale, t };
}
