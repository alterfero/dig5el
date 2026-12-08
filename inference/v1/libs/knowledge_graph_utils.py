# Extracted verbatim from DIG4EL v1; see ../LICENSE.txt and manifest.json.
import copy
import json
from libs import stats
IPKS = ["QUANTIFIER", "ASPECT", "EVENT TENSE", "POLARITY", "DEFINITENESS"]
RPKS = ["AGENT", "PATIENT", "OBLIQUE", "POSSESSOR", "POSSESSEE"]

def get_kg_entry_polarity(kg_entry):
    for concept_name, data in kg_entry["sentence_data"]["graph"].items():
        if "POLARITY" in concept_name and data["value"]=="NEGATIVE":
            return "NEGATIVE"
    return "POSITIVE"

def get_particularization_info(kg, entry, concept):
    ip = {}
    rp = {}
    cgraph = kg[entry]["sentence_data"]["graph"]
    for gkey, gdata in cgraph.items():
        if gdata["value"] != "":
            if gkey.startswith(concept):
                param = gkey[len(concept) + 1:]
                if param in IPKS:
                    ip[param] = gdata["value"]
                if param in RPKS:
                    rp[param] = gdata["value"]
            if gdata["value"] == concept:
                gkey_concept = [c for c in cgraph["sentence"]["requires"] if c in gdata["path"]][0]
                param = "undetermined"
                for rpk in RPKS:
                    if gdata["path"][-1] == "REFERENCE TO CONCEPT":
                        param = gdata["path"][-2]
                    else:
                        param = gdata["path"][-1]
                rp[param + " of"] = gkey_concept
    return ip, rp

def get_kg_entry_signature(knowledge_graph, entry_index):
    is_positive_polarity = True
    is_wildcard = False
    is_ref = False
    for concept in knowledge_graph[entry_index]["sentence_data"]["concept"]:
        if "wildcard" in concept:
            is_wildcard = True
        if concept[:3] == "Ref" or concept[:2] == "PP":
            is_ref = True
    for concept in knowledge_graph[entry_index]["sentence_data"]["graph"].keys():
        if concept.endswith("POLARITY"):
            if knowledge_graph[entry_index]["sentence_data"]["graph"][concept]["value"] == "NEGATIVE":
                is_positive_polarity = False

    signature = {}
    signature["intent"] = knowledge_graph[entry_index]["sentence_data"]["intent"]
    signature["predicate"] =  knowledge_graph[entry_index]["sentence_data"]["predicate"]
    signature["polarity"] = is_positive_polarity
    signature["is_wildcard"] = is_wildcard
    signature["is_ref"] = is_ref

    return signature

def get_concept_word_pos(kg, entry_index, delimiters):
    target_words = stats.custom_split(kg[entry_index]["recording_data"]["translation"], delimiters)
    concept_words_dict = kg[entry_index]["recording_data"]["concept_words"]
    concept_word_pos = {}
    for concept, target_expression in concept_words_dict.items():
        word_list = target_expression.split("...")
        # if multiple words contribute to the concept, the position of the first word is used
        target_word = word_list[0]
        if target_word in target_words:
            concept_word_pos[concept] = {
                "concept": concept,
                "target_word": target_word,
                "pos": target_words.index(target_word)
            }
        else:
            if target_word != "":
                print("target word {} not in {}".format(target_word, target_words))
    return concept_word_pos

def get_kg_entry_from_pivot_sentence(kg, pivot_sentence):
    output = {}
    for entry_index, data in kg.items():
        if data["sentence_data"]["text"] == pivot_sentence:
            output = {
                "entry_index": entry_index,
                "data": data
            }
    return output

def build_alterlingua_list_from_kg(kg, delimiters):
    out_list = []
    with open("./data/concepts.json", "r", encoding='utf-8') as f:
        cg = json.load(f)
    altered_kg = build_alterlingua_kg(kg,
                                      delimiters,
                                      cg,
                                      concept_ancestor_level=0)
    for index, content in altered_kg.items():
        if "comment" in content["recording_data"].keys():
            c = content["recording_data"]["comment"]
        else:
            c = ""
        out_list.append(
            {
                "source_english": content["sentence_data"]["text"],
                "target_raw": kg[index]["recording_data"]["translation"],
                "alterlingua": content["recording_data"]["alterlingua"],
                "comment": c
            }
        )
    return out_list

def build_alterlingua_kg(kg, delimiters, cg, show_example=True, concept_ancestor_level=0):
    """
    adds an "alterlingua" key and value in "sentence_data".
    :return: kg
    """
    def is_sublist(smaller_list, bigger_list):
        for i in range(len(bigger_list) - len(smaller_list) + 1):
            if bigger_list[i:i + len(smaller_list)] == smaller_list:
                return True
        return False

    example_counter = 0
    n_examples = 5

    if concept_ancestor_level == 0:
        out_kg = copy.deepcopy(kg)
    else:
        out_kg = replace_concepts_by_ancestors_in_kg(kg, cg, concept_ancestor_level)

    for index, entry in out_kg.items():
        original_target_sentence = entry["recording_data"]["translation"]

        target_words = stats.custom_split(entry["recording_data"]["translation"], delimiters)
        augmented_words = []
        for target_word in target_words:
            associated_concepts = [concept for concept in kg[index]["recording_data"]["concept_words"].keys()
                                   if target_word in kg[index]["recording_data"]["concept_words"][concept]]

            acl = len(associated_concepts)
            if acl == 0:
                augmented_word = target_word + "<>"
            else:
                augmented_word = target_word + "<"
                for concept in associated_concepts:
                    ci = associated_concepts.index(concept)
                    # particularization
                    ip, rp = get_particularization_info(kg, index, concept)
                    ip_display = "IP:"
                    ip_display += "+".join([str(k) + "=" + str(v) for k, v in ip.items()])
                    rp_display = "RP:"
                    rp_display += "+".join([str(k) + " " + str(v) for k, v in rp.items()])

                    augmented_word += concept + "(" + ip_display + " | " + rp_display + ")"

                    if ci < acl - 1:
                        augmented_word += " & "
                augmented_word += ">"

            augmented_words.append(augmented_word)
        entry["recording_data"]["alterlingua"] = " ".join(augmented_words)

    return out_kg
