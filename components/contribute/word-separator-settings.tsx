"use client";
import { useEffect, useState } from "react";
import { contributeMessages } from "../../i18n/contribute";
import { isWordSegmentation, sameSegmentation, splitWords, type LanguageSettings, type WordSegmentation } from "../../lib/contribute/segmentation";
import { useLocale } from "../locale-provider";

const commonSeparators = [".", ",", ";", ":", "?", "!", "…", "(", ")", "-", "—", "\"", "'"];

type Props = {
  language: string; settings: LanguageSettings; disabled: boolean; saving: boolean; error: "save" | "conflict" | null;
  onSave: (segmentation: WordSegmentation) => Promise<void>; onReload: () => Promise<boolean>; onDirtyChange: (dirty: boolean) => void;
};

export function WordSeparatorSettings(props: Props) {
  const { locale } = useLocale(); const c = contributeMessages[locale];
  const [preview, setPreview] = useState("");
  const [reload, setReload] = useState(0);
  return <details className="contribute-separators">
    <summary>{c.wordSeparators}<span>{props.language}</span></summary>
    <SeparatorEditor key={`${props.settings.version}-${reload}`} {...props} preview={preview} setPreview={setPreview} onReload={async () => { const loaded = await props.onReload(); if (loaded) setReload((value) => value + 1); return loaded; }} />
  </details>;
}

function SeparatorEditor({ settings, disabled, saving, error, onSave, onReload, onDirtyChange, preview, setPreview }: Props & { preview: string; setPreview: (text: string) => void }) {
  const { locale } = useLocale(); const c = contributeMessages[locale];
  const [segmentation, setSegmentation] = useState(settings.segmentation);
  const [custom, setCustom] = useState("");
  const dirty = !sameSegmentation(segmentation, settings.segmentation);
  useEffect(() => { onDirtyChange(dirty || Boolean(custom)); return () => onDirtyChange(false); }, [dirty, custom, onDirtyChange]);
  const words = splitWords(preview, segmentation);
  const customSeparators = segmentation.separators.filter((separator) => !commonSeparators.includes(separator));
  const added = { ...segmentation, separators: [...segmentation.separators, custom] };
  function toggle(separator: string) {
    setSegmentation((current) => ({ ...current, separators: current.separators.includes(separator) ? current.separators.filter((item) => item !== separator) : [...current.separators, separator] }));
  }
  return <>
    <p>{c.wordSeparatorsHint}</p>
    <fieldset disabled={disabled || saving}>
      <label className="contribute-whitespace"><input type="checkbox" checked={segmentation.splitOnWhitespace} onChange={(event) => setSegmentation({ ...segmentation, splitOnWhitespace: event.target.checked })} />{c.splitWhitespace}</label>
      <div className="contribute-separator-options" role="group" aria-label={c.punctuationSeparators}>
        {[...commonSeparators, ...customSeparators].map((separator) => <button type="button" key={separator} aria-label={`${c.separator}: ${separator}`} aria-pressed={segmentation.separators.includes(separator)} disabled={!segmentation.separators.includes(separator) && segmentation.separators.length >= 50} onClick={() => toggle(separator)}><bdi>{separator}</bdi></button>)}
      </div>
      <div className="contribute-custom-separator"><label><span>{c.customSeparator}</span><input maxLength={20} value={custom} onChange={(event) => setCustom(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && isWordSegmentation(added)) { event.preventDefault(); setSegmentation(added); setCustom(""); } }} /></label><button type="button" className="contribute-secondary" disabled={!isWordSegmentation(added)} onClick={() => { setSegmentation(added); setCustom(""); }}>{c.addSeparator}</button></div>
      <small>{c.customSeparatorHint}</small>
      <button type="button" className="contribute-text-button" onClick={() => setSegmentation({ splitOnWhitespace: true, separators: [] })}>{c.resetSeparators}</button>
    </fieldset>
    <label className="contribute-separator-preview"><span>{c.separatorPreview}</span><input dir="auto" maxLength={10000} value={preview} placeholder={c.separatorPreviewPlaceholder} onChange={(event) => setPreview(event.target.value)} /></label>
    <div className="contribute-separator-tokens" aria-label={c.resultingWords} aria-live="polite">{words.map((word, index) => <span key={index} dir="auto">{word}</span>)}</div>
    <p className="contribute-muted">{c.separatorImpact}</p>
    {error && <p role="alert" className="contribute-error">{error === "conflict" ? c.separatorConflict : c.separatorSaveError}<button type="button" className="contribute-text-button" disabled={saving} onClick={() => void onReload()}>{c.reloadSeparators}</button></p>}
    {!disabled && <div className="contribute-separator-actions"><button type="button" className="contribute-primary" disabled={!dirty || saving || Boolean(custom)} onClick={() => void onSave(segmentation)}>{saving ? c.saving : c.saveSeparators}</button><span role="status">{dirty || custom ? c.unsaved : c.separatorsSaved}</span></div>}
  </>;
}
