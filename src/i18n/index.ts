import en from "./en";
import zhTW from "./zh-tw";

// `prefix` is the URL path the locale is served under; English stays at the root.
const LANGS = {
  en: { prefix: "", strings: en },
  "zh-TW": { prefix: "/zh-tw", strings: zhTW },
};
export type Lang = keyof typeof LANGS;
export const LANG_LIST = Object.keys(LANGS) as Lang[];

// unknown languages fall back to English, like the bot's translator
export const strings = (lang: string): typeof en => (LANGS[lang as Lang] ?? LANGS.en).strings;

export const localePath = (lang: Lang, path: string) => LANGS[lang].prefix + path;

export function getStaticPaths() {
  return LANG_LIST.map(lang => ({ params: { lang: LANGS[lang].prefix.slice(1) || undefined }, props: { lang } }));
}

// for client scripts: the page's <html lang> says which locale it was built for
export const pageStrings = () => strings(typeof document === "undefined" ? "en" : document.documentElement.lang);
