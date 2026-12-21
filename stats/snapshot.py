#!/usr/bin/env python3
"""Relevé quotidien des téléchargements des dépôts publics de sebus066.
Usage : python3 -I stats/snapshot.py depot1 depot2 ...   (noms sans "sebus066/")
Ajoute les compteurs du jour à stats/downloads.csv et écrit le rapport
(écart avec le relevé précédent) dans stats/rapport-AAAA-MM-JJ.md."""
import csv, json, subprocess, datetime, collections, os, sys
OWNER = "sebus066"
CSV = "stats/downloads.csv"
FIELDS = ["date", "depot", "release", "asset", "plateforme", "downloads"]
today = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=1))).date().isoformat()
repos = sys.argv[1:] or ["rtk-terrain"]

def gh(*args):
    try:
        return json.loads(subprocess.check_output(["gh", "api", *args], stderr=subprocess.DEVNULL))
    except Exception:
        return None

def plat(n):
    n = n.lower()
    if n.endswith(".apk") or n.endswith(".aab"): return "Android"
    if "mac" in n or n.endswith(".dmg"): return "macOS"
    if "win" in n or n.endswith((".exe", ".msi")): return "Windows"
    if n.endswith((".deb", ".rpm", ".appimage", ".tar.gz")) or "linux" in n: return "Linux"
    return "Autre"

# historique (les anciennes lignes sans colonne depot = rtk-terrain)
old = []
if os.path.exists(CSV):
    with open(CSV) as f:
        for o in csv.DictReader(f):
            o.setdefault("depot", "rtk-terrain")
            if not o.get("depot"): o["depot"] = "rtk-terrain"
            old.append(o)
old = [o for o in old if o["date"] != today]
dates = sorted({o["date"] for o in old})
last = dates[-1] if dates else None
prev = {(o["depot"], o["asset"]): int(o["downloads"]) for o in old if o["date"] == last}
prev_repos = {o["depot"] for o in old if o["date"] == last}

rows, lines, errors = [], [f"# Dépôts publics sebus066 — relevé du {today}", ""], []
summary = []
for repo in repos:
    pages = gh("--paginate", "--slurp", f"repos/{OWNER}/{repo}/releases")
    if pages is None:
        errors.append(repo); continue
    rrows = []
    for r in (x for p in pages for x in p):
        for a in r["assets"]:
            if "SHA256" in a["name"].upper(): continue
            rrows.append({"date": today, "depot": repo, "release": r["tag_name"], "asset": a["name"],
                          "plateforme": plat(a["name"]), "downloads": a["download_count"]})
    rows += rrows
    total = sum(r["downloads"] for r in rrows)
    lines.append(f"## {repo}")
    if not rrows:
        lines.append("Aucun fichier de release.")
    else:
        line = f"Total cumulé : **{total}**"
        if repo in prev_repos:
            d_rel, d_plat = collections.Counter(), collections.Counter()
            for r in rrows:
                d = r["downloads"] - prev.get((repo, r["asset"]), 0)
                if d: d_rel[r["release"]] += d; d_plat[r["plateforme"]] += d
            new = sum(d_rel.values())
            line += f" — nouveaux depuis le {last} : **{new}**"
            summary.append((repo, new, total))
            lines.append(line)
            if new:
                lines.append("Par plateforme : " + ", ".join(f"{k} {v}" for k, v in d_plat.most_common()))
                lines.append("Par version : " + ", ".join(f"{k} {v}" for k, v in d_rel.most_common()))
        else:
            summary.append((repo, None, total))
            lines.append(line + " — premier relevé pour ce dépôt")
    views = gh(f"repos/{OWNER}/{repo}/traffic/views")
    if views:
        y = [v for v in views["views"] if v["timestamp"][:10] < today][-1:]
        if y:
            lines.append(f"Visites le {y[0]['timestamp'][:10]} : {y[0]['count']} vues, {y[0]['uniques']} visiteurs uniques")
        else:
            lines.append("Visites hier : 0")
    stars = gh(f"repos/{OWNER}/{repo}/stargazers", "-H", "Accept: application/vnd.github.star+json") or []
    if stars:
        recent = [s["user"]["login"] for s in stars if s["starred_at"][:10] >= (last or today)]
        txt = f"Étoiles : {len(stars)} ({', '.join(s['user']['login'] for s in stars)})"
        if last and recent: txt += f" — nouvelles : {', '.join(recent)}"
        lines.append(txt)
    lines.append("")

with open(CSV, "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=FIELDS, extrasaction="ignore")
    w.writeheader(); w.writerows(old + rows)

head = []
known = [s for s in summary if s[1] is not None]
if known:
    head.append(f"**Nouveaux téléchargements depuis le {last} : {sum(s[1] for s in known)}**")
head.append(f"Total cumulé tous dépôts : {sum(s[2] for s in summary)}")
if errors: head.append("Dépôts inaccessibles : " + ", ".join(errors))
lines[2:2] = head + [""]
rep = "\n".join(lines) + "\n"
open(f"stats/rapport-{today}.md", "w").write(rep)
print(rep)
