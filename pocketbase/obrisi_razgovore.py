#!/usr/bin/env python3
"""
Briše razgovore asistenta (kolekcija `razgovori`) jednog naloga, osim onih koje
navedeš da ostanu. Služi za čišćenje probnih razgovora pre puštanja u rad.

Sa razgovorom se kaskadno brišu njegove poruke (`poruke`) i nacrti
(`nacrti_porudzbina`). PORUDŽBINE I KUPCI SE NE BRIŠU: porudžbina koja je
nastala potvrdom nacrta ostaje u aplikaciji (pregled je navodi po broju), a
briše se, ako treba, ručno na ekranu porudžbine.

Brisanje se ne može poništiti. Zato bez `--primeni` skripta samo ispisuje šta
ostaje i šta bi obrisala.

Koji razgovori ostaju: `--zadrzi "tekst"` (može više puta). Poredi se sa imenom
kupca i sa korisničkim imenom na Instagramu, bez obzira na velika slova i
kvačice („Kovac“ nalazi „Kovač“). Ako neki `--zadrzi` ne nađe nijedan razgovor,
skripta staje i ne briše ništa (da greška u kucanju ne obriše pogrešan razgovor).
Imena kupaca se zato NE upisuju u skriptu, nego se zadaju pri pokretanju.

Nalog se bira kao u ostalim skriptama: RUZICA_EMAIL (ako je zadat), inače
korisnik čiji `app_settings.naziv_biznisa` sadrži „Ružini“.

Pregled:
  PB_URL=... PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... \\
    python3 pocketbase/obrisi_razgovore.py --zadrzi "Ime Prezime" --zadrzi "drugo ime"
Brisanje: isto, uz --primeni.
Brisanje SVIH razgovora (bez izuzetaka): --sve umesto --zadrzi.
"""
import os
import sys
import unicodedata

NAZIV_KANALA = {"instagram": "Instagram", "web_test": "test chat"}
NAZIV_STATUSA = {"na_cekanju": "čeka potvrdu", "potvrdjen": "potvrđen", "odbijen": "odbijen", "istekao": "istekao"}


def normalizuj(tekst):
    """Mala slova, bez kvačica i znakova: „Kovač | UGC“ → „kovac ugc“."""
    t = (tekst or "").lower().replace("đ", "dj")
    t = "".join(c for c in unicodedata.normalize("NFD", t) if unicodedata.category(c) != "Mn")
    return " ".join("".join(c if c.isalnum() else " " for c in t).split())


def odgovara(razgovor, trazeno):
    """Da li razgovor odgovara tekstu iz --zadrzi (ime kupca ili korisničko ime)."""
    t = normalizuj(trazeno)
    if not t:
        return False
    ime = normalizuj(razgovor.get("kupac_ime"))
    korisnicko = normalizuj(razgovor.get("kupac_username"))
    return t in ime or t == korisnicko


def podeli(razgovori, zadrzi):
    """
    Deli razgovore na one koji ostaju i one koji se brišu.
    Vraća (ostaju, brisu, bez_pogotka): `bez_pogotka` su tekstovi iz --zadrzi
    koji nisu našli nijedan razgovor.
    """
    bez_pogotka = [z for z in zadrzi if not any(odgovara(r, z) for r in razgovori)]
    ostaju = [r for r in razgovori if any(odgovara(r, z) for z in zadrzi)]
    brisu = [r for r in razgovori if not any(odgovara(r, z) for z in zadrzi)]
    return ostaju, brisu, bez_pogotka


def argumenti(argv):
    zadrzi, i = [], 0
    while i < len(argv):
        a = argv[i]
        if a == "--zadrzi":
            if i + 1 >= len(argv) or argv[i + 1].startswith("--"):
                sys.exit("Posle --zadrzi ide ime kupca ili korisničko ime, pod navodnicima.")
            zadrzi.append(argv[i + 1])
            i += 1
        elif a.startswith("--zadrzi="):
            zadrzi.append(a.split("=", 1)[1])
        elif a not in ("--primeni", "--sve"):
            sys.exit(f"Nepoznat argument: {a}")
        i += 1
    if any(not normalizuj(z) for z in zadrzi):
        sys.exit("Prazan --zadrzi nije dozvoljen.")
    return zadrzi, "--primeni" in argv, "--sve" in argv


def opis(r):
    ime = r.get("kupac_ime") or "(bez imena)"
    korisnicko = f" @{r['kupac_username']}" if r.get("kupac_username") else ""
    kanal = NAZIV_KANALA.get(r.get("kanal"), r.get("kanal") or "?")
    red = f"  • {ime}{korisnicko} [{kanal}] — poruka: {r['_poruka']}"
    for n in r["_nacrti"]:
        status = NAZIV_STATUSA.get(n["status"], n["status"])
        red += f"\n      nacrt: {status}"
        if n.get("_porudzbina"):
            red += f" → porudžbina #{n['_porudzbina']} OSTAJE u aplikaciji"
    return red


def main() -> None:
    zadrzi, primeni, sve = argumenti(sys.argv[1:])
    if sve and zadrzi:
        sys.exit("Zadaj ili --zadrzi ili --sve, ne oba.")
    if not sve and not zadrzi:
        sys.exit('Navedi koji razgovori ostaju: --zadrzi "Ime Prezime" (može više puta). Za brisanje svih: --sve.')

    try:
        import requests
    except ImportError:
        sys.exit("Treba `requests`: pip install requests")

    pb_url = os.environ.get("PB_URL", "").rstrip("/")
    email = os.environ.get("PB_ADMIN_EMAIL", "")
    password = os.environ.get("PB_ADMIN_PASSWORD", "")
    ruzica_email = os.environ.get("RUZICA_EMAIL", "").strip().lower()
    if not (pb_url and email and password):
        sys.exit("Postavi PB_URL, PB_ADMIN_EMAIL, PB_ADMIN_PASSWORD.")

    r = requests.post(
        f"{pb_url}/api/collections/_superusers/auth-with-password",
        json={"identity": email, "password": password}, timeout=30,
    )
    r.raise_for_status()
    H = {"Authorization": r.json()["token"]}

    def strana(kolekcija, filter_, per_page, page=1, fields=""):
        params = {"filter": filter_, "perPage": per_page, "page": page}
        if fields:
            params["fields"] = fields
        res = requests.get(f"{pb_url}/api/collections/{kolekcija}/records", headers=H, params=params, timeout=30)
        res.raise_for_status()
        return res.json()

    def sve_strane(kolekcija, filter_, fields=""):
        zapisi, page = [], 1
        while True:
            odgovor = strana(kolekcija, filter_, 200, page, fields)
            zapisi += odgovor.get("items", [])
            if page >= odgovor.get("totalPages", 1):
                return zapisi
            page += 1

    # Nalog (isto kao u seed_asistent_ruzica.py)
    if ruzica_email:
        korisnici = strana("users", f'email="{ruzica_email}"', 1).get("items", [])
        if not korisnici:
            sys.exit(f"Nema korisnika sa email-om {ruzica_email}.")
        uid = korisnici[0]["id"]
    else:
        settings = strana("app_settings", 'naziv_biznisa~"Ružini"', 2).get("items", [])
        if len(settings) != 1:
            sys.exit("Nalog nije jednoznačno pronađen po nazivu biznisa. Zadaj RUZICA_EMAIL.")
        uid = settings[0]["user"]

    # Svaki upit ima user = nalog: skripta ne dira razgovore drugih korisnica.
    razgovori = sve_strane("razgovori", f'user="{uid}"', "id,kanal,kupac_ime,kupac_username")
    for raz in razgovori:
        raz["_poruka"] = strana("poruke", f'user="{uid}" && razgovor="{raz["id"]}"', 1, fields="id").get("totalItems", 0)
        raz["_nacrti"] = sve_strane("nacrti_porudzbina", f'user="{uid}" && razgovor="{raz["id"]}"', "id,status,order")
        for n in raz["_nacrti"]:
            if n.get("order"):
                porudzbine = strana("orders", f'user="{uid}" && id="{n["order"]}"', 1, fields="redni_broj").get("items", [])
                n["_porudzbina"] = porudzbine[0].get("redni_broj") if porudzbine else "?"

    ostaju, brisu, bez_pogotka = podeli(razgovori, zadrzi)
    print(f"Nalog ima {len(razgovori)} razgovora.")
    if bez_pogotka:
        sys.exit("Nijedan razgovor ne odgovara: " + ", ".join(f"„{z}“" for z in bez_pogotka) +
                 ". Ništa nije obrisano. Proveri kako je ime napisano u aplikaciji.")

    print(f"\nOSTAJE {len(ostaju)}:")
    print("\n".join(opis(x) for x in ostaju) or "  ništa")
    print(f"\nBRIŠE SE {len(brisu)} (sa porukama i nacrtima):")
    print("\n".join(opis(x) for x in brisu) or "  ništa")

    if not primeni:
        print("\nOvo je pregled. Ništa nije obrisano. Za brisanje dodaj --primeni (ne može se poništiti).")
        return
    if not brisu:
        print("\nNema šta da se briše.")
        return

    obrisano = 0
    for raz in brisu:
        res = requests.delete(f"{pb_url}/api/collections/razgovori/records/{raz['id']}", headers=H, timeout=60)
        if res.status_code not in (204, 404):
            sys.exit(f"Brisanje je stalo posle {obrisano} razgovora ({res.status_code}): {res.text}")
        obrisano += 1
    ostalo = strana("razgovori", f'user="{uid}"', 1, fields="id").get("totalItems", 0)
    print(f"\nGotovo. Obrisano {obrisano} razgovora; nalog sada ima {ostalo}.")


if __name__ == "__main__":
    main()
