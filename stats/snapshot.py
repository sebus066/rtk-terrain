#!/usr/bin/env python3
"""Relevé quotidien des téléchargements RTK-Terrain.
Usage : python3 stats/snapshot.py  (depuis la racine de la branche stats)
Ajoute les compteurs du jour à stats/downloads.csv et écrit le rapport
(écart avec le relevé précédent) dans stats/rapport-AAAA-MM-JJ.md."""
import csv, json, subprocess, datetime, collections, os
REPO = "sebus066/rtk-terrain"
CSV = "stats/downloads.csv"
today = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=1))).date().isoformat()

def gh(*args):
    return json.loads(subprocess.check_output(["gh", "api", *args]))

releases = [r for page in gh("--paginate", "--slurp", f"repos/{REPO}/releases") for r in page]
def plat(n):
    if n.endswith(".apk"): return "Android"
    if "mac" in n: return "macOS"
    if "windows" in n: return "Windows"
    return "Linux"
rows = []
for r in releases:
    for a in r["assets"]:
        if "SHA256" in a["name"]: continue
        rows.append({"date": today, "release": r["tag_name"], "asset": a["name"],
                     "plateforme": plat(a["name"]), "downloads": a["download_count"]})

prev, last, old = {}, None, []
if os.path.exists(CSV):
    with open(CSV) as f:
        old = list(csv.DictReader(f))
    dates = sorted({o["date"] for o in old if o["date"] != today})
    if dates:
        last = dates[-1]
        prev = {o["asset"]: int(o["downloads"]) for o in old if o["date"] == last}
    old = [o for o in old if o["date"] != today]
with open(CSV, "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=["date", "release", "asset", "plateforme", "downloads"])
    w.writeheader(); w.writerows(old + rows)

views = gh(f"repos/{REPO}/traffic/views")
stars = gh(f"repos/{REPO}/stargazers", "-H", "Accept: application/vnd.github.star+json")

total = sum(r["downloads"] for r in rows)
lines = [f"# RTK-Terrain — relevé du {today}", "", f"Total cumulé : **{total}** téléchargements", ""]
if prev:
    d_rel, d_plat = collections.Counter(), collections.Counter()
    for r in rows:
        d = r["downloads"] - prev.get(r["asset"], 0)
        if d: d_rel[r["release"]] += d; d_plat[r["plateforme"]] += d
    lines += [f"Nouveaux depuis le relevé du {last} : **{sum(d_rel.values())}**", ""]
    lines += ["Par plateforme : " + (", ".join(f"{k} {v}" for k, v in d_plat.most_common()) or "aucun"), ""]
    lines += ["Par version : " + (", ".join(f"{k} {v}" for k, v in d_rel.most_common()) or "aucune"), ""]
else:
    lines += ["Premier relevé : pas encore d'écart à calculer.", ""]
yday = [v for v in views["views"] if v["timestamp"][:10] < today][-1:]
if yday:
    v = yday[0]
    lines += [f"Visites du dépôt le {v['timestamp'][:10]} : {v['count']} vues, {v['uniques']} visiteurs uniques", ""]
lines += ["Comptes ayant mis une étoile : " + ", ".join(s["user"]["login"] for s in stars)]
rep = "\n".join(lines) + "\n"
open(f"stats/rapport-{today}.md", "w").write(rep)
print(rep)
