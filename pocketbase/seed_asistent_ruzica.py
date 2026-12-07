#!/usr/bin/env python3
"""
Postavlja Ružicina podešavanja AI asistenta (kolekcija `asistent_podesavanja`):
katalog iz tabele proizvoda, pravila porudžbine, šablone poruka i budžet.
Asistent ostaje ISKLJUČEN — uključuje se ručno, kad sve bude provereno.

Preduslov: uvezena šema sa novim kolekcijama (pocketbase/pb_schema.json,
PocketBase admin → Settings → Import collections, **Merge uključen**).

Kako bira njen nalog (po prioritetu):
  1. RUZICA_EMAIL (ako je zadat) → taj korisnik
  2. inače: korisnik čiji `app_settings.naziv_biznisa` sadrži „Ružini"
Ako red već postoji, NE dira ga (ponovno pokretanje je bezbedno). FORCE=1
prepisuje katalog, pravila i šablone, ali nikad `ukljucen` ni brojač troška.

Pregled bez pisanja (ne treba ni PocketBase ni `requests`):
  python3 pocketbase/seed_asistent_ruzica.py --pregled

Pokretanje (JEDNOM):
  PB_URL=... PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... python3 pocketbase/seed_asistent_ruzica.py
  # opciono: RUZICA_EMAIL=ruzica@primer.rs  FORCE=1
"""
import json
import os
import sys

# ── Katalog ─────────────────────────────────────────────────────────
# Izvor: rdk_proizvodi.xlsx, tab „Proizvodi" (stanje 7. dec 2026), svi redovi
# sa Aktivan = DA. Kolone: kategorija, naziv, cena, najmanja porudžbina, jedinica.
#
# OTVORENO (potvrditi sa Ružicom pre uključivanja asistenta — spec F0):
#  • Sitni kolači i Minjoni: tabela kaže minimum 3 kg, a odluka iz maja je 2 kg.
#    Ovde je vrednost iz tabele; menja se u aplikaciji (Asistent → Katalog).
#  • Premium monoporcije: u tabeli je cena 3000 u koloni „RSD/kg", a prodaju se
#    na kutiju. Ovde je upisano kao 3000 RSD po kutiji — proveriti da li je to
#    tačna cena kutije od 6, odnosno 12 komada.
KATALOG = [
    # kategorija,            naziv,                                  cena, min, jedinica
    ("Klasične torte",       "Reforma",                              2200, 2, "kg"),
    ("Klasične torte",       "Crni Egipat",                          2200, 2, "kg"),
    ("Klasične torte",       "Porodična čokoladna torta",            2200, 2, "kg"),
    ("Klasične torte",       "Moskva šnit",                          2200, 2, "kg"),
    ("Klasične torte",       "Rafaelo",                              2200, 2, "kg"),
    ("Klasične torte",       "Esterhazi",                            2200, 2, "kg"),
    ("Klasične torte",       "Matilda torta",                        2200, 2, "kg"),
    ("Premium torte",        "Ferrero Rocher",                       2500, 2, "kg"),
    ("Premium torte",        "Doboš torta",                          2500, 2, "kg"),
    ("Premium torte",        "Pistać Malina",                        2500, 2, "kg"),
    ("Raw torte",            "Lešnik Borovnica",                     3000, 2, "kg"),
    ("Raw torte",            "Pistać Malina",                        3000, 2, "kg"),
    ("Raw torte",            "Čoko Oranž",                           3000, 2, "kg"),
    ("Raw torte",            "Mango Raw Cake",                       3000, 2, "kg"),
    ("Sitni kolači",         "Classic Box (1kg — 30 kom.)",          2200, 3, "kg"),
    ("Sitni kolači",         "Celebration Box (2kg — 60 kom.)",      2200, 3, "kg"),
    ("Sitni kolači",         "Party Pack (3kg+)",                    2200, 3, "kg"),
    ("Minjoni",              "Miks minjoni (Classic)",               2200, 3, "kg"),
    ("Minjoni",              "Čokoladni minjoni",                    2200, 3, "kg"),
    ("Premium monoporcije",  "Box 6 komada (miks premium ukusa)",    3000, 1, "box"),
    ("Premium monoporcije",  "Box 12 komada",                        3000, 1, "box"),
]

# ── Pravila ─────────────────────────────────────────────────────────
PODESAVANJA = {
    "ukljucen": False,                    # uključuje se ručno, posle provere
    "rezim_rada": "van_radnog_vremena",   # prvih 7 dana po puštanju (spec F5)
    "radno_od": "08:00",
    "radno_do": "20:00",
    "min_dana_unapred": 2,                # pravilo 48h
    "kapacitet_dnevno": 0,                # 0 = ne proverava se; Ružica upisuje svoj broj
    "gradovi_dostave": ["Beograd", "Novi Sad"],  # primer iz spec-a — potvrditi sa Ružicom
    # Ime vlasnice stoji ovde (ne u kodu): opšta pravila asistenta su ista za sve korisnice.
    "dodatna_pravila": (
        "Vlasnica se zove Ružica. Kupcima je pominji po imenu "
        "(npr. „Ružica će vam potvrditi porudžbinu“)."
    ),
    "poruka_potvrde": (
        "Poštovani {ime}, Vaša porudžbina ({proizvod}) za {datum} je potvrđena. "
        "Hvala na poverenju 💜"
    ),
    "poruka_odbijanja": (
        "Poštovani {ime}, nažalost ne možemo da prihvatimo porudžbinu ({proizvod}) za {datum}. "
        "Javite nam ako Vam odgovara drugi termin 💜"
    ),
    "mesecni_budzet_usd": 30,
}


def katalog_json():
    return [
        {"kategorija": kat, "naziv": naziv, "cena_po_kg": cena, "min_kolicina": minimum,
         "jedinica": jed, "aktivan": True}
        for kat, naziv, cena, minimum, jed in KATALOG
    ]


def payload(adresa_preuzimanja=""):
    return {**PODESAVANJA, "katalog": katalog_json(), "licno_preuzimanje_adresa": adresa_preuzimanja}


def proveri_katalog():
    vidjeno = set()
    for kat, naziv, cena, minimum, jed in KATALOG:
        assert kat and naziv, (kat, naziv)
        assert cena > 0 and minimum > 0, naziv
        assert jed in ("kg", "box"), naziv
        kljuc = (kat.lower(), naziv.lower())
        assert kljuc not in vidjeno, f"duplikat u kategoriji: {naziv}"
        vidjeno.add(kljuc)


def main() -> None:
    proveri_katalog()

    if "--pregled" in sys.argv:
        print(json.dumps(payload("<app_settings.polaziste_adresa>"), ensure_ascii=False, indent=2))
        print(f"\n{len(KATALOG)} proizvoda. Ništa nije upisano (--pregled).", file=sys.stderr)
        return

    try:
        import requests
    except ImportError:
        sys.exit("Treba `requests`: pip install requests")

    pb_url = os.environ.get("PB_URL", "").rstrip("/")
    email = os.environ.get("PB_ADMIN_EMAIL", "")
    password = os.environ.get("PB_ADMIN_PASSWORD", "")
    ruzica_email = os.environ.get("RUZICA_EMAIL", "").strip().lower()
    force = os.environ.get("FORCE", "") in ("1", "true", "yes")
    if not (pb_url and email and password):
        sys.exit("Postavi PB_URL, PB_ADMIN_EMAIL, PB_ADMIN_PASSWORD (ili pokreni sa --pregled).")

    r = requests.post(
        f"{pb_url}/api/collections/_superusers/auth-with-password",
        json={"identity": email, "password": password}, timeout=30,
    )
    r.raise_for_status()
    H = {"Authorization": r.json()["token"]}

    def lista(kolekcija, filter_, per_page=2):
        res = requests.get(
            f"{pb_url}/api/collections/{kolekcija}/records",
            headers=H, params={"filter": filter_, "perPage": per_page}, timeout=30,
        )
        if res.status_code == 404:
            sys.exit(f"Kolekcija `{kolekcija}` ne postoji. Prvo uvezi pocketbase/pb_schema.json (Merge uključen).")
        res.raise_for_status()
        return res.json().get("items", [])

    # 1) Ružicin nalog i njen app_settings (za adresu preuzimanja)
    if ruzica_email:
        korisnici = lista("users", f'email="{ruzica_email}"', 1)
        if not korisnici:
            sys.exit(f"Nema korisnika sa email-om {ruzica_email}.")
        uid = korisnici[0]["id"]
        settings = lista("app_settings", f'user="{uid}"', 1)
    else:
        settings = lista("app_settings", 'naziv_biznisa~"Ružini"')
        if len(settings) > 1:
            sys.exit("Više naloga ima „Ružini“ u nazivu biznisa. Zadaj RUZICA_EMAIL da izabereš tačan nalog.")
        if not settings:
            sys.exit("Nije pronađen Ružicin app_settings red (probaj RUZICA_EMAIL).")
        uid = settings[0]["user"]
    adresa = (settings[0].get("polaziste_adresa") or "") if settings else ""

    # 2) Upis (uvek sa user = Ružicin id)
    data = payload(adresa)
    postojeci = lista("asistent_podesavanja", f'user="{uid}"', 1)
    if postojeci and not force:
        print(f"Podešavanja asistenta već postoje (red {postojeci[0]['id']}). FORCE=1 da prepišeš. Izlazim.")
        return
    if postojeci:
        # ne diraj prekidač ni brojač troška na postojećem redu
        data.pop("ukljucen")
        up = requests.patch(
            f"{pb_url}/api/collections/asistent_podesavanja/records/{postojeci[0]['id']}",
            headers=H, json=data, timeout=30,
        )
    else:
        up = requests.post(
            f"{pb_url}/api/collections/asistent_podesavanja/records",
            headers=H, json={**data, "user": uid, "potroseno_usd": 0, "potroseno_mesec": ""}, timeout=30,
        )
    if not up.ok:
        sys.exit(f"Upis nije uspeo ({up.status_code}): {up.text}")
    prekidac = "prekidač i brojač troška nisu dirani" if postojeci else "isključen"
    print(f"Gotovo. Asistent podešen za korisnika {uid}: {len(KATALOG)} proizvoda, "
          f"budžet {PODESAVANJA['mesecni_budzet_usd']} USD, {prekidac}. "
          f"Adresa preuzimanja: {adresa or '(prazno — upisati u aplikaciji)'}")


if __name__ == "__main__":
    main()
