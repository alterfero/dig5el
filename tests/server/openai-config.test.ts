import { afterEach, describe, expect, it, vi } from "vitest";
import { readOpenAIConfig } from "../../server/openai-config";
import { computeGrammar, grammarConfigured, type GrammarInput } from "../../server/grammar/engine";

const config = (environment: Record<string, string | undefined>) => readOpenAIConfig({ NODE_ENV: "test", ...environment });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("shared server-only OpenAI configuration", () => {
  it.each([
    [{ OPEN_AI_KEY: " legacy-test-key " }, "legacy-test-key"],
    [{ OPENAI_API_KEY: " standard-test-key " }, "standard-test-key"],
    [{ OPEN_AI_KEY: " legacy-test-key ", OPENAI_API_KEY: " standard-test-key " }, "standard-test-key"],
    [{ OPEN_AI_KEY: " legacy-test-key ", OPENAI_API_KEY: " \t\n " }, "legacy-test-key"],
    [{ OPEN_AI_KEY: "legacy-test-key", OPENAI_API_KEY: "" }, "legacy-test-key"],
    [{ OPEN_AI_KEY: " \t\n ", OPENAI_API_KEY: " standard-test-key " }, "standard-test-key"],
    [{ OPEN_AI_KEY: "", OPENAI_API_KEY: "standard-test-key" }, "standard-test-key"],
    [{ OPEN_AI_KEY: " \t ", OPENAI_API_KEY: " \n " }, ""],
    [{}, ""],
    [{ NEXT_PUBLIC_OPENAI_API_KEY: "browser-value-must-not-be-used" }, ""],
  ])("prefers the standard key and retains the legacy fallback", (environment, expected) => {
    expect(config(environment)).toEqual({ apiKey: expected, projectId: undefined, organizationId: undefined });
  });

  it("trims optional API scopes and treats blank scopes as absent", () => {
    expect(config({ OPEN_AI_KEY: "fake-key", OPENAI_PROJECT_ID: " project-test ", OPENAI_ORGANIZATION_ID: " org-test " })).toEqual({ apiKey: "fake-key", projectId: "project-test", organizationId: "org-test" });
    expect(config({ OPEN_AI_KEY: "fake-key", OPENAI_PROJECT_ID: " \t ", OPENAI_ORGANIZATION_ID: "\n" })).toEqual({ apiKey: "fake-key", projectId: undefined, organizationId: undefined });
  });

  it("reads the runtime environment on each call rather than capturing it at import", () => {
    vi.stubEnv("OPENAI_API_KEY", "first-fake-key"); vi.stubEnv("OPEN_AI_KEY", "fallback-fake-key");
    expect(readOpenAIConfig().apiKey).toBe("first-fake-key");
    vi.stubEnv("OPENAI_API_KEY", "");
    expect(readOpenAIConfig().apiKey).toBe("fallback-fake-key");
  });
});

describe("grammar engine uses the shared environment configuration", () => {
  it.each([
    [" legacy-fake-key ", " standard-fake-key ", "standard-fake-key"],
    [" legacy-fake-key ", " \t ", "legacy-fake-key"],
    ["legacy-fake-key", undefined, "legacy-fake-key"],
    [" \t ", " standard-fake-key ", "standard-fake-key"],
  ])("sends only the resolved credential to mocked provider calls", async (legacy, standard, expected) => {
    vi.stubEnv("OPEN_AI_KEY", legacy); vi.stubEnv("OPENAI_API_KEY", standard);
    vi.stubEnv("OPENAI_PROJECT_ID", " project-test "); vi.stubEnv("OPENAI_ORGANIZATION_ID", " org-test ");
    vi.stubEnv("DIG4EL_GRAMMAR_MODEL", "gpt-6-luna");
    const lesson = { title: "Negation", introduction: "An introduction.", sections: [], conclusion: "A conclusion.", translation_drills: [] };
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { text: { format: { name: string } } };
      const output = body.text.format.name === "Grammar_Parameter_Selection" ? { selection: [{ parameter: "Negation" }] } : lesson;
      return new Response(JSON.stringify({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(output), annotations: [] }] }] }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const input: GrammarInput = { language: "Tahitian", seeds: {}, sources: [],
      options: { topic: "Negation", format: "lesson", audience: "Adults", readerLanguage: "English", polish: false, sources: { parameters: true, cqs: false, pseudoGloss: false, documents: false, pairs: false } },
      acceptedKnowledge: { sentences: [], grammar_priors: [{ Parameter: "Negation", Origin: "Known", Winner: "Particle", Confidence: 100, "Examples by value": {} }] } };
    expect(grammarConfigured()).toBe(true);
    const result = await computeGrammar(input, async () => undefined);
    expect(result.output.title).toBe("Negation"); expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetchMock.mock.calls) {
      expect(url).toBe("https://api.openai.com/v1/responses");
      expect(init?.headers).toMatchObject({ Authorization: `Bearer ${expected}`, "OpenAI-Project": "project-test", "OpenAI-Organization": "org-test" });
    }
  });

  it("reports unconfigured and fails before networking when both variables are blank", async () => {
    vi.stubEnv("OPEN_AI_KEY", " \t "); vi.stubEnv("OPENAI_API_KEY", "");
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    expect(grammarConfigured()).toBe(false);
    const input: GrammarInput = { language: "Tahitian", seeds: {}, sources: [], acceptedKnowledge: null,
      options: { topic: "Negation", format: "lesson", audience: "Adults", readerLanguage: "English", polish: false, sources: { parameters: false, cqs: false, pseudoGloss: false, documents: false, pairs: false } } };
    await expect(computeGrammar(input, async () => undefined)).rejects.toMatchObject({ code: "unavailable" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
