import { describe, expect, it } from "vitest";
import { PostgresGrammarStore } from "../../server/grammar/store";
import { PostgresContributionStore } from "../../server/contribute/store";
import { isolatedPostgresFixture } from "./admin/isolated-postgres-fixture";
import { emptySentence, newSource } from "../../lib/contribute/model";
import { fingerprint } from "../../server/inference/input";
import { defaultLanguageSettings } from "../../lib/contribute/segmentation";
import type { GrammarRun } from "../../lib/grammar/model";

describe.skipIf(!process.env.DATABASE_URL)("PostgreSQL grammar persistence", () => {
  it("snapshots current accepted DCQs and selected saved sources, retaining outputs, feedback and immutable audit across connections", async () => {
    const fixture = await isolatedPostgresFixture();
    try {
      const { pool, store: auth, ownerId } = fixture, projectId = crypto.randomUUID(), otherProjectId = crypto.randomUUID(), now = new Date();
      for (const [id, name] of [[projectId, "Tahitian"], [otherProjectId, "French"]]) await auth.createLanguageProject({ actorUserId: ownerId, id, name, languageKey: `catalog:${name}`, now, requestId: id });
      const sources = new PostgresContributionStore(pool);
      const dcq = newSource("questionnaires", "Tahitian", "Family album"), pairs = newSource("pairs", "Tahitian", "Examples"), document = newSource("documents", "Tahitian", "Reference");
      pairs.rows.push({ ...emptySentence(), reference: "I know.", translation: "Ua ’ite au." });
      document.textPreview = "Reference document text";
      for (const source of [dcq, pairs, document]) await sources.put(projectId, source, 0, ownerId);
      const accepted = { sentences: [{ source_english: "I know", target_raw: "Ua ’ite au", alterlingua: "I<AGENT> know", comment: "" }], grammar_priors: [{ Parameter: "Word order", Origin: "Known", Winner: "VSO", Confidence: 100, "Examples by value": {} }] };
      const inferenceId = crypto.randomUUID();
      await pool.query("INSERT INTO dig4el_inference (project_id,state) VALUES ($1,$2)", [projectId, JSON.stringify({ version: 1, corrections: {}, run: { id: inferenceId, status: "accepted", inputFingerprint: fingerprint({ language: "Tahitian", settings: defaultLanguageSettings(), sources: [{ id: dcq.id, version: 1 }], records: [] }), acceptedResult: accepted } })]);
      const store = new PostgresGrammarStore(pool), runId = crypto.randomUUID();
      expect(await store.transact(projectId, "summary", (_state, snapshot) => ({ value: snapshot?.inference }))).toEqual({ status: "accepted", parameterCount: 1, sentenceCount: 1 });
      const computed = { parameters: [0, 1].map((index) => ({ id: `p${index}`, name: `Parameter ${index}`, origin: "Known", knownFrom: "WALS", winner: "vso", confidence: 100, entropy: 0, locked: true, history: [], values: [{ id: "vso", name: "VSO", probability: 1 }] })), sentences: [...accepted.sentences, { ...accepted.sentences[0], source_english: "Another example" }], observations: [], discovery: { observed: 0, knownWals: 2, knownGrambank: 0, corrected: 0, strongValues: 2, candidates: 2, parameters: 2 } };
      await pool.query("UPDATE dig4el_inference SET state=jsonb_set(jsonb_set(jsonb_set(state,'{run,status}','\"review\"'::jsonb),'{run,acceptedResult}','null'::jsonb),'{run,result}',$2::jsonb) WHERE project_id=$1", [projectId, JSON.stringify(computed)]);
      const review = await store.transact(projectId, "summary", (_state, snapshot) => ({ value: snapshot }));
      expect(review?.inference).toEqual({ status: "review", parameterCount: 2, sentenceCount: 2 });
      expect(review?.availability).toMatchObject({ parameters: 0, cqs: 0 }); expect(review?.acceptedKnowledge).toBeNull();
      expect((await pool.query("SELECT state->'run'->>'status' AS status FROM dig4el_inference WHERE project_id=$1", [projectId])).rows[0].status).toBe("review");
      await pool.query("UPDATE dig4el_inference SET state=jsonb_set(jsonb_set(state,'{run,status}','\"accepted\"'::jsonb),'{run,acceptedResult}',$2::jsonb) WHERE project_id=$1", [projectId, JSON.stringify(accepted)]);
      const run: GrammarRun = { id: runId, requestedBy: ownerId, options: { format: "lesson", readerLanguage: "English", audience: "Adults", topic: "Negation", polish: false, sources: { cqs: true, pseudoGloss: true, parameters: true, documents: true, pairs: true } }, status: "complete", startedAt: now.toISOString(), heartbeatAt: now.toISOString(), completedAt: now.toISOString(), sharedAt: null, progress: [{ stage: "complete", at: now.toISOString() }], error: null, trace: { checked: true }, output: { title: "Negation", introduction: "A lesson", sections: [], conclusion: "Conclusion", translation_drills: [], date: now.toISOString(), version: "test", sources: {} } };
      await store.transact(projectId, { kinds: ["pairs"] }, (state, snapshot) => {
        expect(snapshot?.availability).toEqual({ parameters: 1, cqs: 1, documents: 1, pairs: 1 });
        expect(snapshot?.inference).toEqual({ status: "accepted", parameterCount: 2, sentenceCount: 2 });
        expect(snapshot?.sources).toHaveLength(1); expect(snapshot?.sources[0].source.id).toBe(pairs.id);
        expect(snapshot?.acceptedKnowledge).toEqual(accepted); expect(snapshot?.evidence.inferenceRunId).toBe(inferenceId);
        state.version++; state.runs.push(run);
        return { state, audits: [{ runId, actorId: ownerId, action: "complete" }], feedback: { runId, actorId: ownerId, ratings: { errors: 0, completeness: 9, clarity: 8, usefulness: 7, confidence: 6, comments: "Useful" } }, value: undefined };
      });
      const reread = await new PostgresGrammarStore(pool).transact(projectId, "summary", (state, snapshot) => ({ value: { state, snapshot } }));
      expect(reread.state.runs[0]).toEqual(run); expect(reread.snapshot?.sources).toHaveLength(0); expect(Object.keys(reread.snapshot?.seeds ?? {}).length).toBeGreaterThan(0);
      expect(await store.transact(otherProjectId, "summary", (state) => ({ value: state }))).toEqual({ version: 0, runs: [] });
      expect((await pool.query("SELECT ratings FROM dig4el_grammar_feedback WHERE project_id=$1", [projectId])).rows[0].ratings.comments).toBe("Useful");
      await expect(pool.query("DELETE FROM dig4el_grammar_audit WHERE project_id=$1", [projectId])).rejects.toThrow();
      await expect(store.transact(projectId, "none", (state) => { state.version++; return { state, feedback: { runId, actorId: crypto.randomUUID(), ratings: { errors: 0, completeness: 5, clarity: 5, usefulness: 5, confidence: 5, comments: "Rollback" } }, value: undefined }; })).rejects.toThrow();
      expect(await store.transact(projectId, "none", (state) => ({ value: state.version }))).toBe(1);
      dcq.title = "Changed DCQ"; await sources.put(projectId, dcq, 1, ownerId);
      expect(await store.transact(projectId, "summary", (_state, snapshot) => ({ value: snapshot?.availability }))).toEqual({ parameters: 0, cqs: 0, documents: 1, pairs: 1 });
      expect(await store.transact(projectId, "summary", (_state, snapshot) => ({ value: snapshot?.inference }))).toEqual({ status: "stale", parameterCount: 2, sentenceCount: 2 });
    } finally { await fixture.close(); }
  });
});
