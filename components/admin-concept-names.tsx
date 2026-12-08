"use client";

import { useEffect, useState, type FormEvent } from "react";
import { conceptNameMessages } from "../i18n/concept-names";
import { conceptKey, isConceptName, type ConceptName } from "../lib/contribute/concept-names";
import { Icon } from "./icon";
import { useLocale } from "./locale-provider";

const endpoint = "/api/admin/concept-names";
const pageSize = 25;
type SaveState = "saving" | "saved" | "saveError" | "conflict";

export function AdminConceptNames({ csrfToken }: { csrfToken: string }) {
  const { locale } = useLocale();
  const c = conceptNameMessages[locale];
  const [names, setNames] = useState<ConceptName[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [states, setStates] = useState<Record<string, SaveState | undefined>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [persistent, setPersistent] = useState(true);
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [newConcept, setNewConcept] = useState("");
  const [newName, setNewName] = useState("");
  const [addState, setAddState] = useState<SaveState | "duplicate">();

  useEffect(() => {
    const controller = new AbortController();
    void fetch(endpoint, { cache: "no-store", credentials: "same-origin", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error("load");
      const { data } = await response.json();
      if (!Array.isArray(data?.names) || !data.names.every(isConceptName)) throw new Error("load");
      if (controller.signal.aborted) return;
      setNames(data.names); setPersistent(data.persistent); setLoading(false); setLoadError(false);
    }).catch(() => { if (!controller.signal.aborted) { setLoading(false); setLoadError(true); } });
    return () => controller.abort();
  }, [reload]);

  const dirty = Object.keys(drafts).length > 0 || Boolean(newConcept || newName);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty]);

  function clearDraft(key: string) {
    setDrafts((current) => { const next = { ...current }; delete next[key]; return next; });
  }

  async function save(entry: ConceptName, adding = false) {
    const key = conceptKey(entry.concept);
    const setState = (state: SaveState) => adding ? setAddState(state) : setStates((current) => ({ ...current, [key]: state }));
    setState("saving");
    try {
      const response = await fetch(endpoint, { method: "PUT", cache: "no-store", credentials: "same-origin", headers: { "content-type": "application/json", "x-dig4el-csrf": csrfToken }, body: JSON.stringify(entry) });
      if (!response.ok) { setState(response.status === 409 ? "conflict" : "saveError"); return; }
      const { data } = await response.json();
      if (!isConceptName(data?.name)) throw new Error("save");
      const saved: ConceptName = data.name;
      setNames((current) => [...current.filter((item) => conceptKey(item.concept) !== key), saved].sort((a, b) => a.concept.localeCompare(b.concept, "en")));
      clearDraft(key); setState("saved");
      if (adding) { setNewConcept(""); setNewName(""); setQuery(saved.concept); setPage(0); }
    } catch { setState("saveError"); }
  }

  function add(event: FormEvent) {
    event.preventDefault();
    if (addState === "saving") return;
    if (names.some((entry) => conceptKey(entry.concept) === conceptKey(newConcept))) { setAddState("duplicate"); return; }
    const entry = { concept: newConcept.trim(), displayName: newName.trim(), version: 0 };
    if (isConceptName(entry)) void save(entry, true);
  }

  const filtered = names.filter((entry) => `${entry.concept} ${entry.displayName}`.toLowerCase().includes(query.trim().toLowerCase()));
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1));
  const visible = filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const saving = Object.values(states).includes("saving") || addState === "saving";

  return <section className="admin-card admin-concept-names" aria-labelledby="concept-names-title">
    <div className="admin-card-heading"><span aria-hidden="true" className="admin-card-icon"><Icon name="word" /></span><div><h2 id="concept-names-title">{c.title}</h2><p>{c.description}</p><p>{c.hint}</p></div></div>
    {loading && <p role="status">{c.loading}</p>}
    {loadError && <p className="admin-error" role="alert">{c.loadError}</p>}
    {!loading && <button className="admin-quiet-button" type="button" disabled={saving} onClick={() => { setLoading(true); setStates({}); setReload((value) => value + 1); }}>{c.reload}</button>}
    {!loading && !loadError && <>
      {!persistent && <p className="admin-muted">{c.ephemeral}</p>}
      <div className="admin-form admin-concept-search"><label><span>{c.search}</span><input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></label></div>
      <div className="admin-concept-table-scroll">
        <table className="admin-concept-table"><caption className="sr-only">{c.title}</caption>
          <thead><tr><th scope="col">{c.concept}</th><th scope="col">{c.displayName}</th><th scope="col">{c.actions}</th></tr></thead>
          <tbody>{visible.map((entry) => {
            const key = conceptKey(entry.concept), value = Object.hasOwn(drafts, key) ? drafts[key] : entry.displayName, state = Object.hasOwn(states, key) ? states[key] : undefined;
            const changed = value.trim() !== entry.displayName;
            return <tr key={key}>
              <th scope="row"><code>{entry.concept}</code></th>
              <td><input aria-label={`${c.displayName}: ${entry.concept}`} value={value} maxLength={1000} disabled={state === "saving"} onChange={(event) => { setDrafts((current) => ({ ...current, [key]: event.target.value })); setStates((current) => ({ ...current, [key]: undefined })); }} /><small className="admin-muted">{entry.displayName}</small>
                {state && <p className={state === "saved" ? "admin-success" : "admin-muted"} role={state === "saveError" || state === "conflict" ? "alert" : "status"}>{c[state]}</p>}
              </td>
              <td><div className="admin-concept-row-actions"><button type="button" className="admin-secondary-button" aria-label={`${c.save}: ${entry.concept}`} disabled={!changed || !value.trim() || state === "saving" || state === "conflict"} onClick={() => void save({ ...entry, displayName: value.trim() })}>{c.save}</button>
                {Object.hasOwn(drafts, key) && <button type="button" className="admin-quiet-button" aria-label={`${c.reset}: ${entry.concept}`} disabled={state === "saving"} onClick={() => { clearDraft(key); setStates((current) => ({ ...current, [key]: undefined })); }}>{c.reset}</button>}
              </div></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      {!filtered.length && <p>{c.empty}</p>}
      <div className="admin-concept-pagination"><button className="admin-quiet-button" type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>{c.previous}</button><span>{filtered.length ? currentPage * pageSize + 1 : 0}–{Math.min((currentPage + 1) * pageSize, filtered.length)} {c.of} {filtered.length}</span><button className="admin-quiet-button" type="button" disabled={(currentPage + 1) * pageSize >= filtered.length} onClick={() => setPage(currentPage + 1)}>{c.next}</button></div>
      <form className="admin-form admin-concept-add" onSubmit={add}>
        <h3>{c.addTitle}</h3>
        <label><span>{c.concept}</span><input required maxLength={300} disabled={addState === "saving"} value={newConcept} onChange={(event) => { setNewConcept(event.target.value); setAddState(undefined); }} /></label>
        <label><span>{c.displayName}</span><input required maxLength={1000} disabled={addState === "saving"} value={newName} onChange={(event) => { setNewName(event.target.value); setAddState(undefined); }} /></label>
        <button className="admin-secondary-button" disabled={!newConcept.trim() || !newName.trim() || addState === "saving"} type="submit">{c.add}</button>
        {addState && <p role={addState === "saved" || addState === "saving" ? "status" : "alert"}>{c[addState]}</p>}
      </form>
    </>}
  </section>;
}
