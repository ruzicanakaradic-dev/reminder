// Obračun troška modela i mesečni budžet (docs/asistent-spec.md §8).
// Čist modul: bez baze i bez mreže. Upis u bazu radi `db.ts` (upisiTrosak).

import type { AsistentPodesavanja } from "@/lib/asistent/tipovi";
import { potrosenoOvogMeseca } from "@/lib/asistent/validacija";

// Model koji se koristi kad ASISTENT_MODEL nije postavljen: najbrži aktuelni.
export const PODRAZUMEVANI_MODEL = "claude-haiku-5-5";

// Cene u USD za milion tokena.
type CenaModela = {
  ulaz: number;
  izlaz: number;
  kes_citanje: number; // čitanje iz keša
  // Neki modeli su skuplji kad je ulaz (prompt) veći od praga.
  prag_tokena?: number;
  ulaz_iznad?: number;
  izlaz_iznad?: number;
};

// CENOVNIK — jedino mesto sa cenama. Kad se cene promene, ispravi ovde i
// upiši novi datum provere.
export const CENOVNIK: {
  provereno: string;
  izvor: string;
  kes_upis: number;
  modeli: Record<string, CenaModela>;
} = {
  provereno: "2026-12-07",
  izvor: "https://platform.claude.com/docs/en/about-claude/pricing",
  kes_upis: 1.25, // upis u keš (TTL 5 min) = 1,25 × cena ulaza
  modeli: {
    "claude-haiku-5-5": { ulaz: 0.1, izlaz: 0.5, kes_citanje: 0.01, prag_tokena: 100_000, ulaz_iznad: 0.5, izlaz_iznad: 2.5 },
    "claude-sonnet-5-5": { ulaz: 2, izlaz: 10, kes_citanje: 0.1 },
    "claude-opus-5-5": { ulaz: 4, izlaz: 20, kes_citanje: 0.2 },
  },
};

// Nepoznat model se računa po najskupljem poznatom: budžet sme da se potroši
// ranije nego što treba, ali ne sme da se probije zato što cena nije upisana.
function cenaModela(model: string): CenaModela {
  const tacno = CENOVNIK.modeli[model];
  if (tacno) return tacno;
  return Object.values(CENOVNIK.modeli).reduce((a, b) => (b.izlaz > a.izlaz ? b : a));
}

export function modelJeUCenovniku(model: string): boolean {
  return model in CENOVNIK.modeli;
}

// Tokeni jednog ili više poziva modela.
export type Potrosnja = {
  ulaz: number; // ulazni tokeni koji NISU iz keša (uključuje i upis u keš)
  kes_upis: number; // deo ulaza koji je upisan u keš
  kes_citanje: number; // tokeni pročitani iz keša
  izlaz: number;
};

export const BEZ_POTROSNJE: Potrosnja = { ulaz: 0, kes_upis: 0, kes_citanje: 0, izlaz: 0 };

// `usage` iz odgovora Messages API-ja → Potrosnja.
export function potrosnjaIzUsage(u: {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}): Potrosnja {
  const kes_upis = Math.max(0, u.cache_creation_input_tokens ?? 0);
  return {
    ulaz: Math.max(0, u.input_tokens ?? 0) + kes_upis,
    kes_upis,
    kes_citanje: Math.max(0, u.cache_read_input_tokens ?? 0),
    izlaz: Math.max(0, u.output_tokens ?? 0),
  };
}

export function saberiPotrosnju(a: Potrosnja, b: Potrosnja): Potrosnja {
  return { ulaz: a.ulaz + b.ulaz, kes_upis: a.kes_upis + b.kes_upis, kes_citanje: a.kes_citanje + b.kes_citanje, izlaz: a.izlaz + b.izlaz };
}

// Cena JEDNOG poziva modela u USD (prag „velikog“ prompta se gleda po pozivu).
export function trosakPoziva(model: string, p: Potrosnja): number {
  const c = cenaModela(model);
  const prompt = p.ulaz + p.kes_citanje;
  const veliki = c.prag_tokena != null && prompt > c.prag_tokena;
  const ulaz = veliki ? c.ulaz_iznad ?? c.ulaz : c.ulaz;
  const izlaz = veliki ? c.izlaz_iznad ?? c.izlaz : c.izlaz;
  const kesCitanje = veliki ? c.kes_citanje * (ulaz / c.ulaz) : c.kes_citanje;
  const usd =
    ((p.ulaz - p.kes_upis) * ulaz + p.kes_upis * ulaz * CENOVNIK.kes_upis + p.kes_citanje * kesCitanje + p.izlaz * izlaz) / 1_000_000;
  return Math.round(usd * 1e6) / 1e6;
}

// ── Mesečni budžet ─────────────────────────────────────────────────

export type StanjeBudzeta = {
  budzet: number;
  potroseno: number; // u tekućem mesecu
  iscrpljen: boolean; // asistent više ne sme da zove model
};

type Brojac = Pick<AsistentPodesavanja, "mesecni_budzet_usd" | "potroseno_usd" | "potroseno_mesec">;

// Budžet 0 znači „ne troši ništa“: asistent ne odgovara dok se ne upiše budžet.
export function stanjeBudzeta(p: Brojac, sada: Date = new Date()): StanjeBudzeta {
  const potroseno = potrosenoOvogMeseca(p, sada);
  return { budzet: p.mesecni_budzet_usd, potroseno, iscrpljen: potroseno >= p.mesecni_budzet_usd };
}

export type PragBudzeta = 80 | 100;

// Koje pragove je potrošnja upravo prešla (da se obaveštenje pošalje jednom,
// u trenutku prelaska, a ne posle svake poruke).
export function predjeniPragovi(pre: number, posle: number, budzet: number): PragBudzeta[] {
  if (!(budzet > 0)) return [];
  const pragovi: PragBudzeta[] = [];
  if (pre < budzet * 0.8 && posle >= budzet * 0.8 && posle < budzet) pragovi.push(80);
  if (pre < budzet && posle >= budzet) pragovi.push(100);
  return pragovi;
}
