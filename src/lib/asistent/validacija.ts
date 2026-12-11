// Poslovna pravila asistenta — čist kod bez pristupa bazi (izomorfan modul).
//
// Dva dela:
//  1. čišćenje unosa sa ekrana Podešavanja (katalog, gradovi, radno vreme);
//  2. pravila porudžbine koja koriste alati asistenta (docs/asistent-spec.md §3):
//     proizvod iz kataloga, minimum, datum (rok i kapacitet), grad, obavezna
//     polja, okvirna cena. Model ove provere NE radi — dobija samo rezultat.

import { KorisnickaGreska } from "@/lib/greske";
import { normalizePhone } from "@/lib/telefon";
import { ocistiObjave } from "@/lib/asistent/prilozi";
import {
  DEFAULT_ASISTENT_PODESAVANJA,
  OZNAKA_JEDINICE,
  type AsistentPodesavanja,
  type AsistentPodesavanjaUnos,
  type Jedinica,
  type Kanal,
  type KatalogStavka,
  type NacrtPodaci,
  type PrikupljenaPolja,
  type PrikupljenaStavka,
  type RezimRada,
  type RezimRazgovora,
  type TerminIsporuke,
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
  return v === "box" || v === "kom" ? v : "kg";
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
  const objave = ocistiObjave(r.objave);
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
    ...(objave.length ? { objave } : {}),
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

// ── Određeni dani dostave (termini isporuke) ───────────────────────

export const MAX_TERMINA = 20;

// Termini sa forme ili iz baze → uredna lista, po danu dostave. Period uvek
// obuhvata sam dan dostave. `strogo` (unos sa forme): nepotpun red je greška koju
// korisnica treba da vidi; bez toga (čitanje iz baze) se takav red preskače.
export function ocistiTermine(v: unknown, strogo = false): TerminIsporuke[] {
  if (!Array.isArray(v)) return [];
  const out: TerminIsporuke[] = [];
  for (const red of v) {
    if (!red || typeof red !== "object") continue;
    const r = red as Record<string, unknown>;
    const mesta = ocistiGradove(r.mesta);
    const prazan = !r.datum && !r.vazi_do && mesta.length === 0;
    if (prazan) continue;
    if (!jeDatum(r.datum)) {
      if (strogo) throw new KorisnickaGreska("Određeni dani dostave: izaberi dan dostave za svaki red, ili obriši red.");
      continue;
    }
    if (mesta.length === 0) {
      if (strogo) throw new KorisnickaGreska(`Određeni dani dostave: za ${datumZaKupca(r.datum)} nije izabrano nijedno mesto.`);
      continue;
    }
    if (strogo && r.vazi_do && !jeDatum(r.vazi_do)) throw new KorisnickaGreska("Određeni dani dostave: datum „važi do“ nije ispravan.");
    const od = jeDatum(r.vazi_od) && r.vazi_od < r.datum ? r.vazi_od : r.datum;
    const kraj = jeDatum(r.vazi_do) && r.vazi_do > r.datum ? r.vazi_do : r.datum;
    out.push({ datum: r.datum, vazi_od: od, vazi_do: kraj, mesta });
    if (out.length >= MAX_TERMINA) break;
  }
  return out.sort((a, b) => a.datum.localeCompare(b.datum) || a.vazi_do.localeCompare(b.vazi_do));
}

// Termini čiji period još traje (prošli se više ne pominju ni kupcu ni modelu).
export function aktivniTermini(termini: TerminIsporuke[] | undefined, danas: string): TerminIsporuke[] {
  return (termini ?? []).filter((t) => t.vazi_do >= danas);
}

const uMestima = (t: TerminIsporuke, grad: string): boolean => {
  const k = bezKvacica(grad);
  return k !== "" && t.mesta.some((m) => bezKvacica(m) === k);
};

// Aktivni termini koji važe za dato mesto.
export function terminiZaMesto(termini: TerminIsporuke[] | undefined, grad: string, danas: string): TerminIsporuke[] {
  return aktivniTermini(termini, danas).filter((t) => uMestima(t, grad));
}

// Na koje dane dostava u `grad` sme kad kupac traži `datum`. null = za to mesto i taj
// datum nema određenog dana (važe redovna pravila). Više termina u istom periodu
// znači više dozvoljenih dana.
export function daniDostave(termini: TerminIsporuke[] | undefined, grad: string, datum: string): { dani: string[]; vazi_do: string } | null {
  const pogodjeni = (termini ?? []).filter((t) => t.vazi_od <= datum && datum <= t.vazi_do && uMestima(t, grad));
  if (pogodjeni.length === 0) return null;
  return {
    dani: [...new Set(pogodjeni.map((t) => t.datum))].sort(),
    vazi_do: pogodjeni.map((t) => t.vazi_do).sort().pop() as string,
  };
}

// "2026-12-17" → "17.12.2026. (četvrtak)"
export function danZaKupca(datum: string): string {
  return `${datumZaKupca(datum)} (${danUNedelji(datum)})`;
}

// Zašto traženi datum ne može za dostavu u to mesto, i šta ponuditi. null = može.
export function razlogTermina(termini: TerminIsporuke[] | undefined, grad: string, datum: string, danas: string): string | null {
  const t = daniDostave(termini, grad, datum);
  if (!t || t.dani.includes(datum)) return null;
  const preostali = t.dani.filter((d) => d >= danas);
  const posle = `datum posle ${datumZaKupca(t.vazi_do)} (redovna pravila), lično preuzimanje, ili predaj razgovor vlasnici`;
  if (preostali.length === 0) {
    return `Do ${datumZaKupca(t.vazi_do)} više nema dostave u ${grad} (određeni dan je prošao). Reci to kupcu i ponudi: ${posle}.`;
  }
  return (
    `Dostava u ${grad} za datume do ${datumZaKupca(t.vazi_do)} ide samo ${preostali.map(danZaKupca).join(" ili ")}; drugi dan u tom periodu nije moguć. ` +
    `Reci to kupcu i ponudi taj dan. Ako mu ne odgovara: ${posle}.`
  );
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
    termini_isporuke: ocistiTermine(unos.termini_isporuke ?? d.termini_isporuke, true),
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
    termini_isporuke: ocistiTermine(r.termini_isporuke),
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

// ── Da li asistent uopšte odgovara ─────────────────────────────────

export type RazlogCutanja = "iskljucen" | "rezim" | "budzet" | "radno_vreme";

export type OdlukaOObradi =
  // vratiNaBot: privremeno preuzimanje je isteklo, razgovor se vraća asistentu
  | { odgovori: true; vratiNaBot: boolean }
  | { odgovori: false; razlog: RazlogCutanja };

// Provera neposredno PRE slanja odgovora (model piše nekoliko sekundi): odgovor je
// suvišan ako kupac više ne čeka (posle njegove poruke je već odgovoreno, npr.
// vlasnica je odgovorila iz Instagrama), ili ako je razgovor u međuvremenu preuzet
// ili pauziran, a to nije uradio sam asistent (alat predaj_vlasnici).
export function odgovorJeSuvisan(u: { rezim: RezimRazgovora; predaoAsistent: boolean; kupacCeka: boolean }): boolean {
  if (!u.kupacCeka) return true;
  return u.rezim !== "bot" && !u.predaoAsistent;
}

// PocketBase datum ("2026-12-07 10:00:00.000Z") ili ISO → milisekunde; NaN ako nije datum.
export function trenutak(v: string | null | undefined): number {
  return v ? Date.parse(v.replace(" ", "T")) : NaN;
}

// Sve provere pre poziva modela, na jednom mestu. Test chat (web_test) radi
// i kad je asistent isključen i u svako doba dana — služi baš za probu pre
// uključivanja — ali poštuje režim razgovora i budžet.
export function odlukaOObradi(u: {
  kanal: Kanal;
  podesavanja: Pick<
    AsistentPodesavanja,
    "ukljucen" | "rezim_rada" | "radno_od" | "radno_do" | "mesecni_budzet_usd" | "potroseno_usd" | "potroseno_mesec"
  >;
  rezim: RezimRazgovora;
  rezim_do: string | null;
  sada?: Date;
}): OdlukaOObradi {
  const sada = u.sada ?? new Date();
  const p = u.podesavanja;
  const uzivo = u.kanal !== "web_test";
  if (uzivo && !p.ukljucen) return { odgovori: false, razlog: "iskljucen" };

  let vratiNaBot = false;
  if (u.rezim !== "bot") {
    const istice = trenutak(u.rezim_do);
    if (!(istice <= sada.getTime())) return { odgovori: false, razlog: "rezim" };
    vratiNaBot = true;
  }
  if (potrosenoOvogMeseca(p, sada) >= p.mesecni_budzet_usd) return { odgovori: false, razlog: "budzet" };
  if (uzivo && p.rezim_rada === "van_radnog_vremena" && uRadnomVremenu(p, sada)) {
    return { odgovori: false, razlog: "radno_vreme" };
  }
  return { odgovori: true, vratiNaBot };
}

// ═══════════════════════════════════════════════════════════════════
// PRAVILA PORUDŽBINE (alati asistenta)
// ═══════════════════════════════════════════════════════════════════

// ── Poređenje teksta ───────────────────────────────────────────────
// Kupci pišu bez kvačica i u padežima („cokoladnu tortu“), pa se poredi
// oblik bez dijakritike, malim slovima, samo slova i cifre.
export function bezKvacica(v: string): string {
  return v
    .toLowerCase()
    .replace(/đ/g, "dj")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function reci(v: string): string[] {
  const n = bezKvacica(v);
  return n ? n.split(" ") : [];
}

// Reči koje ne razlikuju proizvode („torta“ ne kaže koja torta).
const OPSTE_RECI = new Set([
  "torta", "torte", "tortu", "torti", "tortica", "torticu",
  "kolac", "kolaci", "kolace", "kolaca", "kolacic", "kolacici", "kolacice",
  "kg", "kila", "kile", "kilo", "kilograma", "kom", "komad", "komada",
  "jedna", "jednu", "jedan", "i", "sa", "od", "za",
]);

function razdaljina(a: string, b: string): number {
  if (a === b) return 0;
  const red = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let dijag = red[0];
    red[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const gore = red[j];
      red[j] = Math.min(red[j] + 1, red[j - 1] + 1, dijag + (a[i - 1] === b[j - 1] ? 0 : 1));
      dijag = gore;
    }
  }
  return red[b.length];
}

// Da li su dve reči „ista reč“: isti početak (padeži: reformu/reforma) ili
// sitna greška u kucanju (rafaelo/raffaello).
function istaRec(a: string, b: string): boolean {
  if (a === b) return true;
  const kraca = Math.min(a.length, b.length);
  if (kraca < 3) return false;
  let zajednicko = 0;
  while (zajednicko < kraca && a[zajednicko] === b[zajednicko]) zajednicko++;
  // Kratka reč sme da se razlikuje samo u nastavku (reforma/reformu), ne da bude
  // početak duže, druge reči: „mini“ nije „minjoni“ (minjoni su davali „Mini torta“).
  if (zajednicko >= 5 || (kraca >= 4 && zajednicko >= kraca - 1 && Math.abs(a.length - b.length) <= 2)) return true;
  if (/\d/.test(a) || /\d/.test(b)) return false; // „6“ i „12“ nisu greška u kucanju
  return razdaljina(a, b) <= (kraca <= 6 ? 1 : 2);
}

// ── Proizvod iz kataloga ───────────────────────────────────────────

export type PronadjenProizvod =
  | { vrsta: "nadjen"; stavka: KatalogStavka }
  // više proizvoda odgovara — asistent treba da pita koji
  | { vrsta: "nejasno"; predlozi: KatalogStavka[] }
  // ništa slično u katalogu
  | { vrsta: "nema" };

// Traži AKTIVAN proizvod po nazivu koji je napisao kupac ili model.
// `kategorija` je opciona pomoć kad isti naziv postoji u dve kategorije.
export function nadjiProizvod(katalog: KatalogStavka[], naziv: string, kategorija?: string): PronadjenProizvod {
  const aktivni = katalog.filter((k) => k.aktivan);
  const trazeno = bezKvacica(naziv);
  if (!trazeno) return { vrsta: "nema" };
  const trazenaKat = kategorija ? bezKvacica(kategorija) : "";

  const poKategoriji = (lista: KatalogStavka[]): KatalogStavka[] => {
    if (!trazenaKat) return lista;
    const uze = lista.filter((k) => bezKvacica(k.kategorija) === trazenaKat);
    return uze.length ? uze : lista;
  };

  // 1) tačan naziv
  const tacni = poKategoriji(aktivni.filter((k) => bezKvacica(k.naziv) === trazeno));
  if (tacni.length === 1) return { vrsta: "nadjen", stavka: tacni[0] };
  if (tacni.length > 1) return { vrsta: "nejasno", predlozi: tacni };

  // 2) po rečima
  const sveReci = [...reci(naziv), ...reci(kategorija ?? "")];
  const bitne = sveReci.filter((r) => !OPSTE_RECI.has(r));
  if (bitne.length === 0) return { vrsta: "nema" };

  const ocene = aktivni
    .map((k) => {
      const reciProizvoda = [...reci(k.naziv), ...reci(k.kategorija)];
      const ima = (r: string) => reciProizvoda.some((x) => istaRec(r, x));
      const bitnih = bitne.filter(ima).length;
      const svih = sveReci.filter(ima).length;
      const pokrivenost = reci(k.naziv).filter((x) => sveReci.some((r) => istaRec(r, x))).length / Math.max(1, reci(k.naziv).length);
      return { k, bitnih, svih, pokrivenost };
    })
    .filter((o) => o.bitnih > 0)
    .sort((a, b) => b.bitnih - a.bitnih || b.svih - a.svih || b.pokrivenost - a.pokrivenost);

  if (ocene.length === 0) return { vrsta: "nema" };
  const [prva, druga] = ocene;
  const isteOcene = druga && druga.bitnih === prva.bitnih && druga.svih === prva.svih && druga.pokrivenost === prva.pokrivenost;
  if (prva.bitnih === bitne.length && !isteOcene) return { vrsta: "nadjen", stavka: prva.k };
  return { vrsta: "nejasno", predlozi: ocene.slice(0, 4).map((o) => o.k) };
}

// ── Datumi (Europe/Belgrade, tekst YYYY-MM-DD) ─────────────────────

const DATUM = /^(\d{4})-(\d{2})-(\d{2})$/;

export function jeDatum(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = DATUM.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

// Današnji datum u Beogradu.
export function danasBeograd(sada: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Belgrade", year: "numeric", month: "2-digit", day: "2-digit" }).format(sada);
}

// Vreme u Beogradu kao "HH:MM".
export function vremeBeograd(sada: Date = new Date()): string {
  const d = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Belgrade", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(sada);
  return `${d.find((x) => x.type === "hour")?.value ?? "00"}:${d.find((x) => x.type === "minute")?.value ?? "00"}`;
}

// Doba dana po kome se pozdravlja. Model ga ne pogađa iz sata: dobija gotove reči.
export type DobaDana = "jutro" | "dan" | "vece";
export const POZDRAVI: Record<DobaDana, { naziv: string; pozdrav: string; rastanak: string }> = {
  jutro: { naziv: "jutro", pozdrav: "Dobro jutro", rastanak: "Prijatan dan" },
  dan: { naziv: "dan", pozdrav: "Dobar dan", rastanak: "Prijatan dan" },
  vece: { naziv: "veče", pozdrav: "Dobro veče", rastanak: "Prijatno veče" },
};

// "HH:MM" → jutro (05–10 h), dan (10–18 h), veče (18–05 h).
export function dobaDana(vreme: string): DobaDana {
  if (!/^\d{2}:\d{2}$/.test(vreme)) return "dan"; // neispravan unos: neutralno
  const sat = Number(vreme.slice(0, 2));
  if (sat >= 5 && sat < 10) return "jutro";
  if (sat >= 10 && sat < 18) return "dan";
  return "vece";
}

export function dodajDane(datum: string, dana: number): string {
  const m = DATUM.exec(datum);
  if (!m) return datum;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + dana));
  return d.toISOString().slice(0, 10);
}

const DANI = ["nedelja", "ponedeljak", "utorak", "sreda", "četvrtak", "petak", "subota"];

export function danUNedelji(datum: string): string {
  const m = DATUM.exec(datum);
  if (!m) return "";
  return DANI[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()];
}

// "2026-12-24" → "24.12.2026."
export function datumZaKupca(datum: string): string {
  const m = DATUM.exec(datum);
  return m ? `${+m[3]}.${+m[2]}.${m[1]}.` : datum;
}

// Koliko dana unapred se traži slobodan termin.
export const DANA_PRETRAGE = 60;

export type RazlogDatuma = "neispravan" | "prosao" | "pun" | "kratak_rok" | "gusto";

export type ProveraDatuma = {
  ok: boolean;
  // ok=false: neispravan / prosao / pun.
  // ok=true: bez razloga, "gusto" (termin je skoro popunjen — „još ima mesta“)
  // ili "kratak_rok": datum je pre redovnog roka, pa porudžbina ide kao ZAHTEV
  // — vlasnica odlučuje da li može da je uklopi. Kratak rok se NE odbija.
  razlog?: RazlogDatuma;
  najraniji_moguci: string | null; // prvi slobodan dan po redovnom roku (null = nema ga u narednih 60 dana)
  sledeci_slobodan?: string | null; // kad je traženi dan pun: prvi slobodan POSLE njega
};

export type PravilaDatuma = {
  danas: string; // YYYY-MM-DD u Beogradu
  min_dana_unapred: number;
  kapacitet_dnevno: number; // 0 = bez ograničenja
  zauzeto: Record<string, number>; // datum → broj porudžbina + nacrta na čekanju
};

function prviSlobodan(od: string, p: PravilaDatuma): string | null {
  for (let i = 0; i <= DANA_PRETRAGE; i++) {
    const d = dodajDane(od, i);
    if (p.kapacitet_dnevno <= 0 || (p.zauzeto[d] ?? 0) < p.kapacitet_dnevno) return d;
  }
  return null;
}

// Da li porudžbina može za traženi datum. Brojevi (koliko je zauzeto) se
// namerno ne vraćaju — kupac sme da čuje samo „slobodno / još ima mesta / popunjeno“.
export function proveriDatum(datum: unknown, p: PravilaDatuma): ProveraDatuma {
  const najranijiPoRoku = dodajDane(p.danas, Math.max(0, p.min_dana_unapred));
  const najraniji_moguci = prviSlobodan(najranijiPoRoku, p);
  if (!jeDatum(datum)) return { ok: false, razlog: "neispravan", najraniji_moguci };
  if (datum < p.danas) return { ok: false, razlog: "prosao", najraniji_moguci };
  const zauzeto = p.kapacitet_dnevno > 0 ? p.zauzeto[datum] ?? 0 : 0;
  // Pun dan je pun i za zahtev sa kraćim rokom.
  if (p.kapacitet_dnevno > 0 && zauzeto >= p.kapacitet_dnevno) {
    return { ok: false, razlog: "pun", najraniji_moguci, sledeci_slobodan: prviSlobodan(dodajDane(datum, 1), p) };
  }
  if (datum < najranijiPoRoku) return { ok: true, razlog: "kratak_rok", najraniji_moguci };
  if (p.kapacitet_dnevno > 0 && zauzeto / p.kapacitet_dnevno >= 0.7) return { ok: true, razlog: "gusto", najraniji_moguci };
  return { ok: true, najraniji_moguci };
}

// ── Radno vreme ────────────────────────────────────────────────────

type RadnoVreme = Pick<AsistentPodesavanja, "radno_od" | "radno_do">;

// Radi i za vreme preko ponoći (npr. 20:00–02:00).
export function uRadnomVremenu(p: RadnoVreme, sada: Date = new Date()): boolean {
  const t = vremeBeograd(sada);
  return p.radno_od < p.radno_do ? t >= p.radno_od && t < p.radno_do : t >= p.radno_od || t < p.radno_do;
}

// Kada kupac može da očekuje potvrdu: do kraja današnjeg radnog vremena, ili sutra ujutru.
export function rokPotvrde(p: RadnoVreme, sada: Date = new Date()): string {
  const t = vremeBeograd(sada);
  const doKraja = p.radno_od < p.radno_do ? t < p.radno_do : uRadnomVremenu(p, sada);
  if (!doKraja) return "sutra ujutru";
  const [h, m] = p.radno_do.split(":");
  return `danas do ${+h}${m === "00" ? "" : `:${m}`}h`;
}

// ── Grad ───────────────────────────────────────────────────────────

// Grad iz spiska gradova dostave (onako kako je upisan u podešavanjima), ili null.
export function nadjiGrad(gradovi: string[], grad: string): string | null {
  const t = bezKvacica(grad);
  if (!t) return null;
  return gradovi.find((g) => bezKvacica(g) === t) ?? null;
}

// ── Prikupljeni podaci ─────────────────────────────────────────────

const MAX_STAVKI_PORUDZBINE = 20;
// Preko ove količine porudžbina je „velika“: ne odbija se i ne predaje se odmah,
// nego ide vlasnici kao zahtev uz nacrt (količinu, cenu i rok potvrđuje ona).
export const PRAG_VELIKE_PORUDZBINE_KG = 5;

function kolicina(v: unknown): number | null {
  const n = broj(v);
  return n != null && n > 0 && n <= 1000 ? Math.round(n * 100) / 100 : null;
}

// Ono što alat `sacuvaj_podatke` dobije od modela: samo polja koja je kupac
// upravo rekao. `stavke` (ako postoje) su KOMPLETNA lista i zamenjuju staru.
export type DeloviPrikupljenog = {
  stavke?: unknown;
  datum_isporuke?: unknown;
  vreme_isporuke?: unknown;
  nacin?: unknown;
  grad?: unknown;
  adresa?: unknown;
  ime?: unknown;
  telefon?: unknown;
  natpis?: unknown;
  napomena?: unknown;
  alergije?: unknown;
};

const TEKST_POLJA = [
  ["vreme_isporuke", 60], ["grad", 60], ["adresa", 200], ["ime", 100], ["telefon", 40],
  ["natpis", 200], ["napomena", 1000], ["alergije", 500],
] as const;

// Spaja nove podatke u postojeće. Polje koje nije poslato ostaje kako je bilo;
// prazan tekst briše polje. Ništa se ovde ne proverava — to radi `proveriPrikupljeno`.
export function spojiPrikupljeno(staro: PrikupljenaPolja, novo: DeloviPrikupljenog): PrikupljenaPolja {
  const p: PrikupljenaPolja = { ...staro, stavke: [...(staro.stavke ?? [])] };

  if (Array.isArray(novo.stavke)) {
    p.stavke = novo.stavke
      .slice(0, MAX_STAVKI_PORUDZBINE)
      .map((s): PrikupljenaStavka | null => {
        if (!s || typeof s !== "object") return null;
        const r = s as Record<string, unknown>;
        const naziv = tekst(r.naziv, 120);
        if (!naziv) return null;
        const kategorija = tekst(r.kategorija, 80);
        return { naziv, kolicina: kolicina(r.kolicina) ?? 0, jedinica: jedinica(r.jedinica), ...(kategorija ? { kategorija } : {}) };
      })
      .filter((s): s is PrikupljenaStavka => s != null);
    // Nov spisak proizvoda zamenjuje stari u celini, pa i ono što ranije nije prepoznato.
    delete p.nepoznate_stavke;
  }

  for (const [polje, max] of TEKST_POLJA) {
    const v = novo[polje];
    if (v === undefined || v === null) continue;
    const t = tekst(typeof v === "number" ? String(v) : v, max);
    if (t) p[polje] = t;
    else delete p[polje];
  }

  if (novo.datum_isporuke !== undefined && novo.datum_isporuke !== null) {
    const d = tekst(novo.datum_isporuke, 10);
    if (d) p.datum_isporuke = d;
    else delete p.datum_isporuke;
  }
  if (novo.nacin === "dostava" || novo.nacin === "preuzimanje") p.nacin = novo.nacin;
  else if (novo.nacin === "") delete p.nacin;

  return p;
}

// Šta još fali ili nije u redu, po polju. `razlog` je rečenica za model.
export type Nedostatak = { polje: string; razlog: string };

export type ProveraPrikupljenog = {
  prikupljeno: PrikupljenaPolja; // dovedeno u red: nazivi iz kataloga, grad iz spiska (ako je na njemu), telefon u +381 obliku
  fali: Nedostatak[]; // dok ovo nije prazno, nacrt ne može na potvrdu
  upozorenja: string[]; // ne blokira slanje, ali model treba da zna
  // Ono što nije po redovnim pravilima, ali se ne odbija: ide vlasnici kao
  // zahtev uz nacrt (kraći rok, mesto dostave van spiska). Rečenice za vlasnicu.
  za_odluku: string[];
  kratak_rok: boolean;
  velika_porudzbina: boolean; // ukupno preko PRAG_VELIKE_PORUDZBINE_KG: zahtev, odlučuje vlasnica
  grad_na_spisku: boolean | null; // null = nije dostava ili grad još nije unet
  okvirna_cena: number | null; // zbir proizvoda u RSD, bez dostave
  besplatna_dostava: boolean;
  datum: ProveraDatuma | null; // null = datum još nije unet
};

export type PravilaPorudzbine = Pick<AsistentPodesavanja, "katalog" | "gradovi_dostave" | "min_dana_unapred" | "kapacitet_dnevno"> & {
  termini_isporuke?: TerminIsporuke[]; // određeni dani dostave po mestima
  danas: string;
  zauzeto: Record<string, number>;
  besplatna_dostava_od: number; // 0 = pravilo ne važi
};

function kol(n: number, j: Jedinica): string {
  return `${String(n).replace(".", ",")} ${OZNAKA_JEDINICE[j]}`;
}

// Glavna provera: SVA pravila porudžbine na jednom mestu.
export function proveriPrikupljeno(ulaz: PrikupljenaPolja, pravila: PravilaPorudzbine): ProveraPrikupljenog {
  const fali: Nedostatak[] = [];
  const upozorenja: string[] = [];
  const za_odluku: string[] = [];
  let grad_na_spisku: boolean | null = null;
  const p: PrikupljenaPolja = { ...ulaz, stavke: [] };

  // Proizvodi: moraju postojati u katalogu i imati količinu.
  const nepoznate: PrikupljenaStavka[] = [];
  const saKolicinom: { k: KatalogStavka; kolicina: number }[] = [];
  for (const s of ulaz.stavke ?? []) {
    const nadjeno = nadjiProizvod(pravila.katalog, s.naziv, s.kategorija);
    if (nadjeno.vrsta === "nema") {
      fali.push({ polje: "stavke", razlog: `„${s.naziv}“ nije u katalogu. Ponudi nešto iz kataloga ili predaj razgovor vlasnici.` });
      nepoznate.push(s);
      continue;
    }
    if (nadjeno.vrsta === "nejasno") {
      const opcije = nadjeno.predlozi.map((k) => `${k.naziv} (${k.kategorija})`).join("; ");
      fali.push({ polje: "stavke", razlog: `„${s.naziv}“ nije jasno koji je proizvod. Pitaj kupca: ${opcije}.` });
      nepoznate.push(s);
      continue;
    }
    const k = nadjeno.stavka;
    const stavka: PrikupljenaStavka = { naziv: k.naziv, kategorija: k.kategorija, kolicina: s.kolicina, jedinica: k.jedinica };
    p.stavke.push(stavka);
    if (!(s.kolicina > 0)) {
      fali.push({ polje: "stavke", razlog: `Nedostaje količina za „${k.naziv}“.` });
      continue;
    }
    saKolicinom.push({ k, kolicina: s.kolicina });
  }

  // Najmanja količina. Za proizvod na kilogram minimum iz kataloga važi kad se
  // poručuje SAMO on; u porudžbini sa više proizvoda dovoljno je da cela
  // porudžbina ima bar toliko kilograma (1 kg minjona + 1 kg sitnih kolača uz
  // minimum 2 kg prolazi). Komad i kutija nemaju težinu: za njih minimum ostaje po proizvodu.
  // Dok neki proizvod nije prepoznat ili nema količinu, zbir nije konačan, pa se o
  // težini još ne sudi (inače bi model kupcu tražio više pre nego što zna šta je poručeno).
  const nereseno = nepoznate.length > 0 || saKolicinom.length < p.stavke.length;
  let zbir = 0;
  const ukupnoKg = Math.round(saKolicinom.reduce((z, x) => z + (x.k.jedinica === "kg" ? x.kolicina : 0), 0) * 100) / 100;
  const viseProizvoda = saKolicinom.length > 1;
  const ispodUkupno: { k: KatalogStavka; kolicina: number }[] = [];
  for (const { k, kolicina } of saKolicinom) {
    const dovoljno = kolicina >= k.min_kolicina || (k.jedinica === "kg" && viseProizvoda && ukupnoKg >= k.min_kolicina);
    if (dovoljno) {
      zbir += kolicina * k.cena_po_kg;
    } else if (k.jedinica !== "kg") {
      fali.push({ polje: "stavke", razlog: `„${k.naziv}“: najmanja porudžbina je ${kol(k.min_kolicina, k.jedinica)}, a traženo je ${kol(kolicina, k.jedinica)}.` });
    } else if (nereseno) {
      // još se ne sudi (vidi gore)
    } else if (viseProizvoda) {
      ispodUkupno.push({ k, kolicina });
    } else {
      fali.push({
        polje: "stavke",
        razlog:
          `„${k.naziv}“: kad se poručuje samo ovaj proizvod, najmanja porudžbina je ${kol(k.min_kolicina, "kg")}, a traženo je ${kol(kolicina, "kg")}. ` +
          `Manja količina može ako kupac uz to poruči još nešto, tako da cela porudžbina ima najmanje ${kol(k.min_kolicina, "kg")}. Reci mu obe mogućnosti.`,
      });
    }
  }
  if (ispodUkupno.length) {
    const najmanje = Math.max(...ispodUkupno.map((x) => x.k.min_kolicina));
    const koji = ispodUkupno.map((x) => `${x.k.naziv} (${kol(x.kolicina, "kg")})`).join(", ");
    fali.push({
      polje: "stavke",
      razlog:
        `Cela porudžbina ima ukupno ${kol(ukupnoKg, "kg")}, a najmanje je ${kol(najmanje, "kg")} ukupno, svi proizvodi zajedno (zbog: ${koji}). ` +
        `Pojedinačna količina sme da bude manja, zbir ne. Predloži kupcu da poveća količinu ili doda još nešto.`,
    });
  }
  if ((ulaz.stavke ?? []).length === 0) fali.push({ polje: "stavke", razlog: "Nije izabran nijedan proizvod." });
  // Neprepoznato se pamti odvojeno (ne u `stavke`): model ga i dalje dobija samo kroz „fali“.
  // Kad se već sačuvano stanje proverava ponovo, ostaje ono što je ranije zapamćeno.
  if (nepoznate.length) p.nepoznate_stavke = nepoznate;

  // Datum
  let datum: ProveraDatuma | null = null;
  let kratakRok: { i: number; redovan: string } | null = null; // upozorenje koje se dopunjava kad se zna mesto
  if (!ulaz.datum_isporuke) {
    fali.push({ polje: "datum_isporuke", razlog: "Nedostaje datum isporuke." });
  } else {
    datum = proveriDatum(ulaz.datum_isporuke, pravila);
    if (!datum.ok) {
      const predlog = datum.sledeci_slobodan ?? datum.najraniji_moguci;
      const poruke: Record<string, string> = {
        neispravan: "Datum nije ispravan (treba YYYY-MM-DD).",
        prosao: "Taj datum je prošao.",
        pun: "Taj dan je popunjen.",
      };
      fali.push({ polje: "datum_isporuke", razlog: `${poruke[datum.razlog ?? "neispravan"]}${predlog ? ` Najraniji mogući datum: ${predlog}.` : ""}` });
    } else if (datum.razlog === "kratak_rok") {
      const redovan = datum.najraniji_moguci ? ` Najraniji datum po redovnom roku: ${datum.najraniji_moguci}.` : "";
      kratakRok = { i: upozorenja.length, redovan };
      upozorenja.push(
        `Rok je kraći od redovnog (najmanje ${pravila.min_dana_unapred} dana unapred): za ovaj datum porudžbina ide kao ZAHTEV, a da li može odlučuje vlasnica. Kupcu to reci jasno i ništa ne obećavaj.${redovan}`
      );
      za_odluku.push(`Kraći rok: traženo za ${datumZaKupca(ulaz.datum_isporuke)}, a redovno je najmanje ${pravila.min_dana_unapred} dana unapred.`);
    }
  }

  // Način isporuke, grad, adresa
  if (!ulaz.nacin) {
    fali.push({ polje: "nacin", razlog: "Nije poznato da li je dostava ili lično preuzimanje." });
  } else if (ulaz.nacin === "dostava") {
    if (!ulaz.grad) {
      fali.push({ polje: "grad", razlog: "Nedostaje grad za dostavu." });
    } else {
      const grad = nadjiGrad(pravila.gradovi_dostave, ulaz.grad);
      if (grad) {
        p.grad = grad;
        grad_na_spisku = true;
      } else if (pravila.gradovi_dostave.length === 0) {
        // Biznis bez dostave: ovo jeste odbijanje.
        fali.push({ polje: "grad", razlog: "Dostava trenutno nije moguća. Ponudi lično preuzimanje." });
      } else {
        // Mesto van spiska se ne odbija (može biti usput): odlučuje vlasnica.
        grad_na_spisku = false;
        upozorenja.push(
          `„${ulaz.grad}“ nije na spisku mesta dostave (${pravila.gradovi_dostave.join(", ")}): dostava tamo ide kao ZAHTEV, a da li može odlučuje vlasnica. Kupcu to reci jasno, ništa ne obećavaj i pomeni lično preuzimanje kao sigurnu mogućnost.`
        );
        za_odluku.push(`Dostava u mesto van spiska: ${ulaz.grad}.`);
      }
    }
    if (!ulaz.adresa) fali.push({ polje: "adresa", razlog: "Nedostaje adresa za dostavu." });
    // Određeni dani dostave: za mesto iz termina, u njegovom periodu, dostava ide samo tog dana.
    const mesto = p.grad ?? ulaz.grad;
    if (mesto && datum?.ok && ulaz.datum_isporuke) {
      const razlog = razlogTermina(pravila.termini_isporuke, mesto, ulaz.datum_isporuke, pravila.danas);
      if (razlog) fali.push({ polje: "datum_isporuke", razlog });
      // Traženi dan JESTE određeni dan dostave, ali je rok kratak: „najraniji redovan datum“
      // u tom periodu ne važi za ovo mesto, pa se kupcu ne nudi.
      else if (kratakRok?.redovan && daniDostave(pravila.termini_isporuke, mesto, ulaz.datum_isporuke)) {
        upozorenja[kratakRok.i] = upozorenja[kratakRok.i].replace(
          kratakRok.redovan,
          ` Ovo je unapred određen dan dostave za ${mesto}: drugi datum u tom periodu ne nudi.`
        );
      }
    } else if (mesto && !ulaz.datum_isporuke) {
      // Datum još nije poznat: model treba da ga kaže kupcu, ne da ga pita.
      for (const t of terminiZaMesto(pravila.termini_isporuke, mesto, pravila.danas)) {
        if (t.datum < pravila.danas) continue;
        upozorenja.push(
          `Za dostavu u ${mesto} dan je unapred određen: ${danZaKupca(t.datum)} (važi za datume do ${datumZaKupca(t.vazi_do)}). ` +
            "Reci to kupcu umesto da ga pitaš za datum; drugi dan u tom periodu ne nudiš."
        );
      }
    }
  }

  // Kupac
  if (!ulaz.ime) fali.push({ polje: "ime", razlog: "Nedostaje ime kupca." });
  if (!ulaz.telefon) {
    fali.push({ polje: "telefon", razlog: "Nedostaje broj telefona." });
  } else {
    const tel = normalizePhone(ulaz.telefon);
    const cifara = (tel ?? "").replace(/\D/g, "").length;
    if (tel && cifara >= 8 && cifara <= 15) p.telefon = tel;
    else fali.push({ polje: "telefon", razlog: `Broj telefona „${ulaz.telefon}“ ne izgleda ispravno. Zamoli kupca da ga ponovi.` });
  }

  const velika_porudzbina = ukupnoKg > PRAG_VELIKE_PORUDZBINE_KG;
  if (velika_porudzbina) {
    upozorenja.push(
      `Ukupno je više od ${PRAG_VELIKE_PORUDZBINE_KG} kg: ovako velika porudžbina ide kao ZAHTEV, a količinu, cenu i rok potvrđuje vlasnica. Razgovor NE predaješ: prikupi sve podatke kao i inače i pošalji nacrt. Kupcu to reci jasno, cenu navedi samo kao okvirnu i ništa ne obećavaj.`
    );
    za_odluku.push(
      `Velika porudžbina: ukupno ${String(ukupnoKg).replace(".", ",")} kg (preko ${PRAG_VELIKE_PORUDZBINE_KG} kg). Količinu, cenu i rok potvrđuješ ti.`
    );
  }
  if (ulaz.alergije) upozorenja.push("Kupac je pomenuo alergije: o alergijama odgovara samo vlasnica (predaj razgovor).");
  if (datum?.ok && datum.razlog === "gusto") upozorenja.push("Za taj dan ima još malo mesta.");

  const okvirna_cena = p.stavke.length && zbir > 0 ? Math.round(zbir) : null;
  const besplatna_dostava =
    ulaz.nacin !== "preuzimanje" && pravila.besplatna_dostava_od > 0 && okvirna_cena != null && okvirna_cena >= pravila.besplatna_dostava_od;

  return {
    prikupljeno: p, fali, upozorenja, za_odluku, okvirna_cena, besplatna_dostava, datum,
    kratak_rok: datum?.ok === true && datum.razlog === "kratak_rok",
    velika_porudzbina,
    grad_na_spisku,
  };
}

// Prikupljeni (već provereni) podaci → nacrt u obliku OrderInput, da potvrda
// u F3 ide pravo u postojeći saveOrder(). Cene su iz kataloga, ne od modela.
// `zaOdluku` (iz proveriPrikupljeno) su zahtevi o kojima odlučuje vlasnica.
export function nacrtIzPrikupljenog(p: PrikupljenaPolja, katalog: KatalogStavka[], danas: string, zaOdluku: string[] = []): NacrtPodaci {
  const items = p.stavke.map((s) => {
    const nadjeno = nadjiProizvod(katalog, s.naziv, s.kategorija);
    const cena = nadjeno.vrsta === "nadjen" ? nadjeno.stavka.cena_po_kg : null;
    const total = cena != null ? Math.round(s.kolicina * cena) : null;
    // Kutija i komad nemaju težinu: količina ide u naziv, a u porudžbinu ukupna cena.
    return s.jedinica !== "kg"
      ? { naziv: s.kolicina === 1 ? s.naziv : `${s.naziv} × ${s.kolicina}`, tezina_kg: null, cena_po_kg: null, total }
      : { naziv: s.naziv, tezina_kg: s.kolicina, cena_po_kg: cena, total };
  });
  const napomena = [
    p.natpis ? `Natpis: ${p.natpis}` : "",
    p.alergije ? `Alergije: ${p.alergije}` : "",
    p.napomena ?? "",
  ].filter(Boolean).join("\n");
  const zbir = items.reduce((z, i) => z + (i.total ?? 0), 0);
  const preuzimanje = p.nacin === "preuzimanje";
  return {
    kupac_ime: p.ime ?? "",
    kupac_telefon: p.telefon ?? null,
    datum_porudzbine: danas,
    datum_isporuke: p.datum_isporuke ?? "",
    vreme_isporuke: p.vreme_isporuke ?? null,
    proizvod: items.map((i) => i.naziv).join(", "),
    napomena: napomena || null,
    total: zbir || null,
    grad: preuzimanje ? null : p.grad ?? null,
    adresa: preuzimanje ? null : p.adresa ?? null,
    licno_preuzimanje: preuzimanje,
    status: "primljena",
    items,
    ...(p.prilozi?.length ? { prilozi: p.prilozi } : {}),
    ...(zaOdluku.length ? { za_odluku: zaOdluku } : {}),
  };
}
