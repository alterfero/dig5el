// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WordMeaningMatcher } from "../../components/contribute/word-meaning-matcher";
import { LocaleProvider } from "../../components/locale-provider";
import { localeStorageKey } from "../../i18n/messages";
import type { ConceptNames } from "../../lib/contribute/concept-names";
import type { WordLink } from "../../lib/contribute/model";

type Options = {
  words?: string[];
  concepts?: string[];
  links?: WordLink[];
  disabled?: boolean;
  conceptNames?: ConceptNames;
};

function renderMatcher(options: Options = {}) {
  const changed = vi.fn();
  const added = vi.fn();
  let savedLinks = options.links ?? [];
  function Harness() {
    const [links, setLinks] = useState(savedLinks);
    const [concepts, setConcepts] = useState(options.concepts ?? ["greeting", "emphasis"]);
    return <WordMeaningMatcher
      words={options.words ?? ["ora", "ora"]}
      concepts={concepts}
      links={links}
      onChange={(next) => { savedLinks = next; changed(next); setLinks(next); }}
      onAddConcept={(name) => { added(name); setConcepts((current) => [...current, name]); }}
      disabled={options.disabled ?? false}
      language="Tahitian"
      conceptNames={options.conceptNames}
    />;
  }
  const view = render(<LocaleProvider><Harness /></LocaleProvider>);
  return {
    ...view,
    changed,
    added,
    links: () => savedLinks.filter((link) => link.words.length),
  };
}

const originalHitTest = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
function pointerEvent(element: HTMLElement, type: string, x = 10, y = 10) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
  Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true } });
  fireEvent(element, event);
}
function prepareDrag(origin: HTMLElement, target: HTMLElement | null) {
  const capture = vi.fn();
  Object.defineProperty(origin, "setPointerCapture", { configurable: true, value: capture });
  const hitTest = vi.fn().mockReturnValue(target);
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: hitTest });
  pointerEvent(origin, "pointerdown");
  pointerEvent(origin, "pointermove", 120, 50);
  expect(capture).toHaveBeenCalledWith(1);
  return hitTest;
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(localeStorageKey, "en");
});
afterEach(() => {
  cleanup();
  if (originalHitTest) Object.defineProperty(document, "elementFromPoint", originalHitTest);
  else Reflect.deleteProperty(document, "elementFromPoint");
});

describe("visual word and meaning matching", () => {
  it("connects one word to multiple meanings and distinguishes repeated positions", () => {
    const matcher = renderMatcher();
    fireEvent.click(screen.getByRole("button", { name: "ora (2)" }));
    fireEvent.click(screen.getByRole("button", { name: "greeting" }));
    fireEvent.click(screen.getByRole("button", { name: "emphasis" }));
    expect(matcher.links()).toEqual([
      { concept: "greeting", words: [1] },
      { concept: "emphasis", words: [1] },
    ]);
    expect(screen.getByRole("progressbar", { name: "Words and meanings" })).toHaveAttribute("aria-valuetext", "2 of 2 meanings connected");
    expect(screen.getByText("Every meaning has a connection. Nice work!")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "ora (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "greeting" }));
    expect(matcher.links()).toEqual(expect.arrayContaining([
      { concept: "greeting", words: [0, 1] },
      { concept: "emphasis", words: [1] },
    ]));
    expect(screen.getByRole("button", { name: "Disconnect ora (1) from greeting" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Disconnect ora (2) from greeting" })).toBeInTheDocument();
  });

  it("lets a selected meaning connect multiple words and toggles existing connections off", () => {
    const matcher = renderMatcher();
    const greeting = screen.getByRole("button", { name: "greeting" });
    fireEvent.click(greeting);
    expect(greeting).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "ora (2)" }));
    fireEvent.click(screen.getByRole("button", { name: "ora (1)" }));
    expect(matcher.links()).toEqual([{ concept: "greeting", words: [0, 1] }]);
    expect(screen.getByRole("progressbar", { name: "Words and meanings" })).toHaveAttribute("aria-valuetext", "1 of 2 meanings connected");
    fireEvent.click(screen.getByRole("button", { name: "ora (2)" }));
    expect(matcher.links()).toEqual([{ concept: "greeting", words: [0] }]);
    expect(screen.queryByRole("button", { name: "Disconnect ora (2) from greeting" })).not.toBeInTheDocument();
  });

  it("deselects a word without accidentally creating a connection", () => {
    const matcher = renderMatcher();
    const word = screen.getByRole("button", { name: "ora (1)" });
    fireEvent.click(word);
    fireEvent.click(word);
    fireEvent.click(screen.getByRole("button", { name: "greeting" }));
    expect(matcher.changed).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "greeting" })).toHaveAttribute("aria-pressed", "true");
  });

  it("renders imported links using friendly labels while preserving original concept IDs", () => {
    const matcher = renderMatcher({
      words: ["au", "ʻoe"],
      concepts: ["Ref_speaker", "ref_addressee"],
      conceptNames: { ref_speaker: "The speaker", ref_addressee: "The listener" },
      links: [{ concept: "Ref_speaker", words: [0] }],
    });
    expect(screen.getByRole("button", { name: "Disconnect au (1) from The speaker" })).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Words and meanings" })).toHaveAttribute("aria-valuetext", "1 of 2 meanings connected");
    fireEvent.click(screen.getByRole("button", { name: "The listener" }));
    fireEvent.click(screen.getByRole("button", { name: "ʻoe (2)" }));
    expect(matcher.links()).toEqual([
      { concept: "Ref_speaker", words: [0] },
      { concept: "ref_addressee", words: [1] },
    ]);
  });

  it("disconnects a saved link and restores it with undo", () => {
    const matcher = renderMatcher({ links: [{ concept: "greeting", words: [0, 1] }] });
    expect(screen.getByRole("button", { name: "Undo last connection change" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect ora (1) from greeting" }));
    expect(matcher.links()).toEqual([{ concept: "greeting", words: [1] }]);
    fireEvent.click(screen.getByRole("button", { name: "Undo last connection change" }));
    expect(matcher.links()).toEqual([{ concept: "greeting", words: [0, 1] }]);
    expect(screen.getByRole("button", { name: "Disconnect ora (1) from greeting" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Undo last connection change" })).toBeDisabled();
  });

  it("adds a trimmed meaning without changing the other meanings", () => {
    const matcher = renderMatcher();
    fireEvent.change(screen.getByRole("textbox", { name: "Add a meaning" }), { target: { value: "  welcome  " } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(matcher.added).toHaveBeenCalledWith("welcome");
    expect(screen.getByRole("textbox", { name: "Add a meaning" })).toHaveValue("");
    expect(screen.getByRole("button", { name: "welcome" })).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Words and meanings" })).toHaveAttribute("aria-valuetext", "0 of 3 meanings connected");
  });

  it("keeps existing connections visible while disabling every mutation for readers", () => {
    const matcher = renderMatcher({ disabled: true, links: [{ concept: "greeting", words: [0] }] });
    const word = screen.getByRole("button", { name: "ora (2)" });
    const meaning = screen.getByRole("button", { name: "emphasis" });
    const remove = screen.getByRole("button", { name: "Disconnect ora (1) from greeting" });
    for (const control of [word, meaning, remove, screen.getByRole("button", { name: "Undo last connection change" }), screen.getByRole("button", { name: "Add" })]) {
      expect(control).toBeDisabled();
      fireEvent.click(control);
    }
    expect(screen.getByRole("textbox", { name: "Add a meaning" })).toBeDisabled();
    expect(matcher.changed).not.toHaveBeenCalled();
    expect(matcher.added).not.toHaveBeenCalled();
    expect(screen.getByRole("progressbar", { name: "Words and meanings" })).toHaveAttribute("aria-valuetext", "1 of 2 meanings connected");
  });

  it("does not report a completed challenge when no meanings exist", () => {
    renderMatcher({ concepts: [] });
    expect(screen.getByRole("progressbar", { name: "Words and meanings" })).toHaveAttribute("aria-valuetext", "0 of 0 meanings connected");
    expect(screen.queryByText("Every meaning has a connection. Nice work!")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Undo last connection change" })).toBeDisabled();
  });

  it.each(["word", "meaning"])("connects by dragging from a %s and ignores the following native click", (side) => {
    const matcher = renderMatcher();
    const word = screen.getByRole("button", { name: "ora (2)" });
    const meaning = screen.getByRole("button", { name: "greeting" });
    const origin = side === "word" ? word : meaning;
    const target = side === "word" ? meaning : word;
    prepareDrag(origin, target);
    pointerEvent(origin, "pointerup", 120, 50);
    pointerEvent(origin, "lostpointercapture", 120, 50);
    fireEvent.click(origin, { detail: 1 });
    expect(matcher.changed).toHaveBeenCalledTimes(1);
    expect(matcher.links()).toEqual([{ concept: "greeting", words: [1] }]);
    expect(origin).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Disconnect ora (2) from greeting" })).toBeInTheDocument();
  });

  it("cancels an interrupted drag without adding a connection or changing selection", () => {
    const matcher = renderMatcher();
    const word = screen.getByRole("button", { name: "ora (1)" });
    const meaning = screen.getByRole("button", { name: "greeting" });
    prepareDrag(word, meaning);
    pointerEvent(word, "pointercancel", 120, 50);
    pointerEvent(word, "lostpointercapture", 120, 50);
    pointerEvent(word, "pointerup", 120, 50);
    fireEvent.click(word, { detail: 1 });
    expect(matcher.changed).not.toHaveBeenCalled();
    expect(word).toHaveAttribute("aria-pressed", "false");
    expect(meaning).toHaveAttribute("aria-pressed", "false");
  });

  it("drops outside the board without linking and supports starting a fresh selection", () => {
    const matcher = renderMatcher();
    const word = screen.getByRole("button", { name: "ora (1)" });
    prepareDrag(word, null);
    pointerEvent(word, "pointerup", 120, 50);
    pointerEvent(word, "lostpointercapture", 120, 50);
    fireEvent.click(word, { detail: 1 });
    expect(matcher.changed).not.toHaveBeenCalled();
    expect(word).toHaveAttribute("aria-pressed", "false");
    pointerEvent(word, "pointerdown");
    pointerEvent(word, "pointerup");
    fireEvent.click(word);
    expect(word).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "greeting" }));
    expect(matcher.links()).toEqual([{ concept: "greeting", words: [0] }]);
  });

  it("accepts keyboard activation after a canceled drag that produces no native click", () => {
    const matcher = renderMatcher();
    const word = screen.getByRole("button", { name: "ora (1)" });
    const meaning = screen.getByRole("button", { name: "greeting" });
    prepareDrag(word, meaning);
    pointerEvent(word, "pointercancel", 120, 50);
    pointerEvent(word, "lostpointercapture", 120, 50);
    fireEvent.click(word, { detail: 0 });
    expect(word).toHaveAttribute("aria-pressed", "true");
    expect(matcher.changed).not.toHaveBeenCalled();
    fireEvent.click(meaning, { detail: 0 });
    expect(matcher.links()).toEqual([{ concept: "greeting", words: [0] }]);
    expect(matcher.changed).toHaveBeenCalledTimes(1);
  });

  it("clears the current selection with Escape without altering saved links", () => {
    const matcher = renderMatcher({ links: [{ concept: "greeting", words: [1] }] });
    const word = screen.getByRole("button", { name: "ora (1)" });
    fireEvent.click(word);
    expect(word).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(word, { key: "Escape" });
    expect(word).toHaveAttribute("aria-pressed", "false");
    expect(matcher.changed).not.toHaveBeenCalled();
    expect(matcher.links()).toEqual([{ concept: "greeting", words: [1] }]);
  });
});
