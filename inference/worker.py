"""JSON-lines boundary around the v1 inference page's computational workflow.

One isolated process per run: no Streamlit state, network, or shared corpus files.
stdout contains progress/results only. Legacy diagnostic prints are discarded.
"""
import contextlib
import hashlib
import json
import os
from pathlib import Path
import random
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "v1"))
WIRE = sys.stdout

def emit(kind, **payload):
    WIRE.write(json.dumps({"type": kind, **payload}, ensure_ascii=False, allow_nan=False) + "\n")
    WIRE.flush()

def compute(payload):
    from libs import wals_utils as wu, grambank_utils as gu, grambank_wals_utils as gwu
    from libs import general_agents as ga, cq_observers as obs, ga_param_selection_utils as psu
    from libs import knowledge_graph_utils as kgu, stats

    random.seed(payload["seed"])
    kg = {int(key): value for key, value in payload["kg"].items()}
    language = payload["language"]
    corrections = payload["corrections"]
    # The v2 editor owns token boundaries and positional annotations. Convert
    # those boundaries to v1's lowercase, occurrence-suffixed token vocabulary.
    original_split = stats.custom_split
    tokens = payload["tokensByTranslation"]
    stats.custom_split = lambda text, delimiters: tokens[text] if text in tokens else original_split(text, delimiters)
    delimiters = [" "]

    def progress(stage, **detail):
        emit("progress", stage=stage, **detail)

    progress("knowledge")
    known_wals, known_grambank = {}, {}
    wals_pk = wu.language_pk_id_by_name.get(language, {}).get("pk")
    for value in wu.domain_elements_by_language.get(str(wals_pk), []):
        known_wals[wu.parameter_name_by_pk[wu.param_pk_by_de_pk[str(value)]]] = str(value)
    gb_id = next((lid for lid, entry in gu.grambank_language_by_lid.items() if entry["name"] == language), None)
    if gb_id:
        for pid, entry in gu.get_grambank_language_data_by_id_or_name(gb_id).items():
            known_grambank[gu.grambank_pname_by_pid[pid]] = entry["vid"]

    progress("observations")
    # Exact active observer mapping from pages/infer_from_knowledge_and_cqs.py.
    observers = [
        ("Order of Subject, Object and Verb", obs.observer_order_of_subject_object_verb, True),
        ("Order of Subject and Verb", obs.observer_order_of_subject_and_verb, True),
        ("Order of Adjective and Noun", obs.observer_order_of_adjective_and_noun, False),
        ("Order of Demonstrative and Noun", obs.observer_order_of_demonstrative_and_noun, False),
        ("Order of Relative Clause and Noun", obs.observer_order_of_relative_clause_and_noun, False),
        ("Is there a male/female distinction in 1st person independent pronouns?", obs.observer_free_pp1_gender, False),
        ("Is there a male/female distinction in 2nd person independent pronouns?", obs.observer_free_pp2_gender, False),
        ("Is there a gender distinction in independent 3rd person pronouns?", obs.observer_free_pp3_gender, False),
        ("Are there morphological cases for pronominal core arguments (i.e. S/A/P)?", obs.observer_free_pp1sg_semantic_role, False),
        ("Inclusive/Exclusive Distinction in Independent Pronouns", obs.observer_free_pp_inclusive_exclusive, False),
    ]
    observations = {name: observer(kg, language, delimiters, canonical=canonical) for name, observer, canonical in observers} if kg else {}
    counts = {name: item["agent-ready observation"] for name, item in observations.items()}
    progress("priors")
    # v1 deliberately uses all documented languages, with no family filter.
    selection_agent = ga.GeneralAgent("parameter_selection_ga", parameter_names=list(observations), language_stat_filter={})
    for name, observation in counts.items():
        selection_agent.add_observations(name, observation)
    selection_agent.run_belief_update_from_observations()

    progress("discovery")
    graph = psu.load_all_cpts(Path("external_data"))
    belief = psu.BeliefState({value: 1 / graph.number_of_nodes() for value in graph.nodes})
    for parameter in selection_agent.language_parameters.values():
        for value, probability in parameter.beliefs.items():
            belief.update_observation(value, probability)
    for value in [*known_wals.values(), *known_grambank.values()]:
        belief.set_known(value)
    # Caretaker values override both the observations and dataset values, and
    # seed discovery as known facts. WALS siblings need actual parameter IDs.
    for name, value in corrections.items():
        siblings = wu.domain_elements_pk_by_parameter_pk[str(wu.parameter_pk_by_name[name])] if name in wu.parameter_pk_by_name else gu.grambank_param_value_dict[gu.grambank_pid_by_pname[name]]["pvalues"]
        if value not in siblings:
            raise ValueError("Invalid correction")
        for sibling in siblings:
            belief.belief[sibling] = 1.0 if sibling == value else 0.0
        if value not in graph:
            graph.add_node(value)
    strong = set(belief.strong_values(0.9))
    ranked = psu.suggest_parameters(graph, belief, θ_CP=0.8, θ_belief=0.8, d=5, θ_score=0.85, K=300)
    selected = [(value, score) for value, score in ranked if "neg" not in gwu.get_pname_from_value_code(value) and "Neg" not in gwu.get_pname_from_value_code(value)]
    available = [gwu.get_pname_from_value_code(value) for value, _ in selected] + [gwu.get_pname_from_value_code(value) for value in strong]
    with open("external_data/params_by_topic.json") as file:
        topics = json.load(file)
    names = [name for topic in topics.values() for name in topic if name in available]
    # Retain corrections even if a parameter is absent from v1's topic list.
    names += [name for name in corrections if name not in names]
    discovery = {"observed": len(counts), "knownWals": len(known_wals), "knownGrambank": len(known_grambank), "corrected": len(corrections), "strongValues": len(strong), "candidates": len(selected), "parameters": len(set(names))}
    progress("agent", parameters=len(names), discovery=discovery)
    agent = ga.GeneralAgent("ga", parameter_names=names, language_stat_filter={})
    progress("observationUpdate")
    for name, observation in counts.items():
        agent.add_observations(name, observation)
    agent.run_belief_update_from_observations()
    for name in counts:
        if name in agent.language_parameters:
            agent.language_parameters[name].update_entropy()
            agent.language_parameters[name].update_weight_from_observations()
    progress("knownValues")
    for name, value in {**known_wals, **known_grambank, **corrections}.items():
        if name in agent.language_parameters:
            agent.language_parameters[name].inject_peak_belief(value, 1, locked=True)
    snapshot = agent.get_beliefs()
    history = {name: [parameter.beliefs.copy()] for name, parameter in agent.language_parameters.items()}
    # v1 resets beliefs between runs, retains message inboxes, and uses the
    # final run (not a mean of the three runs) for the editable output.
    for cycle in range(3):
        agent.reset_beliefs_history()
        agent.put_beliefs(snapshot)
        for iteration in range(3):
            progress("propagation", cycle=cycle + 1, iteration=iteration + 1)
            agent.run_belief_update_cycle()
            for name, parameter in agent.language_parameters.items():
                history[name].append(parameter.beliefs.copy())
    parameters = []
    for name, parameter in agent.language_parameters.items():
        known_from = "Caretaker" if name in corrections else "WALS" if name in known_wals else "Grambank" if name in known_grambank else None
        parameters.append({"id": f"{parameter.origin}:{parameter.parameter_pk}", "name": name,
            "origin": "Known" if known_from else "Observed" if name in counts else "Inferred", "knownFrom": known_from,
            "values": [{"id": value, "name": gwu.get_pvalue_name_from_value_code(value) or value, "probability": probability} for value, probability in parameter.beliefs.items()],
            "winner": parameter.get_winning_belief_code(), "confidence": round(100 * (1 - parameter.entropy)),
            "entropy": parameter.entropy, "locked": parameter.locked, "history": history[name]})
    evidence = []
    for name, observation in observations.items():
        values = []
        for value, details in observation["observations"].items():
            examples = []
            for index, context in details["details"].items():
                entry = kg[int(index)]
                examples.append({**entry["provenance"], "reference": entry["sentence_data"]["text"], "translation": entry["recording_data"]["translation"], "context": context})
            values.append({"value": value, "count": details["count"], "examples": examples})
        evidence.append({"parameter": name, "counts": counts[name], "evidence": values})
    sentences = kgu.build_alterlingua_list_from_kg(kg, delimiters) if kg else []
    progress("complete")
    return {"parameters": parameters, "observations": evidence, "sentences": sentences,
        "discovery": discovery}

def main():
    payload = json.load(sys.stdin)
    manifest = json.loads((ROOT / "v1" / "manifest.json").read_text())
    bundle = ROOT / "v1" / "assets.zip"
    if hashlib.sha256(bundle.read_bytes()).hexdigest() != manifest["bundleSha256"]:
        raise ValueError("Invalid inference asset bundle")
    with tempfile.TemporaryDirectory(prefix="dig4el-inference-") as directory, open(os.devnull, "w") as quiet:
        with zipfile.ZipFile(bundle) as archive:
            archive.extractall(directory)
        os.chdir(directory)
        with contextlib.redirect_stdout(quiet):
            result = compute(payload)
        emit("result", result=result)

if __name__ == "__main__":
    try:
        main()
    except ModuleNotFoundError:
        emit("error", code="unavailable")
        sys.exit(1)
    except Exception:
        # Do not print corpus text or annotations in application logs.
        emit("error", code="failed")
        sys.exit(1)
