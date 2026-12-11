// Tipovi AI asistenta (docs/asistent-spec.md §2). Modul je izomorfan —
// koriste ga i server (db.ts, podesavanja.ts) i klijentske komponente.

import type { OrderInput } from "@/lib/types";

// ── Podešavanja (kolekcija asistent_podesavanja, jedan red po korisnici) ──

// Na šta se proizvod prodaje: kilogram, kutija ili komad. Cena u katalogu
// (`cena_po_kg`) je uvek cena JEDNE jedinice, ma koja da je.
export type Jedinica = "kg" | "box" | "kom";
export const JEDINICE: readonly Jedinica[] = ["kg", "box", "kom"];
// Kako se jedinica piše uz broj („2 kg“, „1 kut.“, „12 kom“) i u ceni („RSD/kutija“).
export const OZNAKA_JEDINICE: Record<Jedinica, string> = { kg: "kg", box: "kut.", kom: "kom" };
export const NAZIV_JEDINICE: Record<Jedinica, string> = { kg: "kg", box: "kutija", kom: "komad" };

// Stavka kataloga. `cena_po_kg` je cena po jedinici: RSD/kg, a za `box` RSD po kutiji.
export type KatalogStavka = {
  kategorija: string;
  naziv: string;
  cena_po_kg: number;
  min_kolicina: number; // najmanja porudžbina, u jedinici stavke
  jedinica: Jedinica;
  aktivan: boolean; // false = sakriveno od asistenta (bez brisanja)
  // Instagram ID-jevi objava na kojima je ovaj proizvod (vlasnica ih vezuje na ekranu
  // razgovora). Kad kupac podeli takvu objavu, asistent zna koji je proizvod. Nema ih = polje izostaje.
  objave?: string[];
};

export type RezimRada = "uvek" | "van_radnog_vremena";

// Unapred određen dan dostave za grupu mesta (pred slavu, praznik…): za datume isporuke
// od `vazi_od` do `vazi_do` dostava u `mesta` ide samo dana `datum`. Lično preuzimanje,
// ostala mesta i datumi van perioda idu po redovnim pravilima.
export type TerminIsporuke = { datum: string; vazi_od: string; vazi_do: string; mesta: string[] };

export type AsistentPodesavanja = {
  ukljucen: boolean; // glavni prekidač
  rezim_rada: RezimRada;
  radno_od: string; // "HH:MM", Europe/Belgrade
  radno_do: string;
  katalog: KatalogStavka[];
  min_dana_unapred: number; // redovan rok; kraći rok se ne odbija nego ide vlasnici kao zahtev
  kapacitet_dnevno: number; // najviše porudžbina po danu; 0 = ne proveravaj
  gradovi_dostave: string[]; // mesto van spiska ide vlasnici kao zahtev; prazan spisak = nema dostave
  termini_isporuke: TerminIsporuke[]; // određeni dani dostave po mestima; prazno = nema ih
  // Ono što kupac dobija kad izabere preuzimanje: mesto ili cela adresa, kako vlasnica upiše.
  // Asistent to prenosi doslovno; ime polja je ostalo iz vremena kad je ovde bila adresa.
  licno_preuzimanje_adresa: string;
  dodatna_pravila: string; // slobodan tekst koji ide u prompt
  poruka_potvrde: string; // šabloni: {ime}, {datum}, {proizvod}; {ime} se upisuje bez promene padeža, pa ne ide u obraćanje
  poruka_odbijanja: string;
  mesecni_budzet_usd: number;
  // Brojač troška — piše ga SAMO server (PB pravila odbijaju upis sa korisničkim tokenom).
  potroseno_usd: number;
  potroseno_mesec: string; // "YYYY-MM"; prazno = još ništa potrošeno
};

// Polja koja korisnica sme da menja iz aplikacije (sve osim brojača troška).
export type AsistentPodesavanjaUnos = Omit<AsistentPodesavanja, "potroseno_usd" | "potroseno_mesec">;

// Isto, ali onako kako stiže sa forme: vrednosti još nisu proverene (brojevi
// su tekst iz polja, katalog su redovi forme). Čisti ih `ocistiPodesavanja()`.
export type SirovUnosPodesavanja = Partial<Record<keyof AsistentPodesavanjaUnos, unknown>>;

// Polazne vrednosti za korisnicu koja još nema svoj red. Asistent je isključen
// dok ga sama ne uključi; katalog je prazan (svaki biznis unosi svoj).
export const DEFAULT_ASISTENT_PODESAVANJA: AsistentPodesavanja = {
  ukljucen: false,
  rezim_rada: "van_radnog_vremena",
  radno_od: "08:00",
  radno_do: "20:00",
  katalog: [],
  min_dana_unapred: 2,
  kapacitet_dnevno: 0,
  gradovi_dostave: [],
  termini_isporuke: [],
  licno_preuzimanje_adresa: "",
  dodatna_pravila: "",
  poruka_potvrde:
    "Poštovani, Vaša porudžbina ({proizvod}) za {datum} je potvrđena. Hvala na poverenju 💜",
  poruka_odbijanja:
    "Poštovani, nažalost ne možemo da prihvatimo porudžbinu ({proizvod}) za {datum}. Javite nam ako Vam odgovara drugi termin 💜",
  mesecni_budzet_usd: 30,
  potroseno_usd: 0,
  potroseno_mesec: "",
};

// ── Veza sa Instagramom (kolekcija ig_veze — samo superuser) ───────
// Ono što UI sme da vidi; access_token nikad ne napušta server.
export type IgVezaStatus = {
  povezan: boolean;
  ig_username: string | null;
  token_istice: string | null; // ISO datum
  webhook_aktivan: boolean;
};

// ── Razgovori i poruke ─────────────────────────────────────────────

export type Kanal = "instagram" | "web_test";
// bot = asistent odgovara · ruzica = vlasnica je preuzela · pauza = niko ne odgovara automatski
export type RezimRazgovora = "bot" | "ruzica" | "pauza";

// Podaci o porudžbini prikupljeni iz razgovora (razgovori.prikupljeno).
// `kategorija` razlikuje proizvode istog naziva (npr. „Pistać Malina“ kao premium i kao raw torta).
export type PrikupljenaStavka = { naziv: string; kolicina: number; jedinica: Jedinica; kategorija?: string };

export type PrikupljenaPolja = {
  stavke: PrikupljenaStavka[];
  datum_isporuke?: string; // YYYY-MM-DD
  vreme_isporuke?: string;
  nacin?: "dostava" | "preuzimanje";
  grad?: string;
  adresa?: string;
  ime?: string;
  telefon?: string;
  natpis?: string;
  napomena?: string;
  alergije?: string;
  prilozi?: string[]; // URL-ovi slika koje je kupac poslao
  // Proizvodi koje je kupac tražio, a server ih nije jednoznačno našao u katalogu
  // (nema ih, ili odgovara više proizvoda). Ne ulaze u cenu ni u nacrt koji šalje
  // asistent; čuvaju se da vlasnica vidi šta je traženo kad nacrt pravi sama.
  nepoznate_stavke?: PrikupljenaStavka[];
};

export const PRAZNA_PRIKUPLJENA_POLJA: PrikupljenaPolja = { stavke: [] };

export type Razgovor = {
  id: string;
  kanal: Kanal;
  spoljni_id: string; // IGSID kupca / id test sesije
  kupac_ime: string | null;
  kupac_username: string | null;
  rezim: RezimRazgovora;
  rezim_do: string | null; // ISO; null = trajno
  prikupljeno: PrikupljenaPolja;
  poslednja_kupac: string | null; // ISO
  prozor_do: string | null; // ISO — do kada smemo da pišemo kupcu
  izvor: string | null; // npr. "ad"
  follow_up_poslat: boolean;
  obrada_od: string | null; // ISO — brava obrade
  created_at: string;
  updated_at: string;
};

export type SmerPoruke = "kupac" | "bot" | "ruzica" | "sistem";

// Prilog koji nije obična slika: video, glasovna poruka, deljena objava, reel,
// odgovor na priču… Čuva se samo adresa (Instagram je ne drži zauvek) i naslov.
export type VrstaPriloga = "video" | "audio" | "objava" | "reel" | "prica" | "pominjanje" | "prilog";
export type Prilog = { vrsta: VrstaPriloga; url: string; naslov?: string };

export type Poruka = {
  id: string;
  razgovor_id: string;
  smer: SmerPoruke;
  tekst: string;
  prilozi: string[]; // URL-ovi slika
  drugi_prilozi: Prilog[]; // video, glas, deljena objava, reel, priča…
  mid: string | null; // Instagram message id
  tokeni_ulaz: number;
  tokeni_izlaz: number;
  tokeni_kes: number;
  trosak_usd: number;
  greska: string | null;
  created_at: string;
};

// Poruka koju je asistent napisao, a kanal je NIJE isporučio kupcu (Instagram je
// odbio slanje). Ostaje u prepisci da je vlasnica vidi i pošalje sama; oznaka je
// u polju `greska`, pa ne treba novo polje u šemi. Model takvu poruku ne dobija
// kao nešto što je kupcu rečeno.
export const NEPOSLATO = "nije_poslato";

export function oznakaNeposlate(opis: string): string {
  return `${NEPOSLATO}: ${opis}`;
}

// Zašto poruka nije poslata; null = poruka je poslata (ili nije asistentova neposlata).
export function razlogNeposlate(greska: string | null | undefined): string | null {
  if (!greska || !greska.startsWith(NEPOSLATO)) return null;
  return greska.slice(NEPOSLATO.length).replace(/^:\s*/, "").trim() || "slanje nije uspelo";
}

// ── Nacrti porudžbina ──────────────────────────────────────────────

export type StatusNacrta = "na_cekanju" | "potvrdjen" | "odbijen" | "istekao";

// Validiran nacrt: isti oblik kao OrderInput (da potvrda ide pravo u postojeći
// saveOrder), plus slike koje je kupac poslao. `test` = nacrt iz test chata:
// prikazuje se sa oznakom TEST, ne zauzima termin i ne sme da postane porudžbina.
// `za_odluku` = šta u nacrtu nije po redovnim pravilima (kraći rok, mesto dostave
// van spiska): ekran nacrta (F3) to mora jasno da pokaže vlasnici pre potvrde.
export type NacrtPodaci = OrderInput & { prilozi?: string[]; test?: boolean; za_odluku?: string[] };

export type Nacrt = {
  id: string;
  razgovor_id: string;
  status: StatusNacrta;
  podaci: NacrtPodaci | null; // null = zapis bez čitljivih podataka
  okvirna_cena: number | null;
  order_id: string | null; // popunjeno posle potvrde
  razlog_odbijanja: string | null;
  created_at: string;
  updated_at: string;
};
