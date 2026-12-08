// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SourceEditor } from "../../components/contribute/source-editor";
import { LocaleProvider } from "../../components/locale-provider";
import { localeStorageKey } from "../../i18n/messages";
import { emptySentence, newSource, type Source } from "../../lib/contribute/model";

function renderEditor(kind: "questionnaires" | "pairs", importedOnly = false) {
  let saved: Source = {
    ...newSource(kind, "Tahitian", "Conversation"),
    rows: [
      {
        ...emptySentence(), reference: "First example", translation: "ora ora", checked: true,
        concepts: importedOnly ? [] : ["greeting"],
        links: importedOnly ? [{ concept: "Ref_speaker", words: [1] }] : [],
      },
      { ...emptySentence(), reference: "Second example", translation: "ʻIa ora", concepts: ["greeting"] },
    ],
  };
  function Harness() {
    const [source, setSource] = useState(saved);
    return <SourceEditor source={source} onChange={(next) => { saved = next; setSource(next); }} disabled={false} canReview
      conceptNames={{ ref_speaker: "The speaker" }} />;
  }
  render(<LocaleProvider><Harness /></LocaleProvider>);
  return { source: () => saved };
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(localeStorageKey, "en");
});
afterEach(cleanup);

describe.each(["questionnaires", "pairs"] as const)("%s matching context", (kind) => {
  it("clears connections, review, selection and undo when the sentence changes", () => {
    const editor = renderEditor(kind);
    const word = screen.getByRole("button", { name: "ora (2)" });
    fireEvent.click(word);
    fireEvent.click(screen.getByRole("button", { name: "greeting" }));
    expect(editor.source().rows[0]).toMatchObject({ checked: false, links: [{ concept: "greeting", words: [1] }] });
    expect(word).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Undo last connection change" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Mark this example reviewed" }));
    expect(editor.source().rows[0].checked).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Tahitian" }), { target: { value: "ʻIa ora" } });
    expect(editor.source().rows[0]).toMatchObject({ translation: "ʻIa ora", links: [], checked: false });
    expect(screen.queryByRole("button", { name: "Disconnect ora (2) from greeting" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "ora (2)" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Undo last connection change" })).toBeDisabled();

    // Choosing a meaning now only selects it; the previous word selection must not leak through.
    fireEvent.click(screen.getByRole("button", { name: "greeting" }));
    expect(editor.source().rows[0].links).toEqual([]);
    expect(screen.getByRole("button", { name: "greeting" })).toHaveAttribute("aria-pressed", "true");
  });

  it("resets transient matching state when moving between examples while retaining their connections", () => {
    const editor = renderEditor(kind);
    fireEvent.click(screen.getByRole("button", { name: "ora (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "greeting" }));
    expect(screen.getByRole("button", { name: "ora (1)" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("textbox", { name: "Tahitian" })).toHaveValue("ʻIa ora");
    expect(screen.getByRole("button", { name: "ʻIa (1)" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Undo last connection change" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "greeting" }));
    expect(editor.source().rows[1].links).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(editor.source().rows[0].links).toEqual([{ concept: "greeting", words: [0] }]);
    expect(screen.getByRole("button", { name: "Disconnect ora (1) from greeting" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "greeting" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "ora (1)" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Undo last connection change" })).toBeDisabled();
  });

  it("includes concepts present only in imported links and describes the existing connections accessibly", () => {
    const editor = renderEditor(kind, true);
    const meaning = screen.getByRole("button", { name: "The speaker" });
    const connectedWord = screen.getByRole("button", { name: "ora (2)" });
    expect(meaning).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Disconnect ora (2) from The speaker" })).toBeInTheDocument();
    expect(connectedWord).toHaveAccessibleDescription(/Connected to: The speaker/);
    expect(meaning).toHaveAccessibleDescription(/Connected to: ora \(2\)/);
    fireEvent.click(meaning);
    fireEvent.click(screen.getByRole("button", { name: "ora (1)" }));
    expect(editor.source().rows[0]).toMatchObject({ concepts: [], links: [{ concept: "Ref_speaker", words: [0, 1] }] });
  });
});
