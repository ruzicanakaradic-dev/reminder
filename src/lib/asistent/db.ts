import "server-only";
import type PocketBase from "pocketbase";
import { pbAdmin } from "@/lib/pb/server";
import {
  DEFAULT_ASISTENT_PODESAVANJA,
  PRAZNA_PRIKUPLJENA_POLJA,
  type AsistentPodesavanja,
  type IgVezaStatus,
  type Kanal,
  type Nacrt,
  type NacrtPodaci,
  type Poruka,
  type PrikupljenaPolja,
  type Prilog,
  type Razgovor,
  type RezimRazgovora,
  type SmerPoruke,
  type StatusNacrta,
} from "@/lib/asistent/tipovi";
import { KorisnickaGreska } from "@/lib/greske";
import { DEFAULT_SETTINGS } from "@/lib/transport";
import { podesavanjaIzZapisa, trenutak } from "@/lib/asistent/validacija";
import { drugiPriloziIzZapisa, priloziZaUpis, slikeIzZapisa } from "@/lib/asistent/prilozi";

// Svi PocketBase upiti asistenta koji rade u POZADINI (webhook, cron, obrada
// razgovora) — preko superuser klijenta, koji vidi podatke SVIH korisnica.
//
// PRAVILO OVOG FAJLA: PocketBase pravila ovde ne štite, pa svaki upit mora da
// ide kroz `zaKorisnicu()` (filter uvek počinje sa `user = {:uid}`), a svaki
// create mora da postavi `user`. Nijedna funkcija ne prima "golo" filter-string.
//
// `userId` mora da dolazi iz pouzdanog izvora: iz `ig_veze` (webhook), iz
// `pbUserVerified()` (zahtev prijavljene korisnice) ili iz samog zapisa (cron).

export type Rec = Record<string, unknown> & { id: string };

// Filter ograničen na jednu korisnicu. `dodatno` je opcioni uslov sa
// {:param} mestima (vrednosti idu kroz `params`, nikad spajanjem stringova).
export function zaKorisnicu(
  pb: PocketBase,
  userId: string,
  dodatno?: string,
  params: Record<string, unknown> = {}
): string {
  if (!userId) throw new Error("asistent/db: nedostaje userId — upit bez korisnice nije dozvoljen.");
  const izraz = dodatno ? `user = {:uid} && (${dodatno})` : "user = {:uid}";
  return pb.filter(izraz, { ...params, uid: userId });
}

// ── PocketBase zapis → tipovi ──────────────────────────────────────
// PocketBase ne čuva NULL: prazan tekst/datum je "", prazan broj je 0.

const s = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

function izbor<T extends string>(v: unknown, dozvoljeno: readonly T[], podrazumevano: T): T {
  return dozvoljeno.includes(v as T) ? (v as T) : podrazumevano;
}

function prikupljeno(v: unknown): PrikupljenaPolja {
  if (!v || typeof v !== "object" || Array.isArray(v)) return { ...PRAZNA_PRIKUPLJENA_POLJA };
  const p = v as Partial<PrikupljenaPolja>;
  return { ...p, stavke: Array.isArray(p.stavke) ? p.stavke : [] };
}

const KANALI: readonly Kanal[] = ["instagram", "web_test"];
const REZIMI: readonly RezimRazgovora[] = ["bot", "ruzica", "pauza"];
const SMEROVI: readonly SmerPoruke[] = ["kupac", "bot", "ruzica", "sistem"];
const STATUSI_NACRTA: readonly StatusNacrta[] = ["na_cekanju", "potvrdjen", "odbijen", "istekao"];

export function razgovorIzZapisa(r: Rec): Razgovor {
  return {
    id: r.id,
    kanal: izbor(r.kanal, KANALI, "instagram"),
    spoljni_id: String(r.spoljni_id ?? ""),
    kupac_ime: s(r.kupac_ime),
    kupac_username: s(r.kupac_username),
    // nepoznat režim → "pauza": u nedoumici asistent ćuti
    rezim: izbor(r.rezim, REZIMI, "pauza"),
    rezim_do: s(r.rezim_do),
    prikupljeno: prikupljeno(r.prikupljeno),
    poslednja_kupac: s(r.poslednja_kupac),
    prozor_do: s(r.prozor_do),
    izvor: s(r.izvor),
    follow_up_poslat: r.follow_up_poslat === true,
    obrada_od: s(r.obrada_od),
    created_at: String(r.created ?? ""),
    updated_at: String(r.updated ?? ""),
  };
}

export function porukaIzZapisa(r: Rec): Poruka {
  return {
    id: r.id,
    razgovor_id: String(r.razgovor ?? ""),
    smer: izbor(r.smer, SMEROVI, "sistem"),
    tekst: String(r.tekst ?? ""),
    prilozi: slikeIzZapisa(r.prilozi),
    drugi_prilozi: drugiPriloziIzZapisa(r.prilozi),
    mid: s(r.mid),
    tokeni_ulaz: n(r.tokeni_ulaz),
    tokeni_izlaz: n(r.tokeni_izlaz),
    tokeni_kes: n(r.tokeni_kes),
    trosak_usd: n(r.trosak_usd),
    greska: s(r.greska),
    created_at: String(r.created ?? ""),
  };
}

export function nacrtIzZapisa(r: Rec): Nacrt {
  const podaci =
    r.podaci && typeof r.podaci === "object" && !Array.isArray(r.podaci) ? (r.podaci as NacrtPodaci) : null;
  return {
    id: r.id,
    razgovor_id: String(r.razgovor ?? ""),
    status: izbor(r.status, STATUSI_NACRTA, "na_cekanju"),
    podaci,
    okvirna_cena: n(r.okvirna_cena) || null,
    order_id: s(r.order),
    razlog_odbijanja: s(r.razlog_odbijanja),
    created_at: String(r.created ?? ""),
    updated_at: String(r.updated ?? ""),
  };
}

// ── Upiti ──────────────────────────────────────────────────────────

// Podešavanja asistenta jedne korisnice (za obradu razgovora u pozadini).
// Bez reda → podrazumevane vrednosti, u kojima je asistent ISKLJUČEN.
export async function podesavanjaKorisnice(userId: string): Promise<AsistentPodesavanja> {
  return (await podesavanjaAkoPostoje(userId)) ?? { ...DEFAULT_ASISTENT_PODESAVANJA };
}

// Isto, ali null kad korisnica nema svoj red. Red pravi samo server (seed /
// superuser), pa je „ima red“ ujedno i dozvola da asistent za nju troši model.
export async function podesavanjaAkoPostoje(userId: string): Promise<AsistentPodesavanja | null> {
  const pb = await pbAdmin();
  const res = await pb.collection("asistent_podesavanja").getList(1, 1, {
    filter: zaKorisnicu(pb, userId),
    skipTotal: true,
  });
  const r = res.items[0] as Rec | undefined;
  return r ? podesavanjaIzZapisa(r) : null;
}

// Naziv biznisa i prag besplatne dostave iz `app_settings` (bez reda →
// podrazumevano, kao getSettings() u data.ts).
export async function postavkeBiznisa(userId: string): Promise<{ naziv_biznisa: string; besplatna_dostava_od: number }> {
  const pb = await pbAdmin();
  const res = await pb.collection("app_settings").getList(1, 1, {
    filter: zaKorisnicu(pb, userId),
    fields: "naziv_biznisa,besplatna_dostava_od",
    skipTotal: true,
  });
  const r = res.items[0] as Rec | undefined;
  return {
    naziv_biznisa: s(r?.naziv_biznisa) ?? "",
    besplatna_dostava_od: n(r?.besplatna_dostava_od) || DEFAULT_SETTINGS.besplatna_dostava_od,
  };
}

// Status Instagram veze za prikaz u aplikaciji. `access_token` se ne čita.
export async function igVezaStatus(userId: string): Promise<IgVezaStatus> {
  const pb = await pbAdmin();
  const res = await pb.collection("ig_veze").getList(1, 1, {
    filter: zaKorisnicu(pb, userId),
    fields: "id,ig_username,token_istice,webhook_aktivan",
    skipTotal: true,
  });
  const r = res.items[0] as Rec | undefined;
  if (!r) return { povezan: false, ig_username: null, token_istice: null, webhook_aktivan: false };
  return {
    povezan: true,
    ig_username: s(r.ig_username),
    token_istice: s(r.token_istice),
    webhook_aktivan: r.webhook_aktivan === true,
  };
}

// ── Razgovori ──────────────────────────────────────────────────────

// Zapis po id-ju, ali SAMO ako pripada korisnici (tuđi id → null). Superuser
// klijent bi `getOne(id)` vratio bez obzira čiji je zapis, zato ide kroz filter.
async function svojZapis(pb: PocketBase, kolekcija: string, userId: string, id: string, fields?: string): Promise<Rec | null> {
  if (!id) return null;
  const res = await pb.collection(kolekcija).getList(1, 1, {
    filter: zaKorisnicu(pb, userId, "id = {:id}", { id }),
    skipTotal: true,
    ...(fields ? { fields } : {}),
  });
  return (res.items[0] as Rec | undefined) ?? null;
}

async function obavezanZapis(pb: PocketBase, kolekcija: string, userId: string, id: string): Promise<Rec> {
  const r = await svojZapis(pb, kolekcija, userId, id, "id");
  if (!r) throw new Error(`asistent/db: zapis ${kolekcija}/${id} ne postoji ili ne pripada korisnici.`);
  return r;
}

export async function razgovorKorisnice(userId: string, razgovorId: string): Promise<Razgovor | null> {
  const pb = await pbAdmin();
  const r = await svojZapis(pb, "razgovori", userId, razgovorId);
  return r ? razgovorIzZapisa(r) : null;
}

export async function razgovorPoSpoljnomId(userId: string, kanal: Kanal, spoljniId: string): Promise<Razgovor | null> {
  const pb = await pbAdmin();
  const res = await pb.collection("razgovori").getList(1, 1, {
    filter: zaKorisnicu(pb, userId, "kanal = {:kanal} && spoljni_id = {:sid}", { kanal, sid: spoljniId }),
    skipTotal: true,
  });
  const r = res.items[0] as Rec | undefined;
  return r ? razgovorIzZapisa(r) : null;
}

// Vraća postojeći razgovor ili pravi nov (režim „bot“).
export async function nadjiIliNapraviRazgovor(userId: string, kanal: Kanal, spoljniId: string): Promise<Razgovor> {
  const postojeci = await razgovorPoSpoljnomId(userId, kanal, spoljniId);
  if (postojeci) return postojeci;
  const pb = await pbAdmin();
  try {
    const r = await pb.collection("razgovori").create({
      user: userId,
      kanal,
      spoljni_id: spoljniId,
      rezim: "bot",
      prikupljeno: { ...PRAZNA_PRIKUPLJENA_POLJA },
    });
    return razgovorIzZapisa(r as Rec);
  } catch (e) {
    // Dva zahteva u isto vreme: drugi pada na jedinstvenom indeksu → uzmi onaj koji je napravljen.
    const napravljen = await razgovorPoSpoljnomId(userId, kanal, spoljniId);
    if (napravljen) return napravljen;
    throw e;
  }
}

export type IzmeneRazgovora = Partial<{
  rezim: RezimRazgovora;
  rezim_do: string | null;
  prikupljeno: PrikupljenaPolja;
  poslednja_kupac: string | null;
  prozor_do: string | null;
  follow_up_poslat: boolean;
  kupac_ime: string | null;
  kupac_username: string | null;
  izvor: string | null;
}>;

export async function izmeniRazgovor(userId: string, razgovorId: string, izmene: IzmeneRazgovora): Promise<void> {
  const pb = await pbAdmin();
  await obavezanZapis(pb, "razgovori", userId, razgovorId);
  // PocketBase ne čuva NULL: null → prazno
  const telo = Object.fromEntries(Object.entries(izmene).map(([k, v]) => [k, v === null ? "" : v]));
  await pb.collection("razgovori").update(razgovorId, telo);
}

// Briše razgovor; poruke i nacrti tog razgovora se brišu kaskadno.
export async function obrisiRazgovor(userId: string, razgovorId: string): Promise<void> {
  const pb = await pbAdmin();
  await obavezanZapis(pb, "razgovori", userId, razgovorId);
  await pb.collection("razgovori").delete(razgovorId);
}

// ── Brava obrade (razgovori.obrada_od) ─────────────────────────────
// PocketBase nema „upiši ako je prazno“, pa je brava optimistička: upiši svoj
// trenutak, sačekaj, pročitaj ponovo — ko vidi svoj trenutak, drži bravu.
// Dva zahteva u istoj milisekundi mogu oba da prođu; to pokriva debounce u
// mozak.ts (obrađuje se samo poziv za POSLEDNJU poruku kupca).

export const BRAVA_ZASTAREVA_MS = 60_000; // obrada traje najviše ~25 s; starija brava je ostala od srušenog poziva

const pauza = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// Vraća „ključ“ brave, ili null ako razgovor već neko obrađuje.
export async function zakljucajRazgovor(userId: string, razgovorId: string): Promise<string | null> {
  const pb = await pbAdmin();
  const r = await svojZapis(pb, "razgovori", userId, razgovorId, "id,obrada_od");
  if (!r) return null;
  const drzi = trenutak(s(r.obrada_od));
  if (Date.now() - drzi < BRAVA_ZASTAREVA_MS) return null;
  const kljuc = new Date().toISOString();
  await pb.collection("razgovori").update(razgovorId, { obrada_od: kljuc });
  await pauza(120 + Math.floor(Math.random() * 80));
  const posle = await svojZapis(pb, "razgovori", userId, razgovorId, "id,obrada_od");
  return posle && trenutak(s(posle.obrada_od)) === Date.parse(kljuc) ? kljuc : null;
}

// Otključava samo ako bravu i dalje držimo mi (da ne otključamo tuđu).
export async function otkljucajRazgovor(userId: string, razgovorId: string, kljuc: string): Promise<void> {
  const pb = await pbAdmin();
  const r = await svojZapis(pb, "razgovori", userId, razgovorId, "id,obrada_od");
  if (r && trenutak(s(r.obrada_od)) === Date.parse(kljuc)) {
    await pb.collection("razgovori").update(razgovorId, { obrada_od: "" });
  }
}

// ── Poruke ─────────────────────────────────────────────────────────

// Poslednjih `limit` poruka razgovora, od najstarije ka najnovijoj.
export async function poslednjePoruke(userId: string, razgovorId: string, limit: number): Promise<Poruka[]> {
  const pb = await pbAdmin();
  const res = await pb.collection("poruke").getList(1, limit, {
    filter: zaKorisnicu(pb, userId, "razgovor = {:rid}", { rid: razgovorId }),
    sort: "-created",
    skipTotal: true,
  });
  return (res.items as Rec[]).map(porukaIzZapisa).reverse();
}

// Id poslednje poruke kupca (za debounce: „da li je posle moje stigla nova?“).
export async function poslednjaPorukaKupca(userId: string, razgovorId: string): Promise<string | null> {
  const pb = await pbAdmin();
  const res = await pb.collection("poruke").getList(1, 1, {
    filter: zaKorisnicu(pb, userId, 'razgovor = {:rid} && smer = "kupac"', { rid: razgovorId }),
    sort: "-created",
    fields: "id",
    skipTotal: true,
  });
  return (res.items[0] as Rec | undefined)?.id ?? null;
}

export type NovaPoruka = {
  smer: SmerPoruke;
  tekst: string;
  prilozi?: string[]; // URL-ovi slika
  drugi_prilozi?: Prilog[];
  mid?: string;
  tokeni_ulaz?: number;
  tokeni_izlaz?: number;
  tokeni_kes?: number;
  trosak_usd?: number;
  greska?: string;
};

export async function upisiPoruku(userId: string, razgovorId: string, p: NovaPoruka): Promise<Poruka> {
  const pb = await pbAdmin();
  await obavezanZapis(pb, "razgovori", userId, razgovorId);
  const r = await pb.collection("poruke").create({
    user: userId,
    razgovor: razgovorId,
    smer: p.smer,
    tekst: p.tekst.slice(0, 10_000),
    prilozi: priloziZaUpis(p.prilozi ?? [], p.drugi_prilozi),
    mid: p.mid ?? "",
    tokeni_ulaz: p.tokeni_ulaz ?? 0,
    tokeni_izlaz: p.tokeni_izlaz ?? 0,
    tokeni_kes: p.tokeni_kes ?? 0,
    trosak_usd: p.trosak_usd ?? 0,
    greska: (p.greska ?? "").slice(0, 2000),
  });
  return porukaIzZapisa(r as Rec);
}

// ── Zauzetost po danima (kapacitet) ────────────────────────────────

// Broj porudžbina + nacrta na čekanju po datumu isporuke, u zadatom rasponu.
// Nacrti iz test chata se ne računaju (ne smeju da zauzmu pravi termin).
export async function zauzetostPoDanima(userId: string, od: string, doDatuma: string): Promise<Record<string, number>> {
  const pb = await pbAdmin();
  const [porudzbine, nacrti] = await Promise.all([
    pb.collection("orders").getFullList({
      filter: zaKorisnicu(pb, userId, "datum_isporuke >= {:od} && datum_isporuke <= {:do}", { od, do: doDatuma }),
      fields: "datum_isporuke",
    }),
    pb.collection("nacrti_porudzbina").getFullList({
      filter: zaKorisnicu(pb, userId, 'status = "na_cekanju" && razgovor.kanal != "web_test"'),
      fields: "podaci",
    }),
  ]);
  const zauzeto: Record<string, number> = {};
  const dodaj = (d: unknown) => {
    if (typeof d === "string" && d >= od && d <= doDatuma) zauzeto[d] = (zauzeto[d] ?? 0) + 1;
  };
  for (const o of porudzbine as Rec[]) dodaj(o.datum_isporuke);
  for (const nacrt of nacrti as Rec[]) dodaj((nacrt.podaci as { datum_isporuke?: unknown } | null)?.datum_isporuke);
  return zauzeto;
}

// ── Nacrti ─────────────────────────────────────────────────────────

// Nacrt ovog razgovora koji čeka potvrdu (najnoviji), ili null.
export async function nacrtNaCekanju(userId: string, razgovorId: string): Promise<Nacrt | null> {
  const pb = await pbAdmin();
  const res = await pb.collection("nacrti_porudzbina").getList(1, 1, {
    filter: zaKorisnicu(pb, userId, 'razgovor = {:rid} && status = "na_cekanju"', { rid: razgovorId }),
    sort: "-created",
    skipTotal: true,
  });
  const r = res.items[0] as Rec | undefined;
  return r ? nacrtIzZapisa(r) : null;
}

// Pravi nacrt „na čekanju“. Nacrt NIJE porudžbina: u `orders` ulazi tek kad ga vlasnica potvrdi (F3).
export async function napraviNacrt(userId: string, razgovorId: string, podaci: NacrtPodaci, okvirnaCena: number | null): Promise<Nacrt> {
  const pb = await pbAdmin();
  await obavezanZapis(pb, "razgovori", userId, razgovorId);
  const r = await pb.collection("nacrti_porudzbina").create({
    user: userId,
    razgovor: razgovorId,
    status: "na_cekanju",
    podaci,
    okvirna_cena: okvirnaCena ?? 0,
  });
  return nacrtIzZapisa(r as Rec);
}

// ── Brojač troška ──────────────────────────────────────────────────

// Dodaje trošak u mesečni brojač (novi mesec → brojač kreće od nule).
// Vraća potrošeno pre i posle, da pozivalac vidi da li je pređen prag budžeta.
export async function upisiTrosak(userId: string, usd: number, mesec: string): Promise<{ pre: number; posle: number } | null> {
  if (!(usd > 0)) return null;
  const pb = await pbAdmin();
  const res = await pb.collection("asistent_podesavanja").getList(1, 1, {
    filter: zaKorisnicu(pb, userId),
    fields: "id,potroseno_usd,potroseno_mesec",
    skipTotal: true,
  });
  const r = res.items[0] as Rec | undefined;
  if (!r) return null;
  if (r.potroseno_mesec === mesec) {
    // "polje+" = PocketBase sabira na serveru, pa se dva istovremena upisa ne gaze
    await pb.collection("asistent_podesavanja").update(r.id, { "potroseno_usd+": usd });
    return { pre: n(r.potroseno_usd), posle: n(r.potroseno_usd) + usd };
  }
  await pb.collection("asistent_podesavanja").update(r.id, { potroseno_usd: usd, potroseno_mesec: mesec });
  return { pre: 0, posle: usd };
}

// ── Instagram veza (ig_veze) ───────────────────────────────────────
// `access_token` je tajna: ove funkcije ga vraćaju samo kodu koji zove
// Instagram API (kanali/instagram*.ts, cron). Nikad u odgovor rute, nikad u log.

export type IgVeza = {
  id: string;
  userId: string;
  ig_user_id: string;
  ig_username: string | null;
  token: string;
  token_istice: string | null;
  webhook_aktivan: boolean;
};

function igVezaIzZapisa(r: Rec): IgVeza {
  return {
    id: r.id,
    userId: String(r.user ?? ""),
    ig_user_id: String(r.ig_user_id ?? ""),
    ig_username: s(r.ig_username),
    token: String(r.access_token ?? ""),
    token_istice: s(r.token_istice),
    webhook_aktivan: r.webhook_aktivan === true,
  };
}

// IZUZETAK od pravila „svaki upit kroz zaKorisnicu()“ — i jedino mesto gde se
// korisnica tek ODREĐUJE: webhook zna samo Instagram nalog (entry.id), a
// `ig_user_id` je jedinstven u celoj kolekciji. Sve posle ovoga ide sa
// `userId` iz vraćenog zapisa.
export async function vezaPoIgNalogu(igUserId: string): Promise<IgVeza | null> {
  if (!igUserId) return null;
  const pb = await pbAdmin();
  const res = await pb.collection("ig_veze").getList(1, 1, {
    filter: pb.filter("ig_user_id = {:ig}", { ig: igUserId }),
    skipTotal: true,
  });
  const r = res.items[0] as Rec | undefined;
  const veza = r ? igVezaIzZapisa(r) : null;
  return veza && veza.userId && veza.token ? veza : null;
}

export async function vezaKorisnice(userId: string): Promise<IgVeza | null> {
  const pb = await pbAdmin();
  const res = await pb.collection("ig_veze").getList(1, 1, { filter: zaKorisnicu(pb, userId), skipTotal: true });
  const r = res.items[0] as Rec | undefined;
  return r ? igVezaIzZapisa(r) : null;
}

export type NovaIgVeza = { ig_user_id: string; ig_username: string; access_token: string; token_istice: string; webhook_aktivan: boolean };

// Upisuje vezu korisnice (jedna po korisnici; ponovno povezivanje je zamenjuje).
// Instagram nalog koji je već povezan sa DRUGIM nalogom aplikacije se odbija.
export async function sacuvajIgVezu(userId: string, v: NovaIgVeza): Promise<void> {
  const pb = await pbAdmin();
  const zauzet = await pb.collection("ig_veze").getList(1, 1, {
    filter: pb.filter("ig_user_id = {:ig} && user != {:uid}", { ig: v.ig_user_id, uid: userId }),
    fields: "id",
    skipTotal: true,
  });
  if (zauzet.items.length > 0) {
    throw new KorisnickaGreska("Ovaj Instagram nalog je već povezan sa drugim nalogom u aplikaciji.");
  }
  const postojece = await pb.collection("ig_veze").getFullList({ filter: zaKorisnicu(pb, userId), fields: "id" });
  const [prva, ...visak] = postojece as Rec[];
  for (const r of visak) await pb.collection("ig_veze").delete(r.id);
  if (prva) await pb.collection("ig_veze").update(prva.id, v);
  else await pb.collection("ig_veze").create({ user: userId, ...v });
}

export async function izmeniIgVezu(
  userId: string,
  izmene: Partial<Pick<NovaIgVeza, "access_token" | "token_istice" | "webhook_aktivan">>
): Promise<void> {
  const pb = await pbAdmin();
  const res = await pb.collection("ig_veze").getList(1, 1, { filter: zaKorisnicu(pb, userId), fields: "id", skipTotal: true });
  const r = res.items[0] as Rec | undefined;
  if (r) await pb.collection("ig_veze").update(r.id, izmene);
}

export async function obrisiIgVezu(userId: string): Promise<void> {
  const pb = await pbAdmin();
  const sve = await pb.collection("ig_veze").getFullList({ filter: zaKorisnicu(pb, userId), fields: "id" });
  for (const r of sve as Rec[]) await pb.collection("ig_veze").delete(r.id);
}

// ── Poruke: provera po Instagram id-ju ─────────────────────────────

// Da li je poruka sa ovim `mid` već upisana (Meta ponavlja webhook; echo naše poruke).
export async function porukaPostoji(userId: string, mid: string): Promise<boolean> {
  if (!mid) return false;
  const pb = await pbAdmin();
  const res = await pb.collection("poruke").getList(1, 1, {
    filter: zaKorisnicu(pb, userId, "mid = {:mid}", { mid }),
    fields: "id",
    skipTotal: true,
  });
  return res.items.length > 0;
}

// ── Pozadinski posao (cron /api/cron/asistent) ─────────────────────
// Cron radi za sve korisnice redom: prvo spisak korisnica, pa za svaku
// isti upiti sa `zaKorisnicu()` kao i svuda. `userId` ovde dolazi iz samog zapisa.

const pbDatum = (d: Date | string) => new Date(d).toISOString().replace("T", " ");

// IZUZETAK (kao vezaPoIgNalogu): spisak korisnica koje imaju asistenta.
export async function korisniceSaAsistentom(): Promise<string[]> {
  const pb = await pbAdmin();
  const svi = await pb.collection("asistent_podesavanja").getFullList({ fields: "user" });
  return [...new Set((svi as unknown as { user?: string }[]).map((r) => String(r.user ?? "")).filter(Boolean))];
}

// Razgovori u kojima je kupac poslednji put pisao u zadatom periodu, a
// follow-up još nije poslat. Konačnu odluku donosi `odlukaOFollowUpu()`.
export async function kandidatiZaFollowUp(userId: string, od: Date, doTrenutka: Date): Promise<Razgovor[]> {
  const pb = await pbAdmin();
  const res = await pb.collection("razgovori").getList(1, 50, {
    filter: zaKorisnicu(
      pb,
      userId,
      'kanal = "instagram" && rezim = "bot" && follow_up_poslat = false && poslednja_kupac >= {:od} && poslednja_kupac <= {:do}',
      { od: pbDatum(od), do: pbDatum(doTrenutka) }
    ),
    sort: "poslednja_kupac",
    skipTotal: true,
  });
  return (res.items as Rec[]).map(razgovorIzZapisa);
}

// Razgovori koje vlasnica privremeno vodi, a rok za njen odgovor je prošao
// (`rezim_do`), dok je kupac pisao nedavno. Redovno ih nastavlja tajmer; ovo je
// rezerva za cron, kad se tajmer prekine. Da li kupac zaista čeka odlučuje mozak.
export async function razgovoriZaNastavak(userId: string, kupacPisaoOd: Date, sada: Date): Promise<Razgovor[]> {
  const pb = await pbAdmin();
  const res = await pb.collection("razgovori").getList(1, 20, {
    filter: zaKorisnicu(
      pb,
      userId,
      'kanal = "instagram" && rezim = "ruzica" && rezim_do != "" && rezim_do <= {:sada} && poslednja_kupac >= {:od}',
      { sada: pbDatum(sada), od: pbDatum(kupacPisaoOd) }
    ),
    sort: "poslednja_kupac",
    skipTotal: true,
  });
  return (res.items as Rec[]).map(razgovorIzZapisa);
}

export type NacrtZaOdrzavanje = {
  nacrt: Nacrt;
  kanal: Kanal | null;
  // undefined = baza još nema polje `podsetnik_poslat` (šema nije uvezena)
  podsetnik_poslat: boolean | undefined;
};

export async function nacrtiNaCekanjuKorisnice(userId: string): Promise<NacrtZaOdrzavanje[]> {
  const pb = await pbAdmin();
  const svi = await pb.collection("nacrti_porudzbina").getFullList({
    filter: zaKorisnicu(pb, userId, 'status = "na_cekanju"'),
    expand: "razgovor",
  });
  return (svi as Rec[]).map((r) => {
    const razgovor = (r.expand as { razgovor?: Rec } | undefined)?.razgovor;
    return {
      nacrt: nacrtIzZapisa(r),
      kanal: razgovor ? izbor(razgovor.kanal, KANALI, "instagram") : null,
      podsetnik_poslat: typeof r.podsetnik_poslat === "boolean" ? r.podsetnik_poslat : undefined,
    };
  });
}

export async function oznaciNacrt(userId: string, nacrtId: string, izmene: { status?: "istekao"; podsetnik_poslat?: true }): Promise<void> {
  const pb = await pbAdmin();
  await obavezanZapis(pb, "nacrti_porudzbina", userId, nacrtId);
  await pb.collection("nacrti_porudzbina").update(nacrtId, izmene);
}

// Briše poruke korisnice starije od granice (najviše `najvise` po pozivu). Vraća broj obrisanih.
export async function obrisiStarePoruke(userId: string, granica: string, najvise: number): Promise<number> {
  const pb = await pbAdmin();
  const res = await pb.collection("poruke").getList(1, najvise, {
    filter: zaKorisnicu(pb, userId, "created < {:granica}", { granica }),
    fields: "id",
    sort: "created",
    skipTotal: true,
  });
  for (const r of res.items as Rec[]) await pb.collection("poruke").delete(r.id);
  return res.items.length;
}
