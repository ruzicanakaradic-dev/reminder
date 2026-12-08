import "server-only";
import { KorisnickaGreska } from "@/lib/greske";
import type { Nacrt, PrikupljenaPolja, RezimRazgovora, SmerPoruke } from "@/lib/asistent/tipovi";
import {
  nacrtNaCekanju,
  nadjiIliNapraviRazgovor,
  izmeniRazgovor,
  obrisiRazgovor,
  poslednjePoruke,
  razgovorPoSpoljnomId,
  upisiPoruku,
} from "@/lib/asistent/db";
import { obradiRazgovor, type IshodObrade, type OpcijeObrade } from "@/lib/asistent/mozak";

// Test chat (docs/asistent-spec.md §6): isti `obradiRazgovor` kao Instagram,
// ali ništa ne izlazi napolje — poruke se samo upisuju u bazu (kanal
// `web_test`) i ekran ih odatle čita. Nacrti iz testa su označeni kao TEST,
// ne šalju push i ne zauzimaju termin.

export const TEST_SPOLJNI_ID = "test"; // jedan test razgovor po korisnici
export const MAX_DUZINA_PORUKE = 2000;
export const TEST_DEBOUNCE_MS = 1500; // kraće nego na Instagramu (2,5 s), da proba ne bude spora
// Test chat ne otprema prave slike; ovo je zamena za „kupac je poslao sliku“.
export const TEST_SLIKA = "test://slika";
const PORUKA_NA_EKRANU = 100;

export type TestPoruka = {
  id: string;
  smer: SmerPoruke;
  tekst: string;
  slika: boolean;
  greska: string | null;
  trosak_usd: number;
  vreme: string;
};

export type TestStanje = {
  poruke: TestPoruka[];
  rezim: RezimRazgovora;
  prikupljeno: PrikupljenaPolja;
  nacrt: Pick<Nacrt, "id" | "podaci" | "okvirna_cena" | "created_at"> | null;
};

const PRAZNO: TestStanje = { poruke: [], rezim: "bot", prikupljeno: { stavke: [] }, nacrt: null };

export async function testStanje(userId: string, spoljniId: string = TEST_SPOLJNI_ID): Promise<TestStanje> {
  const razgovor = await razgovorPoSpoljnomId(userId, "web_test", spoljniId);
  if (!razgovor) return PRAZNO;
  const [poruke, nacrt] = await Promise.all([
    poslednjePoruke(userId, razgovor.id, PORUKA_NA_EKRANU),
    nacrtNaCekanju(userId, razgovor.id),
  ]);
  return {
    poruke: poruke.map((p) => ({
      id: p.id,
      smer: p.smer,
      tekst: p.tekst,
      slika: p.prilozi.length > 0,
      greska: p.greska,
      trosak_usd: p.trosak_usd,
      vreme: p.created_at,
    })),
    rezim: razgovor.rezim,
    prikupljeno: razgovor.prikupljeno,
    nacrt: nacrt ? { id: nacrt.id, podaci: nacrt.podaci, okvirna_cena: nacrt.okvirna_cena, created_at: nacrt.created_at } : null,
  };
}

export type TestUnos = { tekst: string; slika?: boolean };

// Upisuje poruku „kupca“ i pušta je kroz mozak. `userId` mora biti proveren
// (pbUserVerified) — ovde se radi preko superuser klijenta.
export async function primiTestPoruku(
  userId: string,
  unos: TestUnos,
  opcije: Pick<OpcijeObrade, "proba" | "debounceMs"> & { spoljniId?: string } = {}
): Promise<IshodObrade> {
  const tekst = unos.tekst.trim();
  if (!tekst && !unos.slika) throw new KorisnickaGreska("Poruka je prazna.");
  if (tekst.length > MAX_DUZINA_PORUKE) throw new KorisnickaGreska(`Poruka je predugačka (najviše ${MAX_DUZINA_PORUKE} znakova).`);
  const razgovor = await nadjiIliNapraviRazgovor(userId, "web_test", opcije.spoljniId ?? TEST_SPOLJNI_ID);
  const poruka = await upisiPoruku(userId, razgovor.id, { smer: "kupac", tekst, prilozi: unos.slika ? [TEST_SLIKA] : [] });
  await izmeniRazgovor(userId, razgovor.id, { poslednja_kupac: new Date().toISOString() });
  return obradiRazgovor(userId, razgovor.id, {
    porukaId: poruka.id,
    debounceMs: opcije.debounceMs ?? TEST_DEBOUNCE_MS,
    proba: opcije.proba,
  });
}

// „Resetuj razgovor“: briše test razgovor sa porukama i test nacrtima.
export async function resetujTest(userId: string, spoljniId: string = TEST_SPOLJNI_ID): Promise<void> {
  const razgovor = await razgovorPoSpoljnomId(userId, "web_test", spoljniId);
  if (razgovor) await obrisiRazgovor(userId, razgovor.id);
}
