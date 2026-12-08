// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GrammarDocument } from "../../components/grammar/grammar-document";
import { LocaleProvider } from "../../components/locale-provider";
import { localeStorageKey } from "../../i18n/messages";
import type { GrammarOutput } from "../../lib/grammar/model";

const example = { target_sentence: "ʻAita vau e haere.", source_sentence: "I am not going.", description: "An attested negative example." };
const base: GrammarOutput = { title: "Negation", introduction: "A short introduction.", sections: [], sources: {}, date: "2026-12-07T10:00:00Z", version: "v1:test" };
function document(output: GrammarOutput, language = "en") { return render(<LocaleProvider><GrammarDocument output={output} readerLanguage={language} /></LocaleProvider>); }
beforeEach(() => { localStorage.clear(); localStorage.setItem(localeStorageKey, "en"); });
afterEach(cleanup);

describe("grammar document rendering", () => {
  it("renders lesson fields, legacy object descriptions/examples, drills and source references", () => {
    document({ ...base, sections: [{ focus: "The pattern", description: { description: "Put **ʻaita** first." }, example }], conclusion: "Remember this pattern.", translation_drills: [{ target: "ʻAita.", source: "No." }], sources: { cqs: ["Family album"], documents: ["Language grammar"], pairs: ["School conversations"] } });
    expect(screen.getByRole("article", { name: "Negation" })).toHaveAttribute("lang", "en");
    expect(screen.getByRole("heading", { name: "The pattern" })).toBeVisible();
    expect(screen.getByText("ʻaita", { selector: "strong" })).toBeVisible();
    expect(screen.getByText(example.target_sentence)).toBeVisible();
    expect(screen.getByText(example.source_sentence)).toBeVisible();
    expect(screen.getByRole("heading", { name: "What to remember" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "More examples to practice" })).toBeVisible();
    fireEvent.click(screen.getByText("Sources for this draft"));
    for (const source of ["Family album", "Language grammar", "School conversations"]) expect(screen.getByText(source)).toBeVisible();
  });

  it("renders sketch examples without inventing lesson conclusions or practice", () => {
    document({ ...base, sections: [{ focus: "Negation structure", description: "A grammatical description.", examples: [example] }] });
    expect(screen.getByText(example.description)).toBeVisible();
    expect(screen.queryByRole("heading", { name: "What to remember" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "More examples to practice" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Sources for this draft"));
    expect(screen.getByText("No source references were returned.")).toBeVisible();
  });

  it("renders emphasis and lists while keeping generated HTML and links inert", () => {
    const malicious = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    const { container } = document({ ...base, introduction: `Use **bold**, *emphasis* and \`code\`.\n\n- First\n- Second\n\n1. Read\n2. Practice\n\n${malicious}\n\n[unsafe](javascript:alert(3))`, sources: { documents: [malicious] } });
    const article = screen.getByRole("article");
    expect(within(article).getByText("bold", { selector: "strong" })).toBeVisible();
    expect(within(article).getByText("emphasis", { selector: "em" })).toBeVisible();
    expect(within(article).getByText("code", { selector: "code" })).toBeVisible();
    expect(article.querySelectorAll("ul li")).toHaveLength(3);
    expect(article.querySelectorAll("ol li")).toHaveLength(2);
    expect(container.querySelector("img, script, a")).toBeNull();
    expect(screen.getByText("[unsafe](javascript:alert(3))")).toBeVisible();
  });

  it("identifies generated content in the reader language and interface headings in the active locale", () => {
    localStorage.setItem(localeStorageKey, "fr");
    document({ ...base, conclusion: "A reader-language conclusion.", translation_drills: [{ target: "ʻAita.", source: "No." }] }, "ja");
    expect(screen.getByRole("article", { name: "Negation" })).toHaveAttribute("lang", "ja");
    expect(screen.getByRole("heading", { name: "À retenir" })).toHaveAttribute("lang", "fr");
    expect(screen.getByText("Sources de ce brouillon").closest("details")).toHaveAttribute("lang", "fr");
  });
});
