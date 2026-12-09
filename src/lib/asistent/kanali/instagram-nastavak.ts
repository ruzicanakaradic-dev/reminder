import "server-only";
import type { Razgovor } from "@/lib/asistent/tipovi";
import { poslednjaPorukaKupca, razgovorKorisnice, vezaKorisnice, type IgVeza } from "@/lib/asistent/db";
import { obradiRazgovor, type IshodObrade, type OpcijeObrade } from "@/lib/asistent/mozak";
import { javniUrl, posaljiKupcu } from "@/lib/asistent/kanali/instagram";
import { cekaNaRok, planNastavka, trenutakRoka } from "@/lib/asistent/kanali/instagram-pravila";

// Nastavak razgovora koji vlasnica privremeno vodi (docs/asistent-spec.md, dodatak
// „pauza posle ručnog odgovora“): kupac je pisao, a ona nije odgovorila u roku
// (`razgovori.rezim_do`), pa asistent preuzima i odgovara.
//
// Rok se dočeka lancem kratkih poziva rute `/api/asistent/nastavak`: jedan poziv
// na Vercelu ne sme da traje 10 minuta, pa svaki sačeka najviše 45 s i pozove
// sledeći. Ako se lanac prekine, razgovor pokupi cron (`odrzavanje.ts`).

export const PUTANJA_NASTAVKA = "/api/asistent/nastavak";
const ROK_POZIVA_MS = 10_000;

export type ZahtevNastavka = { userId: string; razgovorId: string; rok: string; korak: number };

const pauza = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// Slanje odgovora asistenta preko Instagrama, u obliku koji traži `obradiRazgovor`.
// Kad Instagram ne isporuči poruku, mozak je čuva kao neposlatu i javlja vlasnici.
export function slanjeNaInstagram(userId: string, veza?: IgVeza | null): NonNullable<OpcijeObrade["posalji"]> {
  return async (r: Razgovor, tekst: string) => {
    const s = await posaljiKupcu(userId, r, tekst, veza);
    return s.poslato ? { mid: s.mid || undefined } : { neposlato: s.opis };
  };
}

// Pokreće (ili produžava) lanac. Ne baca: bez javne adrese ili tajne, i kad poziv
// ne uspe, razgovor ostaje za cron. Vraća da li je sledeći poziv primljen.
export async function zakaziNastavak(z: ZahtevNastavka): Promise<boolean> {
  const baza = javniUrl();
  const tajna = process.env.CRON_SECRET?.trim();
  if (!baza || !tajna) {
    console.warn("[asistent/nastavak] tajmer nije pokrenut (nema ASISTENT_PUBLIC_URL ili CRON_SECRET); razgovor nastavlja cron");
    return false;
  }
  try {
    const res = await fetch(`${baza}${PUTANJA_NASTAVKA}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tajna}`, "Content-Type": "application/json" },
      body: JSON.stringify(z),
      signal: AbortSignal.timeout(ROK_POZIVA_MS),
      cache: "no-store",
    });
    if (!res.ok) console.error(`[asistent/nastavak] sledeći korak nije primljen (${res.status}); razgovor nastavlja cron`);
    return res.ok;
  } catch {
    console.error("[asistent/nastavak] sledeći korak nije pozvan; razgovor nastavlja cron");
    return false;
  }
}

// Rok je prošao: ako vlasnica i dalje nije odgovorila, asistent odgovara na
// poslednju poruku kupca. Sve provere su i u mozgu (režim, budžet, radno vreme,
// „kupcu je već odgovoreno“), pa dva poziva za isti rok ne daju dva odgovora.
export async function nastaviRazgovor(userId: string, razgovorId: string, rok: string): Promise<IshodObrade | null> {
  const razgovor = await razgovorKorisnice(userId, razgovorId);
  if (!razgovor || razgovor.kanal !== "instagram" || !cekaNaRok(razgovor, rok) || trenutakRoka(rok) > Date.now()) return null;
  const porukaId = await poslednjaPorukaKupca(userId, razgovorId);
  if (!porukaId) return null;
  const ishod = await obradiRazgovor(userId, razgovorId, {
    porukaId,
    debounceMs: 0,
    posalji: slanjeNaInstagram(userId, await vezaKorisnice(userId)),
  });
  if (ishod.status === "odgovoreno") console.info("[asistent/nastavak] vlasnica nije odgovorila u roku: asistent je nastavio razgovor");
  if (ishod.status === "preskoceno") console.info(`[asistent/nastavak] bez odgovora: ${ishod.razlog}`);
  if (ishod.status === "greska") console.error(`[asistent/nastavak] obrada nije uspela: ${ishod.greska}`);
  return ishod;
}

// Jedan poziv lanca: odustani (vlasnica je odgovorila ili je razgovor promenjen),
// sačekaj pa pozovi sledeći, ili obradi. Obrada ide u svom pozivu, da čekanje i
// model zajedno ne pređu vreme koje jedan poziv sme da traje.
export async function korakNastavka(z: ZahtevNastavka): Promise<void> {
  const plan = planNastavka({ razgovor: await razgovorKorisnice(z.userId, z.razgovorId), rok: z.rok, korak: z.korak });
  if (plan.radnja === "odustani") return;
  if (plan.radnja === "obradi") {
    await nastaviRazgovor(z.userId, z.razgovorId, z.rok);
    return;
  }
  await pauza(plan.ms);
  await zakaziNastavak({ ...z, korak: z.korak + 1 });
}
