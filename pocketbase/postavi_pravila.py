#!/usr/bin/env python3
"""
Postavlja SAMO API pravila (list/view/create/update/delete) iz pb_schema.json
na postojeće kolekcije — bez diranja polja i podataka.

ZAŠTO ne "Import collections": uvoz poredi polja po ID-ju. Kad se ID-jevi u
JSON-u razlikuju od baze (posle migracija), uvoz može da obriše postojeću
kolonu i napravi novu praznu = gubitak podataka. Za izmenu pravila to je
nepotreban rizik. Ova skripta PATCH-uje samo *Rule polja, po imenu kolekcije.

Bezbedno je pokrenuti više puta (idempotentno). Prvo ispiše šta bi promenila;
menja tek uz --primeni.

Pokretanje:
  PB_URL=... PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... python3 pocketbase/postavi_pravila.py            # pregled
  PB_URL=... PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... python3 pocketbase/postavi_pravila.py --primeni  # primena
"""
import json
import os
import sys
from pathlib import Path

try:
    import requests
except ImportError:
    sys.exit("Treba `requests`: pip install requests")

PB_URL = os.environ.get("PB_URL", "").rstrip("/")
EMAIL = os.environ.get("PB_ADMIN_EMAIL", "")
PASSWORD = os.environ.get("PB_ADMIN_PASSWORD", "")
if not (PB_URL and EMAIL and PASSWORD):
    sys.exit("Postavi PB_URL, PB_ADMIN_EMAIL, PB_ADMIN_PASSWORD.")

PRIMENI = "--primeni" in sys.argv
RULES = ("listRule", "viewRule", "createRule", "updateRule", "deleteRule")
SCHEMA = Path(__file__).with_name("pb_schema.json")


def main():
    s = requests.Session()
    r = s.post(
        f"{PB_URL}/api/collections/_superusers/auth-with-password",
        json={"identity": EMAIL, "password": PASSWORD},
        timeout=30,
    )
    r.raise_for_status()
    s.headers["Authorization"] = r.json()["token"]

    # Pre svega: pravila koriste @request.auth.blokiran — polje mora postojati.
    users = s.get(f"{PB_URL}/api/collections/users", timeout=30).json()
    if "blokiran" not in {f["name"] for f in users.get("fields", [])}:
        sys.exit("users nema polje `blokiran` — prvo pokreni setup_saas_polja.py.")

    promena = 0
    for want in json.loads(SCHEMA.read_text()):
        name = want["name"]
        res = s.get(f"{PB_URL}/api/collections/{name}", timeout=30)
        if res.status_code == 404:
            print(f"!! {name}: ne postoji u bazi — preskačem")
            continue
        res.raise_for_status()
        have = res.json()
        patch = {k: want[k] for k in RULES if have.get(k) != want[k]}
        if not patch:
            print(f"ok {name}: pravila već važe")
            continue
        promena += 1
        print(f"-> {name}:")
        for k, v in patch.items():
            print(f"     {k}:\n       staro: {have.get(k)}\n       novo:  {v}")
        if PRIMENI:
            s.patch(f"{PB_URL}/api/collections/{name}", json=patch, timeout=30).raise_for_status()
            print("     primenjeno.")

    if promena and not PRIMENI:
        print("\nOvo je PREGLED. Za primenu pokreni ponovo sa --primeni.")
    else:
        print("\nGotovo.")


if __name__ == "__main__":
    main()
