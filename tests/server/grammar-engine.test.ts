import { describe, expect, it, vi } from "vitest";
import { createGrammarCompute, extractDocumentContribution, grammarEngineVersion, type GrammarInput } from "../../server/grammar/engine";
import type { SavedSource, Source } from "../../lib/contribute/model";
import type { GrammarOptions, GrammarStage } from "../../lib/grammar/model";

const example = { target_sentence: "Eita e ua.", source_sentence: "It is not raining.", description: "The negative marker precedes the verb." };
const lesson = { title: "Negation", introduction: "Talking about what does not happen.", sections: [{ focus: "Negative sentences", description: "Use **eita**.", example: [example] }], conclusion: "Remember the negative marker.", translation_drills: [{ target: example.target_sentence, source: example.source_sentence }] };
const options: GrammarOptions = { format: "lesson", readerLanguage: "French", audience: "Adults", topic: "Negation", sources: { parameters: true, cqs: true, pseudoGloss: true, documents: true, pairs: true }, polish: false };
function saved(kind: Source["kind"], id: string): SavedSource {
  return { version: 1, updatedAt: "2026-12-07T10:00:00.000Z", source: { id, kind, title: `${kind} title`, author: "Teacher", origin: "", usage: "", referenceLanguage: "English", targetLanguage: "Tahitian", context: "", originKind: "manual", rows: [] } };
}
function input(): GrammarInput {
  const pair = saved("pairs", "pair-1");
  pair.source.rows = [{ id: "row-1", reference: example.source_sentence, translation: example.target_sentence, speaker: "", comments: "A checked example", description: "Negative clause", literalTranslation: "Not rain", concepts: ["negation"], links: [{ concept: "negation", words: [0] }], checked: true }];
  const doc = saved("documents", "doc-1"); doc.source.textPreview = "A reference grammar.";
  return { documentIndex: { vectorStoreId: "vs_test", files: [{ sourceId: "doc-1", fileId: "file-test", filename: "doc-1-reference.txt" }] }, language: "Tahitian", options: structuredClone(options), seeds: { Negation: { guidance: "Explain particles and scope." } }, sources: [saved("questionnaires", "cq-1"), pair, doc],
    acceptedKnowledge: { sentences: [{ source_english: example.source_sentence, target_raw: example.target_sentence, alterlingua: "Eita<> e<> ua<rain(IP: | RP:)>.", comment: "Verified by speaker" }], grammar_priors: [{ Parameter: "Negation strategy", Origin: "Known", Winner: "Particle", Confidence: 100, "Examples by value": {} }] } };
}
function envelope(output: unknown) { return { status: "completed", output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: JSON.stringify(output), annotations: [] }] }] }; }
const response = (value: unknown, status = 200, headers?: HeadersInit) => new Response(JSON.stringify(value), { status, headers });
type Body = Record<string, unknown> & { text?: { format: { name: string } }; tools?: unknown[]; input?: string };
function provider(custom?: (path: string, method: string, body: Body | FormData | undefined) => Response | undefined) {
  const requests: { path: string; method: string; body: Body | FormData | undefined }[] = [];
  let uploadedName = "doc-1-reference.txt";
  const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url).replace("https://api.openai.com/v1", "");
    const method = init?.method || "GET";
    const body = init?.body instanceof FormData ? init.body : init?.body ? JSON.parse(String(init.body)) as Body : undefined;
    requests.push({ path, method, body });
    const overridden = custom?.(path, method, body);
    if (overridden) return overridden;
    if (method === "DELETE") return response({ deleted: true });
    if (path === "/files") { uploadedName = ((body as FormData).get("file") as File).name; return response({ id: "file-test" }); }
    if (path.startsWith("/vector_stores")) return response({ id: "vs_test", status: "completed", file_counts: { total: 1, completed: 1, in_progress: 0, failed: 0, cancelled: 0 } });
    const request = body as Body;
    if (path === "/responses" && request.tools) return response({ status: "completed", output: [
      { type: "message", content: [{ type: "output_text", text: "The reference documents negative particles.", annotations: [{ type: "file_citation", filename: uploadedName, file_id: "file-test" }] }] },
      { type: "file_search_call", status: "completed", results: [{ file_id: "file-test", filename: uploadedName, text: "The negative particle is eita." }] },
    ] });
    const outputs: Record<string, unknown> = { Grammar_Parameter_Selection: { selection: [{ parameter: "Negation strategy" }] }, Contribution: { explanation: "Negative particles occur before predicates.", examples: [example] }, SentencePairSelection: { sentence_ids: ["sentence_1"] }, Lesson: lesson,
      Sketch: { title: "Negation", introduction: "A descriptive sketch.", sections: [{ focus: "Particles", description: "Preverbal negation", examples: [example] }] } };
    return response(envelope(outputs[request.text!.format.name]));
  });
  return { fetcher, requests };
}

describe("v1 grammar generation engine", () => {
  it("runs the full pipeline and reuses the prepared document index without uploading or deleting files", async () => {
    const { fetcher, requests } = provider();
    const progress: GrammarStage[] = [];
    const result = await createGrammarCompute({ apiKey: "test-key", fetch: fetcher, now: () => new Date("2026-12-07T10:00:00Z") })(input(), async (stage) => { progress.push(stage); });
    expect(progress).toEqual(["preparing", "parameters", "cqs", "documents", "pairs", "composing"]);
    expect(result.output).toMatchObject({ ...lesson, sources: { cqs: ["questionnaires title (Teacher)"], documents: ["documents title (Teacher)"], pairs: ["pairs title (Teacher)"] }, version: grammarEngineVersion, date: "2026-12-07T10:00:00.000Z" });
    const cqCall = requests.find((request) => (request.body as Body)?.text?.format.name === "Contribution")!.body as Body;
    expect(cqCall.input).toContain("Verified by speaker"); expect(cqCall.input).toContain("ua<rain>"); expect(cqCall.input).not.toContain("(IP: | ");
    const composition = requests.find((request) => (request.body as Body)?.text?.format.name === "Lesson")!.body as Body;
    expect(composition.input).toContain("Explain particles and scope."); expect(composition.input).toContain("Adults speaking French"); expect(composition.input).toContain('"words":["Eita"]');
    const search = requests.find((request) => (request.body as Body)?.tools)!.body;
    expect(search).toMatchObject({ tool_choice: { type: "file_search" }, include: ["file_search_call.results"], tools: [{ type: "file_search", vector_store_ids: ["vs_test"] }], store: false });
    expect(requests.every((request) => request.path === "/responses")).toBe(true);
    expect(search).toMatchObject({ tools: [{ filters: { type: "in", key: "source_id", value: ["doc-1"] } }] });
    expect(result.trace).toMatchObject({ parameters: [{ Parameter: "Negation strategy" }], documentIndexReused: true });
    expect(fetcher.mock.calls.every(([url]) => String(url).startsWith("https://api.openai.com/v1/"))).toBe(true);
  });

  it("can generate from accepted priors without any questionnaire sentences", async () => {
    const current = input(); current.acceptedKnowledge!.sentences = []; current.sources = [];
    const { fetcher, requests } = provider();
    const result = await createGrammarCompute({ apiKey: "key", fetch: fetcher })(current, async () => undefined);
    expect(result.output.title).toBe("Negation");
    expect(requests.map((request) => (request.body as Body)?.text?.format.name)).toEqual(["Grammar_Parameter_Selection", "Lesson"]);
    expect(result.output.sources).toEqual({});
  });

  it("honors disabled evidence and uses the sketch schema and linguist audience", async () => {
    const current = input(); current.options.format = "sketch"; current.options.polish = true;
    current.options.sources = { parameters: false, cqs: true, pseudoGloss: false, documents: false, pairs: true };
    const stages: GrammarStage[] = []; const { fetcher, requests } = provider();
    const result = await createGrammarCompute({ apiKey: "key", fetch: fetcher })(current, async (stage) => { stages.push(stage); });
    expect(stages).toEqual(["preparing", "pairs", "composing"]);
    expect(result.output.sections[0].examples).toEqual([example]); expect(result.output.conclusion).toBeUndefined();
    expect((requests.at(-1)!.body as Body).input).toContain("Linguists speaking French");
    expect(result.output.sources).toEqual({ pairs: ["pairs title (Teacher)"] });
  });

  it("rejects invented parameter names before creating a lesson", async () => {
    const { fetcher, requests } = provider((_path, _method, body) => (body as Body)?.text?.format.name === "Grammar_Parameter_Selection" ? response(envelope({ selection: [{ parameter: "Unobserved fact" }] })) : undefined);
    await expect(createGrammarCompute({ apiKey: "key", fetch: fetcher })(input(), async () => undefined)).rejects.toMatchObject({ code: "failed", details: { reason: "invalidSelection" } });
    expect(requests).toHaveLength(1);
  });

  it("rejects invented sentence selections and never includes unselected rows", async () => {
    const current = input(); current.options.sources = { parameters: false, cqs: false, pseudoGloss: false, documents: false, pairs: true };
    const { fetcher } = provider((_path, _method, body) => (body as Body)?.text?.format.name === "SentencePairSelection" ? response(envelope({ sentence_ids: ["sentence_999"] })) : undefined);
    await expect(createGrammarCompute({ apiKey: "key", fetch: fetcher })(current, async () => undefined)).rejects.toMatchObject({ code: "failed", details: { reason: "invalidSelection" } });
  });

  it("accepts fewer than 20 useful sentence pairs, deduplicates IDs, and preserves original evidence exactly", async () => {
    const current = input(); current.options.sources = { parameters: false, cqs: false, pseudoGloss: false, documents: false, pairs: true };
    const pairs = current.sources.find(({ source }) => source.kind === "pairs")!.source;
    const original = pairs.rows[0];
    pairs.rows = Array.from({ length: 30 }, (_, index) => ({ ...original, id: `row-${index}`, reference: `Example ${index} — don’t alter e\u0301 or “quotes”.`, translation: `Tahitian example ${index}` }));
    const { fetcher, requests } = provider((_path, _method, body) => (body as Body)?.text?.format.name === "SentencePairSelection" ? response(envelope({ sentence_ids: ["sentence_3", "sentence_3"] })) : undefined);
    const result = await createGrammarCompute({ apiKey: "key", fetch: fetcher })(current, async () => undefined);
    expect(result.trace.pairSelection).toEqual({ candidateCount: 30, returnedCount: 2, selectedCount: 1 });
    expect(result.trace.pairs).toMatchObject([{ rowId: "row-2", value: { source: pairs.rows[2].reference, Tahitian: pairs.rows[2].translation } }]);
    expect(result.trace.pairs).toHaveLength(1);
    const selection = requests.find((request) => (request.body as Body)?.text?.format.name === "SentencePairSelection")!.body as Body;
    expect(JSON.parse(selection.input!).candidates[0]).toEqual({ id: "sentence_1", sentence: pairs.rows[0].reference });
    expect(selection.instructions).toContain("There is no minimum selection size");
    const composition = requests.at(-1)!.body as Body;
    expect(composition.input).toContain(pairs.rows[2].reference); expect(composition.input).not.toContain(pairs.rows[0].reference);
  });

  it("accepts no relevant pairs when other evidence exists and never fills the selection with invented examples", async () => {
    const { fetcher, requests } = provider((_path, _method, body) => (body as Body)?.text?.format.name === "SentencePairSelection" ? response(envelope({ sentence_ids: [] })) : undefined);
    const result = await createGrammarCompute({ apiKey: "key", fetch: fetcher })(input(), async () => undefined);
    expect(result.trace.pairs).toEqual([]); expect(result.output.sources.pairs).toBeUndefined();
    expect((requests.at(-1)!.body as Body).input).toContain("No available sentence pairs.");
  });

  it("reports no evidence instead of composing when all selected resource contributions are empty", async () => {
    const current = input(); current.options.sources = { parameters: false, cqs: false, pseudoGloss: false, documents: false, pairs: true };
    const { fetcher, requests } = provider((_path, _method, body) => (body as Body)?.text?.format.name === "SentencePairSelection" ? response(envelope({ sentence_ids: [] })) : undefined);
    await expect(createGrammarCompute({ apiKey: "key", fetch: fetcher })(current, async () => undefined)).rejects.toMatchObject({ details: { reason: "noEvidence" } });
    expect(requests).toHaveLength(1);
  });

  it("caps known selected IDs at 50 without accepting unknown IDs beyond the cap", async () => {
    const current = input(); current.options.sources = { parameters: false, cqs: false, pseudoGloss: false, documents: false, pairs: true };
    const pairs = current.sources.find(({ source }) => source.kind === "pairs")!.source;
    pairs.rows = Array.from({ length: 55 }, (_, index) => ({ ...pairs.rows[0], id: `row-${index}`, reference: `Example ${index}` }));
    const selectedIds = Array.from({ length: 55 }, (_, index) => `sentence_${index + 1}`);
    const { fetcher } = provider((_path, _method, body) => (body as Body)?.text?.format.name === "SentencePairSelection" ? response(envelope({ sentence_ids: selectedIds })) : undefined);
    const result = await createGrammarCompute({ apiKey: "key", fetch: fetcher })(current, async () => undefined);
    expect(result.trace.pairs).toHaveLength(50); expect(result.trace.pairSelection).toMatchObject({ returnedCount: 55, selectedCount: 50 });
    selectedIds.push("invented");
    await expect(createGrammarCompute({ apiKey: "key", fetch: fetcher })(current, async () => undefined)).rejects.toMatchObject({ details: { reason: "invalidSelection" } });
  });

  it.each([
    [401, "invalid_api_key", undefined, "authentication"], [403, "forbidden", undefined, "authentication"],
    [429, "rate_limit_exceeded", undefined, "rateLimit"], [429, "insufficient_quota", undefined, "quota"],
    [400, "billing_hard_limit_reached", undefined, "quota"], [404, "model_not_found", undefined, "model"],
    [400, "unsupported_value", "model", "model"], [400, "invalid_json_schema", undefined, "providerRequest"], [503, "server_error", undefined, "providerUnavailable"],
  ])("classifies provider HTTP %i / %s without retaining sensitive error text", async (status, code, param, reason) => {
    const fetcher = vi.fn(async () => response({ error: { code, param, message: "provider secret from request and source text" } }, status as number, { "x-request-id": "req_safe_123" }));
    const failure = await createGrammarCompute({ apiKey: "key", fetch: fetcher })(input(), async () => undefined).catch((error) => error);
    expect(failure).toMatchObject({ details: { reason, httpStatus: status, providerRequestId: "req_safe_123" } });
    expect(JSON.stringify(failure)).not.toContain("secret"); expect(failure.message).not.toContain("source text");
  });

  it.each([
    [{ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] }, "incomplete"],
    [{ status: "failed", error: { message: "private failure" }, output: [] }, "providerUnavailable"],
    [{ status: "completed", output: [{ type: "message", content: [{ type: "refusal", refusal: "private refusal" }] }] }, "refused"],
    [{ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "not JSON" }] }] }, "invalidResponse"],
    [envelope({ selection: "wrong schema" }), "invalidResponse"],
    [envelope({ selection: [{ parameter: "invented" }] }), "invalidSelection"],
  ])("retains the provider request ID for structured-response failures (%s)", async (envelope, reason) => {
    const fetcher = vi.fn(async () => response(envelope, 200, { "x-request-id": "req_response_456" }));
    const failure = await createGrammarCompute({ apiKey: "key", fetch: fetcher })(input(), async () => undefined).catch((error) => error);
    expect(failure).toMatchObject({ details: { reason, providerRequestId: "req_response_456", httpStatus: 200 } });
    expect(JSON.stringify(failure)).not.toContain("private");
  });

  it.each([["TimeoutError", "timeout"], ["AbortError", "timeout"], ["TypeError", "network"]])("distinguishes network failure %s", async (name, reason) => {
    const fetcher = vi.fn(async () => { const error = new Error("private network details"); error.name = name; throw error; });
    await expect(createGrammarCompute({ apiKey: "key", fetch: fetcher })(input(), async () => undefined)).rejects.toMatchObject({ details: { reason } });
  });

  it("reports response size limits separately from request limits and retains the request ID", async () => {
    const fetcher = vi.fn(async () => new Response(new Uint8Array(4 * 1024 * 1024 + 1), { headers: { "x-request-id": "req_too_large" } }));
    await expect(createGrammarCompute({ apiKey: "key", fetch: fetcher })(input(), async () => undefined)).rejects.toMatchObject({ code: "tooLarge", details: { reason: "outputTooLarge", providerRequestId: "req_too_large" } });
  });

  it("requires complete structured output, rejecting refusals and wrong output shape", async () => {
    const current = input(); current.acceptedKnowledge!.sentences = []; current.sources = [];
    const { fetcher } = provider((_path, _method, body) => (body as Body)?.text?.format.name === "Lesson" ? response(envelope({ ...lesson, sections: "not an array" })) : undefined);
    await expect(createGrammarCompute({ apiKey: "key", fetch: fetcher })(current, async () => undefined)).rejects.toMatchObject({ code: "failed", details: { reason: "invalidResponse" } });
  });

  it("rejects document searches without a complete ready index", async () => {
    const current = input(); current.options.sources = { parameters: false, cqs: false, pseudoGloss: false, documents: true, pairs: false };
    const { fetcher } = provider();
    current.documentIndex = undefined;
    await expect(createGrammarCompute({ apiKey: "key", fetch: fetcher })(current, async () => undefined)).rejects.toMatchObject({ code: "documents", details: { reason: "documentsNotReady" } });
    current.documentIndex = { vectorStoreId: "vs_test", files: [] };
    await expect(createGrammarCompute({ apiKey: "key", fetch: fetcher })(current, async () => undefined)).rejects.toMatchObject({ code: "documents", details: { reason: "documentsNotReady" } });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects retrieved files outside the saved snapshot even when citations look valid", async () => {
    const current = input(); current.options.sources = { parameters: false, cqs: false, pseudoGloss: false, documents: true, pairs: false };
    const { fetcher, requests } = provider((_path, _method, body) => (body as Body)?.tools ? response({ status: "completed", output: [
      { type: "message", content: [{ type: "output_text", text: "An answer", annotations: [{ type: "file_citation", file_id: "file-test", filename: "doc-1-reference.txt" }] }] },
      { type: "file_search_call", status: "completed", results: [{ file_id: "file-deleted" }] },
    ] }) : undefined);
    await expect(createGrammarCompute({ apiKey: "key", fetch: fetcher })(current, async () => undefined)).rejects.toMatchObject({ code: "documents", details: { reason: "documentSearch" } });
    expect(requests).toHaveLength(1);
  });

  it("keeps persistent documents after a failed search and never composes its unsupported answer", async () => {
    const current = input(); current.options.sources = { parameters: false, cqs: false, pseudoGloss: false, documents: true, pairs: false };
    const { fetcher, requests } = provider((_path, _method, body) => (body as Body)?.tools ? response({ status: "incomplete", output: [] }) : undefined);
    await expect(createGrammarCompute({ apiKey: "key", fetch: fetcher })(current, async () => undefined)).rejects.toMatchObject({ code: "failed", details: { reason: "incomplete" } });
    expect(requests.filter((request) => request.method === "DELETE")).toHaveLength(0);
    expect(requests.some((request) => (request.body as Body)?.text?.format.name === "Lesson")).toBe(false);
  });

  it("does not silently accept reviewer changes to examples", async () => {
    const current = input(); current.options.polish = true; current.sources = []; current.acceptedKnowledge!.sentences = [];
    let lessons = 0;
    const { fetcher } = provider((_path, _method, body) => {
      if ((body as Body)?.text?.format.name === "Lesson" && ++lessons === 2) return response(envelope({ ...lesson, translation_drills: [{ target: "invented", source: "invented" }] }));
      return undefined;
    });
    await expect(createGrammarCompute({ apiKey: "key", fetch: fetcher })(current, async () => undefined)).rejects.toMatchObject({ code: "failed", details: { reason: "polishChangedExamples" } });
  });

  it("supports postprocessing when all examples are preserved", async () => {
    const current = input(); current.options.polish = true; current.sources = []; current.acceptedKnowledge!.sentences = [];
    const { fetcher } = provider(); const stages: GrammarStage[] = [];
    const result = await createGrammarCompute({ apiKey: "key", fetch: fetcher })(current, async (stage) => { stages.push(stage); });
    expect(stages).toContain("polishing"); expect(result.output.sections[0].example).toEqual([example]); expect(result.trace.beforePolishing).toEqual(lesson);
  });

  it("rejects oversized evidence and missing configuration before contacting a provider", async () => {
    const { fetcher } = provider(); const current = input(); current.seeds.Negation.guidance = "x".repeat(2 * 1024 * 1024);
    await expect(createGrammarCompute({ apiKey: "key", fetch: fetcher })(current, async () => undefined)).rejects.toMatchObject({ code: "tooLarge" });
    await expect(createGrammarCompute({ apiKey: "", fetch: fetcher })(input(), async () => undefined)).rejects.toMatchObject({ code: "unavailable" });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("v1 document contribution extraction", () => {
  it("removes unsupported answer text and citations when the search has zero hits", () => {
    expect(extractDocumentContribution({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "Fabricated answer", annotations: [{ type: "file_citation", filename: "fake" }] }] }, { type: "file_search_call", status: "completed", results: [] }] })).toEqual({ text: "No relevant information about the query was found in the documents.", sources: [], search_result_count: 0 });
  });
  it.each([
    { status: "completed", output: [] },
    { status: "incomplete", output: [] },
    { status: "completed", output: [{ type: "file_search_call", status: "completed", results: null }] },
    { status: "completed", output: [{ type: "file_search_call", status: "in_progress", results: [] }] },
    { status: "completed", output: [{ type: "file_search_call", status: "completed", results: [{}] }] },
  ])("rejects unavailable retrieval or missing answer text", (value) => {
    expect(() => extractDocumentContribution(value)).toThrowError("documents");
  });
});
