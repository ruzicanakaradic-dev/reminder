import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import type { AsistentPodesavanja, Razgovor } from "@/lib/asistent/tipovi";
import { izmeniRazgovor, nacrtNaCekanju, napraviNacrt, upisiPoruku } from "@/lib/asistent/db";
import { obavestiONacrtu } from "@/lib/asistent/obavestenja";
import {
  aktivniTermini,
  danasBeograd,
  danUNedelji,
  danZaKupca,
  dodajDane,
  nacrtIzPrikupljenog,
  proveriDatum,
  proveriPrikupljeno,
  razlogTermina,
  rokPotvrde,
  spojiPrikupljeno,
  type DeloviPrikupljenog,
  type PravilaPorudzbine,
  type ProveraPrikupljenog,
} from "@/lib/asistent/validacija";

// Alati koje model sme da pozove (docs/asistent-spec.md §3). Model NEMA
// pristup bazi: dobija samo ova četiri alata, a svaki proverava pravila u
// kodu (validacija.ts) i vraća kratak JSON koji model prenosi kupcu.
//
// Alat za predaju se zove `predaj_vlasnici` (u spec-u `predaj_ruzici`), jer
// kod ne sme da zakuca jednu korisnicu.

export const ALATI: Anthropic.Tool[] = [
  {
    name: "proveri_datum",
    description:
      "Proverava da li porudžbina može za traženi datum (rok unapred i popunjenost dana). " +
      "Pozovi čim kupac pomene datum ili dan, pre nego što išta obećaš. " +
      "Vraća ok; ako ne može, razlog (prosao, pun) i najraniji mogući datum. " +
      "Ako je rok kraći od redovnog, vraća zahtev=true: porudžbina može samo kao zahtev koji odobrava vlasnica. " +
      "Za dostavu pošalji i mesto, ako ga znaš: za neka mesta dan dostave može biti unapred određen (razlog termin).",
    input_schema: {
      type: "object",
      properties: {
        datum: { type: "string", description: "Datum isporuke u obliku YYYY-MM-DD (uzmi ga iz kalendara u delu DANAS)." },
        grad: { type: "string", description: "Mesto dostave, ako ga je kupac rekao. Izostavi za lično preuzimanje." },
      },
      required: ["datum"],
    },
  },
  {
    name: "sacuvaj_podatke",
    description:
      "Čuva podatke o porudžbini koje je kupac rekao i proverava ih (katalog, najmanja količina, datum, grad, telefon). " +
      "Pozovi čim saznaš bilo koji podatak; pošalji SAMO polja koja je kupac upravo rekao ili promenio, sva odjednom. " +
      "Vraća šta je sačuvano, šta još fali, upozorenja, zahteve o kojima odlučuje vlasnica i okvirnu cenu. " +
      "Cenu nikad ne računaj sam: koristi okvirna_cena odavde.",
    input_schema: {
      type: "object",
      properties: {
        stavke: {
          type: "array",
          description: "KOMPLETNA lista proizvoda u porudžbini (zamenjuje prethodnu listu). Izostavi ako se proizvodi nisu menjali.",
          items: {
            type: "object",
            properties: {
              naziv: { type: "string", description: "Naziv proizvoda iz kataloga." },
              kategorija: { type: "string", description: "Kategorija iz kataloga; obavezno kad isti naziv postoji u više kategorija." },
              kolicina: { type: "number", description: "Količina u jedinici iz kataloga (kg, broj kutija ili broj komada). 0 ako kupac još nije rekao." },
            },
            required: ["naziv", "kolicina"],
          },
        },
        datum_isporuke: { type: "string", description: "YYYY-MM-DD" },
        vreme_isporuke: { type: "string", description: "Željeno vreme, npr. „oko 17h“." },
        nacin: { type: "string", enum: ["dostava", "preuzimanje"] },
        grad: { type: "string", description: "Grad dostave." },
        adresa: { type: "string", description: "Ulica i broj za dostavu." },
        ime: { type: "string", description: "Ime i prezime kupca, onako kako ih je kupac napisao (ne u vokativu: „Pera Perić“, ne „Pero“)." },
        telefon: { type: "string" },
        natpis: { type: "string", description: "Natpis na torti." },
        napomena: { type: "string", description: "Ostale želje kupca." },
        alergije: { type: "string", description: "Šta je kupac rekao o alergijama ili intolerancijama." },
      },
    },
  },
  {
    name: "posalji_na_potvrdu",
    description:
      "Šalje nacrt porudžbine vlasnici na potvrdu. Pozovi TEK kad sacuvaj_podatke vrati praznu listu „fali“ " +
      "i kupac potvrdi kratak rezime. Ovo NE potvrđuje porudžbinu: vraća rok u kom kupac može da očekuje odgovor.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "predaj_vlasnici",
    description:
      "Predaje razgovor vlasnici biznisa, koja nastavlja lično. Posle ovoga ti više ne odgovaraš u ovom razgovoru. " +
      "Koristi po pravilima iz dela „PREDAJ VLASNICI“.",
    input_schema: {
      type: "object",
      properties: {
        razlog: { type: "string", description: "Jedna rečenica za vlasnicu: zašto predaješ i šta kupac želi." },
      },
      required: ["razlog"],
    },
  },
];

// Sve što alatima treba za jednu obradu razgovora. `razgovor.prikupljeno` i
// polja ispod linije se menjaju dok petlja traje; mozak ih čita na kraju.
export type KontekstAlata = {
  userId: string;
  razgovor: Razgovor;
  podesavanja: AsistentPodesavanja;
  besplatna_dostava_od: number;
  zauzeto: Record<string, number>; // datum → broj porudžbina + nacrta (za kapacitet)
  sada: Date;
  test: boolean; // test chat: nacrt se označava kao TEST
  // ── stanje koje alati menjaju ──
  nacrtPoslat: boolean; // za ovaj razgovor već postoji nacrt na čekanju
  nacrtId: string | null; // nacrt napravljen u OVOJ obradi
  predato: string | null; // razlog predaje vlasnici, ako je bilo predaje
};

export type RezultatAlata = { rezultat: Record<string, unknown>; greska: boolean };

function pravila(k: KontekstAlata): PravilaPorudzbine {
  return {
    katalog: k.podesavanja.katalog,
    gradovi_dostave: k.podesavanja.gradovi_dostave,
    termini_isporuke: k.podesavanja.termini_isporuke,
    min_dana_unapred: k.podesavanja.min_dana_unapred,
    kapacitet_dnevno: k.podesavanja.kapacitet_dnevno,
    danas: danasBeograd(k.sada),
    zauzeto: k.zauzeto,
    besplatna_dostava_od: k.besplatna_dostava_od,
  };
}

// "2026-12-12" → "2026-12-12 (subota)": model ne mora da računa dan u nedelji.
const saDanom = (d: string | null | undefined): string | null => (d ? `${d} (${danUNedelji(d)})` : null);

// Provera prikupljenog → ono što model treba da vidi (bez internih brojeva).
export function zaModel(p: ProveraPrikupljenog, k: Pick<KontekstAlata, "podesavanja">): Record<string, unknown> {
  // Slike idu u nacrt, modelu ne trebaju.
  const prikupljeno: Record<string, unknown> = { ...p.prikupljeno };
  delete prikupljeno.prilozi;
  // Neprepoznate proizvode model već vidi u „fali“; ovo je zapis za vlasnicu.
  delete prikupljeno.nepoznate_stavke;
  const rez: Record<string, unknown> = {
    prikupljeno,
    fali: p.fali.map((f) => `${f.polje}: ${f.razlog}`),
    upozorenja: p.upozorenja,
    okvirna_cena: p.okvirna_cena,
    cena_napomena: p.okvirna_cena != null ? "RSD, zbir proizvoda bez dostave; konačnu cenu potvrđuje vlasnica" : null,
    spremno_za_potvrdu: p.fali.length === 0,
  };
  if (p.za_odluku.length) rez.zahtevi_za_vlasnicu = p.za_odluku;
  if (p.besplatna_dostava) rez.dostava = "besplatna (porudžbina je iznad praga)";
  if (p.prikupljeno.nacin === "preuzimanje" && k.podesavanja.licno_preuzimanje_adresa) {
    // Šta ovde piše odlučuje vlasnica (samo mesto ili cela adresa); model ne dodaje ništa.
    rez.mesto_preuzimanja = k.podesavanja.licno_preuzimanje_adresa;
    rez.mesto_preuzimanja_napomena = "Kupcu prenesi tačno ovo, bez dodavanja ulice, broja ili opisa. Tačnu adresu, ako je ovde nema, šalje vlasnica uz potvrdu porudžbine.";
  }
  return rez;
}

const DANA_NAJDALJE = 365;

const tekstIli = (v: unknown): string => (typeof v === "string" ? v.trim().slice(0, 60) : "");

async function proveriDatumAlat(ulaz: Record<string, unknown>, k: KontekstAlata): Promise<RezultatAlata> {
  const p = pravila(k);
  const r = proveriDatum(ulaz.datum, p);
  const datum = typeof ulaz.datum === "string" ? ulaz.datum : "";
  if (!r.ok) {
    const poruke: Record<string, string> = {
      neispravan: "Datum nije u obliku YYYY-MM-DD. Uzmi ga iz kalendara u delu DANAS i pozovi ponovo.",
      prosao: "Taj datum je prošao.",
      pun: "Taj dan je popunjen.",
    };
    return {
      greska: false,
      rezultat: {
        ok: false,
        razlog: r.razlog,
        poruka: poruke[r.razlog ?? "neispravan"],
        najraniji_moguci: saDanom(r.najraniji_moguci),
        ...(r.sledeci_slobodan !== undefined ? { sledeci_slobodan: saDanom(r.sledeci_slobodan) } : {}),
      },
    };
  }
  // Određeni dani dostave: mesto iz poziva, ili ono koje je kupac već rekao (osim za preuzimanje).
  const sacuvano = k.razgovor.prikupljeno;
  const mesto = tekstIli(ulaz.grad) || (sacuvano.nacin !== "preuzimanje" ? sacuvano.grad ?? "" : "");
  const preuzimanje = !tekstIli(ulaz.grad) && sacuvano.nacin === "preuzimanje";
  if (mesto) {
    const razlog = razlogTermina(p.termini_isporuke, mesto, datum, p.danas);
    if (razlog) return { greska: false, rezultat: { ok: false, razlog: "termin", poruka: razlog } };
  }
  // Mesto još nije poznato: model treba da zna da datum zavisi od mesta dostave.
  const zavisiOdMesta =
    !mesto && !preuzimanje
      ? aktivniTermini(p.termini_isporuke, p.danas).filter((t) => t.vazi_od <= datum && datum <= t.vazi_do && t.datum !== datum)
      : [];
  const napomenaTermina = zavisiOdMesta.length
    ? {
        napomena:
          "Važi za lično preuzimanje i za mesta bez određenog dana. Za dostavu u ova mesta dan je unapred određen: " +
          zavisiOdMesta.map((t) => `${t.mesta.join(", ")} → ${danZaKupca(t.datum)}`).join("; ") +
          ". Pitaj kupca za mesto dostave pre nego što potvrdiš datum.",
      }
    : {};
  if (r.razlog === "kratak_rok") {
    return {
      greska: false,
      rezultat: {
        ok: true,
        zahtev: true,
        datum: saDanom(datum),
        stanje: "kraći rok od redovnog",
        poruka:
          `Redovno se poručuje najmanje ${p.min_dana_unapred} dana unapred. Za ovaj datum porudžbina može samo kao ZAHTEV: ` +
          "vlasnica odlučuje da li može da je uklopi. Kupcu to reci jasno, ništa ne obećavaj i pomeni najraniji datum po redovnom roku.",
        najraniji_redovan: saDanom(r.najraniji_moguci),
        ...napomenaTermina,
      },
    };
  }
  return {
    greska: false,
    rezultat: {
      ok: true,
      datum: saDanom(datum),
      stanje: r.razlog === "gusto" ? "još ima mesta (dan se popunjava)" : "slobodno",
      ...(datum > dodajDane(p.danas, DANA_NAJDALJE)
        ? { upozorenje: "Datum je više od godinu dana unapred. Proveri sa kupcem da li je godina tačna." }
        : {}),
      ...napomenaTermina,
    },
  };
}

async function sacuvajPodatkeAlat(ulaz: Record<string, unknown>, k: KontekstAlata): Promise<RezultatAlata> {
  if (k.nacrtPoslat) {
    return {
      greska: true,
      rezultat: {
        ok: false,
        poruka: "Porudžbina je već poslata vlasnici na potvrdu i ne može se menjati odavde. Ako kupac želi izmenu, pozovi predaj_vlasnici.",
      },
    };
  }
  const spojeno = spojiPrikupljeno(k.razgovor.prikupljeno, ulaz as DeloviPrikupljenog);
  const provera = proveriPrikupljeno(spojeno, pravila(k));
  await izmeniRazgovor(k.userId, k.razgovor.id, { prikupljeno: provera.prikupljeno });
  k.razgovor.prikupljeno = provera.prikupljeno;
  return { greska: false, rezultat: { ok: true, ...zaModel(provera, k) } };
}

async function posaljiNaPotvrduAlat(k: KontekstAlata): Promise<RezultatAlata> {
  const rok_potvrde = rokPotvrde(k.podesavanja, k.sada);
  // Provera u bazi, ne samo u kontekstu: nacrt je mogao da nastane u prethodnoj obradi.
  if (k.nacrtPoslat || (await nacrtNaCekanju(k.userId, k.razgovor.id))) {
    k.nacrtPoslat = true;
    return { greska: false, rezultat: { ok: true, vec_poslato: true, rok_potvrde, poruka: "Nacrt je već kod vlasnice. Ne šalji ponovo." } };
  }
  const provera = proveriPrikupljeno(k.razgovor.prikupljeno, pravila(k));
  if (provera.fali.length > 0) {
    return {
      greska: true,
      rezultat: { ok: false, poruka: "Nacrt nije poslat: još nešto fali ili nije u redu.", fali: provera.fali.map((f) => `${f.polje}: ${f.razlog}`) },
    };
  }
  const podaci = nacrtIzPrikupljenog(provera.prikupljeno, k.podesavanja.katalog, danasBeograd(k.sada), provera.za_odluku);
  const nacrt = await napraviNacrt(k.userId, k.razgovor.id, k.test ? { ...podaci, test: true } : podaci, provera.okvirna_cena);
  k.nacrtPoslat = true;
  k.nacrtId = nacrt.id;
  // Vlasnica odmah saznaje da nacrt čeka. Test nacrt ne šalje obaveštenje.
  if (!k.test) await obavestiONacrtu(k.userId, nacrt.id, podaci);
  return {
    greska: false,
    rezultat: {
      ok: true,
      rok_potvrde,
      poruka:
        "Nacrt je poslat vlasnici. Porudžbina JOŠ NIJE potvrđena: kupcu reci da je poslata na potvrdu i kada može da očekuje odgovor." +
        (provera.za_odluku.length
          ? " U nacrtu su i zahtevi o kojima odlučuje vlasnica (kraći rok, mesto dostave ili velika količina): kupcu reci da odgovor na to nije unapred siguran."
          : ""),
    },
  };
}

async function predajVlasniciAlat(ulaz: Record<string, unknown>, k: KontekstAlata): Promise<RezultatAlata> {
  const razlog = (typeof ulaz.razlog === "string" ? ulaz.razlog.trim() : "").slice(0, 500) || "bez navedenog razloga";
  await izmeniRazgovor(k.userId, k.razgovor.id, { rezim: "ruzica", rezim_do: null });
  await upisiPoruku(k.userId, k.razgovor.id, { smer: "sistem", tekst: `Asistent je predao razgovor: ${razlog}` });
  k.razgovor.rezim = "ruzica";
  k.predato = razlog;
  return {
    greska: false,
    rezultat: { ok: true, poruka: "Razgovor je predat. Kupcu u jednoj kratkoj poruci reci da će mu se javiti lično, i ne postavljaj nova pitanja." },
  };
}

// Izvršava jedan poziv alata. Nikad ne baca grešku zbog lošeg unosa modela:
// vraća je kao rezultat (greska: true), da model može da se ispravi.
export async function izvrsiAlat(ime: string, ulaz: unknown, k: KontekstAlata): Promise<RezultatAlata> {
  const u = ulaz && typeof ulaz === "object" && !Array.isArray(ulaz) ? (ulaz as Record<string, unknown>) : {};
  if (k.predato && ime !== "predaj_vlasnici") {
    return { greska: true, rezultat: { ok: false, poruka: "Razgovor je već predat vlasnici. Samo kratko obavesti kupca." } };
  }
  switch (ime) {
    case "proveri_datum":
      return proveriDatumAlat(u, k);
    case "sacuvaj_podatke":
      return sacuvajPodatkeAlat(u, k);
    case "posalji_na_potvrdu":
      return posaljiNaPotvrduAlat(k);
    case "predaj_vlasnici":
      return predajVlasniciAlat(u, k);
    default:
      return { greska: true, rezultat: { ok: false, poruka: `Alat „${ime}“ ne postoji.` } };
  }
}
