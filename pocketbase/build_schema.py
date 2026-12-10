"""
Generiše pocketbase/pb_schema.json — šemu RDK Reminder-a za PocketBase (v0.23+).

Prevod supabase/schema.sql + migracija 2–8 u PocketBase kolekcije, uz
multi-tenant izolaciju: svaka kolekcija ima obavezno polje `user` (relacija
na `users`), a API pravila dozvoljavaju korisniku pristup samo svojim redovima.

Pokretanje:  python3 pocketbase/build_schema.py

PAŽNJA pri uvozu u bazu koja već ima podatke: „Import collections“ poredi polja
po ID-ju, ne po imenu. Zato su ID-jevi polja ZAKLJUČANI u tabeli `ID_POLJA`
(isti kao na produkciji) i ne zavise od redosleda u ovom fajlu. Pre svakog uvoza:
Merge uključen + pročitaj „Detected changes“ — očekuju se samo izmene koje si
napravio. Kad se menjaju samo pravila, koristi `postavi_pravila.py` (bez uvoza).
"""
import json
import zlib
from pathlib import Path

USERS = "_pb_users_auth_"  # podrazumevani id kolekcije "users"

C_CUSTOMERS = "rdkcustomers001"
C_ORDERS = "rdkorders000001"
C_ITEMS = "rdkorderitems01"
C_PUSH = "rdkpushsubs0001"
C_SETTINGS = "rdksettings0001"
# AI asistent (docs/asistent-spec.md §2)
C_ASIST_PODES = "rdkasistpodes01"
C_IG_VEZE = "rdkigveze000001"
C_RAZGOVORI = "rdkrazgovori001"
C_PORUKE = "rdkporuke000001"
C_NACRTI = "rdknacrti000001"
for cid in (C_CUSTOMERS, C_ORDERS, C_ITEMS, C_PUSH, C_SETTINGS,
            C_ASIST_PODES, C_IG_VEZE, C_RAZGOVORI, C_PORUKE, C_NACRTI):
    assert len(cid) == 15, cid

# ── pravila pristupa ────────────────────────────────────────────────
# Blokiran nalog (admin konzola) gubi pristup i direktno preko PocketBase API-ja,
# ne samo kroz app. Polje `blokiran` dodaje setup_saas_polja.py — pokreni ga PRE
# uvoza ove šeme. Superuser (cron, admin) zaobilazi pravila.
ACTIVE = '@request.auth.id != "" && @request.auth.blokiran = false'
OWNER = ACTIVE + ' && user = @request.auth.id'
CREATE = ACTIVE + ' && @request.body.user = @request.auth.id'
UPDATE = OWNER + ' && (@request.body.user:isset = false || @request.body.user = @request.auth.id)'

DATE_PATTERN = r"^\d{4}-\d{2}-\d{2}$"  # datumi kao "YYYY-MM-DD" (kao u Supabase-u, bez UTC pomeranja)

# ── ID-jevi polja ───────────────────────────────────────────────────
# PocketBase prepoznaje polje po ID-ju. Ako se ID u pb_schema.json razlikuje od
# onog u bazi, uvoz to polje tretira kao drugo polje (preimenuje pogrešnu kolonu
# ili obriše staru i napravi praznu). Zato su ID-jevi ovde zapisani onakvi kakvi
# su na produkciji (stanje 7. dec 2026) i NE SMEJU se menjati.
#   • Novo polje: samo ga dodaj u kolekciju. Dobija stabilan ID izveden iz
#     „kolekcija.polje“ (ne zavisi od mesta u fajlu) — ne treba ga upisivati ovde.
#   • Preimenovanje polja: upiši novo ime sa STARIM ID-jem u ovu tabelu, inače
#     uvoz briše kolonu i pravi novu, praznu.
ID_POLJA = {
    "customers": {
        "user": "relation0000001", "redni_broj": "number0000002", "ime": "text0000003",
        "telefon": "text0000004", "napomena": "text0000005", "grad": "text0000006",
        "adresa": "text0000007", "created": "autodate0000008", "updated": "autodate0000009",
    },
    "orders": {
        "user": "relation0000010", "redni_broj": "number0000011", "customer": "relation0000012",
        "kupac_ime": "text0000013", "kupac_telefon": "text0000014",
        "datum_porudzbine": "text0000015", "datum_isporuke": "text0000016",
        "vreme_isporuke": "text0000017", "proizvod": "text0000018", "opis": "text0000019",
        "napomena": "text0000020", "slika": "file0000021", "tezina_kg": "number0000022",
        "cena_po_kg": "number0000023", "total": "number0000024", "adresa": "text0000025",
        "grad": "text0000026", "status": "select0000027", "reminded_2d": "bool0000028",
        "reminded_1d": "bool0000029", "reminded_0d": "bool0000030", "reminded_2h": "bool0000031",
        "transport_km": "number0000032", "transport_litara": "number0000033",
        "transport_gorivo": "number0000034", "transport_amortizacija": "number0000035",
        "transport_putarina": "number0000036", "transport_predlog": "number0000037",
        "transport_cena": "number0000038", "dekoracija_cena": "number0000039",
        "licno_preuzimanje": "bool0000040", "stari_put": "bool0000041",
        "created": "autodate0000041", "updated": "autodate0000042",
    },
    "order_items": {
        "user": "relation0000043", "order": "relation0000044", "redosled": "number0000045",
        "naziv": "text0000046", "tezina_kg": "number0000047", "cena_po_kg": "number0000048",
        "total": "number0000049", "created": "autodate0000050", "updated": "autodate0000051",
    },
    "push_subscriptions": {
        "user": "relation0000052", "endpoint": "text0000053", "p256dh": "text0000054",
        "auth": "text0000055", "created": "autodate0000056", "updated": "autodate0000057",
    },
    "app_settings": {
        "user": "relation0000058", "naziv_biznisa": "text0000059", "brend_boja": "text0000061",
        "brend_logo": "file0000062", "polaziste_adresa": "text0000060",
        "polaziste_lat": "number0000061", "polaziste_lon": "number0000062",
        "tip_goriva": "select0000066", "gorivo_cena_rsd": "number0000067",
        "potrosnja_l_100km": "number0000064", "amortizacija_rsd_km": "number0000065",
        "besplatna_dostava_od": "number0000066", "created": "autodate0000067",
        "updated": "autodate0000068",
    },
    "asistent_podesavanja": {
        "user": "relation0000073", "ukljucen": "bool0000074", "rezim_rada": "select0000075",
        "radno_od": "text0000076", "radno_do": "text0000077", "katalog": "json0000078",
        "min_dana_unapred": "number0000079", "kapacitet_dnevno": "number0000080",
        "gradovi_dostave": "json0000081", "licno_preuzimanje_adresa": "text0000082",
        "dodatna_pravila": "text0000083", "poruka_potvrde": "text0000084",
        "poruka_odbijanja": "text0000085", "mesecni_budzet_usd": "number0000086",
        "potroseno_usd": "number0000087", "potroseno_mesec": "text0000088",
        "created": "autodate0000089", "updated": "autodate0000090",
    },
    "ig_veze": {
        "user": "relation0000091", "ig_user_id": "text0000092", "ig_username": "text0000093",
        "access_token": "text0000094", "token_istice": "date0000095",
        "webhook_aktivan": "bool0000096", "created": "autodate0000097",
        "updated": "autodate0000098",
    },
    "razgovori": {
        "user": "relation0000099", "kanal": "select0000100", "spoljni_id": "text0000101",
        "kupac_ime": "text0000102", "kupac_username": "text0000103", "rezim": "select0000104",
        "rezim_do": "date0000105", "prikupljeno": "json0000106", "poslednja_kupac": "date0000107",
        "prozor_do": "date0000108", "izvor": "text0000109", "follow_up_poslat": "bool0000110",
        "obrada_od": "date0000111", "created": "autodate0000112", "updated": "autodate0000113",
    },
    "poruke": {
        "user": "relation0000114", "razgovor": "relation0000115", "smer": "select0000116",
        "tekst": "text0000117", "prilozi": "json0000118", "mid": "text0000119",
        "tokeni_ulaz": "number0000120", "tokeni_izlaz": "number0000121",
        "tokeni_kes": "number0000122", "trosak_usd": "number0000123", "greska": "text0000124",
        "created": "autodate0000125", "updated": "autodate0000126",
    },
    "nacrti_porudzbina": {
        "user": "relation0000127", "razgovor": "relation0000128", "status": "select0000129",
        "podaci": "json0000130", "okvirna_cena": "number0000131", "order": "relation0000132",
        "razlog_odbijanja": "text0000133", "created": "autodate0000134",
        "updated": "autodate0000135",
    },
}


def _id_polja(kolekcija, polje, tip):
    zakljucan = ID_POLJA.get(kolekcija, {}).get(polje)
    if zakljucan:
        assert zakljucan.startswith(tip), (kolekcija, polje, "tip polja ne odgovara zaključanom ID-ju")
        return zakljucan
    # isti oblik kao ID-jevi koje pravi PocketBase (npr. text3208210256)
    return f"{tip}{zlib.crc32(f'{kolekcija}.{polje}'.encode())}"


def base(name, typ, required=False, **extra):
    f = {
        "id": None,  # dodeljuje collection() — zavisi od imena kolekcije
        "name": name,
        "type": typ,
        "system": False,
        "hidden": False,
        "presentable": False,
        "required": required,
    }
    f.update(extra)
    return f


def id_field():
    return {
        "id": "text3208210256",
        "name": "id",
        "type": "text",
        "system": True,
        "hidden": False,
        "presentable": False,
        "required": True,
        "primaryKey": True,
        "min": 15,
        "max": 15,
        "pattern": "^[a-z0-9]+$",
        "autogeneratePattern": "[a-z0-9]{15}",
    }


def text(name, required=False, max_len=0, pattern=""):
    return base(name, "text", required, min=0, max=max_len, pattern=pattern,
                autogeneratePattern="", primaryKey=False)


def number(name, required=False, only_int=False, min_val=None):
    return base(name, "number", required, min=min_val, max=None, onlyInt=only_int)


def boolean(name):
    return base(name, "bool")


def relation(name, collection_id, required=False, cascade=False):
    return base(name, "relation", required, collectionId=collection_id,
                cascadeDelete=cascade, minSelect=0, maxSelect=1)


def select(name, values, required=False):
    return base(name, "select", required, values=values, maxSelect=1)


def file_field(name):
    return base(name, "file", False, maxSelect=1, maxSize=5 * 1024 * 1024,
                mimeTypes=["image/webp", "image/jpeg", "image/png"],
                thumbs=[], protected=False)


def autodates():
    return [
        base("created", "autodate", onCreate=True, onUpdate=False),
        base("updated", "autodate", onCreate=True, onUpdate=True),
    ]


def owner():
    # vlasnik reda; brisanjem korisnika brišu se i svi njegovi podaci
    return relation("user", USERS, required=True, cascade=True)


def collection(cid, name, fields, indexes, create=CREATE,
               list_rule=OWNER, view=OWNER, update=UPDATE, delete=OWNER):
    # Pravilo None = samo superuser (nema pristupa preko korisničkog tokena).
    fields = [*fields, *autodates()]
    for f in fields:
        f["id"] = _id_polja(name, f["name"], f["type"])
    return {
        "id": cid,
        "name": name,
        "type": "base",
        "system": False,
        "listRule": list_rule,
        "viewRule": view,
        "createRule": create,
        "updateRule": update,
        "deleteRule": delete,
        "fields": [id_field(), *fields],
        "indexes": indexes,
    }


customers = collection(C_CUSTOMERS, "customers", [
    owner(),
    number("redni_broj", required=True, only_int=True, min_val=1),  # po korisniku: 1, 2, 3…
    text("ime", required=True),
    text("telefon"),
    text("napomena"),
    text("grad"),
    text("adresa"),
], [
    "CREATE INDEX `idx_customers_user` ON `customers` (`user`)",
    "CREATE UNIQUE INDEX `idx_customers_user_rb` ON `customers` (`user`, `redni_broj`)",
])

orders = collection(C_ORDERS, "orders", [
    owner(),
    number("redni_broj", required=True, only_int=True, min_val=1),
    relation("customer", C_CUSTOMERS),  # brisanje kupca samo prazni vezu (snapshot ostaje)
    # snapshot podataka o kupcu
    text("kupac_ime", required=True),
    text("kupac_telefon"),
    text("datum_porudzbine", pattern=DATE_PATTERN),
    text("datum_isporuke", required=True, pattern=DATE_PATTERN),
    text("vreme_isporuke"),
    text("proizvod", required=True),
    text("opis"),
    text("napomena"),
    file_field("slika"),  # u Supabase-u je bio data URL; ovde pravi fajl (WebP)
    number("tezina_kg"),
    number("cena_po_kg"),
    number("total"),
    text("adresa"),
    text("grad"),
    select("status", ["primljena", "u_radu", "zavrseno", "isporuceno"], required=True),
    boolean("reminded_2d"),
    boolean("reminded_1d"),
    boolean("reminded_0d"),
    boolean("reminded_2h"),
    number("transport_km"),
    number("transport_litara"),
    number("transport_gorivo"),
    number("transport_amortizacija"),
    number("transport_putarina"),
    number("transport_predlog"),
    number("transport_cena"),
    number("dekoracija_cena"),
    boolean("licno_preuzimanje"),
    boolean("stari_put"),  # true = stari put (bez putarine); false/prazno = autoput (sa putarinom)
], [
    "CREATE UNIQUE INDEX `idx_orders_user_rb` ON `orders` (`user`, `redni_broj`)",
    "CREATE INDEX `idx_orders_user_isporuka` ON `orders` (`user`, `datum_isporuke`)",
    "CREATE INDEX `idx_orders_user_status` ON `orders` (`user`, `status`)",
    "CREATE INDEX `idx_orders_customer` ON `orders` (`customer`)",
    "CREATE INDEX `idx_orders_grad` ON `orders` (`grad`)",
])

order_items = collection(C_ITEMS, "order_items", [
    owner(),
    relation("order", C_ORDERS, required=True, cascade=True),
    number("redosled", only_int=True, min_val=0),
    text("naziv", required=True),
    number("tezina_kg"),
    number("cena_po_kg"),
    number("total"),
], [
    "CREATE INDEX `idx_order_items_order` ON `order_items` (`order`)",
    "CREATE INDEX `idx_order_items_user` ON `order_items` (`user`)",
])

push_subscriptions = collection(C_PUSH, "push_subscriptions", [
    owner(),
    text("endpoint", required=True, max_len=2000),
    text("p256dh", required=True),
    text("auth", required=True),
], [
    "CREATE UNIQUE INDEX `idx_push_endpoint` ON `push_subscriptions` (`endpoint`)",
    "CREATE INDEX `idx_push_user` ON `push_subscriptions` (`user`)",
])

# Podešavanja: jedan red po korisniku (umesto app_settings id=1).
# Polja koja su u kodu bila zakucana za Ružicu (polazište, prag besplatne
# dostave) ovde postaju podešavanja svake poslastičarke.
app_settings = collection(C_SETTINGS, "app_settings", [
    owner(),
    text("naziv_biznisa"),
    # ── Brend korisnice (nivo 2) ─────────────────────────────────────
    # NEZAVISNO od Trust identiteta aplikacije (nivo 1) i od transport
    # podešavanja. Svaka poslastičarka stavlja svoj logo i bira svoju boju;
    # pojavljuju se u NJENOM radnom prostoru (top bar, akcenti, porudžbine).
    text("brend_boja"),   # hex, npr. "#7a3785"; prazno = podrazumevana
    file_field("brend_logo"),  # logo korisnice (PNG/WebP/JPEG)
    # ── Transport (nivo: generalna podešavanja) ──────────────────────
    text("polaziste_adresa"),  # npr. "Inđija, Jug Bogdana 17"
    number("polaziste_lat"),
    number("polaziste_lon"),
    select("tip_goriva", ["dizel", "benzin"]),  # informativno; obračun je isti
    number("gorivo_cena_rsd", min_val=0),  # RSD/l (ranije dizel_cena_rsd)
    number("potrosnja_l_100km", min_val=0),
    number("amortizacija_rsd_km", min_val=0),
    number("besplatna_dostava_od", min_val=0),  # RSD; 0 = nema besplatne dostave
], [
    "CREATE UNIQUE INDEX `idx_app_settings_user` ON `app_settings` (`user`)",
])

# ── AI asistent (docs/asistent-spec.md §2) ─────────────────────────
# Kolekcije asistenta su uvezene na produkciju 7. dec 2026 (samo ovih pet,
# sa Merge); njihovi ID-jevi polja su takođe zaključani u `ID_POLJA`.

VREME_PATTERN = r"^([01]\d|2[0-3]):[0-5]\d$"  # "HH:MM"
MESEC_PATTERN = r"^\d{4}-\d{2}$"  # "YYYY-MM"


def json_field(name, max_size=0):
    # max_size u bajtovima; 0 = PocketBase podrazumevano
    return base(name, "json", maxSize=max_size)


def date_field(name):
    # pravi datum+vreme (UTC) — za trenutke, ne za kalendarske dane
    return base(name, "date", min="", max="")


def hidden_text(name, max_len=0):
    # ne vraća se kroz API osim superuseru (tokeni)
    f = text(name, max_len=max_len)
    f["hidden"] = True
    return f


# Podešavanja asistenta: jedan red po korisnici. Čita i menja vlasnica,
# OSIM brojača troška (potroseno_*) — njih upisuje samo server (superuser),
# inače bi korisnica direktno preko PB API-ja mogla da poništi svoj budžet.
# Red PRAVI samo superuser (seed skripta): „ima red“ je dozvola da asistent
# za tu korisnicu zove model (test chat troši API kredit), pa ne sme da ga
# napravi sama korisnica.
BEZ_BROJACA = (' && @request.body.potroseno_usd:isset = false'
               ' && @request.body.potroseno_mesec:isset = false')

asistent_podesavanja = collection(C_ASIST_PODES, "asistent_podesavanja", [
    owner(),
    boolean("ukljucen"),  # glavni prekidač
    select("rezim_rada", ["uvek", "van_radnog_vremena"]),
    text("radno_od", pattern=VREME_PATTERN),  # Europe/Belgrade
    text("radno_do", pattern=VREME_PATTERN),
    # [{kategorija, naziv, cena_po_kg, min_kolicina, jedinica: "kg"|"box"|"kom", aktivan}]
    json_field("katalog", max_size=200_000),
    number("min_dana_unapred", only_int=True, min_val=0),  # 2 = pravilo 48h
    number("kapacitet_dnevno", only_int=True, min_val=0),  # 0 = ne proveravaj
    json_field("gradovi_dostave", max_size=20_000),  # ["Beograd", "Novi Sad"]
    # određeni dani dostave: [{datum, vazi_od, vazi_do, mesta: ["Novi Sad", …]}] (datumi YYYY-MM-DD)
    json_field("termini_isporuke", max_size=20_000),
    text("licno_preuzimanje_adresa"),
    text("dodatna_pravila", max_len=5000),
    text("poruka_potvrde", max_len=2000),    # šabloni: {ime}, {datum}, {proizvod}
    text("poruka_odbijanja", max_len=2000),
    number("mesecni_budzet_usd", min_val=0),
    number("potroseno_usd", min_val=0),      # brojač — piše samo server
    text("potroseno_mesec", pattern=MESEC_PATTERN),
], [
    "CREATE UNIQUE INDEX `idx_asist_podes_user` ON `asistent_podesavanja` (`user`)",
], create=None, update=UPDATE + BEZ_BROJACA)

# Veza sa Instagram nalogom: SAMO superuser (token nikad ne ide u browser).
# UI čita status preko servera: pbUserVerified() → pbAdmin() sa user = {:uid}.
ig_veze = collection(C_IG_VEZE, "ig_veze", [
    owner(),
    text("ig_user_id", required=True),
    text("ig_username"),
    hidden_text("access_token", max_len=2000),
    date_field("token_istice"),
    boolean("webhook_aktivan"),
], [
    "CREATE UNIQUE INDEX `idx_ig_veze_ig_user` ON `ig_veze` (`ig_user_id`)",
    "CREATE INDEX `idx_ig_veze_user` ON `ig_veze` (`user`)",
], create=None, list_rule=None, view=None, update=None, delete=None)

# Razgovori: vlasnica samo čita; upis radi server (superuser, uvek sa user filterom).
razgovori = collection(C_RAZGOVORI, "razgovori", [
    owner(),
    select("kanal", ["instagram", "web_test"], required=True),
    text("spoljni_id", required=True),  # IGSID kupca / id test sesije
    text("kupac_ime"),
    text("kupac_username"),
    select("rezim", ["bot", "ruzica", "pauza"], required=True),
    date_field("rezim_do"),  # prazno = trajno
    json_field("prikupljeno", max_size=200_000),  # PrikupljenaPolja
    date_field("poslednja_kupac"),
    date_field("prozor_do"),
    text("izvor"),  # npr. "ad" kad webhook nosi referral
    boolean("follow_up_poslat"),
    date_field("obrada_od"),  # brava: obrada u toku od
], [
    "CREATE UNIQUE INDEX `idx_razgovori_user_kanal_spoljni` ON `razgovori` (`user`, `kanal`, `spoljni_id`)",
    "CREATE INDEX `idx_razgovori_user_poslednja` ON `razgovori` (`user`, `poslednja_kupac`)",
], create=None, update=None, delete=None)

# Poruke: vlasnica samo čita.
poruke = collection(C_PORUKE, "poruke", [
    owner(),
    relation("razgovor", C_RAZGOVORI, required=True, cascade=True),
    select("smer", ["kupac", "bot", "ruzica", "sistem"], required=True),
    text("tekst", max_len=10000),
    json_field("prilozi", max_size=50_000),  # URL-ovi slika
    text("mid"),  # Instagram message id; prazno za test chat / sistemske
    number("tokeni_ulaz", only_int=True, min_val=0),
    number("tokeni_izlaz", only_int=True, min_val=0),
    number("tokeni_kes", only_int=True, min_val=0),
    number("trosak_usd", min_val=0),
    text("greska", max_len=2000),
], [
    # jedinstven samo kad postoji (PocketBase prazno čuva kao "")
    "CREATE UNIQUE INDEX `idx_poruke_mid` ON `poruke` (`mid`) WHERE `mid` != ''",
    "CREATE INDEX `idx_poruke_razgovor_created` ON `poruke` (`razgovor`, `created`)",
    "CREATE INDEX `idx_poruke_user` ON `poruke` (`user`)",
], create=None, update=None, delete=None)

# Nacrti porudžbina: pravi ih server; vlasnica čita, menja i potvrđuje.
# Nacrt NIJE porudžbina dok se ne potvrdi (ne ulazi u statistiku/kalendar).
nacrti_porudzbina = collection(C_NACRTI, "nacrti_porudzbina", [
    owner(),
    relation("razgovor", C_RAZGOVORI, required=True, cascade=True),
    select("status", ["na_cekanju", "potvrdjen", "odbijen", "istekao"], required=True),
    json_field("podaci", max_size=200_000),  # validiran nacrt (oblik OrderInput + prilozi)
    number("okvirna_cena", min_val=0),
    relation("order", C_ORDERS),  # popunjeno posle potvrde
    text("razlog_odbijanja", max_len=2000),
    boolean("podsetnik_poslat"),  # F4: vlasnica je dobila podsetnik da nacrt čeka > 24 h (cron)
], [
    "CREATE INDEX `idx_nacrti_user_status` ON `nacrti_porudzbina` (`user`, `status`)",
    "CREATE INDEX `idx_nacrti_razgovor` ON `nacrti_porudzbina` (`razgovor`)",
], create=None, delete=None)

schema = [customers, orders, order_items, push_subscriptions, app_settings,
          asistent_podesavanja, ig_veze, razgovori, poruke, nacrti_porudzbina]

out = Path(__file__).with_name("pb_schema.json")
out.write_text(json.dumps(schema, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

# osnovne provere
for c in schema:
    names = [f["name"] for f in c["fields"]]
    ids = [f["id"] for f in c["fields"]]
    assert len(names) == len(set(names)), (c["name"], "duplikat imena polja")
    assert len(ids) == len(set(ids)), (c["name"], "duplikat id-a polja")
    assert all(ids), (c["name"], "polje bez id-a")
    # zaključano polje koje više ne postoji = verovatno preimenovano bez prenosa ID-ja
    nestala = set(ID_POLJA.get(c["name"], {})) - set(names)
    assert not nestala, (c["name"], "zaključana polja kojih nema u kolekciji", sorted(nestala))
print(f"OK → {out}  ({len(schema)} kolekcija, "
      f"{sum(len(c['fields']) for c in schema)} polja)")
