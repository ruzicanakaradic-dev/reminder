// Poslovna pravila asistenta — čist kod bez pristupa bazi (izomorfan modul).
//
// F1: samo čišćenje unosa sa ekrana Podešavanja (katalog, gradovi, radno vreme).
// F2 ovde dodaje pravila porudžbine: minimum, 48h, gradovi, obavezna polja,
// okvirna cena (docs/asistent-spec.md §3).

import { KorisnickaGreska } from "@/lib/greske";
import {
  DEFAULT_ASISTENT_PODESAVANJA,
  type AsistentPodesavanja,
  type AsistentPodesavanjaUnos,
  type Jedinica,
  type KatalogStavka,
  type RezimRada,
  type SirovUnosPodesavanja,
} from "@/lib/asistent/tipovi";

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const MAX_STAVKI_KATALOGA = 200;
export const MAX_GRADOVA = 100;

function tekst(v: unknown, max: number): string {
  return (typeof v === "string" ? v : "").trim().slice(0, max);
}

// Broj iz forme → broj ili null ako nije broj. Prihvata naš zapis:
// "2,5" → 2.5 i "2.200" / "2.200,50" → 2200 / 2200.5 (tačka kao hiljade).
function broj(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  let s = v.trim().replace(/\s/g, "");
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, "");
  s = s.replace(",", ".");
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function jedinica(v: unknown): Jedinica {
  return v === "box" ? "box" : "kg";
}

// Naziv mesta: veliko prvo slovo svake reči ("novi sad" → "Novi Sad").
function nazivMesta(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    .replace(/(^|[\s\-'’./])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
}

// Jedan red kataloga → stavka, `null` za prazan red, ili tekst greške.
function stavkaKataloga(red: unknown): KatalogStavka | string | null {
  if (!red || typeof red !== "object") return null;
  const r = red as Record<string, unknown>;
  const naziv = tekst(r.naziv, 120);
  const kategorija = tekst(r.kategorija, 80);
  if (!naziv) {
    return kategorija || broj(r.cena_po_kg)
      ? "U katalogu postoji red bez naziva proizvoda. Upiši naziv ili obriši red."
      : null;
  }
  const cena = broj(r.cena_po_kg);
  if (cena == null || cena <= 0) return `Proizvod „${naziv}“ nema ispravnu cenu. Upiši cenu veću od nule.`;
  const min = broj(r.min_kolicina);
  if (min == null || min <= 0) {
    return `Proizvod „${naziv}“ nema ispravnu najmanju količinu. Upiši broj veći od nule.`;
  }
  return {
    kategorija,
    naziv,
    cena_po_kg: Math.round(cena * 100) / 100,
    min_kolicina: Math.round(min * 100) / 100,
    jedinica: jedinica(r.jedinica),
    aktivan: r.aktivan !== false, // sve što nije izričito sakriveno je aktivno
  };
}

// Isti naziv sme da postoji u različitim kategorijama (npr. „Pistać Malina“
// kao premium i kao raw torta), ali ne dvaput u istoj.
function kljucStavke(k: KatalogStavka): string {
  return `${k.kategorija.toLowerCase()}|${k.naziv.toLowerCase()}`;
}

// Katalog sa FORME → uredna lista. Prazne redove preskače; neispravan red je
// greška koju korisnica treba da vidi (KorisnickaGreska).
export function ocistiKatalog(v: unknown): KatalogStavka[] {
  if (!Array.isArray(v)) return [];
  const out: KatalogStavka[] = [];
  const vidjeno = new Set<string>();
  for (const red of v) {
    const st = stavkaKataloga(red);
    if (st == null) continue;
    if (typeof st === "string") throw new KorisnickaGreska(st);
    const kljuc = kljucStavke(st);
    if (vidjeno.has(kljuc)) {
      throw new KorisnickaGreska(`Proizvod „${st.naziv}“ je upisan dva puta u istoj kategoriji.`);
    }
    vidjeno.add(kljuc);
    if (out.length >= MAX_STAVKI_KATALOGA) {
      throw new KorisnickaGreska(`Katalog može da ima najviše ${MAX_STAVKI_KATALOGA} proizvoda.`);
    }
    out.push(st);
  }
  return out;
}

// Katalog iz BAZE → tolerantno: neispravan red se preskače umesto da obori
// ceo ekran ili odgovor asistenta. Asistent tako nikad ne nudi proizvod bez cene.
export function procitajKatalog(v: unknown): KatalogStavka[] {
  if (!Array.isArray(v)) return [];
  const out: KatalogStavka[] = [];
  const vidjeno = new Set<string>();
  for (const red of v) {
    const st = stavkaKataloga(red);
    if (st == null || typeof st === "string") continue;
    const kljuc = kljucStavke(st);
    if (vidjeno.has(kljuc)) continue;
    vidjeno.add(kljuc);
    out.push(st);
    if (out.length >= MAX_STAVKI_KATALOGA) break;
  }
  return out;
}

// Gradovi dostave: bez praznih i bez duplikata (ne gleda velika/mala slova).
export function ocistiGradove(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  const vidjeno = new Set<string>();
  for (const g of v) {
    const naziv = nazivMesta(tekst(g, 60));
    if (!naziv) continue;
    const kljuc = naziv.toLowerCase();
    if (vidjeno.has(kljuc)) continue;
    vidjeno.add(kljuc);
    out.push(naziv);
    if (out.length >= MAX_GRADOVA) break;
  }
  return out;
}

export function jeVreme(v: unknown): v is string {
  return typeof v === "string" && HHMM.test(v);
}

function rezimRada(v: unknown): RezimRada {
  return v === "uvek" ? "uvek" : "van_radnog_vremena";
}

function ceoBrojOdNule(v: unknown, naziv: string, max: number): number {
  const n = broj(v);
  if (n == null || n < 0 || !Number.isInteger(n)) {
    throw new KorisnickaGreska(`${naziv}: upiši ceo broj (0 ili više).`);
  }
  if (n > max) throw new KorisnickaGreska(`${naziv}: najviše ${max}.`);
  return n;
}

// Unos sa ekrana Podešavanja → vrednosti spremne za upis. Baca
// KorisnickaGreska sa porukom koja kaže šta tačno treba ispraviti.
// Brojač troška (potroseno_*) se ovde namerno ne pojavljuje.
export function ocistiPodesavanja(unos: SirovUnosPodesavanja): AsistentPodesavanjaUnos {
  const d = DEFAULT_ASISTENT_PODESAVANJA;

  const radno_od = unos.radno_od ?? d.radno_od;
  const radno_do = unos.radno_do ?? d.radno_do;
  if (!jeVreme(radno_od) || !jeVreme(radno_do)) {
    throw new KorisnickaGreska("Radno vreme nije ispravno. Upiši početak i kraj kao sate i minute (npr. 08:00 i 20:00).");
  }
  if (radno_od === radno_do) {
    throw new KorisnickaGreska("Početak i kraj radnog vremena ne mogu biti isti.");
  }

  const budzet = broj(unos.mesecni_budzet_usd ?? d.mesecni_budzet_usd);
  if (budzet == null || budzet < 0) {
    throw new KorisnickaGreska("Mesečni budžet: upiši iznos u dolarima (0 ili više).");
  }
  if (budzet > 1000) throw new KorisnickaGreska("Mesečni budžet: najviše 1000 USD.");

  const katalog = ocistiKatalog(unos.katalog ?? d.katalog);
  const ukljucen = unos.ukljucen === true;
  if (ukljucen && !katalog.some((k) => k.aktivan)) {
    throw new KorisnickaGreska("Asistent ne može da se uključi bez kataloga. Dodaj bar jedan proizvod sa cenom.");
  }

  return {
    ukljucen,
    rezim_rada: rezimRada(unos.rezim_rada),
    radno_od,
    radno_do,
    katalog,
    min_dana_unapred: ceoBrojOdNule(unos.min_dana_unapred ?? d.min_dana_unapred, "Najmanje dana unapred", 60),
    kapacitet_dnevno: ceoBrojOdNule(unos.kapacitet_dnevno ?? d.kapacitet_dnevno, "Najviše porudžbina po danu", 500),
    gradovi_dostave: ocistiGradove(unos.gradovi_dostave ?? d.gradovi_dostave),
    licno_preuzimanje_adresa: tekst(unos.licno_preuzimanje_adresa, 300),
    dodatna_pravila: tekst(unos.dodatna_pravila, 5000),
    poruka_potvrde: tekst(unos.poruka_potvrde, 2000) || d.poruka_potvrde,
    poruka_odbijanja: tekst(unos.poruka_odbijanja, 2000) || d.poruka_odbijanja,
    mesecni_budzet_usd: Math.round(budzet * 100) / 100,
  };
}

// PocketBase zapis → AsistentPodesavanja. Tolerantno: PocketBase prazno čuva
// kao "" / 0 / null, pa prazna polja padaju na podrazumevane vrednosti.
// `min_dana_unapred` i `kapacitet_dnevno` su izuzetak: 0 je smislena vrednost
// (bez roka / bez ograničenja), a red postoji samo ako ga je neko sačuvao.
export function podesavanjaIzZapisa(r: Record<string, unknown>): AsistentPodesavanja {
  const d = DEFAULT_ASISTENT_PODESAVANJA;
  const nenegativan = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
  return {
    ukljucen: r.ukljucen === true,
    rezim_rada: rezimRada(r.rezim_rada),
    radno_od: jeVreme(r.radno_od) ? r.radno_od : d.radno_od,
    radno_do: jeVreme(r.radno_do) ? r.radno_do : d.radno_do,
    katalog: procitajKatalog(r.katalog),
    min_dana_unapred: Math.floor(nenegativan(r.min_dana_unapred)),
    kapacitet_dnevno: Math.floor(nenegativan(r.kapacitet_dnevno)),
    gradovi_dostave: ocistiGradove(r.gradovi_dostave),
    licno_preuzimanje_adresa: tekst(r.licno_preuzimanje_adresa, 300),
    dodatna_pravila: tekst(r.dodatna_pravila, 5000),
    poruka_potvrde: tekst(r.poruka_potvrde, 2000) || d.poruka_potvrde,
    poruka_odbijanja: tekst(r.poruka_odbijanja, 2000) || d.poruka_odbijanja,
    mesecni_budzet_usd: nenegativan(r.mesecni_budzet_usd),
    potroseno_usd: nenegativan(r.potroseno_usd),
    potroseno_mesec: typeof r.potroseno_mesec === "string" && /^\d{4}-\d{2}$/.test(r.potroseno_mesec) ? r.potroseno_mesec : "",
  };
}

// Tekući mesec u Beogradu kao "YYYY-MM" (granica meseca je po lokalnom vremenu biznisa).
export function tekuciMesec(sada: Date = new Date()): string {
  const delovi = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Belgrade", year: "numeric", month: "2-digit" })
    .formatToParts(sada);
  const g = delovi.find((x) => x.type === "year")?.value ?? "";
  const m = delovi.find((x) => x.type === "month")?.value ?? "";
  return `${g}-${m}`;
}

// Koliko je potrošeno u TEKUĆEM mesecu (brojač iz prošlog meseca se ne računa).
export function potrosenoOvogMeseca(p: Pick<AsistentPodesavanja, "potroseno_usd" | "potroseno_mesec">, sada: Date = new Date()): number {
  return p.potroseno_mesec === tekuciMesec(sada) ? p.potroseno_usd : 0;
}
