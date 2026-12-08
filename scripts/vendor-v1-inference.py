"""Bundle the v1 inference runtime without its Streamlit/LLM application.

Usage: python3 scripts/vendor-v1-inference.py /path/to/dig4el-v1
Numerical routines and observers are copied verbatim. Small helper modules
contain verbatim function extracts; the manifest records original hashes.
"""
import ast
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import zipfile

source = Path(sys.argv[1]).resolve()
target = Path(__file__).resolve().parents[1] / "inference" / "v1"
(target / "libs").mkdir(parents=True, exist_ok=True)
manifest = {"revision": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=source, text=True).strip(), "files": {}}

def read(relative):
    content = (source / relative).read_bytes()
    manifest["files"][relative] = hashlib.sha256(content).hexdigest()
    return content.decode("utf-8")

modules = ["general_agents", "cq_observers", "wals_utils", "grambank_utils", "grambank_wals_utils", "ga_param_selection_utils"]
assets = {"external_data/params_by_topic.json", "data/concepts.json"}
for module in modules:
    content = read(f"libs/{module}.py")
    (target / "libs" / f"{module}.py").write_text(content)
    assets.update("external_data/" + match for match in re.findall(r'external_data/([^"\n]+\.json)', content) if (source / "external_data" / match).is_file())

def extract(module, imports, names):
    content = read(f"libs/{module}.py")
    tree = ast.parse(content)
    functions = [ast.get_source_segment(content, node) for node in tree.body if isinstance(node, ast.FunctionDef) and node.name in names]
    assert len(functions) == len(names)
    header = "# Extracted verbatim from DIG4EL v1; see ../LICENSE.txt and manifest.json.\n"
    (target / "libs" / f"{module}.py").write_text(header + imports + "\n\n" + "\n\n".join(functions) + "\n")

extract("utils", "import pandas as pd", {"normalize_column"})
extract("stats", 'import re\nfrom collections import defaultdict\nDEFAULT_DELIMITERS = [".", ",", ":", ";", "?", "!", "(", ")", " "]', {"custom_split"})
extract("knowledge_graph_utils", 'import copy\nimport json\nfrom libs import stats\nIPKS = ["QUANTIFIER", "ASPECT", "EVENT TENSE", "POLARITY", "DEFINITENESS"]\nRPKS = ["AGENT", "PATIENT", "OBLIQUE", "POSSESSOR", "POSSESSEE"]', {
    "get_kg_entry_polarity", "get_kg_entry_signature", "get_concept_word_pos", "get_kg_entry_from_pivot_sentence",
    "get_particularization_info", "build_alterlingua_list_from_kg", "build_alterlingua_kg",
})
(target / "libs" / "__init__.py").write_text("")
shutil.copyfile(source / "LICENSE.txt", target / "LICENSE.txt")
for name, relative in [("WALS-LICENSE", "external_data/wals-master/LICENSE"), ("Grambank-LICENSE", "external_data/grambank-1.0.3/LICENSE")]:
    (target / name).write_text(read(relative))
with zipfile.ZipFile(target / "assets.zip", "w", zipfile.ZIP_DEFLATED, compresslevel=9) as bundle:
    for relative in sorted(assets):
        content = read(relative).encode("utf-8")
        info = zipfile.ZipInfo(relative, (2026, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        bundle.writestr(info, content)
manifest["bundleSha256"] = hashlib.sha256((target / "assets.zip").read_bytes()).hexdigest()
(target / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
print(f"Bundled {len(assets)} v1 assets ({(target / 'assets.zip').stat().st_size:,} bytes).")
