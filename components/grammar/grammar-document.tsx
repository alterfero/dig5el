"use client";

import { Fragment } from "react";
import type { GrammarExample, GrammarOutput } from "../../lib/grammar/model";
import { grammarMessages } from "../../i18n/grammar";
import { useLocale } from "../locale-provider";

/** Render generated text as text, with a small safe subset of Markdown emphasis. */
function InlineText({ text }: { text: string }) {
  return text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g).map((part, index) => part.startsWith("**")
    ? <strong key={index}>{part.slice(2, -2)}</strong> : part.startsWith("*") ? <em key={index}>{part.slice(1, -1)}</em>
      : part.startsWith("`") ? <code key={index}>{part.slice(1, -1)}</code> : <Fragment key={index}>{part}</Fragment>);
}
function Prose({ text }: { text: string }) {
  return text.split(/\n\s*\n/).filter(Boolean).map((paragraph, index) => {
    const lines = paragraph.trim().split("\n");
    if (lines.every((line) => /^[-*] /.test(line))) return <ul key={index}>{lines.map((line, i) => <li key={i}><InlineText text={line.slice(2)} /></li>)}</ul>;
    if (lines.every((line) => /^\d+\. /.test(line))) return <ol key={index}>{lines.map((line, i) => <li key={i}><InlineText text={line.replace(/^\d+\. /, "")} /></li>)}</ol>;
    return <p key={index}><InlineText text={paragraph.replace(/^#{1,6}\s+/gm, "")} /></p>;
  });
}
function Example({ example }: { example: GrammarExample }) {
  return <blockquote className="grammar-example"><p className="grammar-example-target"><InlineText text={example.target_sentence} /></p><p className="grammar-example-translation"><InlineText text={example.source_sentence} /></p>{example.description && <div className="grammar-example-explanation"><Prose text={example.description} /></div>}</blockquote>;
}
export function GrammarDocument({ output, readerLanguage }: { output: GrammarOutput; readerLanguage: string }) {
  const { locale } = useLocale(); const c = grammarMessages[locale];
  const hasSources = Object.values(output.sources).some((items) => items?.length);
  return <article className="grammar-document" lang={readerLanguage} aria-labelledby="grammar-output-title">
    <div className="grammar-document-content"><header><h2 id="grammar-output-title"><InlineText text={output.title} /></h2><div className="grammar-document-introduction"><Prose text={output.introduction} /></div></header>
      {output.sections.map((section, index) => {
        const examples = section.examples ?? (Array.isArray(section.example) ? section.example : section.example ? [section.example] : []);
        return <section className="grammar-document-section" key={index}><h3><InlineText text={section.focus} /></h3><Prose text={typeof section.description === "string" ? section.description : section.description.description} />{examples.map((example, exampleIndex) => <Example key={exampleIndex} example={example} />)}</section>;
      })}
      {output.conclusion && <section className="grammar-document-conclusion"><h3 lang={locale}>{c.conclusion}</h3><Prose text={output.conclusion} /></section>}
      {!!output.translation_drills?.length && <section className="grammar-document-section"><h3 lang={locale}>{c.drills}</h3><ol className="grammar-drills">{output.translation_drills.map((drill, index) => <li key={index}><strong><InlineText text={drill.target} /></strong><span><InlineText text={drill.source} /></span></li>)}</ol></section>}
    </div>
    <details className="grammar-document-sources" lang={locale}><summary>{c.outputSources}</summary>{hasSources ? (["cqs", "documents", "pairs"] as const).map((key) => !!output.sources[key]?.length && <section key={key}><h4>{c[key]}</h4><ul>{output.sources[key]!.map((source, index) => <li key={index}>{source}</li>)}</ul></section>) : <p>{c.noSources}</p>}</details>
  </article>;
}
