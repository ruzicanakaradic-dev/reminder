// Unit testovi pravila ekrana nacrta (`npm test`). Najvažnije: šta od nacrta
// sme da uđe u porudžbinu kad ga vlasnica potvrdi.
import test from "node:test";
import assert from "node:assert/strict";
import { KorisnickaGreska } from "@/lib/greske";
import type { OrderInput } from "@/lib/types";
import type { NacrtPodaci, PrikupljenaPolja } from "@/lib/asistent/tipovi";
import type { PravilaPorudzbine } from "@/lib/asistent/validacija";
import { DEFAULT_ASISTENT_PODESAVANJA } from "@/lib/asistent/tipovi";
import { orderInputIzForme } from "@/lib/porudzbina-forma";
import {
  OZNAKA_ASISTENTA,
  imaPrikupljenog,
  jeTestNacrt,
  nacrtIzRazgovora,
  nacrtKaoPorudzbina,
  popuniSablon,
  preKoliko,
  porukaOdbijanja,
  predlogDatuma,
  sazetakNacrta,
  sazetakPrikupljenog,
  tekstRazloga,
  unosZaPotvrdu,
} from "@/lib/asistent/nacrt-pravila";

const NACRT: NacrtPodaci = {
  kupac_ime: "Ana Anić",
  kupac_telefon: "0641234567",
  datum_porudzbine: "2026-12-07",
  datum_isporuke: "2026-12-09",
  vreme_isporuke: "17:00",
  proizvod: "Reforma, Premium monoporcije × 2",
  napomena: "Natpis: Srećan rođendan",
  total: 9400,
  grad: "Ruma",
  adresa: "Glavna 1",
  licno_preuzimanje: false,
  status: "primljena",
  items: [
    { naziv: "Reforma", tezina_kg: 2, cena_po_kg: 2500, total: 5000 },
    { naziv: "Premium monoporcije × 2", tezina_kg: null, cena_po_kg: null, total: 4400 },
  ],
  prilozi: ["https://primer.test/slika.jpg"],
  za_odluku: ["Datum 9.12.2026. je pre redovnog roka (5 dana)."],
};

const forma = (izmene: Partial<OrderInput> = {}): OrderInput => ({
  kupac_ime: "Ana Anić",
  kupac_telefon: "0641234567",
  datum_porudzbine: "2026-12-07",
  datum_isporuke: "2026-12-09",
  proizvod: "Reforma",
  status: "primljena",
  items: [{ naziv: "Reforma", tezina_kg: 2, cena_po_kg: 2500, total: 5000 }],
  ...izmene,
});

test("test nacrt se prepoznaje po oznaci ili po kanalu", () => {
  assert.equal(jeTestNacrt({ test: true }, "instagram"), true);
  assert.equal(jeTestNacrt({}, "web_test"), true);
  assert.equal(jeTestNacrt(null, "web_test"), true);
  assert.equal(jeTestNacrt({}, "instagram"), false);
  assert.equal(jeTestNacrt({ test: false }, null), false);
});

test("nacrt kao porudžbina za formu: bez id-ja, stavke sa cenom, komadna zadržava total", () => {
  const o = nacrtKaoPorudzbina(NACRT);
  assert.equal(o.id, "");
  assert.equal(o.kupac_ime, "Ana Anić");
  assert.equal(o.grad, "Ruma");
  assert.equal(o.status, "primljena");
  assert.equal(o.slika, null);
  assert.equal(o.transport_km, null);
  assert.deepEqual(
    o.items?.map((i) => [i.naziv, i.tezina_kg, i.cena_po_kg, i.total]),
    [
      ["Reforma", 2, 2500, 5000],
      ["Premium monoporcije × 2", null, null, 4400],
    ]
  );
  // dodatna polja nacrta ne prelaze na porudžbinu
  assert.equal("za_odluku" in o, false);
  assert.equal("prilozi" in o, false);
  assert.equal("test" in o, false);
});

test("potvrda: u saveOrder idu samo polja porudžbine, uz oznaku asistenta", () => {
  // čak i da forma (ili izmenjen zahtev) nosi dodatna polja nacrta i tuđi id
  const prljavo = { ...forma(), id: "tudja-porudzbina", za_odluku: ["x"], prilozi: ["y"], test: true } as OrderInput;
  const u = unosZaPotvrdu(prljavo);
  assert.equal(u.id, undefined);
  assert.equal("za_odluku" in u, false);
  assert.equal("prilozi" in u, false);
  assert.equal("test" in u, false);
  assert.equal(u.napomena, OZNAKA_ASISTENTA);
  assert.equal(u.status, "primljena");
  assert.equal(u.proizvod, "Reforma");
});

test("potvrda: oznaka se dodaje na napomenu, ali ne dva puta", () => {
  assert.equal(unosZaPotvrdu(forma({ napomena: "Natpis: Srećno" })).napomena, `Natpis: Srećno\n${OZNAKA_ASISTENTA}`);
  assert.equal(unosZaPotvrdu(forma({ napomena: `Bez glutena\n${OZNAKA_ASISTENTA}` })).napomena, `Bez glutena\n${OZNAKA_ASISTENTA}`);
});

test("potvrda: status sa forme važi samo ako je ispravan", () => {
  assert.equal(unosZaPotvrdu(forma({ status: "u_radu" })).status, "u_radu");
  assert.equal(unosZaPotvrdu(forma({ status: "izmisljen" as OrderInput["status"] })).status, "primljena");
});

test("potvrda: bez imena, proizvoda ili datuma nema porudžbine", () => {
  assert.throws(() => unosZaPotvrdu(forma({ kupac_ime: "  " })), KorisnickaGreska);
  assert.throws(() => unosZaPotvrdu(forma({ items: [] })), KorisnickaGreska);
  assert.throws(() => unosZaPotvrdu(forma({ items: [{ naziv: " " }] })), KorisnickaGreska);
  assert.throws(() => unosZaPotvrdu(forma({ datum_isporuke: "" })), KorisnickaGreska);
  assert.throws(() => unosZaPotvrdu(forma({ datum_isporuke: "sutra" })), KorisnickaGreska);
});

test("forma porudžbine → OrderInput (isto čitanje za porudžbinu i za potvrdu nacrta)", () => {
  const fd = new FormData();
  fd.set("kupac_ime", " Ana Anić ");
  fd.set("kupac_telefon", "");
  fd.set("datum_porudzbine", "2026-12-07");
  fd.set("datum_isporuke", "2026-12-12");
  fd.set("licno_preuzimanje", "1");
  fd.set("dekoracija_cena", "1.500,5".replace(".", ""));
  fd.set("transport_cena", "");
  fd.set("za_odluku", "ne sme da prođe");
  fd.set(
    "items",
    JSON.stringify([
      { naziv: "Reforma", tezina_kg: 2, cena_po_kg: 2500, total: 5000 },
      { naziv: "Premium monoporcije × 2", tezina_kg: null, cena_po_kg: null, total: 4400 },
      { naziv: "", tezina_kg: 1, cena_po_kg: 1, total: 1 },
    ])
  );
  const u = orderInputIzForme(fd);
  assert.equal(u.kupac_ime, "Ana Anić");
  assert.equal(u.kupac_telefon, null);
  assert.equal(u.licno_preuzimanje, true);
  assert.equal(u.dekoracija_cena, 1500.5);
  assert.equal(u.transport_cena, null);
  assert.equal(u.status, "primljena");
  assert.equal(u.proizvod, "Reforma, Premium monoporcije × 2");
  assert.equal(u.items?.length, 2);
  assert.equal(u.items?.[1].total, 4400);
  assert.equal("za_odluku" in u, false);

  const prazna = new FormData();
  prazna.set("kupac_ime", "Ana");
  prazna.set("datum_isporuke", "2026-12-12");
  assert.throws(() => orderInputIzForme(prazna), KorisnickaGreska);
});

test("šablon poruke: popunjava podatke i ne ostavlja rupe", () => {
  const s = DEFAULT_ASISTENT_PODESAVANJA.poruka_potvrde;
  // Podrazumevani šablon ne oslovljava po imenu: server ime ne menja po padežima,
  // pa bi „Poštovani Pera Perić“ bilo pogrešno (vokativ je „Pero“).
  assert.equal(s.includes("{ime}"), false);
  assert.equal(DEFAULT_ASISTENT_PODESAVANJA.poruka_odbijanja.includes("{ime}"), false);
  assert.equal(
    popuniSablon(s, { ime: "Pera Perić", datum: "2026-12-12", proizvod: "Reforma" }),
    "Poštovani, Vaša porudžbina (Reforma) za 12.12.2026. je potvrđena. Hvala na poverenju 💜"
  );
  // {ime} i dalje radi za onoga ko ga upiše u svoj šablon (ime ostaje kako je uneto).
  assert.equal(
    popuniSablon("Porudžbina na ime {ime} ({proizvod}) za {datum} je potvrđena.", { ime: "Pera Perić", datum: "2026-12-12", proizvod: "Reforma" }),
    "Porudžbina na ime Pera Perić (Reforma) za 12.12.2026. je potvrđena."
  );
  const bezImena = popuniSablon("Poštovani {ime}, Vaša porudžbina ({proizvod}) za {datum} je potvrđena.", { ime: "", datum: "2026-12-12", proizvod: "" });
  assert.equal(bezImena.startsWith("Poštovani, Vaša porudžbina za 12.12.2026."), true);
  assert.equal(bezImena.includes("()"), false);
  assert.equal(popuniSablon("{ime}, hvala!", { ime: "Ana" }), "Ana, hvala!");
  assert.equal(popuniSablon("Zdravo\n{ime}", { ime: "Ana" }), "Zdravo\nAna");
});

test("razlog odbijanja: poznat razlog, a kod „drugo“ je tekst obavezan", () => {
  assert.equal(tekstRazloga("datum", ""), "Datum je popunjen");
  assert.equal(tekstRazloga("ne_radimo", " nema fondana "), "Ne radimo to: nema fondana");
  assert.equal(tekstRazloga("drugo", "kupac se predomislio"), "kupac se predomislio");
  assert.throws(() => tekstRazloga("drugo", "  "), KorisnickaGreska);
  assert.throws(() => tekstRazloga("nesto", "x"), KorisnickaGreska);
  assert.throws(() => tekstRazloga(undefined, undefined), KorisnickaGreska);
});

test("predlog datuma posle odbijanja: prvi slobodan po roku, ali ne odbijeni dan", () => {
  const p = { danas: "2026-12-07", min_dana_unapred: 5, kapacitet_dnevno: 2, zauzeto: { "2026-12-12": 2, "2026-12-13": 1 } };
  assert.equal(predlogDatuma("2026-12-09", p), "2026-12-13"); // 12.12. je pun
  assert.equal(predlogDatuma("2026-12-13", p), "2026-12-14"); // odbijeni dan se preskače
  // bez kapaciteta: prvi dan po roku, osim ako je baš on odbijen
  const bez = { ...p, kapacitet_dnevno: 0 };
  assert.equal(predlogDatuma("2026-12-09", bez), "2026-12-12");
  assert.equal(predlogDatuma("2026-12-12", bez), "2026-12-13");
  // sve popunjeno → nema predloga
  const puno = { danas: "2026-12-07", min_dana_unapred: 0, kapacitet_dnevno: 1, zauzeto: new Proxy({}, { get: () => 1 }) as Record<string, number> };
  assert.equal(predlogDatuma(null, puno), null);
});

test("poruka odbijanja: šablon, a uz termin i predlog", () => {
  const s = DEFAULT_ASISTENT_PODESAVANJA.poruka_odbijanja;
  const podaci = { ime: "Ana", datum: "2026-12-09", proizvod: "Reforma" };
  const bez = porukaOdbijanja(s, podaci, null);
  assert.equal(bez.includes("Reforma") && bez.includes("9.12.2026."), true);
  assert.equal(bez.includes("Najbliži slobodan termin"), false);
  assert.equal(porukaOdbijanja(s, podaci, "2026-12-13").endsWith("Najbliži slobodan termin je 13.12.2026."), true);
});

test("sažetak nacrta za obaveštenje", () => {
  assert.equal(sazetakNacrta(NACRT), "Ana Anić · Reforma, Premium monoporcije × 2 · 9.12.2026.");
  assert.equal(sazetakNacrta({ kupac_ime: "", proizvod: "Reforma", datum_isporuke: "" }), "Reforma");
  assert.equal(sazetakNacrta(null), "");
});

test("pre koliko je nacrt stigao", () => {
  const sada = new Date("2026-12-07T12:00:00Z");
  assert.equal(preKoliko("2026-12-07 11:59:40.000Z", sada), "upravo sada");
  assert.equal(preKoliko("2026-12-07 11:15:00.000Z", sada), "pre 45 min");
  assert.equal(preKoliko("2026-12-07 07:00:00.000Z", sada), "pre 5 h");
  assert.equal(preKoliko("2026-12-06 10:00:00.000Z", sada), "juče");
  assert.equal(preKoliko("2026-12-03 10:00:00.000Z", sada), "pre 4 dana");
  assert.equal(preKoliko("2026-11-20 10:00:00.000Z", sada), "20.11.2026.");
  assert.equal(preKoliko("", sada), "");
});

// ── Nacrt koji vlasnica pravi iz razgovora ─────────────────────────

const PRAVILA_RAZGOVORA: PravilaPorudzbine = {
  katalog: [
    { kategorija: "Klasične torte", naziv: "Reforma", cena_po_kg: 2500, min_kolicina: 2, jedinica: "kg", aktivan: true },
    { kategorija: "Monoporcije", naziv: "Raw monoporcija", cena_po_kg: 500, min_kolicina: 6, jedinica: "kom", aktivan: true },
  ],
  gradovi_dostave: ["Beograd", "Novi Sad"],
  min_dana_unapred: 5,
  kapacitet_dnevno: 0,
  danas: "2026-12-08",
  zauzeto: {},
  besplatna_dostava_od: 0,
};

test("nacrt iz razgovora: potpuni podaci daju isti nacrt kao kad ga šalje asistent", () => {
  const prikupljeno: PrikupljenaPolja = {
    stavke: [{ naziv: "reforma", kolicina: 2, jedinica: "kg" }],
    datum_isporuke: "2026-12-20",
    nacin: "preuzimanje",
    ime: "Ana Anić",
    telefon: "064 123 45 67",
  };
  const n = nacrtIzRazgovora(prikupljeno, PRAVILA_RAZGOVORA);
  assert.ok(n);
  assert.equal(n.okvirna_cena, 5000);
  assert.equal(n.podaci.proizvod, "Reforma");
  assert.equal(n.podaci.kupac_ime, "Ana Anić");
  assert.equal(n.podaci.kupac_telefon, "+381641234567");
  assert.equal(n.podaci.datum_isporuke, "2026-12-20");
  assert.equal(n.podaci.licno_preuzimanje, true);
  assert.deepEqual(n.podaci.items, [{ naziv: "Reforma", tezina_kg: 2, cena_po_kg: 2500, total: 5000 }]);
  // vlasnica vidi da nacrt nije poslao asistent; ništa ne fali, pa nema spiska za proveru
  assert.deepEqual(n.podaci.za_odluku, ["Nacrt je napravljen ručno iz razgovora, asistent ga nije poslao."]);
  // forma porudžbine ga prima kao i svaki drugi nacrt
  assert.equal(nacrtKaoPorudzbina(n.podaci).proizvod, "Reforma");
});

test("nacrt iz razgovora: nepotpuni podaci prolaze, a na vrhu piše šta treba proveriti", () => {
  const n = nacrtIzRazgovora(
    {
      stavke: [
        { naziv: "Torta sa jagodama", kolicina: 3, jedinica: "kg" }, // nema je u katalogu
        { naziv: "Raw monoporcija", kolicina: 0, jedinica: "kom" }, // količina još nije poznata
      ],
      datum_isporuke: "2026-12-10", // kraći rok od redovnog
      nacin: "dostava",
      grad: "Ruma", // van spiska
    },
    PRAVILA_RAZGOVORA
  );
  assert.ok(n);
  assert.equal(n.okvirna_cena, null);
  assert.deepEqual(n.podaci.items, [
    { naziv: "Torta sa jagodama", tezina_kg: 3, cena_po_kg: null, total: null },
    { naziv: "Raw monoporcija", tezina_kg: null, cena_po_kg: null, total: null },
  ]);
  assert.equal(n.podaci.proizvod, "Torta sa jagodama, Raw monoporcija");
  assert.equal(n.podaci.kupac_ime, "");
  assert.equal(n.podaci.grad, "Ruma");
  const zaOdluku = n.podaci.za_odluku ?? [];
  assert.match(zaOdluku.join(" "), /Kraći rok/);
  assert.match(zaOdluku.join(" "), /Ruma/);
  assert.match(zaOdluku.at(-1) ?? "", /Proveri pre potvrde: proizvod i količina, adresa, ime kupca, telefon\./);
  // nepotpun nacrt ne može da postane porudžbina dok ga vlasnica ne dopuni na formi
  assert.throws(() => unosZaPotvrdu(n.podaci), KorisnickaGreska);
  // a kad ga dopuni, `za_odluku` ne ulazi u porudžbinu ni ovde
  assert.equal("za_odluku" in unosZaPotvrdu({ ...n.podaci, kupac_ime: "Ana" }), false);
});

test("nacrt iz razgovora: neispravan datum se ne prenosi, prazan razgovor ne daje nacrt", () => {
  const n = nacrtIzRazgovora({ stavke: [], ime: "Ana", datum_isporuke: "sutra" }, PRAVILA_RAZGOVORA);
  assert.ok(n);
  assert.equal(n.podaci.datum_isporuke, "");
  assert.match((n.podaci.za_odluku ?? []).join(" "), /datum isporuke/);
  // prošao datum takođe: nacrt sa njim bi odmah istekao
  const prosao = nacrtIzRazgovora({ stavke: [{ naziv: "Reforma", kolicina: 2, jedinica: "kg" }], datum_isporuke: "2026-12-01" }, PRAVILA_RAZGOVORA);
  assert.equal(prosao?.podaci.datum_isporuke, "");
  assert.match((prosao?.podaci.za_odluku ?? []).join(" "), /datum isporuke/);
  assert.equal(nacrtIzRazgovora({ stavke: [] }, PRAVILA_RAZGOVORA), null);
  assert.equal(nacrtIzRazgovora({ stavke: [], napomena: "bez šećera" }, PRAVILA_RAZGOVORA), null);
  assert.equal(imaPrikupljenog(null), false);
  assert.equal(imaPrikupljenog({ stavke: [], telefon: " " }), false);
  assert.equal(imaPrikupljenog({ stavke: [], telefon: "064" }), true);
});

test("sažetak prikupljenog: proizvodi, datum, način i ime", () => {
  assert.equal(
    sazetakPrikupljenog({
      stavke: [
        { naziv: "Reforma", kolicina: 2.5, jedinica: "kg" },
        { naziv: "Raw monoporcija", kolicina: 6, jedinica: "kom" },
      ],
      datum_isporuke: "2026-12-20",
      nacin: "dostava",
      grad: "Beograd",
      ime: "Ana",
    }),
    "Reforma 2,5 kg, Raw monoporcija 6 kom · 20.12.2026. · dostava Beograd · Ana"
  );
  assert.equal(sazetakPrikupljenog({ stavke: [{ naziv: "Reforma", kolicina: 0, jedinica: "kg" }], nacin: "preuzimanje" }), "Reforma · lično preuzimanje");
  assert.equal(sazetakPrikupljenog(null), "");
});

test("nacrt iz razgovora: proizvod koji asistent nije prepoznao ulazi bez cene", () => {
  // tako izgleda sačuvano stanje: prepoznato u `stavke`, neprepoznato u `nepoznate_stavke`
  const prikupljeno: PrikupljenaPolja = {
    stavke: [{ naziv: "Reforma", kolicina: 2, jedinica: "kg", kategorija: "Klasične torte" }],
    nepoznate_stavke: [{ naziv: "sitni kolači", kolicina: 10, jedinica: "kg" }],
    datum_isporuke: "2026-12-20",
    nacin: "preuzimanje",
    ime: "Ana Anić",
    telefon: "064 123 45 67",
  };
  assert.equal(sazetakPrikupljenog(prikupljeno), "Reforma 2 kg, sitni kolači 10 kg · 20.12.2026. · lično preuzimanje · Ana Anić");
  const n = nacrtIzRazgovora(prikupljeno, PRAVILA_RAZGOVORA);
  assert.ok(n);
  assert.deepEqual(n.podaci.items, [
    { naziv: "Reforma", tezina_kg: 2, cena_po_kg: 2500, total: 5000 },
    { naziv: "sitni kolači", tezina_kg: 10, cena_po_kg: null, total: null },
  ]);
  assert.equal(n.podaci.proizvod, "Reforma, sitni kolači");
  // ništa drugo ne fali, ali proizvod bez cene je za proveru
  assert.match((n.podaci.za_odluku ?? []).at(-1) ?? "", /Proveri pre potvrde: proizvod i količina\./);
  // samo neprepoznat proizvod je dovoljan da se nacrt napravi
  assert.equal(imaPrikupljenog({ stavke: [], nepoznate_stavke: [{ naziv: "sitni kolači", kolicina: 10, jedinica: "kg" }] }), true);
});

test("nacrt iz razgovora: velika porudžbina nosi zahtev za vlasnicu", () => {
  const n = nacrtIzRazgovora({ stavke: [{ naziv: "Reforma", kolicina: 10, jedinica: "kg" }], nacin: "preuzimanje" }, PRAVILA_RAZGOVORA);
  assert.match((n?.podaci.za_odluku ?? []).join(" "), /Velika porudžbina: ukupno 10 kg/);
});
