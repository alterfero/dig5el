"use client";

import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { contributeMessages } from "../../i18n/contribute";
import { conceptDisplayName, defaultConceptNameLookup, type ConceptNames } from "../../lib/contribute/concept-names";
import type { WordLink } from "../../lib/contribute/model";
import { Icon } from "../icon";
import { useLocale } from "../locale-provider";
import "./word-meaning-matcher.css";

type Endpoint = { side: "word" | "concept"; index: number };
type Point = { x: number; y: number };
type Layout = { words: Point[]; concepts: Point[] };
const colors = ["#497d62", "#a96937", "#7061aa", "#357e94", "#ad5274", "#82752c"];
const colorStyle = (index: number) => ({ "--connection-color": colors[index % colors.length] }) as CSSProperties;
const sameEndpoint = (a: Endpoint | null, b: Endpoint) => a?.side === b.side && a.index === b.index;
const curve = (from: Point, to: Point) => {
  const bend = Math.max(24, Math.abs(to.x - from.x) * .5);
  return `M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`;
};

export function WordMeaningMatcher({ words, concepts, links, onChange, onAddConcept, disabled, language, conceptNames = defaultConceptNameLookup }: {
  words: string[]; concepts: string[]; links: WordLink[]; onChange: (links: WordLink[]) => void;
  onAddConcept: (name: string) => void; disabled: boolean; language: string; conceptNames?: ConceptNames;
}) {
  const { locale } = useLocale(); const c = contributeMessages[locale];
  const id = useId();
  const [selection, setSelection] = useState<Endpoint | null>(null);
  const [newConcept, setNewConcept] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [undo, setUndo] = useState<{ before: WordLink[]; after: WordLink[] } | null>(null);
  const board = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<Layout>({ words: [], concepts: [] });
  const gesture = useRef<{ from: Endpoint; start: Point; moved: boolean; pointerId: number } | null>(null);
  const skipClick = useRef(false);
  const [drag, setDrag] = useState<{ from: Endpoint; to: Point; target: Endpoint | null } | null>(null);
  const names = concepts.map((concept) => conceptDisplayName(concept, conceptNames));
  const layoutKey = JSON.stringify([words, names]);
  const connections = concepts.flatMap((concept, conceptIndex) => (links.find((link) => link.concept === concept)?.words ?? [])
    .filter((index) => index >= 0 && index < words.length).map((wordIndex) => ({ concept, conceptIndex, wordIndex })));
  const linkedMeanings = new Set(connections.map(({ concept }) => concept)).size;
  const progress = c.matchProgress.replace("{linked}", String(linkedMeanings)).replace("{total}", String(concepts.length));
  const complete = concepts.length > 0 && linkedMeanings === concepts.length;
  const canUndo = undo !== null && undo.after === links;

  // Measure actual cards so wrapped labels, responsive layouts and hidden tabs keep their wires aligned.
  useEffect(() => {
    const element = board.current;
    if (!element) return;
    const measure = () => {
      const bounds = element.getBoundingClientRect();
      const points = (side: Endpoint["side"]) => Array.from(element.querySelectorAll<HTMLElement>(`[data-match-side="${side}"]`)).map((node) => {
        const rect = node.getBoundingClientRect();
        return { x: (side === "word" ? rect.right : rect.left) - bounds.left, y: rect.top + rect.height / 2 - bounds.top };
      });
      const next = { words: points("word"), concepts: points("concept") };
      setLayout((previous) => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    element.querySelectorAll("button").forEach((node) => observer?.observe(node));
    window.addEventListener("resize", measure);
    return () => { observer?.disconnect(); window.removeEventListener("resize", measure); };
  }, [layoutKey]);

  function toggle(wordIndex: number, conceptIndex: number) {
    if (disabled || !words[wordIndex] || !concepts[conceptIndex]) return;
    const concept = concepts[conceptIndex];
    const positions = links.find((link) => link.concept === concept)?.words ?? [];
    const removing = positions.includes(wordIndex);
    const updated = removing ? positions.filter((index) => index !== wordIndex) : [...positions, wordIndex].sort((a, b) => a - b);
    const next = [...links.filter((link) => link.concept !== concept), { concept, words: updated }];
    setUndo({ before: links, after: next });
    onChange(next);
    setAnnouncement((removing ? c.matchDisconnected : c.matchConnected).replace("{word}", words[wordIndex]).replace("{meaning}", names[conceptIndex]));
  }

  function choose(endpoint: Endpoint, clickDetail: number) {
    if (disabled) return;
    if (skipClick.current) {
      skipClick.current = false;
      if (clickDetail > 0) return;
    }
    setAnnouncement("");
    if (selection && selection.side !== endpoint.side) {
      toggle(endpoint.side === "word" ? endpoint.index : selection.index, endpoint.side === "concept" ? endpoint.index : selection.index);
    } else setSelection(sameEndpoint(selection, endpoint) ? null : endpoint);
  }

  function endpointAt(x: number, y: number): Endpoint | null {
    const node = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-match-side]");
    if (!node || !board.current?.contains(node) || node.hasAttribute("disabled")) return null;
    return { side: node.dataset.matchSide as Endpoint["side"], index: Number(node.dataset.matchIndex) };
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, from: Endpoint) {
    if (disabled || event.button !== 0 || !event.isPrimary) return;
    skipClick.current = false;
    gesture.current = { from, start: { x: event.clientX, y: event.clientY }, moved: false, pointerId: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId || disabled) return;
    if (Math.hypot(event.clientX - current.start.x, event.clientY - current.start.y) < 6 && !current.moved) return;
    current.moved = true;
    const bounds = board.current!.getBoundingClientRect();
    setDrag({ from: current.from, to: { x: event.clientX - bounds.left, y: event.clientY - bounds.top }, target: endpointAt(event.clientX, event.clientY) });
  }

  function endDrag(event: PointerEvent<HTMLButtonElement>) {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (current.moved) {
      skipClick.current = true;
      const target = endpointAt(event.clientX, event.clientY);
      if (target && target.side !== current.from.side) {
        toggle(target.side === "word" ? target.index : current.from.index, target.side === "concept" ? target.index : current.from.index);
        setSelection(current.from);
      }
    }
    gesture.current = null; setDrag(null);
  }

  function cancelDrag() { skipClick.current = Boolean(gesture.current?.moved) || skipClick.current; gesture.current = null; setDrag(null); }
  function addConcept() {
    const name = newConcept.trim();
    if (disabled || !name || concepts.length >= 200) return;
    onAddConcept(name);
    setSelection({ side: "concept", index: concepts.includes(name) ? concepts.indexOf(name) : concepts.length });
    setNewConcept(""); setAnnouncement("");
  }

  const instruction = disabled ? c.matchReadOnly : !words.length ? c.noWords : !concepts.length ? c.noConcepts
    : selection?.side === "word" ? c.matchPickMeaning.replace("{word}", words[selection.index] ?? "")
    : selection?.side === "concept" ? c.matchPickWords.replace("{meaning}", names[selection.index] ?? "") : c.matchStart;
  const dragOrigin = drag ? (drag.from.side === "word" ? layout.words : layout.concepts)[drag.from.index] : undefined;

  return <section className="meaning-match" aria-labelledby={`${id}-title`}>
    <header className="meaning-match-header">
      <span className="meaning-match-emblem"><Icon name="spark" /></span>
      <div><h4 id={`${id}-title`}>{c.connections}</h4><p>{c.matchSubtitle}</p></div>
      <div className="meaning-match-score" aria-label={progress}><strong>{linkedMeanings}<span> / {concepts.length}</span></strong><small>{c.matchMeanings}</small></div>
    </header>
    <div className="meaning-match-progress" role="progressbar" aria-label={c.connections} aria-valuemin={0} aria-valuemax={Math.max(1, concepts.length)} aria-valuenow={linkedMeanings} aria-valuetext={progress}>
      <span style={{ width: `${concepts.length ? linkedMeanings / concepts.length * 100 : 0}%` }} />
    </div>
    <p className="meaning-match-prompt" id={`${id}-instruction`} role="status"><Icon name={announcement ? "check" : "link"} /><span>{announcement || instruction}</span></p>
    <div className="meaning-match-board" ref={board}>
      <div className="meaning-match-headings"><span>{c.matchSentence}{language && <small>{language}</small>}</span><span>{c.matchMeanings}<small>{c.matchConcepts}</small></span></div>
      <svg className="meaning-match-wires" aria-hidden="true" focusable="false">
        {connections.map(({ concept, conceptIndex, wordIndex }) => layout.words[wordIndex] && layout.concepts[conceptIndex] && <path key={`${concept}-${wordIndex}`} d={curve(layout.words[wordIndex], layout.concepts[conceptIndex])} style={colorStyle(conceptIndex)} />)}
        {drag && dragOrigin && <path className="meaning-match-preview" d={drag.from.side === "word" ? curve(dragOrigin, drag.to) : curve(drag.to, dragOrigin)} strokeDasharray="5 5" />}
      </svg>
      <div className="meaning-match-columns">
        {(["word", "concept"] as const).map((side) => <div key={side} className="meaning-match-column" role="group" aria-label={side === "word" ? c.matchSentence : c.matchMeanings}>
          {(side === "word" ? words : names).map((label, index) => {
            const endpoint = { side, index };
            const matches = connections.filter((link) => side === "word" ? link.wordIndex === index : link.conceptIndex === index);
            const selected = sameEndpoint(selection, endpoint);
            const related = selection && selection.side !== side && matches.some((link) => selection.side === "word" ? link.wordIndex === selection.index : link.conceptIndex === selection.index);
            const count = matches.length;
            const description = matches.map((link) => side === "word" ? names[link.conceptIndex] : `${words[link.wordIndex]} (${link.wordIndex + 1})`).join(", ");
            return <button type="button" key={side === "word" ? `${index}-${label}` : concepts[index]} data-match-side={side} data-match-index={index}
              className={`meaning-match-node meaning-match-${side}${selected ? " is-selected" : ""}${count ? " is-connected" : ""}${related ? " is-related" : ""}${drag && sameEndpoint(drag.target, endpoint) && drag.from.side !== side ? " is-drop-target" : ""}`}
              style={colorStyle(side === "concept" ? index : matches[0]?.conceptIndex ?? 0)}
              disabled={disabled || (side === "word" ? !concepts.length : !words.length)}
              aria-label={side === "word" ? `${label} (${index + 1})` : label} aria-pressed={selected}
              aria-describedby={`${id}-instruction ${id}-${side}-${index}-links`}
              onClick={(event) => choose(endpoint, event.detail)} onPointerDown={(event) => startDrag(event, endpoint)} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag}
              onKeyDown={(event) => { if (event.key === "Escape") { cancelDrag(); setSelection(null); setAnnouncement(""); } }}>
              {side === "word" && <span className="meaning-match-number" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>}
              <span className="meaning-match-label" dir="auto">{label}</span>
              <span className="meaning-match-sr-only" id={`${id}-${side}-${index}-links`}>{description ? `${c.matchLinkedTo} ${description}` : c.matchUnlinked}</span>
              {count > 0 && <span className="meaning-match-node-count" aria-hidden="true">{count}</span>}
              <span className="meaning-match-port" aria-hidden="true" />
            </button>;
          })}
          {!(side === "word" ? words : concepts).length && <p className="meaning-match-empty">{side === "word" ? c.noWords : c.noConcepts}</p>}
        </div>)}
      </div>
    </div>
    <div className="meaning-match-footer">
      <span className="meaning-match-hint">{disabled ? c.matchReadOnly : c.matchHint}</span>
      <button type="button" className="meaning-match-undo" aria-label={c.matchUndo} disabled={disabled || !canUndo} onClick={() => { if (canUndo) { onChange(undo.before); setUndo(null); setAnnouncement(c.matchUndone); } }}><Icon name="arrow-left" />{c.matchUndoShort}</button>
    </div>
    {complete && <p className="meaning-match-celebration"><Icon name="spark" />{c.matchComplete}</p>}
    {connections.length > 0 && <div className="meaning-match-links" role="group" aria-label={c.matchYourLinks}>
      {connections.map(({ concept, conceptIndex, wordIndex }) => <button type="button" className="meaning-match-link" style={colorStyle(conceptIndex)} key={`${concept}-${wordIndex}`} disabled={disabled}
        aria-label={c.matchDisconnect.replace("{word}", `${words[wordIndex]} (${wordIndex + 1})`).replace("{meaning}", names[conceptIndex])} onClick={() => toggle(wordIndex, conceptIndex)}>
        <span dir="auto">{words[wordIndex]} <small>({wordIndex + 1})</small></span><span aria-hidden="true">↔</span><span dir="auto">{names[conceptIndex]}</span><Icon name="close" />
      </button>)}
    </div>}
    <div className="meaning-match-add"><input disabled={disabled} aria-label={c.addConcept} placeholder={c.addConcept} maxLength={300} value={newConcept} onChange={(event) => setNewConcept(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addConcept(); } }} /><button type="button" className="contribute-secondary" disabled={disabled || !newConcept.trim() || concepts.length >= 200} onClick={addConcept}><Icon name="plus" />{c.add}</button></div>
    <small className="contribute-muted">{c.linksReset}</small>
  </section>;
}
