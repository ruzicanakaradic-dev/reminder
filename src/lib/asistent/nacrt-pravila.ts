// Čista pravila ekrana nacrta (docs/asistent-spec.md §6, F3) — bez baze i mreže,
// pa se testiraju sa `npm test`. Ovde je sve što odlučuje ŠTA od nacrta postaje
// porudžbina i šta se kupcu javlja; `nacrti.ts` samo čita i upisuje.

import { KorisnickaGreska } from "@/lib/greske";
import { STATUS_ORDER, type Order, type OrderInput } from "@/lib/types";
import { OZNAKA_JEDINICE, type Kanal, type NacrtPodaci, type PrikupljenaPolja, type PrikupljenaStavka } from "@/lib/asistent/tipovi";
import {
  DANA_PRETRAGE,
  datumZaKupca,
  dodajDane,
  jeDatum,
  nacrtIzPrikupljenog,
  nadjiProizvod,
  proveriPrikupljeno,
  trenutak,
  type PravilaDatuma,
  type PravilaPorudzbine,
} from "@/lib/asistent/validacija";

// ── Test nacrt ─────────────────────────────────────────────────────

// Nacrt iz test chata: nosi oznaku TEST i NE SME da postane porudžbina.
// Gleda se i oznaka u podacima i kanal razgovora — dovoljno je jedno od ta dva.
export function jeTestNacrt(podaci: Pick<NacrtPodaci, "test"> | null, kanal: Kanal | null): boolean {
  return podaci?.test === true || kanal === "web_test";
}

// ── Nacrt → forma ──────────────────────────────────────────────────

// Nacrt u obliku koji prima OrderForm. `id` je prazan: forma ga tada tretira
// kao NOVU porudžbinu (sama računa kilometražu i predlog cene dostave).
// Stavka bez težine (komadna, npr. box) nosi samo `total` — forma ga čuva.
export function nacrtKaoPorudzbina(podaci: NacrtPodaci): Order {
  const stavke = (podaci.items ?? []).filter((i) => (i.naziv ?? "").trim());
  return {
    id: "",
    redni_broj: 0,
    customer_id: null,
    kupac_ime: podaci.kupac_ime ?? "",
    kupac_telefon: podaci.kupac_telefon ?? null,
    datum_porudzbine: podaci.datum_porudzbine ?? "",
    datum_isporuke: podaci.datum_isporuke ?? "",
    vreme_isporuke: podaci.vreme_isporuke ?? null,
    proizvod: podaci.proizvod ?? "",
    opis: podaci.opis ?? null,
    napomena: podaci.napomena ?? null,
    slika: null, // slike kupca su prilozi razgovora, ne slika primera na porudžbini
    tezina_kg: podaci.tezina_kg ?? null,
    cena_po_kg: podaci.cena_po_kg ?? null,
    total: podaci.total ?? null,
    adresa: podaci.adresa ?? null,
    grad: podaci.grad ?? null,
    dekoracija_cena: podaci.dekoracija_cena ?? null,
    licno_preuzimanje: podaci.licno_preuzimanje === true,
    stari_put: podaci.stari_put === true,
    transport_km: null,
    transport_litara: null,
    transport_gorivo: null,
    transport_amortizacija: null,
    transport_putarina: null,
    transport_predlog: null,
    transport_cena: null,
    status: "primljena",
    reminded_2d: false,
    reminded_1d: false,
    reminded_0d: false,
    reminded_2h: false,
    created_at: "",
    updated_at: "",
    items: stavke.map((i, redosled) => ({
      id: "",
      order_id: "",
      redosled,
      naziv: i.naziv,
      tezina_kg: i.tezina_kg ?? null,
      cena_po_kg: i.cena_po_kg ?? null,
      total: i.total ?? null,
    })),
  };
}

// ── Forma → porudžbina ─────────────────────────────────────────────

export const OZNAKA_ASISTENTA = "Iz DM asistenta";

function saOznakom(napomena: string | null | undefined): string {
  const tekst = (napomena ?? "").trim();
  if (tekst.includes(OZNAKA_ASISTENTA)) return tekst;
  return tekst ? `${tekst}\n${OZNAKA_ASISTENTA}` : OZNAKA_ASISTENTA;
}

// Ono što ide u postojeći saveOrder() kad vlasnica potvrdi nacrt. Polazi od
// onoga što je ONA poslala sa forme (ne od sačuvanog JSON-a), i prepisuje samo
// poznata polja porudžbine: `za_odluku`, `prilozi` i `test` tako ne mogu da uđu.
// `id` se uvek izbacuje — potvrda nacrta pravi NOVU porudžbinu, nikad ne menja postojeću.
export function unosZaPotvrdu(forma: OrderInput): OrderInput {
  const stavke = (forma.items ?? [])
    .filter((i) => (i.naziv ?? "").trim())
    .map((i) => ({ naziv: i.naziv, tezina_kg: i.tezina_kg ?? null, cena_po_kg: i.cena_po_kg ?? null, total: i.total ?? null }));
  if (!forma.kupac_ime?.trim()) throw new KorisnickaGreska("Ime kupca je obavezno.");
  if (stavke.length === 0) throw new KorisnickaGreska("Dodaj bar jedan proizvod (kolač).");
  if (!jeDatum(forma.datum_isporuke)) throw new KorisnickaGreska("Datum isporuke je obavezan.");
  return {
    kupac_ime: forma.kupac_ime.trim(),
    kupac_telefon: forma.kupac_telefon ?? null,
    datum_porudzbine: forma.datum_porudzbine,
    datum_isporuke: forma.datum_isporuke,
    vreme_isporuke: forma.vreme_isporuke ?? null,
    proizvod: stavke.map((i) => i.naziv).join(", "),
    opis: forma.opis ?? null,
    napomena: saOznakom(forma.napomena),
    slika: forma.slika ?? null,
    adresa: forma.adresa ?? null,
    grad: forma.grad ?? null,
    dekoracija_cena: forma.dekoracija_cena ?? null,
    licno_preuzimanje: forma.licno_preuzimanje === true,
    stari_put: forma.stari_put === true,
    transport_km: forma.transport_km ?? null,
    transport_putarina: forma.transport_putarina ?? null,
    transport_cena: forma.transport_cena ?? null,
    status: STATUS_ORDER.includes(forma.status) ? forma.status : "primljena",
    items: stavke,
  };
}

// ── Poruke kupcu ───────────────────────────────────────────────────

export type PodaciZaSablon = { ime?: string | null; datum?: string | null; proizvod?: string | null };

// Popunjava šablon iz podešavanja ({ime}, {datum}, {proizvod}). Prazan podatak
// ne ostavlja rupu u rečenici („Poštovani , …“).
export function popuniSablon(sablon: string, p: PodaciZaSablon): string {
  const ime = (p.ime ?? "").trim();
  const proizvod = (p.proizvod ?? "").trim();
  const datum = p.datum && jeDatum(p.datum) ? datumZaKupca(p.datum) : "";
  return sablon
    .replace(/[ \t]*\{ime\}/g, (m) => (ime ? m.replace("{ime}", ime) : ""))
    .replace(/\{datum\}/g, datum)
    .replace(/\{proizvod\}/g, proizvod)
    .replace(/\(\s*\)/g, "") // "({proizvod})" bez proizvoda
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([,.!?])/g, "$1")
    .trim();
}

export type RazlogOdbijanja = "datum" | "ne_radimo" | "drugo";

export const RAZLOZI_ODBIJANJA: { id: RazlogOdbijanja; naziv: string }[] = [
  { id: "datum", naziv: "Datum je popunjen" },
  { id: "ne_radimo", naziv: "Ne radimo to" },
  { id: "drugo", naziv: "Drugo" },
];

export const MAX_RAZLOG = 500;
export const MAX_PORUKA_KUPCU = 1500;

// Razlog koji se upisuje na nacrt (`razlog_odbijanja`). Kod „drugo“ je tekst obavezan.
export function tekstRazloga(razlog: unknown, tekst: unknown): string {
  const stavka = RAZLOZI_ODBIJANJA.find((r) => r.id === razlog);
  if (!stavka) throw new KorisnickaGreska("Izaberi razlog odbijanja.");
  const dodatak = typeof tekst === "string" ? tekst.trim().slice(0, MAX_RAZLOG) : "";
  if (stavka.id === "drugo") {
    if (!dodatak) throw new KorisnickaGreska("Upiši razlog odbijanja.");
    return dodatak;
  }
  return dodatak ? `${stavka.naziv}: ${dodatak}` : stavka.naziv;
}

// Najbliži slobodan dan po redovnom roku koji NIJE odbijeni datum (kad se
// odbija zbog termina, kupcu se nudi drugi). null = nema ga u narednih 60 dana.
export function predlogDatuma(odbijeni: string | null | undefined, p: PravilaDatuma): string | null {
  const od = dodajDane(p.danas, Math.max(0, p.min_dana_unapred));
  for (let i = 0; i <= DANA_PRETRAGE; i++) {
    const d = dodajDane(od, i);
    if (d === odbijeni) continue;
    if (p.kapacitet_dnevno <= 0 || (p.zauzeto[d] ?? 0) < p.kapacitet_dnevno) return d;
  }
  return null;
}

// Poruka kupcu kad se nacrt odbije: šablon iz podešavanja, a kad je razlog
// termin, uz predlog najbližeg slobodnog dana.
export function porukaOdbijanja(sablon: string, p: PodaciZaSablon, predlog: string | null): string {
  const osnova = popuniSablon(sablon, p);
  if (!predlog) return osnova;
  return `${osnova}\nNajbliži slobodan termin je ${datumZaKupca(predlog)}`.trim();
}

// ── Nacrt koji vlasnica pravi sama, iz razgovora ───────────────────
// Asistent šalje nacrt samo kad je SVE prikupljeno i po pravilima. Kad razgovor
// preda vlasnici (ili stane na pola), ono što je do tada prikupio ostaje u
// razgovoru. Od toga vlasnica pravi nacrt jednim dodirom, dopuni ga na ekranu
// nacrta i potvrdi kao i svaki drugi. Zato ovde ništa nije obavezno osim da
// nečeg ima: šta fali piše na vrhu nacrta (`za_odluku`), a konačnu proveru radi
// forma porudžbine pri potvrdi.

const NAZIV_POLJA: Record<string, string> = {
  stavke: "proizvod i količina",
  datum_isporuke: "datum isporuke",
  nacin: "dostava ili lično preuzimanje",
  grad: "grad",
  adresa: "adresa",
  ime: "ime kupca",
  telefon: "telefon",
};

const cist = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

// Ima li u razgovoru ičeg od čega može da se napravi nacrt.
export function imaPrikupljenog(p: PrikupljenaPolja | null | undefined): boolean {
  if (!p) return false;
  return sveStavke(p).length > 0 || Boolean(cist(p.datum_isporuke) || cist(p.ime) || cist(p.telefon));
}

// Proizvodi iz kataloga, pa oni koje server nije prepoznao (vidi `nepoznate_stavke`).
function sveStavke(p: PrikupljenaPolja): PrikupljenaStavka[] {
  const nepoznate = Array.isArray(p.nepoznate_stavke) ? p.nepoznate_stavke.filter((s) => s && cist(s.naziv)) : [];
  return [...(p.stavke ?? []), ...nepoznate];
}

const kolicina = (s: PrikupljenaStavka): string => (s.kolicina > 0 ? ` ${String(s.kolicina).replace(".", ",")} ${OZNAKA_JEDINICE[s.jedinica] ?? ""}`.trimEnd() : "");

// „Reforma 2 kg · 12.12.2026. · lično preuzimanje · Ana“ — za karticu na ekranu razgovora.
export function sazetakPrikupljenog(p: PrikupljenaPolja | null | undefined): string {
  if (!p) return "";
  const datum = cist(p.datum_isporuke);
  return [
    sveStavke(p).map((s) => `${s.naziv}${kolicina(s)}`).join(", "),
    datum && jeDatum(datum) ? datumZaKupca(datum) : "",
    p.nacin === "preuzimanje" ? "lično preuzimanje" : p.nacin === "dostava" ? ["dostava", cist(p.grad)].filter(Boolean).join(" ") : "",
    cist(p.ime),
  ]
    .filter(Boolean)
    .join(" · ");
}

// Prikupljeni podaci → nacrt, i kad nisu potpuni. Cene su iz kataloga; proizvod
// kog nema u katalogu ostaje pod nazivom iz razgovora, bez cene (upisuje je vlasnica).
// null = nema od čega da se pravi. `napomene` idu vlasnici uz nacrt (npr. da
// prepiska nije mogla ponovo da se pročita, pa podaci možda nisu potpuni).
// `uvod` kaže odakle je nacrt: napravljen ručno, ili postojeći dopunjen iz prepiske.
export const UVOD_RUCNOG_NACRTA = "Nacrt je napravljen ručno iz razgovora, asistent ga nije poslao.";
export const UVOD_DOPUNJENOG_NACRTA = "Nacrt je dopunjen iz cele prepiske.";

export function nacrtIzRazgovora(
  prikupljeno: PrikupljenaPolja,
  pravila: PravilaPorudzbine,
  napomene: string[] = [],
  uvod: string = UVOD_RUCNOG_NACRTA
): { podaci: NacrtPodaci; okvirna_cena: number | null } | null {
  if (!imaPrikupljenog(prikupljeno)) return null;
  const provera = proveriPrikupljeno(prikupljeno, pravila);
  let bezCene = false;
  const stavke: PrikupljenaStavka[] = sveStavke(prikupljeno).map((s) => {
    const nadjeno = nadjiProizvod(pravila.katalog, s.naziv, s.kategorija);
    const k = nadjeno.vrsta === "nadjen" ? nadjeno.stavka : null;
    const kol = Number.isFinite(s.kolicina) && s.kolicina > 0 ? s.kolicina : 0;
    if (!k) bezCene = true;
    return k ? { naziv: k.naziv, kategorija: k.kategorija, kolicina: kol, jedinica: k.jedinica } : { ...s, kolicina: kol };
  });
  // Neispravan datum ne ide u formu (polje za datum ga ne bi ni prikazalo), a
  // prošao ni u nacrt: nacrt sa prošlim datumom cron odmah označi kao istekao.
  const datum = cist(prikupljeno.datum_isporuke);
  const polja: PrikupljenaPolja = { ...provera.prikupljeno, stavke, datum_isporuke: jeDatum(datum) && datum >= pravila.danas ? datum : undefined };
  // Proizvod koji nije iz kataloga nema cenu: i to je za proveru, makar asistent ništa drugo nije zamerio.
  const fali = [...new Set([...(bezCene ? ["stavke"] : []), ...provera.fali.map((f) => f.polje)].map((polje) => NAZIV_POLJA[polje] ?? polje))];
  const zaOdluku = [
    ...provera.za_odluku,
    fali.length ? `${uvod} Proveri pre potvrde: ${fali.join(", ")}.` : uvod,
    ...napomene.filter(Boolean),
  ];
  const podaci = nacrtIzPrikupljenog(polja, pravila.katalog, pravila.danas, zaOdluku);
  // Stavka bez količine: ostaje samo naziv (i cena po jedinici), bez „× 0“ i bez iznosa 0.
  const items = (podaci.items ?? []).map((i, n) => (stavke[n].kolicina > 0 ? i : { ...i, naziv: stavke[n].naziv, tezina_kg: null, total: null }));
  return {
    podaci: { ...podaci, items, proizvod: items.map((i) => i.naziv).join(", ") },
    okvirna_cena: provera.okvirna_cena,
  };
}

// Kratak opis nacrta za push obaveštenje i karticu („Ana · Reforma · 12.12.2026.“).
export function sazetakNacrta(podaci: Pick<NacrtPodaci, "kupac_ime" | "proizvod" | "datum_isporuke"> | null): string {
  if (!podaci) return "";
  return [
    (podaci.kupac_ime ?? "").trim(),
    (podaci.proizvod ?? "").trim(),
    podaci.datum_isporuke && jeDatum(podaci.datum_isporuke) ? datumZaKupca(podaci.datum_isporuke) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

// „pre 5 min“, „pre 3 h“, „juče“, pa datum — kada je nacrt stigao.
export function preKoliko(vreme: string | null | undefined, sada: Date = new Date()): string {
  const t = trenutak(vreme);
  if (!Number.isFinite(t)) return "";
  const min = Math.floor((sada.getTime() - t) / 60_000);
  if (min < 1) return "upravo sada";
  if (min < 60) return `pre ${min} min`;
  const sati = Math.floor(min / 60);
  if (sati < 24) return `pre ${sati} h`;
  const dana = Math.floor(sati / 24);
  if (dana === 1) return "juče";
  if (dana < 7) return `pre ${dana} dana`;
  return datumZaKupca(new Date(t).toISOString().slice(0, 10));
}
