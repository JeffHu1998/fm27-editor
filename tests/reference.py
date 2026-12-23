"""Optional offline comparison only. Python 3.14, fmsave==0.23.0."""
import hashlib
import json
from pathlib import Path
import sys
from importlib.metadata import version
import fmsave


def snapshot(file):
    save = fmsave.open(file)
    rows = []
    for p in save.players():
        c = p.contract
        rows.append([p.uid, p.unique_id, p.name, p.birth_date, p.nation_id, p.ability.current,
                     p.ability.potential, p.team_id, p.team_club_uid, p.transfer_value,
                     c.team_id if c else None, c.wage if c else None, c.end if c else None,
                     p.on_loan, c.loan_end if c else None, p.height_cm, c.start if c else None,
                     [[r.team_id, r.wage, r.start, r.end, r.has_terms] for r in c.chain] if c else []])
    return dict(version=version("fmsave"), sha256=hashlib.sha256(file.read_bytes()).hexdigest(),
                rows=rows, nations={n.nation_id: n.database_id for n in save.nations()})


if __name__ == "__main__":
    data = snapshot(Path(sys.argv[1]))
    Path(sys.argv[2]).write_text(json.dumps(data, default=str, separators=(',', ':')), encoding="utf8")
    print("fmsave", data["version"], len(data["rows"]), "players")
