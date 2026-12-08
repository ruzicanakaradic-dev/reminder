// ČISTA pravila pozadinskog posla asistenta (docs/asistent-spec.md §9, cron
// /api/cron/asistent): kada se obnavlja token, kome ide follow-up, kada nacrt
// ističe i kada vlasnica dobija podsetnik. Bez baze i bez mreže.
import type { AsistentPodesavanja, NacrtPodaci, PrikupljenaPolja, Razgovor } from "@/lib/asistent/tipovi";
import { prozorOtvoren } from "@/lib/asistent/kanali/instagram-pravila";
import { datumZaKupca, jeDatum, trenutak, vremeBeograd } from "@/lib/asistent/validacija";

const SAT = 3600_000;
const DAN = 24 * SAT;

// ── Instagram token ────────────────────────────────────────────────
// Dugotrajni token važi ~60 dana i obnavlja se pre isteka. Istekao token se
// ne može obnoviti: nalog mora ponovo da se poveže.

export const OBNOVI_TOKEN_DANA = 10;

export type StanjeTokena = "vazi" | "obnovi" | "istekao";

export function stanjeTokena(token_istice: string | null | undefined, sada: Date = new Date()): StanjeTokena {
  const istice = trenutak(token_istice);
  if (!istice) return "obnovi"; // nepoznat rok: probaj da ga obnoviš
  if (istice <= sada.getTime()) return "istekao";
  return istice - sada.getTime() < OBNOVI_TOKEN_DANA * DAN ? "obnovi" : "vazi";
}

// ── Follow-up ──────────────────────────────────────────────────────
// Kupac je stao na pola (rekao šta želi, a nacrt nije poslat): JEDNA nežna
// poruka 3–20 h posle njegove poslednje poruke, dok je prozor otvoren.

export const FOLLOW_UP_OD_H = 3;
export const FOLLOW_UP_DO_H = 20;
// Podsetnik kupcu ne ide noću.
export const FOLLOW_UP_DAN_OD = "09:00";
export const FOLLOW_UP_DAN_DO = "21:00";

export function uDnevnomTerminu(sada: Date = new Date()): boolean {
  const v = vremeBeograd(sada);
  return v >= FOLLOW_UP_DAN_OD && v < FOLLOW_UP_DAN_DO;
}

export type RazlogBezFollowUpa =
  | "iskljucen"
  | "kanal"
  | "rezim"
  | "vec_poslat"
  | "nema_stavke"
  | "ima_nacrt"
  | "prerano"
  | "prekasno"
  | "prozor"
  | "noc";

export function odlukaOFollowUpu(u: {
  razgovor: Pick<Razgovor, "kanal" | "rezim" | "follow_up_poslat" | "prikupljeno" | "poslednja_kupac" | "prozor_do">;
  podesavanja: Pick<AsistentPodesavanja, "ukljucen">;
  imaNacrt: boolean; // za ovaj razgovor već postoji nacrt koji čeka
  sada?: Date;
}): { posalji: true } | { posalji: false; razlog: RazlogBezFollowUpa } {
  const sada = u.sada ?? new Date();
  const r = u.razgovor;
  const ne = (razlog: RazlogBezFollowUpa) => ({ posalji: false as const, razlog });
  if (!u.podesavanja.ukljucen) return ne("iskljucen");
  if (r.kanal !== "instagram") return ne("kanal");
  if (r.rezim !== "bot") return ne("rezim");
  if (r.follow_up_poslat) return ne("vec_poslat");
  if (!(r.prikupljeno.stavke.length > 0)) return ne("nema_stavke");
  if (u.imaNacrt) return ne("ima_nacrt");
  const poslednja = trenutak(r.poslednja_kupac);
  const proslo = sada.getTime() - poslednja;
  if (!poslednja || proslo < FOLLOW_UP_OD_H * SAT) return ne("prerano");
  if (proslo > FOLLOW_UP_DO_H * SAT) return ne("prekasno");
  if (!prozorOtvoren(r.prozor_do, sada)) return ne("prozor");
  if (!uDnevnomTerminu(sada)) return ne("noc");
  return { posalji: true };
}

export function tekstFollowUpa(p: Pick<PrikupljenaPolja, "datum_isporuke">, danas: string): string {
  const d = p.datum_isporuke;
  return jeDatum(d) && d >= danas
    ? `Ako Vam i dalje treba porudžbina za ${datumZaKupca(d)}, tu smo da je završimo 💜`
    : "Ako Vam i dalje treba porudžbina, tu smo da je završimo 💜";
}

// ── Nacrti ─────────────────────────────────────────────────────────

// Nacrt čiji je datum isporuke prošao više nema šta da čeka.
export function nacrtIstekao(podaci: Pick<NacrtPodaci, "datum_isporuke"> | null, danas: string): boolean {
  const d = podaci?.datum_isporuke;
  return jeDatum(d) && d < danas;
}

export const PODSETNIK_POSLE_H = 24;

// Vlasnica dobija JEDAN podsetnik za nacrt koji čeka duže od 24 h.
// `podsetnik_poslat === undefined` znači da baza još nema to polje (šema nije
// uvezena): tada se podsetnik NE šalje, jer bi se ponavljao na svakih 30 min.
export function trebaPodsetnik(
  n: { created_at: string; podsetnik_poslat: boolean | undefined; test: boolean },
  sada: Date = new Date()
): boolean {
  if (n.test || n.podsetnik_poslat !== false) return false;
  const nastao = trenutak(n.created_at);
  return nastao > 0 && sada.getTime() - nastao >= PODSETNIK_POSLE_H * SAT;
}

// ── Privatnost ─────────────────────────────────────────────────────

export const CUVAJ_PORUKE_DANA = 180;

// Poruke starije od ovog trenutka se brišu (oblik koji PocketBase poredi sa `created`).
export function granicaBrisanjaPoruka(sada: Date = new Date()): string {
  return new Date(sada.getTime() - CUVAJ_PORUKE_DANA * DAN).toISOString().replace("T", " ");
}
