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
  type Razgovor,
  type RezimRazgovora,
  type SmerPoruke,
  type StatusNacrta,
} from "@/lib/asistent/tipovi";
import { podesavanjaIzZapisa } from "@/lib/asistent/validacija";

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
const lista = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : [];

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
    prilozi: lista(r.prilozi),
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
  const pb = await pbAdmin();
  const res = await pb.collection("asistent_podesavanja").getList(1, 1, {
    filter: zaKorisnicu(pb, userId),
    skipTotal: true,
  });
  const r = res.items[0] as Rec | undefined;
  return r ? podesavanjaIzZapisa(r) : { ...DEFAULT_ASISTENT_PODESAVANJA };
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

// Koliko nacrta čeka potvrdu (bedž u navigaciji, baner na početnoj — F3).
export async function brojNacrtaNaCekanju(userId: string): Promise<number> {
  const pb = await pbAdmin();
  const res = await pb.collection("nacrti_porudzbina").getList(1, 1, {
    filter: zaKorisnicu(pb, userId, "status = {:st}", { st: "na_cekanju" }),
    fields: "id",
  });
  return res.totalItems;
}
