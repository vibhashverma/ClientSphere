"""Correctness + performance benchmark. Run: python tests/benchmark.py  (prints JSON)."""
import json, pathlib, random, sys, time
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "src"))
from leadproc.csvimport import parse_csv
from leadproc.dedupe import find_candidates
from leadproc.scoring import score_lead

random.seed(42)
N = 10_000
rows = ["first_name,last_name,email,phone,company,title,source"]
FIRST = ["Alice","Bob","Carla","Dmitri","Esme","Farid","Grace","Hiro","Ines","Jamal","Kofi","Lena","Mateo","Nora","Omar","Priya","Quinn","Rosa","Sven","Tara"]
LAST = ["Nguyen","Okafor","Lopez","Ivanova","Schmidt","Tanaka","Haddad","Murphy","Rossi","Khan","Silva","Novak","Larsen","Mehta","Dubois","Kowalski","Yilmaz","Park","Santos","Wright"]
for i in range(N):
    j = i if i % 50 else i - 1  # every 50th row duplicates the previous email (planted duplicates)
    rows.append(f"{FIRST[i % 20]}{i // 400},{LAST[(i // 20) % 20]}{i // 8000},p{j}@co{j % 300}.test,+1555{1000000 + i},Company {i % 300},Director,web")
data = "\n".join(rows).encode()
t = time.perf_counter(); rep = parse_csv(data); t_parse = time.perf_counter() - t
t = time.perf_counter(); cands = find_candidates(rep.valid); t_dedupe = time.perf_counter() - t
t = time.perf_counter(); [score_lead(r) for r in rep.valid]; t_score = time.perf_counter() - t
planted = N // 50 - 1  # row 0 is not a duplicate
print(json.dumps({"rows": N, "valid": len(rep.valid), "in_file_duplicates_found": len(rep.duplicates_in_file), "planted_duplicates": planted,
                  "parse_s": round(t_parse, 3), "dedupe_s": round(t_dedupe, 3), "score_s": round(t_score, 3), "candidates": len(cands)}, indent=1))
assert len(rep.duplicates_in_file) == planted, "duplicate detection mismatch"
