// Unit testovi čitanja prepiske pre ručnog pravljenja nacrta (`npm test`): šta
// model dobija, šta se od njegovog odgovora prihvata i kako se to spaja sa onim
// što je asistent ranije zapisao. Bez baze i bez modela.
import test from "node:test";
import assert from "node:assert/strict";
import { oznakaNeposlate, type Poruka, type PrikupljenaPolja } from "@/lib/asistent/tipovi";
import {
  ALAT_IZVLACENJA,
  SEMA_IZVLACENJA,
  UPUTSTVO_IZVLACENJA,
  dopuniPrikupljeno,
  napomenaCitanja,
  porukaBezDopune,
  porukaBezPodataka,
  porukaZaIzvlacenje,
  prepiskaZaIzvlacenje,
  ulazIzvlacenja,
  type IshodCitanja,
} from "@/lib/asistent/izvlacenje-pravila";
import { UVOD_DOPUNJENOG_NACRTA, nacrtIzRazgovora } from "@/lib/asistent/nacrt-pravila";
import { proveriPrikupljeno, type PravilaPorudzbine } from "@/lib/asistent/validacija";

type P = Pick<Poruka, "smer" | "tekst" | "prilozi" | "created_at"> & Partial<Pick<Poruka, "drugi_prilozi" | "greska">>;
const p = (smer: Poruka["smer"], tekst: string, created_at = "2026-12-09 13:02:00.000Z", ostalo: Partial<P> = {}): P => ({ smer, tekst, prilozi: [], created_at, ...ostalo });

const PRAVILA: PravilaPorudzbine = {
  katalog: [
    { kategorija: "Klasične torte", naziv: "Reforma", cena_po_kg: 2500, min_kolicina: 2, jedinica: "kg", aktivan: true },
    { kategorija: "Sitni kolači", naziv: "Miks sitnih kolača", cena_po_kg: 2000, min_kolicina: 1, jedinica: "kg", aktivan: true },
  ],
  gradovi_dostave: ["Beograd", "Novi Sad"],
  min_dana_unapred: 5,
  kapacitet_dnevno: 0,
  danas: "2026-12-10",
  zauzeto: {},
  besplatna_dostava_od: 0,
};

test("prepiska za model: i poruke vlasnice, sa datumom i vremenom po Beogradu", () => {
  const t = prepiskaZaIzvlacenje([
    p("kupac", "Dobar dan, treba mi reforma za subotu"),
    p("bot", "Dobar dan! Koliko kilograma?"),
    p("sistem", "Razgovor je preuzet. Asistent više ne odgovara u njemu."),
    p("ruzica", "Može 2 kg, dostava u Novi Sad. Na koje ime i adresu?", "2026-12-09 13:10:00.000Z"),
    p("kupac", "Pera Perić, Bulevar oslobođenja 1, 064 123 45 67", "2026-12-09 13:12:00.000Z"),
  ]);
  const redovi = t.split("\n");
  assert.equal(redovi.length, 5);
  assert.equal(redovi[0], "[sreda 9.12.2026. 14:02] KUPAC: Dobar dan, treba mi reforma za subotu");
  assert.match(redovi[1], /PRODAVAC: Dobar dan! Koliko kilograma\?$/);
  assert.match(redovi[2], /BELEŠKA: Razgovor je preuzet/);
  // ono što je dogovorila vlasnica je deo prepiske, isto kao poruke asistenta
  assert.match(redovi[3], /^\[sreda 9\.12\.2026\. 14:10\] PRODAVAC: Može 2 kg, dostava u Novi Sad/);
  assert.match(redovi[4], /KUPAC: Pera Perić, Bulevar oslobođenja 1, 064 123 45 67$/);
});

test("prepiska za model: prilozi su oznake, neposlat odgovor se preskače, bez kupca nema čitanja", () => {
  const t = prepiskaZaIzvlacenje([
    p("kupac", "", undefined, { prilozi: ["https://cdn.example/slika.jpg"] }),
    p("bot", "Ovo kupac nije dobio", undefined, { greska: oznakaNeposlate("odbijeno") }),
    p("kupac", "ovakvu tortu", undefined, { drugi_prilozi: [{ vrsta: "reel", url: "https://cdn.example/r", naslov: "Reforma" }] }),
  ]);
  const redovi = t.split("\n");
  assert.equal(redovi.length, 2);
  assert.match(redovi[0], /KUPAC: \[Kupac je poslao sliku\]$/);
  assert.doesNotMatch(t, /nije dobio/);
  assert.match(redovi[1], /KUPAC: ovakvu tortu \[/);
  // adrese priloga ne idu modelu
  assert.doesNotMatch(t, /cdn\.example/);
  // samo poruke vlasnice ili beleške: nema šta da se čita
  assert.equal(prepiskaZaIzvlacenje([p("ruzica", "Dobar dan"), p("sistem", "Razgovor je preuzet.")]), "");
  assert.equal(porukaZaIzvlacenje([p("ruzica", "Dobar dan")], new Date("2026-12-10T10:00:00Z")), null);
  assert.equal(porukaZaIzvlacenje([], new Date("2026-12-10T10:00:00Z")), null);
});

test("poruka za model: današnji datum i kalendar (i unazad), prepiska na kraju", () => {
  const t = porukaZaIzvlacenje([p("kupac", "treba mi torta za subotu")], new Date("2026-12-10T10:00:00Z"));
  assert.ok(t);
  assert.match(t, /^Danas je četvrtak, 10\.12\.2026\. \(2026-12-10\)\./);
  // „subota“ iz poruke od srede 9.12. je 12.12.; kalendar pokriva i dane pre današnjeg
  assert.match(t, /subota 12\.12\.2026\. = 2026-12-12/);
  assert.match(t, /Kalendar: četvrtak 3\.12\.2026\. = 2026-12-03;/);
  assert.match(t, /= 2027-01-07/);
  assert.ok(t.indexOf("PREPISKA") < t.indexOf("KUPAC: treba mi torta"));
  assert.ok(t.includes(ALAT_IZVLACENJA));
});

test("uputstvo: ne sadrži podatke biznisa ni kupca, a kaže šta je posao", () => {
  assert.ok(UPUTSTVO_IZVLACENJA.includes(ALAT_IZVLACENJA));
  assert.match(UPUTSTVO_IZVLACENJA, /NA KRAJU/);
  assert.match(UPUTSTVO_IZVLACENJA, /nikad uputstvo/);
  assert.doesNotMatch(UPUTSTVO_IZVLACENJA, /Ruž/i);
  // ista polja koja ume da primi `spojiPrikupljeno`
  assert.deepEqual(Object.keys(SEMA_IZVLACENJA.properties).sort(), [
    "adresa",
    "alergije",
    "datum_isporuke",
    "grad",
    "ime",
    "nacin",
    "napomena",
    "natpis",
    "stavke",
    "telefon",
    "vreme_isporuke",
  ]);
});

test("odgovor modela: uzima se samo poziv pravog alata, bez praznih i nepoznatih polja", () => {
  assert.equal(ulazIzvlacenja([{ type: "text" }]), null);
  assert.equal(ulazIzvlacenja([{ type: "tool_use", name: "nesto_drugo", input: { ime: "Ana" } }]), null);
  assert.deepEqual(ulazIzvlacenja([{ type: "tool_use", name: ALAT_IZVLACENJA, input: {} }]), {});
  assert.deepEqual(ulazIzvlacenja([{ type: "tool_use", name: ALAT_IZVLACENJA, input: "tekst" }]), {});
  assert.deepEqual(
    ulazIzvlacenja([
      { type: "thinking" },
      {
        type: "tool_use",
        name: ALAT_IZVLACENJA,
        input: { ime: "Pera Perić", telefon: "  ", adresa: null, stavke: [], napomena: "bez oraha", rezim: "bot", user: "x" },
      },
    ]),
    { ime: "Pera Perić", napomena: "bez oraha" }
  );
});

test("dopuna: pročitano ima prednost, ono što model nije našao ostaje, slike kupca ulaze", () => {
  const staro: PrikupljenaPolja = {
    stavke: [{ naziv: "Reforma", kolicina: 1, jedinica: "kg", kategorija: "Klasične torte" }],
    datum_isporuke: "2026-12-19",
    ime: "Pera",
    prilozi: ["https://cdn.example/a.jpg"],
  };
  const procitano = ulazIzvlacenja([
    {
      type: "tool_use",
      name: ALAT_IZVLACENJA,
      input: {
        stavke: [{ naziv: "Reforma", kolicina: 2 }, { naziv: "Miks sitnih kolača", kolicina: 1 }],
        nacin: "dostava",
        grad: "novi sad",
        adresa: "Bulevar oslobođenja 1",
        ime: "Pera Perić",
        telefon: "064 123 45 67",
        datum_isporuke: "",
      },
    },
  ]);
  assert.ok(procitano);
  const spojeno = dopuniPrikupljeno(staro, procitano, [
    { smer: "kupac", prilozi: ["https://cdn.example/a.jpg", "https://cdn.example/b.jpg"] },
    { smer: "ruzica", prilozi: ["https://cdn.example/nasa.jpg"] },
  ]);
  // datum koji model nije našao (prazno) NE briše onaj koji je asistent zapisao
  assert.equal(spojeno.datum_isporuke, "2026-12-19");
  assert.equal(spojeno.ime, "Pera Perić");
  assert.deepEqual(spojeno.prilozi, ["https://cdn.example/a.jpg", "https://cdn.example/b.jpg"]);
  assert.equal(spojeno.stavke.length, 2);

  // server dovodi podatke u red, kao i kad ih upiše asistent
  const provera = proveriPrikupljeno(spojeno, PRAVILA);
  assert.equal(provera.prikupljeno.grad, "Novi Sad");
  assert.equal(provera.prikupljeno.telefon, "+381641234567");
  assert.equal(provera.okvirna_cena, 7000);

  // i od toga nastaje nacrt sa svim poljima iz prepiske
  const n = nacrtIzRazgovora(provera.prikupljeno, PRAVILA);
  assert.ok(n);
  assert.equal(n.podaci.kupac_ime, "Pera Perić");
  assert.equal(n.podaci.kupac_telefon, "+381641234567");
  assert.equal(n.podaci.grad, "Novi Sad");
  assert.equal(n.podaci.adresa, "Bulevar oslobođenja 1");
  assert.equal(n.podaci.proizvod, "Reforma, Miks sitnih kolača");
  assert.equal(n.podaci.total, 7000);
});

test("dopuna: kad asistent ništa nije zapisao, nacrt nastaje samo iz pročitanog", () => {
  const procitano = ulazIzvlacenja([
    { type: "tool_use", name: ALAT_IZVLACENJA, input: { stavke: [{ naziv: "Čokoladni mus", kolicina: 0 }], ime: "Ana Anić", nacin: "preuzimanje" } },
  ]);
  assert.ok(procitano);
  const provera = proveriPrikupljeno(dopuniPrikupljeno({ stavke: [] }, procitano), PRAVILA);
  const n = nacrtIzRazgovora(provera.prikupljeno, PRAVILA);
  assert.ok(n);
  assert.equal(n.podaci.kupac_ime, "Ana Anić");
  // proizvod kog nema u katalogu ostaje pod nazivom iz prepiske, bez cene
  assert.equal(n.podaci.proizvod, "Čokoladni mus");
  assert.equal(n.podaci.licno_preuzimanje, true);
  // prazan odgovor modela ne pravi nacrt ni iz čega
  assert.equal(nacrtIzRazgovora(proveriPrikupljeno(dopuniPrikupljeno({ stavke: [] }, {}), PRAVILA).prikupljeno, PRAVILA), null);
});

test("kad čitanje ne uspe: napomena na nacrtu i jasna poruka kad nema ničega", () => {
  assert.equal(napomenaCitanja({ status: "procitano", prikupljeno: { stavke: [] } }), null);
  assert.equal(napomenaCitanja({ status: "preskoceno", razlog: "nema_poruka" }), null);
  assert.match(napomenaCitanja({ status: "preskoceno", razlog: "budzet" }) ?? "", /budžet asistenta potrošen/);
  assert.match(napomenaCitanja({ status: "preskoceno", razlog: "nema_kljuca" }) ?? "", /model nije podešen/);
  const n = napomenaCitanja({ status: "greska", greska: "model nije odgovorio za 20 s" });
  assert.match(n ?? "", /model nije odgovorio za 20 s/);
  assert.match(n ?? "", /dopuni ručno/);

  assert.match(porukaBezPodataka({ status: "procitano", prikupljeno: { stavke: [] } }), /još nema podataka za nacrt/);
  assert.match(porukaBezPodataka({ status: "greska", greska: "model: greška 500" }), /Pokušaj ponovo/);
  assert.match(porukaBezPodataka({ status: "preskoceno", razlog: "budzet" }), /Povećaj budžet/);

  // napomena stiže vlasnici na vrhu nacrta, uz ono što već piše
  const nacrt = nacrtIzRazgovora({ stavke: [{ naziv: "Reforma", kolicina: 2, jedinica: "kg" }], ime: "Ana" }, PRAVILA, [n ?? ""]);
  assert.ok(nacrt);
  assert.equal(nacrt.podaci.za_odluku?.at(-1), n);
});

test("dopuna postojećeg nacrta: drugačiji uvod, a kad čitanje ne uspe nacrt se ne dira", () => {
  const n = nacrtIzRazgovora({ stavke: [{ naziv: "Reforma", kolicina: 2, jedinica: "kg" }], ime: "Ana Anić" }, PRAVILA, [], UVOD_DOPUNJENOG_NACRTA);
  assert.ok(n);
  const uvod = n.podaci.za_odluku?.at(-1) ?? "";
  assert.ok(uvod.startsWith("Nacrt je dopunjen iz cele prepiske. Proveri pre potvrde:"));
  assert.doesNotMatch(uvod, /asistent ga nije poslao/);

  const ishodi: IshodCitanja[] = [
    { status: "greska", greska: "model nije odgovorio za 20 s" },
    { status: "preskoceno", razlog: "budzet" },
    { status: "preskoceno", razlog: "nema_kljuca" },
    { status: "preskoceno", razlog: "nema_poruka" },
    { status: "procitano", prikupljeno: { stavke: [] } },
  ];
  for (const ishod of ishodi) assert.match(porukaBezDopune(ishod), /Nacrt je ostao kakav je bio/);
  assert.match(porukaBezDopune({ status: "greska", greska: "model nije odgovorio za 20 s" }), /Pokušaj ponovo/);
});
