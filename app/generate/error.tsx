"use client";
import { useLocale } from "../../components/locale-provider";
import { generateMessages } from "../../i18n/generate";
export default function GenerateError({ reset }: { reset: () => void }) {
  const { locale } = useLocale(); const c = generateMessages[locale];
  return <main className="auth-page"><section className="auth-card"><h1>{c.title}</h1><p role="alert">{c.error}</p><button className="auth-primary-button" onClick={reset}>{c.retry}</button></section></main>;
}
