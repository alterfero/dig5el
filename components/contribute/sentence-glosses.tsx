"use client";
import { contributeMessages } from "../../i18n/contribute";
import type { GlossText, SentenceGlosses as Glosses } from "../../lib/contribute/model";
import { useLocale } from "../locale-provider";

function GlossValues({ values }: { values: GlossText[] }) {
  return <>{values.map((value, index) => <span className="contribute-gloss-value" key={index}>
    <span dir="auto">{value.text}</span>{value.language && <small>{value.language}</small>}
  </span>)}</>;
}

export function SentenceGlosses({ glosses, translation, compact = false }: { glosses?: Glosses; translation: string; compact?: boolean }) {
  const { locale } = useLocale(); const c = contributeMessages[locale];
  if (!glosses) return null;
  const changed = glosses.baseline !== translation;
  return <section className={`contribute-glosses${compact ? " compact" : ""}`} aria-label={c.glossedText}>
    <h4>{c.glossedText}</h4>
    {!compact && <p className="contribute-gloss-hint">{c.glossReadOnly}</p>}
    {changed && <p className="contribute-gloss-hint">{c.glossOriginalSentence}<br /><span dir="auto">{glosses.baseline}</span></p>}
    <div className="contribute-gloss-words">
      {glosses.words.map((word, index) => <div className="contribute-gloss-word" key={index}>
        <strong dir="auto">{word.text || "□"}</strong>
        {word.morphemes.length > 0 && <div className="contribute-gloss-morphemes" aria-label={c.glossMorphemes}>
          {word.morphemes.map((morph, morphIndex) => {
            const form = morph.forms.find((item) => item.language === glosses.baselineLanguage) ?? morph.forms[0];
            return <div className="contribute-gloss-morpheme" key={morphIndex}>
              <span dir="auto">{form?.text || "□"}{form?.language && form.language !== glosses.baselineLanguage && <small> {form.language}</small>}</span>
              {morph.glosses.length ? <GlossValues values={morph.glosses} /> : <span className="contribute-gloss-missing" aria-label={c.glossMissing}>—</span>}
            </div>;
          })}
        </div>}
        {word.glosses.length > 0 && <div className="contribute-gloss-word-values" aria-label={c.glossWord}><GlossValues values={word.glosses} /></div>}
        {!word.morphemes.length && !word.glosses.length && <span className="contribute-gloss-missing" aria-label={c.glossMissing}>—</span>}
      </div>)}
    </div>
  </section>;
}
