// Unit testovi pravila porudžbine (`npm test`). Bez baze i bez modela:
// ova pravila su ono što sprečava asistenta da obeća pogrešnu cenu ili datum.
import test from "node:test";
import assert from "node:assert/strict";
import type { KatalogStavka, PrikupljenaPolja } from "@/lib/asistent/tipovi";
import {
  aktivniTermini,
  bezKvacica,
  daniDostave,
  danasBeograd,
  danUNedelji,
  datumZaKupca,
  dobaDana,
  dodajDane,
  jeDatum,
  nacrtIzPrikupljenog,
  nadjiGrad,
  nadjiProizvod,
  ocistiKatalog,
  ocistiPodesavanja,
  ocistiTermine,
  podesavanjaIzZapisa,
  proveriDatum,
  proveriPrikupljeno,
  razlogTermina,
  rokPotvrde,
  spojiPrikupljeno,
  uRadnomVremenu,
  type PravilaPorudzbine,
} from "@/lib/asistent/validacija";

const st = (kategorija: string, naziv: string, cena: number, min: number, jedinica: "kg" | "box" | "kom" = "kg", aktivan = true): KatalogStavka => ({
  kategorija, naziv, cena_po_kg: cena, min_kolicina: min, jedinica, aktivan,
});

const KATALOG: KatalogStavka[] = [
  st("Klasične torte", "Reforma", 2200, 2),
  st("Klasične torte", "Porodična čokoladna torta", 2200, 2),
  st("Klasične torte", "Rafaelo", 2200, 2),
  st("Klasične torte", "Matilda torta", 2200, 2),
  st("Premium torte", "Pistać Malina", 2500, 2),
  st("Raw torte", "Pistać Malina", 3000, 2),
  st("Raw torte", "Čoko Oranž", 3000, 2),
  st("Sitni kolači", "Classic Box (1kg — 30 kom.)", 2200, 3),
  st("Minjoni", "Čokoladni minjoni", 2200, 3),
  st("Premium monoporcije", "Box 6 komada (miks premium ukusa)", 3000, 1, "box"),
  st("Premium monoporcije", "Box 12 komada", 5500, 1, "box"),
  st("Klasične torte", "Doboš (sakriven)", 2200, 2, "kg", false),
];

const PRAVILA: PravilaPorudzbine = {
  katalog: KATALOG,
  gradovi_dostave: ["Beograd", "Novi Sad", "Inđija"],
  min_dana_unapred: 2,
  kapacitet_dnevno: 0,
  danas: "2026-12-07",
  zauzeto: {},
  besplatna_dostava_od: 15000,
};

const naziv = (r: ReturnType<typeof nadjiProizvod>) => (r.vrsta === "nadjen" ? `${r.stavka.kategorija}/${r.stavka.naziv}` : r.vrsta);

test("bezKvacica: mala slova, bez dijakritike, đ → dj", () => {
  assert.equal(bezKvacica("  Čoko-Oranž  "), "coko oranz");
  assert.equal(bezKvacica("Inđija"), "indjija");
  assert.equal(bezKvacica("ĆEVAP š Ž"), "cevap s z");
});

test("nadjiProizvod: tačan naziv, bez kvačica i u padežu", () => {
  assert.equal(naziv(nadjiProizvod(KATALOG, "Reforma")), "Klasične torte/Reforma");
  assert.equal(naziv(nadjiProizvod(KATALOG, "reformu")), "Klasične torte/Reforma");
  assert.equal(naziv(nadjiProizvod(KATALOG, "reforma torta")), "Klasične torte/Reforma");
  assert.equal(naziv(nadjiProizvod(KATALOG, "coko oranz")), "Raw torte/Čoko Oranž");
  assert.equal(naziv(nadjiProizvod(KATALOG, "matildu")), "Klasične torte/Matilda torta");
});

test("nadjiProizvod: greška u kucanju", () => {
  assert.equal(naziv(nadjiProizvod(KATALOG, "raffaello")), "Klasične torte/Rafaelo");
  assert.equal(naziv(nadjiProizvod(KATALOG, "rafaelo tortu")), "Klasične torte/Rafaelo");
});

test("nadjiProizvod: opšta reč presuđuje između sličnih", () => {
  assert.equal(naziv(nadjiProizvod(KATALOG, "čokoladna torta")), "Klasične torte/Porodična čokoladna torta");
  assert.equal(naziv(nadjiProizvod(KATALOG, "čokoladne minjone")), "Minjoni/Čokoladni minjoni");
});

test("nadjiProizvod: isti naziv u dve kategorije je nejasan dok se ne kaže kategorija", () => {
  const r = nadjiProizvod(KATALOG, "Pistać Malina");
  assert.equal(r.vrsta, "nejasno");
  assert.equal(r.vrsta === "nejasno" && r.predlozi.length, 2);
  assert.equal(naziv(nadjiProizvod(KATALOG, "Pistać Malina", "Raw torte")), "Raw torte/Pistać Malina");
  assert.equal(naziv(nadjiProizvod(KATALOG, "raw pistać malina")), "Raw torte/Pistać Malina");
  assert.equal(naziv(nadjiProizvod(KATALOG, "premium pistac malina")), "Premium torte/Pistać Malina");
});

test("nadjiProizvod: kutije se razlikuju po broju komada", () => {
  assert.equal(naziv(nadjiProizvod(KATALOG, "box 12 komada")), "Premium monoporcije/Box 12 komada");
  assert.equal(naziv(nadjiProizvod(KATALOG, "box 6 komada")), "Premium monoporcije/Box 6 komada (miks premium ukusa)");
});

test("nadjiProizvod: čega nema, nema — i sakriven proizvod se ne nudi", () => {
  assert.equal(nadjiProizvod(KATALOG, "torta od maka").vrsta, "nema");
  assert.equal(nadjiProizvod(KATALOG, "torta").vrsta, "nema");
  assert.equal(nadjiProizvod(KATALOG, "").vrsta, "nema");
  assert.equal(nadjiProizvod(KATALOG, "Doboš").vrsta, "nema");
});

test("datumi: ispravnost, sabiranje, dan u nedelji", () => {
  assert.equal(jeDatum("2026-12-24"), true);
  assert.equal(jeDatum("2026-02-30"), false);
  assert.equal(jeDatum("24.12.2026"), false);
  assert.equal(jeDatum(20261224), false);
  assert.equal(dodajDane("2026-12-30", 3), "2027-01-02");
  assert.equal(danUNedelji("2026-12-07"), "ponedeljak");
  assert.equal(datumZaKupca("2026-12-07"), "7.12.2026.");
});

test("danasBeograd: dan se menja u ponoć po Beogradu, ne po UTC", () => {
  assert.equal(danasBeograd(new Date("2026-12-07T22:59:00Z")), "2026-12-07");
  assert.equal(danasBeograd(new Date("2026-12-07T23:01:00Z")), "2026-12-08"); // zimi je Beograd UTC+1
  assert.equal(danasBeograd(new Date("2026-07-01T22:30:00Z")), "2026-07-02"); // leti UTC+2
});

test("proveriDatum: rok unapred", () => {
  const p = { danas: "2026-12-07", min_dana_unapred: 2, kapacitet_dnevno: 0, zauzeto: {} };
  assert.deepEqual(proveriDatum("2026-12-06", p), { ok: false, razlog: "prosao", najraniji_moguci: "2026-12-09" });
  // pre redovnog roka: ne odbija se, nego ide kao zahtev (odlučuje vlasnica)
  assert.deepEqual(proveriDatum("2026-12-07", p), { ok: true, razlog: "kratak_rok", najraniji_moguci: "2026-12-09" });
  assert.deepEqual(proveriDatum("2026-12-08", p), { ok: true, razlog: "kratak_rok", najraniji_moguci: "2026-12-09" });
  assert.deepEqual(proveriDatum("2026-12-09", p), { ok: true, najraniji_moguci: "2026-12-09" });
  assert.equal(proveriDatum("sutra", p).razlog, "neispravan");
  assert.equal(proveriDatum(undefined, p).ok, false);
  // bez roka (0 dana) može i za danas
  assert.equal(proveriDatum("2026-12-07", { ...p, min_dana_unapred: 0 }).ok, true);
});

test("proveriDatum: kapacitet — pun, gusto, slobodno", () => {
  const p = { danas: "2026-12-07", min_dana_unapred: 2, kapacitet_dnevno: 4, zauzeto: { "2026-12-09": 4, "2026-12-10": 4, "2026-12-11": 3, "2026-12-12": 1 } };
  assert.deepEqual(proveriDatum("2026-12-09", p), { ok: false, razlog: "pun", najraniji_moguci: "2026-12-11", sledeci_slobodan: "2026-12-11" });
  assert.deepEqual(proveriDatum("2026-12-11", p), { ok: true, razlog: "gusto", najraniji_moguci: "2026-12-11" });
  assert.deepEqual(proveriDatum("2026-12-12", p), { ok: true, najraniji_moguci: "2026-12-11" });
  // kapacitet 0 = ne proverava se, ma koliko bilo zauzeto
  assert.equal(proveriDatum("2026-12-09", { ...p, kapacitet_dnevno: 0 }).ok, true);
});

test("proveriDatum: rezultat nikad ne sadrži brojeve zauzetosti", () => {
  const r = proveriDatum("2026-12-09", { danas: "2026-12-07", min_dana_unapred: 2, kapacitet_dnevno: 4, zauzeto: { "2026-12-09": 4 } });
  assert.deepEqual(Object.keys(r).sort(), ["najraniji_moguci", "ok", "razlog", "sledeci_slobodan"]);
});

test("radno vreme i rok potvrde (Beograd)", () => {
  const rv = { radno_od: "08:00", radno_do: "20:00" };
  const u = (iso: string) => new Date(iso); // decembar: Beograd = UTC+1
  assert.equal(uRadnomVremenu(rv, u("2026-12-07T09:00:00Z")), true); // 10:00
  assert.equal(uRadnomVremenu(rv, u("2026-12-07T06:59:00Z")), false); // 07:59
  assert.equal(uRadnomVremenu(rv, u("2026-12-07T19:00:00Z")), false); // 20:00
  assert.equal(rokPotvrde(rv, u("2026-12-07T09:00:00Z")), "danas do 20h");
  assert.equal(rokPotvrde(rv, u("2026-12-07T05:00:00Z")), "danas do 20h"); // 06:00, pre otvaranja
  assert.equal(rokPotvrde(rv, u("2026-12-07T20:30:00Z")), "sutra ujutru"); // 21:30
  assert.equal(rokPotvrde({ radno_od: "08:00", radno_do: "16:30" }, u("2026-12-07T09:00:00Z")), "danas do 16:30h");
  // preko ponoći
  const nocu = { radno_od: "20:00", radno_do: "02:00" };
  assert.equal(uRadnomVremenu(nocu, u("2026-12-07T23:30:00Z")), true); // 00:30
  assert.equal(uRadnomVremenu(nocu, u("2026-12-07T11:00:00Z")), false); // 12:00
});

test("nadjiGrad: bez obzira na slova i kvačice, vraća naziv iz podešavanja", () => {
  assert.equal(nadjiGrad(PRAVILA.gradovi_dostave, "novi sad"), "Novi Sad");
  assert.equal(nadjiGrad(PRAVILA.gradovi_dostave, "INDJIJA"), "Inđija");
  assert.equal(nadjiGrad(PRAVILA.gradovi_dostave, "Niš"), null);
  assert.equal(nadjiGrad([], "Beograd"), null);
});

test("spojiPrikupljeno: dopunjava, ne briše ono što nije poslato", () => {
  let p: PrikupljenaPolja = { stavke: [] };
  p = spojiPrikupljeno(p, { stavke: [{ naziv: "Reforma", kolicina: "2,5", jedinica: "kg" }] });
  p = spojiPrikupljeno(p, { ime: " Mina ", telefon: "064 123 4567" });
  p = spojiPrikupljeno(p, { datum_isporuke: "2026-12-12", nacin: "preuzimanje" });
  assert.deepEqual(p, {
    stavke: [{ naziv: "Reforma", kolicina: 2.5, jedinica: "kg" }],
    ime: "Mina", telefon: "064 123 4567", datum_isporuke: "2026-12-12", nacin: "preuzimanje",
  });
  // prazan tekst briše polje; nova lista stavki zamenjuje staru
  p = spojiPrikupljeno(p, { ime: "", stavke: [{ naziv: "Rafaelo", kolicina: 2 }, { kolicina: 3 }, "nešto"] });
  assert.equal(p.ime, undefined);
  assert.deepEqual(p.stavke, [{ naziv: "Rafaelo", kolicina: 2, jedinica: "kg" }]);
  // nepoznat način se ignoriše
  assert.equal(spojiPrikupljeno(p, { nacin: "kurir" }).nacin, "preuzimanje");
});

const puna: PrikupljenaPolja = {
  stavke: [{ naziv: "reformu", kolicina: 2, jedinica: "kg" }],
  datum_isporuke: "2026-12-12", nacin: "dostava", grad: "novi sad", adresa: "Bulevar 5",
  ime: "Mina", telefon: "064 123 4567",
};

test("proveriPrikupljeno: potpuna porudžbina — ništa ne fali, sve dovedeno u red", () => {
  const r = proveriPrikupljeno(puna, PRAVILA);
  assert.deepEqual(r.fali, []);
  assert.equal(r.okvirna_cena, 4400);
  assert.equal(r.besplatna_dostava, false);
  assert.deepEqual(r.prikupljeno.stavke, [{ naziv: "Reforma", kategorija: "Klasične torte", kolicina: 2, jedinica: "kg" }]);
  assert.equal(r.prikupljeno.grad, "Novi Sad");
  assert.equal(r.prikupljeno.telefon, "+381641234567");
});

test("proveriPrikupljeno: prazan razgovor — fali sve obavezno", () => {
  const r = proveriPrikupljeno({ stavke: [] }, PRAVILA);
  assert.deepEqual(r.fali.map((f) => f.polje), ["stavke", "datum_isporuke", "nacin", "ime", "telefon"]);
  assert.equal(r.okvirna_cena, null);
});

test("proveriPrikupljeno: količina ispod minimuma blokira i kaže minimum", () => {
  const r = proveriPrikupljeno({ ...puna, stavke: [{ naziv: "Classic Box", kolicina: 1, jedinica: "kg" }] }, PRAVILA);
  assert.equal(r.fali.length, 1);
  assert.equal(r.fali[0].polje, "stavke");
  assert.match(r.fali[0].razlog, /najmanja porudžbina je 3 kg/);
  assert.equal(r.okvirna_cena, null);
});

test("minimum: kad je proizvod sam, poruka kaže i da manje može uz još nešto", () => {
  const r = proveriPrikupljeno({ ...puna, stavke: [{ naziv: "Classic Box", kolicina: 1, jedinica: "kg" }] }, PRAVILA);
  assert.match(r.fali[0].razlog, /kad se poručuje samo ovaj proizvod, najmanja porudžbina je 3 kg, a traženo je 1 kg/);
  assert.match(r.fali[0].razlog, /Manja količina može ako kupac uz to poruči još nešto[^.]*najmanje 3 kg/);
});

test("minimum: u porudžbini sa više proizvoda važi za ukupnu težinu, ne po proizvodu", () => {
  // Classic Box i minjoni imaju minimum 3 kg, Reforma 2 kg.
  const dovoljno = proveriPrikupljeno(
    { ...puna, stavke: [{ naziv: "Classic Box", kolicina: 1, jedinica: "kg" }, { naziv: "cokoladni minjoni", kolicina: 2, jedinica: "kg" }] },
    PRAVILA
  );
  assert.deepEqual(dovoljno.fali, []);
  assert.equal(dovoljno.okvirna_cena, 3 * 2200);

  // Igorov primer: 1 kg minjona + 0,5 kg sitnih kolača + torta.
  const primer = proveriPrikupljeno(
    {
      ...puna,
      stavke: [
        { naziv: "cokoladni minjoni", kolicina: 1, jedinica: "kg" },
        { naziv: "Classic Box", kolicina: 0.5, jedinica: "kg" },
        { naziv: "Reforma", kolicina: 2, jedinica: "kg" },
      ],
    },
    PRAVILA
  );
  assert.deepEqual(primer.fali, []);
  assert.equal(primer.okvirna_cena, 3.5 * 2200);
  assert.equal(primer.prikupljeno.stavke.length, 3);
});

test("minimum: više proizvoda, ali ukupno premalo — jedna poruka sa zbirom", () => {
  const r = proveriPrikupljeno(
    { ...puna, stavke: [{ naziv: "Classic Box", kolicina: 1, jedinica: "kg" }, { naziv: "cokoladni minjoni", kolicina: 1, jedinica: "kg" }] },
    PRAVILA
  );
  assert.equal(r.fali.length, 1);
  assert.equal(r.fali[0].polje, "stavke");
  assert.match(r.fali[0].razlog, /Cela porudžbina ima ukupno 2 kg, a najmanje je 3 kg ukupno/);
  assert.match(r.fali[0].razlog, /Classic Box[^,]*\(1 kg\), Čokoladni minjoni \(1 kg\)/);
  assert.equal(r.okvirna_cena, null);
});

test("minimum: različiti minimumi — svaki proizvod se meri sa zbirom porudžbine", () => {
  // Ukupno 2,5 kg: dovoljno za Reformu (2 kg), nedovoljno za Classic Box (3 kg).
  const r = proveriPrikupljeno(
    { ...puna, stavke: [{ naziv: "Reforma", kolicina: 1, jedinica: "kg" }, { naziv: "Classic Box", kolicina: 1.5, jedinica: "kg" }] },
    PRAVILA
  );
  assert.equal(r.fali.length, 1);
  assert.match(r.fali[0].razlog, /ukupno 2,5 kg, a najmanje je 3 kg ukupno[^.]*zbog: Classic Box/);
  assert.doesNotMatch(r.fali[0].razlog, /Reforma/);
});

test("minimum: dok neki proizvod nije razjašnjen, o težini se još ne sudi", () => {
  // „pistać malina“ postoji u dve kategorije: prvo se pita koja, pa se tek onda gleda zbir.
  const r = proveriPrikupljeno(
    { ...puna, stavke: [{ naziv: "Classic Box", kolicina: 1, jedinica: "kg" }, { naziv: "pistac malina", kolicina: 1, jedinica: "kg" }] },
    PRAVILA
  );
  assert.equal(r.fali.length, 1);
  assert.match(r.fali[0].razlog, /nije jasno koji je proizvod/);
  // Isto kad proizvod još nema količinu.
  const bezKolicine = proveriPrikupljeno(
    { ...puna, stavke: [{ naziv: "Classic Box", kolicina: 1, jedinica: "kg" }, { naziv: "Reforma", kolicina: 0, jedinica: "kg" }] },
    PRAVILA
  );
  assert.deepEqual(bezKolicine.fali.map((f) => f.razlog), ["Nedostaje količina za „Reforma“."]);
});

test("minimum: zbir decimalnih količina se ne kvari zaokruživanjem", () => {
  const stavke = [0.7, 0.6, 0.7].map((kolicina, i) => ({ naziv: ["Reforma", "Rafaelo", "Matilda torta"][i], kolicina, jedinica: "kg" as const }));
  assert.deepEqual(proveriPrikupljeno({ ...puna, stavke }, PRAVILA).fali, []);
});

test("proveriPrikupljeno: proizvod kog nema i nejasan proizvod", () => {
  const nema = proveriPrikupljeno({ ...puna, stavke: [{ naziv: "torta od maka", kolicina: 2, jedinica: "kg" }] }, PRAVILA);
  assert.match(nema.fali[0].razlog, /nije u katalogu/);
  assert.deepEqual(nema.prikupljeno.stavke, []);
  const nejasno = proveriPrikupljeno({ ...puna, stavke: [{ naziv: "Pistać Malina", kolicina: 2, jedinica: "kg" }] }, PRAVILA);
  assert.match(nejasno.fali[0].razlog, /Premium torte/);
  assert.match(nejasno.fali[0].razlog, /Raw torte/);
});

test("proveriPrikupljeno: mesto van spiska je zahtev za vlasnicu, ne odbijanje; preuzimanje ne traži grad ni adresu", () => {
  const usput = proveriPrikupljeno({ ...puna, grad: "Stara Pazova" }, PRAVILA);
  assert.deepEqual(usput.fali, []);
  assert.equal(usput.grad_na_spisku, false);
  assert.equal(usput.prikupljeno.grad, "Stara Pazova");
  assert.match(usput.upozorenja.join(" "), /ZAHTEV[\s\S]*lično preuzimanje/);
  assert.deepEqual(usput.za_odluku, ["Dostava u mesto van spiska: Stara Pazova."]);
  // mesto sa spiska: bez zahteva
  const redovno = proveriPrikupljeno(puna, PRAVILA);
  assert.equal(redovno.grad_na_spisku, true);
  assert.deepEqual(redovno.za_odluku, []);
  // biznis bez dostave: to jeste odbijanje
  const bezDostave = proveriPrikupljeno({ ...puna, grad: "Beograd" }, { ...PRAVILA, gradovi_dostave: [] });
  assert.deepEqual(bezDostave.fali.map((f) => f.polje), ["grad"]);
  assert.match(bezDostave.fali[0].razlog, /lično preuzimanje/);
  const preuz = proveriPrikupljeno({ ...puna, nacin: "preuzimanje", grad: undefined, adresa: undefined }, PRAVILA);
  assert.deepEqual(preuz.fali, []);
  assert.equal(preuz.grad_na_spisku, null);
});

test("proveriPrikupljeno: kraći rok je zahtev za vlasnicu; prošao datum i pun dan se odbijaju", () => {
  const kratko = proveriPrikupljeno({ ...puna, datum_isporuke: "2026-12-08" }, PRAVILA);
  assert.deepEqual(kratko.fali, []);
  assert.equal(kratko.kratak_rok, true);
  assert.match(kratko.upozorenja.join(" "), /ZAHTEV[\s\S]*2026-12-09/);
  assert.deepEqual(kratko.za_odluku, ["Kraći rok: traženo za 8.12.2026., a redovno je najmanje 2 dana unapred."]);
  assert.equal(proveriPrikupljeno(puna, PRAVILA).kratak_rok, false);
  const prosao = proveriPrikupljeno({ ...puna, datum_isporuke: "2026-12-06" }, PRAVILA);
  assert.deepEqual(prosao.fali.map((f) => f.polje), ["datum_isporuke"]);
  // pun dan je pun i kad je rok kratak
  const punKratko = proveriPrikupljeno({ ...puna, datum_isporuke: "2026-12-08" }, { ...PRAVILA, kapacitet_dnevno: 1, zauzeto: { "2026-12-08": 1 } });
  assert.match(punKratko.fali[0].razlog, /popunjen/);
  assert.deepEqual(punKratko.za_odluku, []);
  // zahtevi idu u nacrt, da ih vlasnica vidi pre potvrde
  const obaZahteva = proveriPrikupljeno({ ...puna, datum_isporuke: "2026-12-08", grad: "Beška" }, PRAVILA);
  const nacrt = nacrtIzPrikupljenog(obaZahteva.prikupljeno, PRAVILA.katalog, "2026-12-07", obaZahteva.za_odluku);
  assert.equal(nacrt.za_odluku?.length, 2);
  assert.equal(nacrt.grad, "Beška");
  assert.equal("za_odluku" in nacrtIzPrikupljenog(puna, PRAVILA.katalog, "2026-12-07"), false);
  const pun = proveriPrikupljeno(puna, { ...PRAVILA, kapacitet_dnevno: 2, zauzeto: { "2026-12-12": 2 } });
  assert.match(pun.fali[0].razlog, /popunjen/);
  assert.match(pun.fali[0].razlog, /2026-12-13/);
  assert.doesNotMatch(JSON.stringify(pun), /"zauzeto"/);
});

test("proveriPrikupljeno: neispravan telefon", () => {
  const r = proveriPrikupljeno({ ...puna, telefon: "123" }, PRAVILA);
  assert.deepEqual(r.fali.map((f) => f.polje), ["telefon"]);
});

test("proveriPrikupljeno: cena je iz kataloga; kutije po komadu; besplatna dostava od praga", () => {
  const r = proveriPrikupljeno({
    ...puna,
    stavke: [
      { naziv: "Pistać Malina", kategorija: "Raw torte", kolicina: 3, jedinica: "kg" }, // 9000
      { naziv: "Box 12 komada", kolicina: 2, jedinica: "kg" }, // jedinica se uzima iz kataloga: 2 × 5500
    ],
  }, PRAVILA);
  assert.deepEqual(r.fali, []);
  assert.equal(r.okvirna_cena, 20000);
  assert.equal(r.besplatna_dostava, true);
  assert.equal(r.prikupljeno.stavke[1].jedinica, "box");
  // lično preuzimanje: nema dostave, pa ni „besplatne dostave“
  assert.equal(proveriPrikupljeno({ ...puna, nacin: "preuzimanje", stavke: [{ naziv: "Reforma", kolicina: 8, jedinica: "kg" }] }, PRAVILA).besplatna_dostava, false);
});

test("proveriPrikupljeno: upozorenja za veliku porudžbinu i alergije (ne blokiraju)", () => {
  const r = proveriPrikupljeno({ ...puna, stavke: [{ naziv: "Reforma", kolicina: 6, jedinica: "kg" }], alergije: "orasi" }, PRAVILA);
  assert.deepEqual(r.fali, []);
  assert.equal(r.upozorenja.length, 2);
});

test("proveriPrikupljeno: velika porudžbina je zahtev za vlasnicu, ne predaja", () => {
  const r = proveriPrikupljeno({ ...puna, stavke: [{ naziv: "Reforma", kolicina: 6.5, jedinica: "kg" }] }, PRAVILA);
  assert.deepEqual(r.fali, []); // nacrt može na potvrdu
  assert.equal(r.velika_porudzbina, true);
  assert.equal(r.za_odluku.length, 1);
  assert.match(r.za_odluku[0], /Velika porudžbina: ukupno 6,5 kg/);
  // model dobija uputstvo da NE predaje razgovor i da ništa ne obećava
  assert.match(r.upozorenja.join(" "), /ZAHTEV/);
  assert.match(r.upozorenja.join(" "), /NE predaješ/);
  assert.doesNotMatch(r.upozorenja.join(" "), /predaj razgovor/);
  // zahtev ulazi u nacrt, da ga vlasnica vidi pre potvrde
  assert.deepEqual(nacrtIzPrikupljenog(r.prikupljeno, PRAVILA.katalog, PRAVILA.danas, r.za_odluku).za_odluku, r.za_odluku);
  // tačno na pragu i ispod njega nije velika
  const naPragu = proveriPrikupljeno({ ...puna, stavke: [{ naziv: "Reforma", kolicina: 5, jedinica: "kg" }] }, PRAVILA);
  assert.equal(naPragu.velika_porudzbina, false);
  assert.deepEqual(naPragu.za_odluku, []);
});

test("proveriPrikupljeno: neprepoznat proizvod se pamti odvojeno, za vlasnicu", () => {
  const r = proveriPrikupljeno(
    { ...puna, stavke: [{ naziv: "Reforma", kolicina: 2, jedinica: "kg" }, { naziv: "Torta od maka", kolicina: 3, jedinica: "kg" }] },
    PRAVILA
  );
  // u `stavke` ostaje samo ono iz kataloga (cena i nacrt asistenta se ne menjaju)
  assert.deepEqual(r.prikupljeno.stavke.map((s) => s.naziv), ["Reforma"]);
  assert.deepEqual(r.prikupljeno.nepoznate_stavke, [{ naziv: "Torta od maka", kolicina: 3, jedinica: "kg" }]);
  assert.equal(r.fali.some((f) => f.polje === "stavke"), true);
  // ponovna provera sačuvanog stanja ne gubi zapamćeno
  assert.deepEqual(proveriPrikupljeno(r.prikupljeno, PRAVILA).prikupljeno.nepoznate_stavke, r.prikupljeno.nepoznate_stavke);
  // nov spisak proizvoda briše staro neprepoznato; druga polja ga ne diraju
  assert.deepEqual(spojiPrikupljeno(r.prikupljeno, { ime: "Ana" }).nepoznate_stavke, r.prikupljeno.nepoznate_stavke);
  const novo = spojiPrikupljeno(r.prikupljeno, { stavke: [{ naziv: "Reforma", kolicina: 2, jedinica: "kg" }] });
  assert.equal(novo.nepoznate_stavke, undefined);
  assert.equal(proveriPrikupljeno(novo, PRAVILA).prikupljeno.nepoznate_stavke, undefined);
});

test("nacrtIzPrikupljenog: oblik OrderInput, cene iz kataloga", () => {
  const r = proveriPrikupljeno({
    ...puna, natpis: "Srećan rođendan", napomena: "bez sveća",
    stavke: [{ naziv: "Reforma", kolicina: 2, jedinica: "kg" }, { naziv: "Box 12 komada", kolicina: 2, jedinica: "box" }],
  }, PRAVILA);
  const n = nacrtIzPrikupljenog(r.prikupljeno, KATALOG, "2026-12-07");
  assert.equal(n.kupac_ime, "Mina");
  assert.equal(n.kupac_telefon, "+381641234567");
  assert.equal(n.datum_porudzbine, "2026-12-07");
  assert.equal(n.datum_isporuke, "2026-12-12");
  assert.equal(n.status, "primljena");
  assert.equal(n.licno_preuzimanje, false);
  assert.equal(n.grad, "Novi Sad");
  assert.equal(n.proizvod, "Reforma, Box 12 komada × 2");
  assert.deepEqual(n.items, [
    { naziv: "Reforma", tezina_kg: 2, cena_po_kg: 2200, total: 4400 },
    { naziv: "Box 12 komada × 2", tezina_kg: null, cena_po_kg: null, total: 11000 },
  ]);
  assert.equal(n.total, 15400);
  assert.equal(n.napomena, "Natpis: Srećan rođendan\nbez sveća");
  // preuzimanje: bez adrese i grada
  const pre = nacrtIzPrikupljenog({ ...r.prikupljeno, nacin: "preuzimanje" }, KATALOG, "2026-12-07");
  assert.equal(pre.licno_preuzimanje, true);
  assert.equal(pre.grad, null);
  assert.equal(pre.adresa, null);
});

// ── Proizvodi na komad (popsi, uskršnja kutija…) ───────────────────

const SA_KOMADIMA: PravilaPorudzbine = { ...PRAVILA, katalog: [...KATALOG, st("Na komad", "Popsi (cake pops)", 150, 4, "kom"), st("Štrudle", "Štrudla sa makom", 1500, 1)] };

test("komad: cena je po komadu, minimum u komadima, jedinica iz kataloga", () => {
  const r = proveriPrikupljeno({ ...puna, stavke: [{ naziv: "popsi", kolicina: 20, jedinica: "kg" }, { naziv: "strudla sa makom", kolicina: 1, jedinica: "kg" }] }, SA_KOMADIMA);
  assert.deepEqual(r.fali, []);
  assert.equal(r.prikupljeno.stavke[0].jedinica, "kom");
  assert.equal(r.okvirna_cena, 20 * 150 + 1500);
  // 20 komada nije 20 kg: upozorenje za veliku porudžbinu se ne pali
  assert.equal(r.upozorenja.length, 0);
  const malo = proveriPrikupljeno({ ...puna, stavke: [{ naziv: "popsi", kolicina: 2, jedinica: "kom" }] }, SA_KOMADIMA);
  assert.match(malo.fali.map((f) => f.razlog).join(" "), /najmanja porudžbina je 4 kom, a traženo je 2 kom/);
});

test("minimum: komad i kutija ostaju po proizvodu i ne ulaze u kilograme", () => {
  // 2 popsa uz tortu: minimum od 4 komada i dalje važi.
  const malo = proveriPrikupljeno({ ...puna, stavke: [{ naziv: "popsi", kolicina: 2, jedinica: "kom" }, { naziv: "Reforma", kolicina: 2, jedinica: "kg" }] }, SA_KOMADIMA);
  assert.equal(malo.fali.length, 1);
  assert.match(malo.fali[0].razlog, /najmanja porudžbina je 4 kom, a traženo je 2 kom/);
  // 20 popsa ne nadoknađuje kilograme: 1 kg Reforme je i dalje ispod 2 kg ukupno.
  const kg = proveriPrikupljeno({ ...puna, stavke: [{ naziv: "popsi", kolicina: 20, jedinica: "kom" }, { naziv: "Reforma", kolicina: 1, jedinica: "kg" }] }, SA_KOMADIMA);
  assert.equal(kg.fali.length, 1);
  assert.match(kg.fali[0].razlog, /ukupno 1 kg, a najmanje je 2 kg ukupno/);
});

test("komad: u nacrtu ide kao „naziv × N“ sa ukupnom cenom, bez težine", () => {
  const r = proveriPrikupljeno({ ...puna, stavke: [{ naziv: "Popsi (cake pops)", kolicina: 12, jedinica: "kom" }, { naziv: "Reforma", kolicina: 2, jedinica: "kg" }] }, SA_KOMADIMA);
  const n = nacrtIzPrikupljenog(r.prikupljeno, SA_KOMADIMA.katalog, "2026-12-07");
  assert.deepEqual(n.items, [
    { naziv: "Popsi (cake pops) × 12", tezina_kg: null, cena_po_kg: null, total: 1800 },
    { naziv: "Reforma", tezina_kg: 2, cena_po_kg: 2200, total: 4400 },
  ]);
  assert.equal(n.total, 6200);
});

test("komad: katalog sa forme i iz baze čuva jedinicu „kom“; nepoznata jedinica je kg", () => {
  const red = { kategorija: "Na komad", naziv: "Popsi", cena_po_kg: 150, min_kolicina: 4, aktivan: true };
  assert.equal(ocistiKatalog([{ ...red, jedinica: "kom" }])[0].jedinica, "kom");
  assert.equal(ocistiKatalog([{ ...red, jedinica: "box" }])[0].jedinica, "box");
  assert.equal(ocistiKatalog([{ ...red, jedinica: "tona" }])[0].jedinica, "kg");
});

test("dobaDana: jutro do 10 h, dan do 18 h, posle toga veče", () => {
  assert.equal(dobaDana("05:00"), "jutro");
  assert.equal(dobaDana("09:59"), "jutro");
  assert.equal(dobaDana("10:00"), "dan");
  assert.equal(dobaDana("11:00"), "dan");
  assert.equal(dobaDana("17:59"), "dan");
  assert.equal(dobaDana("18:00"), "vece");
  assert.equal(dobaDana("23:30"), "vece");
  assert.equal(dobaDana("04:59"), "vece");
  assert.equal(dobaDana(""), "dan"); // neispravan unos: neutralno
});

test("nadjiProizvod: „sitni kolači“ je jedan proizvod kad je miks jedini aktivan u toj kategoriji", () => {
  const boks = (naziv: string, aktivan: boolean): KatalogStavka => ({ kategorija: "Sitni kolači", naziv, cena_po_kg: 2500, min_kolicina: 2, jedinica: "kg", aktivan });
  const ostalo: KatalogStavka[] = [
    { kategorija: "Minjoni", naziv: "Miks minjoni (Classic)", cena_po_kg: 2500, min_kolicina: 2, jedinica: "kg", aktivan: true },
    { kategorija: "Minjoni", naziv: "Domaći čokoladni minjoni", cena_po_kg: 2500, min_kolicina: 2, jedinica: "kg", aktivan: true },
    { kategorija: "Posebne torte", naziv: "Mini torta", cena_po_kg: 2500, min_kolicina: 1, jedinica: "kg", aktivan: true },
    { kategorija: "Kolači", naziv: "Princes krofne", cena_po_kg: 2500, min_kolicina: 1, jedinica: "kg", aktivan: true },
  ];
  // Kako je bilo: tri pakovanja istog miksa u kategoriji → server ne zna koji je, pa asistent pita kupca.
  const pakovanja = [boks("Classic Box (1kg — 30 kom.)", true), boks("Celebration Box (2kg — 60 kom.)", true), boks("Party Pack (3kg+)", true), ...ostalo];
  assert.equal(nadjiProizvod(pakovanja, "sitni kolači").vrsta, "nejasno");
  // Kako treba: pakovanja ugašena, jedan proizvod.
  const katalog = [boks("Classic Box (1kg — 30 kom.)", false), boks("Celebration Box (2kg — 60 kom.)", false), boks("Party Pack (3kg+)", false), boks("Miks sitnih kolača", true), ...ostalo];
  for (const upit of ["sitni kolači", "sitnih kolača", "Miks sitnih kolača", "miks kolača", "sitne kolače"]) {
    const r = nadjiProizvod(katalog, upit);
    assert.equal(r.vrsta === "nadjen" ? r.stavka.naziv : r.vrsta, "Miks sitnih kolača", upit);
  }
  const p = proveriPrikupljeno({ stavke: [{ naziv: "sitni kolači", kolicina: 10, jedinica: "kg" }] }, { ...PRAVILA, katalog });
  assert.equal(p.okvirna_cena, 25000);
  assert.equal(p.prikupljeno.nepoznate_stavke, undefined);
  assert.equal(p.velika_porudzbina, true);
  // „minjoni“ nisu „Mini torta“: dva proizvoda sa minjonima → pitati koji
  const minjoni = nadjiProizvod(katalog, "minjoni");
  assert.equal(minjoni.vrsta, "nejasno");
  assert.deepEqual(minjoni.vrsta === "nejasno" ? minjoni.predlozi.map((k) => k.naziv).sort() : [], ["Domaći čokoladni minjoni", "Miks minjoni (Classic)"]);
  const mini = nadjiProizvod(katalog, "mini torta");
  assert.equal(mini.vrsta === "nadjen" ? mini.stavka.naziv : mini.vrsta, "Mini torta");
});

// ── Određeni dani dostave ──────────────────────────────────────────
// Primer: pred slavu, do 19.12. dostava u Novi Sad ide samo 17.12, a u Beograd samo 18.12.

const TERMINI = [
  { datum: "2026-12-17", vazi_od: "2026-12-10", vazi_do: "2026-12-19", mesta: ["Novi Sad", "Petrovaradin"] },
  { datum: "2026-12-18", vazi_od: "2026-12-10", vazi_do: "2026-12-19", mesta: ["Beograd"] },
];
const SA_TERMINIMA: PravilaPorudzbine = { ...PRAVILA, danas: "2026-12-10", termini_isporuke: TERMINI, gradovi_dostave: ["Beograd", "Novi Sad", "Petrovaradin", "Inđija"] };
const PORUDZBINA: PrikupljenaPolja = {
  stavke: [{ naziv: "Reforma", kolicina: 2, jedinica: "kg" }],
  nacin: "dostava", grad: "Novi Sad", adresa: "Bulevar 1", ime: "Pera", telefon: "0641234567",
};
const faliDatum = (p: PrikupljenaPolja, pravila = SA_TERMINIMA) =>
  proveriPrikupljeno(p, pravila).fali.filter((f) => f.polje === "datum_isporuke").map((f) => f.razlog);

test("termini: u periodu dostava u mesto ide samo određenog dana", () => {
  assert.deepEqual(daniDostave(TERMINI, "Novi Sad", "2026-12-15"), { dani: ["2026-12-17"], vazi_do: "2026-12-19" });
  assert.deepEqual(daniDostave(TERMINI, "novi sad", "2026-12-17"), { dani: ["2026-12-17"], vazi_do: "2026-12-19" });
  assert.deepEqual(daniDostave(TERMINI, "Beograd", "2026-12-19"), { dani: ["2026-12-18"], vazi_do: "2026-12-19" });
  // mesto bez termina, datum van perioda i prazan spisak → redovna pravila
  assert.equal(daniDostave(TERMINI, "Inđija", "2026-12-15"), null);
  assert.equal(daniDostave(TERMINI, "Novi Sad", "2026-12-20"), null);
  assert.equal(daniDostave(TERMINI, "Novi Sad", "2026-12-09"), null);
  assert.equal(daniDostave(undefined, "Novi Sad", "2026-12-15"), null);
  assert.equal(daniDostave(TERMINI, "", "2026-12-15"), null);

  // 15.12. za Novi Sad ne može: nudi se 17.12; određeni dan prolazi
  assert.match(razlogTermina(TERMINI, "Novi Sad", "2026-12-15", "2026-12-10") ?? "", /ide samo 17\.12\.2026\. \(četvrtak\)[\s\S]*posle 19\.12\.2026\./);
  assert.equal(razlogTermina(TERMINI, "Novi Sad", "2026-12-17", "2026-12-10"), null);
  assert.equal(razlogTermina(TERMINI, "Inđija", "2026-12-15", "2026-12-10"), null);
  // 18.12: dan za Novi Sad je prošao, a period još traje → do 19.12. nema dostave
  assert.match(razlogTermina(TERMINI, "Novi Sad", "2026-12-19", "2026-12-18") ?? "", /više nema dostave u Novi Sad/);
  // dva termina za isto mesto u istom periodu = dva dozvoljena dana
  const dva = [...TERMINI, { datum: "2026-12-19", vazi_od: "2026-12-10", vazi_do: "2026-12-19", mesta: ["Novi Sad"] }];
  assert.deepEqual(daniDostave(dva, "Novi Sad", "2026-12-15")?.dani, ["2026-12-17", "2026-12-19"]);
  assert.match(razlogTermina(dva, "Novi Sad", "2026-12-15", "2026-12-10") ?? "", /17\.12\.2026\. \(četvrtak\) ili 19\.12\.2026\. \(subota\)/);

  assert.equal(aktivniTermini(TERMINI, "2026-12-19").length, 2);
  assert.equal(aktivniTermini(TERMINI, "2026-12-20").length, 0);
});

test("termini: porudžbina sa pogrešnim datumom ne može na potvrdu; preuzimanje i ostala mesta idu redovno", () => {
  // 15.12. u Novi Sad → blokirano, sa danom koji treba ponuditi
  const lose = proveriPrikupljeno({ ...PORUDZBINA, datum_isporuke: "2026-12-15" }, SA_TERMINIMA);
  assert.equal(lose.fali.length, 1);
  assert.match(lose.fali[0].razlog, /Dostava u Novi Sad za datume do 19\.12\.2026\. ide samo 17\.12\.2026\. \(četvrtak\)/);
  // 17.12. u Novi Sad → prolazi
  assert.deepEqual(faliDatum({ ...PORUDZBINA, datum_isporuke: "2026-12-17" }), []);
  // Beograd ima svoj dan
  assert.match(faliDatum({ ...PORUDZBINA, grad: "beograd", datum_isporuke: "2026-12-17" })[0], /ide samo 18\.12\.2026\. \(petak\)/);
  assert.deepEqual(faliDatum({ ...PORUDZBINA, grad: "Beograd", datum_isporuke: "2026-12-18" }), []);
  // mesto bez termina, lično preuzimanje i datum posle perioda → redovna pravila
  assert.deepEqual(faliDatum({ ...PORUDZBINA, grad: "Inđija", datum_isporuke: "2026-12-15" }), []);
  assert.deepEqual(faliDatum({ ...PORUDZBINA, nacin: "preuzimanje", grad: undefined, adresa: undefined, datum_isporuke: "2026-12-15" }), []);
  assert.deepEqual(faliDatum({ ...PORUDZBINA, datum_isporuke: "2026-12-22" }), []);
  // bez termina u podešavanjima ništa se ne menja
  assert.deepEqual(faliDatum({ ...PORUDZBINA, datum_isporuke: "2026-12-15" }, { ...SA_TERMINIMA, termini_isporuke: [] }), []);
  assert.deepEqual(faliDatum({ ...PORUDZBINA, datum_isporuke: "2026-12-15" }, { ...PRAVILA, danas: "2026-12-10" }), []);
});

test("termini: dok datum nije poznat model dobija dan koji treba da kaže; kratak rok ostaje zahtev", () => {
  const bezDatuma = proveriPrikupljeno(PORUDZBINA, SA_TERMINIMA);
  assert.ok(bezDatuma.upozorenja.some((u) => /Za dostavu u Novi Sad dan je unapred određen: 17\.12\.2026\. \(četvrtak\)/.test(u)));
  assert.ok(!proveriPrikupljeno({ ...PORUDZBINA, grad: "Inđija" }, SA_TERMINIMA).upozorenja.some((u) => /unapred određen/.test(u)));

  // kupac se javi 16.12. (redovan rok 2 dana): 17.12. je i dalje jedini dan, ali kao zahtev za vlasnicu
  const kasno = proveriPrikupljeno({ ...PORUDZBINA, datum_isporuke: "2026-12-17" }, { ...SA_TERMINIMA, danas: "2026-12-16" });
  assert.deepEqual(kasno.fali, []);
  assert.equal(kasno.kratak_rok, true);
  const upozorenje = kasno.upozorenja.find((u) => /ZAHTEV/.test(u)) ?? "";
  assert.match(upozorenje, /unapred određen dan dostave za Novi Sad/);
  assert.doesNotMatch(upozorenje, /Najraniji datum po redovnom roku/);
});

test("termini: čišćenje unosa sa forme i čitanje iz baze", () => {
  const cisto = ocistiTermine([
    { datum: "2026-12-18", vazi_od: "2026-12-10", vazi_do: "2026-12-19", mesta: ["beograd", "Beograd", " zemun "] },
    { datum: "2026-12-17", vazi_od: "", vazi_do: "2026-12-15", mesta: ["novi sad"] }, // period se širi da obuhvati dan dostave
    { datum: "", vazi_od: "2026-12-10", vazi_do: "", mesta: [] }, // prazan red
    "nije red",
  ]);
  assert.deepEqual(cisto, [
    { datum: "2026-12-17", vazi_od: "2026-12-17", vazi_do: "2026-12-17", mesta: ["Novi Sad"] },
    { datum: "2026-12-18", vazi_od: "2026-12-10", vazi_do: "2026-12-19", mesta: ["Beograd", "Zemun"] },
  ]);
  assert.deepEqual(ocistiTermine(null), []);
  assert.deepEqual(ocistiTermine("x"), []);
  // iz baze: nepotpun red se preskače; sa forme: korisnica dobija poruku
  assert.deepEqual(ocistiTermine([{ datum: "2026-12-17", mesta: [] }, { datum: "17.12.", mesta: ["Beograd"] }]), []);
  assert.throws(() => ocistiTermine([{ datum: "2026-12-17", mesta: [] }], true), /nije izabrano nijedno mesto/);
  assert.throws(() => ocistiTermine([{ datum: "", vazi_do: "2026-12-19", mesta: ["Beograd"] }], true), /izaberi dan dostave/);

  // kroz podešavanja: forma čuva termine, a red iz baze bez tog polja daje prazan spisak
  const unos = ocistiPodesavanja({ termini_isporuke: [{ datum: "2026-12-17", vazi_od: "2026-12-10", vazi_do: "2026-12-19", mesta: ["Novi Sad"] }] });
  assert.deepEqual(unos.termini_isporuke, [{ datum: "2026-12-17", vazi_od: "2026-12-10", vazi_do: "2026-12-19", mesta: ["Novi Sad"] }]);
  assert.deepEqual(podesavanjaIzZapisa({}).termini_isporuke, []);
});
