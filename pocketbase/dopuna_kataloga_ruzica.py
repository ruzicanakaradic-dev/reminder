#!/usr/bin/env python3
"""
Dopunjuje Ružicina podešavanja asistenta onim što se vidi iz stvarnog rada, a
čega u zvaničnom cenovniku nema.

Izvori (8. dec 2026):
  • sve porudžbine iz aplikacije (158 porudžbina; kopija baze od 9. nov 2026 i
    spisak porudžbina iz aplikacije do 8. dec 2026);
  • Ružicina prepiska sa kupcima na Instagramu (šta ulazi u miks, kako odgovara
    na pitanje o ceni i količini, cene slanog programa);
  • Igor, 8. dec 2026: sve se prodaje na kilogram, samo monoporcije na komad;
    dostava pokriva sva mesta od Novog Sada do Beograda, uključujući Ripanj, a
    cena dostave se računa po kilometru, uz gorivo i putarinu.
U skriptu su ušli samo nazivi i cene proizvoda — bez podataka o kupcima.

Cena je POSLEDNJA naplaćena cena tog proizvoda; torte koje su poslednji put
prodate po 2.200 RSD/kg (pre poskupljenja u septembru 2026) upisane su po 2.500,
kao ostale klasične torte. Najmanja količina je najmanja koja je stvarno prodata
(za torte 2 kg, kao u cenovniku).

Šta skripta radi:
  • dodaje SAMO proizvode kojih u katalogu još nema (poređenje po nazivu, bez
    obzira na velika slova i kvačice) — cene i minimume postojećih redova ne dira;
  • isključuje (ne briše) dva reda „Premium monoporcije“ na kutiju, jer
    monoporcije idu na komad — vraćaju se jednim klikom u aplikaciji;
  • sitne kolače svodi na JEDAN proizvod, „Miks sitnih kolača“: tri reda iz
    cenovnika (Classic Box, Celebration Box, Party Pack) su pakovanja istog miksa
    po istoj ceni, pa asistent nije znao koji je „sitni kolači“ i pitao je kupca.
    Ta tri reda se isključuju (ne brišu);
  • u mesta dostave dodaje ona kojih na spisku nema;
  • dopisuje pravila (miks, količina, dostava, dekoracija, slani program; i da su
    „sitni kolači“ i „miks sitnih kolača“ isto) na kraj „dodatnih pravila“, svaki
    pasus samo ako već nije upisan;
  • ne dira prekidač, režim rada, budžet ni brojač troška.
Ponovno pokretanje je bezbedno (drugi put nema šta da doda).

Pregled bez pisanja i bez mreže:
  python3 pocketbase/dopuna_kataloga_ruzica.py --pregled

Pregled prema stvarnom stanju (čita, ne piše):
  PB_URL=... PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... python3 pocketbase/dopuna_kataloga_ruzica.py

Upis:
  PB_URL=... PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... python3 pocketbase/dopuna_kataloga_ruzica.py --primeni
  # opciono: RUZICA_EMAIL=ruzica@primer.rs
"""
import json
import os
import sys
import unicodedata

# kategorija, naziv, cena, najmanje, jedinica, aktivan, (koliko puta prodato, poslednja cena) — poslednje dvoje samo za pregled
DOPUNA = [
    # Torte koje se naručuju, a nisu u cenovniku
    ("Klasične torte",  "Dupla čokoladna torta",        2500, 2,   "kg",  True,  (7, 2500)),
    ("Klasične torte",  "Čoko moko",                    2700, 2,   "kg",  True,  (2, 2700)),
    ("Klasične torte",  "Čoko višnja",                  2500, 2,   "kg",  True,  (1, 2500)),
    ("Klasične torte",  "Baron torta",                  2500, 2,   "kg",  True,  (1, 2500)),
    ("Klasične torte",  "Blueberry čokoladna torta",    2500, 2,   "kg",  True,  (1, 2500)),
    ("Klasične torte",  "Kinder Bueno torta",           2500, 2,   "kg",  True,  (1, 2200)),
    ("Klasične torte",  "Kidy malina",                  2500, 2,   "kg",  True,  (1, 2200)),
    ("Klasične torte",  "Pesak torta",                  2500, 2,   "kg",  True,  (1, 2200)),
    ("Posebne torte",   "Beze torta",                   4500, 2,   "kg",  True,  (3, 4500)),
    ("Posebne torte",   "Bela rada torta",              3000, 2,   "kg",  True,  (1, 3000)),
    ("Posebne torte",   "Kapri torta",                  3000, 2,   "kg",  True,  (1, 3000)),
    ("Posebne torte",   "Sunset torta",                 3000, 2,   "kg",  True,  (1, 3000)),
    ("Posebne torte",   "Bento torta",                  3000, 1,   "kg",  True,  (1, 3000)),
    ("Posebne torte",   "Mini torta",                   2500, 1,   "kg",  True,  (1, 2500)),
    # Štrudle — posle miksa najčešća porudžbina
    ("Štrudle",         "Štrudla sa makom",             1500, 1,   "kg",  True,  (14, 1500)),
    ("Štrudle",         "Štrudla sa orasima",           1500, 1,   "kg",  True,  (5, 1500)),
    # Kolači na kilogram
    ("Kolači",          "Princes krofne",               2500, 1,   "kg",  True,  (5, 2500)),
    ("Kolači",          "Miničiz",                      3000, 1.5, "kg",  True,  (3, 3000)),
    ("Kolači",          "Cimet rolnice",                2800, 0.5, "kg",  True,  (2, 2800)),
    ("Kolači",          "Padobranci",                   2200, 1,   "kg",  True,  (1, 2200)),
    ("Kolači",          "Bezglutenski kolači",          2500, 0.5, "kg",  True,  (2, 2500)),
    ("Kolači",          "Žito",                         2200, 0.5, "kg",  True,  (1, 2200)),
    # Slani program
    ("Slano",           "Slani kroasani",               1500, 1.5, "kg",  True,  (3, 1500)),
    ("Slano",           "Projice",                      1500, 1,   "kg",  True,  (1, 1500)),
    ("Slano",           "Slane perece",                 1500, 1,   "kg",  True,  (1, 1500)),
    ("Slano",           "Slana peciva",                 1500, 1,   "kg",  True,  (1, 1500)),
    ("Slano",           "Slani rolat",                  2500, 1,   "kg",  True,  (4, 2500)),
    ("Slano",           "Slane kuglice",                2500, 1,   "kg",  True,  (1, 2500)),
    ("Slano",           "Slana torta",                  2500, 2,   "kg",  True,  (0, 2500)),  # cena iz prepiske
    # Sitni kolači = miks sitnih kolača (Igor, 8. dec 2026): jedan proizvod po ceni iz cenovnika.
    # Minimum ostaje 2 kg (odluka od 8. dec 2026). Zamenjuje tri reda pakovanja, vidi ISKLJUCI.
    ("Sitni kolači",    "Miks sitnih kolača",           2500, 2,   "kg",  True,  (None, 2500)),
    # Na komad. Monoporcije: u porudžbinama 7 i 10 komada po 500 RSD (vođeno kao „1 kg = 3.500“).
    ("Monoporcije",     "Raw monoporcija",               500, 6,   "kom", True,  (5, 500)),
    ("Na komad",        "Popsi (cake pops)",             150, 4,   "kom", True,  (9, 150)),
    # Sezonski: dodaje se ISKLJUČEN, uključuje se u aplikaciji pred Uskrs
    ("Na komad",        "Uskršnja kutija — jaje",        700, 1,   "kom", False, (9, 700)),
]

# Šta u katalogu već pokriva isti proizvod pod drugim imenom (da se ne doda dvaput).
ISTO_STO = {
    "dupla cokoladna torta": ["dupla cokoladna"],
    "coko moko": ["coko moko torta"],
    "coko visnja": ["coko visnja torta"],
    "popsi (cake pops)": ["popsi", "cake pops"],
    "slani kroasani": ["kroasani"],
    "raw monoporcija": ["raw monoporcije", "monoporcija", "monoporcije"],
    "slani rolat": ["slani rolat ajvar", "rolat ajvar"],
    "miks sitnih kolaca": ["miks kolaca", "sitni kolaci", "sitni kolaci (miks)", "miks sitnih kolaca (posni ili mrsni)"],
}

# Monoporcije idu na komad, pa se redovi na kutiju iz cenovnika isključuju (ne brišu se).
ISKLJUCI = [
    # monoporcije idu na komad
    "Box 6 komada (miks premium ukusa)", "Box 12 komada",
    # pakovanja istog miksa sitnih kolača; proizvod je „Miks sitnih kolača“
    "Classic Box (1kg — 30 kom.)", "Celebration Box (2kg — 60 kom.)", "Party Pack (3kg+)",
]

# Dostava: sva mesta od Novog Sada do Beograda, uključujući Ripanj. Mesto kog nema
# na spisku i dalje može — ide vlasnici kao zahtev uz nacrt.
MESTA_DOSTAVE = [
    "Novi Sad", "Petrovaradin", "Sremska Kamenica", "Veternik", "Futog", "Sremski Karlovci",
    "Čortanovci", "Beška", "Krčedin", "Novi Slankamen", "Maradik", "Inđija", "Ljukovo", "Novi Karlovci",
    "Golubinci", "Stara Pazova", "Nova Pazova", "Stari Banovci", "Novi Banovci", "Batajnica",
    "Zemun", "Novi Beograd", "Surčin", "Borča", "Beograd", "Ripanj",
]
MAX_GRADOVA = 100  # isto ograničenje kao u aplikaciji (validacija.ts)

OZNAKA_PRAVILA = "Šta ulazi u miks sitnih kolača"
DODATNA_PRAVILA = (
    f"{OZNAKA_PRAVILA}: lešnik štangle (domaće tanke kore, fil od čokolade i lešnika), čoko rozen sa pomorandžom, "
    "minjoni sa domaćim biskvitom, badem kocke, pistać gnezda, bele kuglice sa malinom i Bela tajna (urme, badem, susam). "
    "Kolači su bogati lešnikom, orasima i bademom. "
    "Kad kupac pita za neku od tih vrsta (ili pošalje njenu sliku ili objavu), reci da je to jedan od kolača iz miksa "
    "i navedi cenu miksa iz kataloga. Kupac može da kaže koje vrste više voli ili da traži samo jednu vrstu: "
    "poruči kao miks, to upiši u napomenu, a sastav potvrđuje Ružica. "
    "Miks može biti posni ili mrsni, po istoj ceni: pitaj kupca i upiši u napomenu.\n"
    "Količina: ako kupac ne zna koliko mu treba, pitaj za koliko osoba. Okvirno: oko 2,5 kg torte za 10 osoba, "
    "oko 2 kg sitnih kolača za 15 osoba. Tačnu količinu preporučuje Ružica.\n"
    "Dostava: vozimo u sva mesta od Novog Sada do Beograda, uključujući Ripanj. Cena dostave se računa prema "
    "udaljenosti (kilometri, gorivo i putarina), pa nije ista za svako mesto; iznos potvrđuje Ružica uz porudžbinu. "
    "Pred slave i praznike isporuka u Beograd i Novi Sad ide određenim danima, na dogovorenom mestu i u dogovoreno "
    "vreme; tačan termin i mesto javlja Ružica.\n"
    "Dekoracija torte (toper, natpis, figure, stalak) naplaćuje se posebno; cenu određuje Ružica, ti je ne procenjuješ.\n"
    "Sve se prodaje na kilogram (i slani program: slani rolati, slane torte, slane kuglice, peciva, kroasani, projice; "
    "i štrudle), osim monoporcija i popsa, koji idu na komad."
)
# Drugi pasus, dopisuje se odvojeno (prvi je na produkciji već upisan).
OZNAKA_MIKSA = "Sitni kolači i miks su isto"
PRAVILO_MIKSA = (
    f"{OZNAKA_MIKSA}: „sitni kolači“, „miks sitnih kolača“, „miks kolača“ i „mešani kolači“ su jedan proizvod, "
    "„Miks sitnih kolača“ iz kataloga, po ceni iz kataloga. Ne pitaj kupca koji sitni kolači: reci cenu, pa pitaj "
    "za količinu i da li želi posni ili mrsni. „Classic Box“, „Celebration Box“ i „Party Pack“ sa porudžbenice su "
    "nazivi pakovanja tog istog miksa (1 kg, 2 kg, 3 kg i više), ne posebni proizvodi."
)
# Treći pasus (Igor, 8. dec 2026): minjoni su i vrsta u miksu i zaseban proizvod.
# Bez ovoga prvi pasus („kad kupac pita za neku od tih vrsta… poruči kao miks“)
# vodi kupca koji hoće samo minjone na miks, iako u katalogu postoji kategorija „Minjoni“.
OZNAKA_MINJONA = "Minjoni mogu i zasebno"
PRAVILO_MINJONA = (
    f"{OZNAKA_MINJONA}: minjoni su jedna od vrsta u miksu sitnih kolača, ali se poručuju i kao zaseban proizvod "
    "(kategorija „Minjoni“ u katalogu). Kad kupac traži samo minjone, ponudi proizvode iz te kategorije i pitaj koje "
    "želi; ne vodi ih kao miks sitnih kolača."
)
# (oznaka po kojoj se prepoznaje da je pasus već upisan, tekst pasusa)
PASUSI = [(OZNAKA_PRAVILA, DODATNA_PRAVILA), (OZNAKA_MIKSA, PRAVILO_MIKSA), (OZNAKA_MINJONA, PRAVILO_MINJONA)]
MAX_DODATNA_PRAVILA = 5000  # isto ograničenje kao u aplikaciji (validacija.ts)


def kljuc(naziv: str) -> str:
    """Naziv za poređenje: mala slova, bez kvačica (đ → dj), jedan razmak."""
    t = naziv.lower().replace("đ", "dj")
    t = "".join(c for c in unicodedata.normalize("NFD", t) if unicodedata.category(c) != "Mn")
    return " ".join(t.split())


def proveri_dopunu() -> None:
    vidjeno = set()
    for kat, naziv, cena, minimum, jed, _aktivan, _prodaja in DOPUNA:
        assert kat and naziv, (kat, naziv)
        assert cena > 0 and minimum > 0, naziv
        assert jed in ("kg", "box", "kom"), naziv
        assert kljuc(naziv) not in vidjeno, f"duplikat: {naziv}"
        vidjeno.add(kljuc(naziv))


def nove_stavke(katalog: list) -> list:
    """Stavke iz DOPUNA kojih u zadatom katalogu još nema."""
    postojeci = {kljuc(str(k.get("naziv", ""))) for k in katalog if isinstance(k, dict)}
    nove = []
    for kat, naziv, cena, minimum, jed, aktivan, _prodaja in DOPUNA:
        imena = [kljuc(naziv), *ISTO_STO.get(kljuc(naziv), [])]
        if any(i in postojeci for i in imena):
            continue
        nove.append({"kategorija": kat, "naziv": naziv, "cena_po_kg": cena, "min_kolicina": minimum,
                     "jedinica": jed, "aktivan": aktivan})
    return nove


def iskljuci_kutije(katalog: list) -> tuple:
    """Katalog u kom su redovi iz ISKLJUCI ugašeni + nazivi onih koji su sada ugašeni."""
    za_gasenje = {kljuc(n) for n in ISKLJUCI}
    novi, ugaseni = [], []
    for k in katalog:
        if isinstance(k, dict) and kljuc(str(k.get("naziv", ""))) in za_gasenje and k.get("aktivan", True):
            novi.append({**k, "aktivan": False})
            ugaseni.append(str(k.get("naziv", "")))
        else:
            novi.append(k)
    return novi, ugaseni


def nova_mesta(postojeca: list) -> list:
    """Mesta iz MESTA_DOSTAVE kojih na spisku još nema."""
    ima = {kljuc(str(g)) for g in postojeca}
    return [m for m in MESTA_DOSTAVE if kljuc(m) not in ima]


def pasusi_koji_fale(postojeca: str) -> list:
    """Pasusi iz PASUSI čije oznake još nema u postojećim pravilima."""
    ima = (postojeca or "").lower()
    return [tekst for oznaka, tekst in PASUSI if oznaka.lower() not in ima]


def nova_pravila(postojeca: str) -> str:
    """Postojeća dodatna pravila + naši pasusi (svaki samo ako već nije upisan)."""
    postojeca = (postojeca or "").strip()
    spojeno = "\n\n".join([p for p in [postojeca, *pasusi_koji_fale(postojeca)] if p])
    if len(spojeno) > MAX_DODATNA_PRAVILA:
        sys.exit(f"Dodatna pravila bi imala {len(spojeno)} znakova (najviše {MAX_DODATNA_PRAVILA}). Skrati postojeća pa ponovi.")
    return spojeno


def ispisi(nove: list, novi_pasusi: list, ugaseni: list, mesta: list) -> None:
    prodaja = {naziv: p for _k, naziv, _c, _m, _j, _a, p in DOPUNA}
    print(f"Dodaje se {len(nove)} proizvoda:")
    for s in nove:
        puta, poslednja = prodaja[s["naziv"]]
        napomena = "" if poslednja == s["cena_po_kg"] else f"  (poslednji put {poslednja}, podignuto na današnju cenu)"
        iskljucen = "" if s["aktivan"] else "  [ISKLJUČEN — sezonski]"
        izvor = "cena iz cenovnika" if puta is None else f"prodato {puta}×" if puta else "cena iz prepiske"
        print(f"  {s['kategorija']:<16} {s['naziv']:<30} {s['cena_po_kg']:>5} RSD/{s['jedinica']:<3} "
              f"najmanje {s['min_kolicina']:<3}  {izvor}{napomena}{iskljucen}")
    print("\nIsključuje se (ne briše se): " + (", ".join(ugaseni) if ugaseni else "ništa."))
    print("\nMesta dostave, dodaje se " + (f"{len(mesta)}: " + ", ".join(mesta) if mesta else "0."))
    print("\nDodatna pravila: " + ("dopisuje se:\n  " + "\n\n  ".join(novi_pasusi) if novi_pasusi else "sve je već upisano, ne menja se."))


def main() -> None:
    proveri_dopunu()

    if "--pregled" in sys.argv:
        ispisi(nove_stavke([]), pasusi_koji_fale(""), ISKLJUCI, MESTA_DOSTAVE)
        print("\nNišta nije upisano (--pregled; poređenje sa stvarnim katalogom traži PB_URL i superuser podatke).", file=sys.stderr)
        return

    try:
        import requests
    except ImportError:
        sys.exit("Treba `requests`: pip install requests")

    pb_url = os.environ.get("PB_URL", "").rstrip("/")
    email = os.environ.get("PB_ADMIN_EMAIL", "")
    password = os.environ.get("PB_ADMIN_PASSWORD", "")
    ruzica_email = os.environ.get("RUZICA_EMAIL", "").strip().lower()
    primeni = "--primeni" in sys.argv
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
        res.raise_for_status()
        return res.json().get("items", [])

    # Ružicin nalog (isto kao u seed_asistent_ruzica.py)
    if ruzica_email:
        korisnici = lista("users", f'email="{ruzica_email}"', 1)
        if not korisnici:
            sys.exit(f"Nema korisnika sa email-om {ruzica_email}.")
        uid = korisnici[0]["id"]
    else:
        settings = lista("app_settings", 'naziv_biznisa~"Ružini"')
        if len(settings) != 1:
            sys.exit("Ružicin nalog nije jednoznačno pronađen po nazivu biznisa. Zadaj RUZICA_EMAIL.")
        uid = settings[0]["user"]

    redovi = lista("asistent_podesavanja", f'user="{uid}"', 1)
    if not redovi:
        sys.exit("Podešavanja asistenta ne postoje. Prvo pokreni seed_asistent_ruzica.py.")
    red = redovi[0]
    katalog = red.get("katalog") if isinstance(red.get("katalog"), list) else []
    gradovi = red.get("gradovi_dostave") if isinstance(red.get("gradovi_dostave"), list) else []
    nove = nove_stavke(katalog)
    katalog_posle, ugaseni = iskljuci_kutije(katalog)
    mesta = nova_mesta(gradovi)
    pravila = nova_pravila(red.get("dodatna_pravila") or "")
    novi_pasusi = pasusi_koji_fale(red.get("dodatna_pravila") or "")
    if len(gradovi) + len(mesta) > MAX_GRADOVA:
        sys.exit(f"Spisak mesta bi imao {len(gradovi) + len(mesta)} stavki (najviše {MAX_GRADOVA}).")

    print(f"U katalogu je sada {len(katalog)} proizvoda, na spisku dostave {len(gradovi)} mesta.")
    ispisi(nove, novi_pasusi, ugaseni, mesta)
    if not nove and not novi_pasusi and not ugaseni and not mesta:
        print("\nNema šta da se doda.")
        return
    if not primeni:
        print("\nOvo je pregled. Za upis dodaj --primeni.")
        return

    # Upisuju se samo ova tri polja; sve ostalo na redu ostaje kako jeste.
    up = requests.patch(
        f"{pb_url}/api/collections/asistent_podesavanja/records/{red['id']}",
        headers=H,
        json={"katalog": [*katalog_posle, *nove], "gradovi_dostave": [*gradovi, *mesta], "dodatna_pravila": pravila},
        timeout=30,
    )
    if not up.ok:
        sys.exit(f"Upis nije uspeo ({up.status_code}): {up.text}")
    print(f"\nGotovo. Katalog sada ima {len(katalog) + len(nove)} proizvoda, spisak dostave {len(gradovi) + len(mesta)} mesta.")


if __name__ == "__main__":
    main()
