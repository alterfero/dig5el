"use client";
import { useLocale } from "../../../components/locale-provider";
import { grammarMessages } from "../../../i18n/grammar";
export default function GrammarError({ reset }: { reset: () => void }) {
  const { locale } = useLocale(); const c = grammarMessages[locale];
  return <main className="auth-page"><section className="auth-card"><h1>{c.title}</h1><p role="alert">{c.error}</p><button className="auth-primary-button" onClick={reset}>{c.retry}</button></section></main>;
}
