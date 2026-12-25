from pathlib import Path
import json
from fastplotcompute import Session, evaluate_expression

print("scalar", evaluate_expression("2^3"))
docs = json.loads(Path(__file__).with_name("sources.json").read_text(encoding="utf-8"))
with Session() as session:
    for name, recipe in docs.items():
        sample = session.resolve_sources(**recipe)["series"][-1]
        print(name, sample["length"], sample["y"][:3], sample["gaps"])
    session.resolve_sources(**docs["logistic"])
    print("updated", session.resolve_sources(docs["logistic"]["sources"], {"r": 3.6})["series"][0]["y"][-1])
