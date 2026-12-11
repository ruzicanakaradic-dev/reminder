// ČISTA pravila (bez baze i mreže): da li razgovor koji je asistent predao
// vlasnici još čeka nju. Takvi razgovori stoje na vrhu ekrana „Danas“, sa
// oznakom „Čeka tebe“, dok ih ona ne prihvati (nacrt → potvrda), ne odgovori
// kupcu ili ne odbije („Odbij“ na ekranu razgovora).
//
// Predaju i ono što je vlasnica posle uradila prepoznajemo po porukama u
// prepisci: asistent pri predaji upisuje sistemsku belešku (`alati.ts`,
// `mozak.ts`), a potvrda, odbijanje i zatvaranje upisuju svoju.

import type { RezimRazgovora, SmerPoruke } from "@/lib/asistent/tipovi";

// Beleška koju upisuje „Odbij“ na ekranu razgovora. Kupcu se ništa ne šalje.
export const BELESKA_ODBIJENO = "Razgovor je odbijen (bez porudžbine). Kupcu nije ništa poslato.";

export type PorukaPredaje = { smer: SmerPoruke; tekst: string; created_at: string };

export type CekaVlasnicu = {
  razlog: string; // zašto je asistent predao razgovor, za karticu
  predatoU: string; // vreme predaje (beleška u prepisci)
  kupacPonovo: boolean; // vlasnica je već odgovarala, ali je kupac posle toga ponovo pisao
};

const NAJVISE_RAZLOGA = 160;

function skrati(tekst: string): string {
  const t = tekst.replace(/\s+/g, " ").trim();
  return t.length > NAJVISE_RAZLOGA ? `${t.slice(0, NAJVISE_RAZLOGA - 1).trimEnd()}…` : t;
}

// Razlog predaje iz sistemske beleške, ili null kad beleška nije predaja.
export function razlogPredaje(tekst: string): string | null {
  const t = tekst.trim();
  const m = /^Asistent je predao razgovor:\s*([\s\S]*)$/.exec(t);
  if (m) return skrati(m[1]) || "asistent nije naveo razlog";
  if (t.includes("Razgovor je predat tebi")) return "asistentov odgovor nije stigao do kupca";
  if (t.includes("Razgovor je predat vlasnici")) return "asistent nije uspeo da odgovori";
  return null;
}

// Beleške posle kojih razgovor više ne čeka vlasnicu: porudžbina je potvrđena,
// nacrt odbijen, ili je razgovor odbijen bez porudžbine.
export function jeZavrsetak(tekst: string): boolean {
  const t = tekst.trim();
  return (
    t === BELESKA_ODBIJENO ||
    t.startsWith("Nacrt je odbijen") ||
    (t.startsWith("Porudžbina #") && t.includes("je potvrđena"))
  );
}

const trenutak = (v: string): number => {
  const ms = Date.parse(v.replace(" ", "T"));
  return Number.isNaN(ms) ? 0 : ms;
};

// Da li razgovor čeka vlasnicu, i zašto. `poruke` su poruke razgovora (bilo kojim
// redom; dovoljno je da obuhvate poslednju predaju i sve posle nje).
//
// Čeka kad je razgovor kod nje (režim „ruzica“: vraćen asistentu ili pauziran ne
// čeka), asistent ga je predao, a posle poslednje predaje:
// - nema potvrde, odbijanja ni „Odbij“, i
// - ona još nije odgovorila kupcu, ili jeste, ali je kupac posle toga ponovo pisao.
export function cekaVlasnicu(rezim: RezimRazgovora, poruke: PorukaPredaje[]): CekaVlasnicu | null {
  if (rezim !== "ruzica") return null;
  const redom = poruke
    .map((p, i) => ({ p, i }))
    .sort((a, b) => trenutak(a.p.created_at) - trenutak(b.p.created_at) || a.i - b.i)
    .map((x) => x.p);

  let iPredaje = -1;
  let razlog = "";
  for (let i = redom.length - 1; i >= 0; i--) {
    if (redom[i].smer !== "sistem") continue;
    const r = razlogPredaje(redom[i].tekst);
    if (r != null) {
      iPredaje = i;
      razlog = r;
      break;
    }
  }
  if (iPredaje < 0) return null;

  const posle = redom.slice(iPredaje + 1);
  if (posle.some((p) => p.smer === "sistem" && jeZavrsetak(p.tekst))) return null;

  let iOdgovora = -1;
  for (let i = posle.length - 1; i >= 0; i--) {
    if (posle[i].smer === "ruzica") {
      iOdgovora = i;
      break;
    }
  }
  const predatoU = redom[iPredaje].created_at;
  if (iOdgovora < 0) return { razlog, predatoU, kupacPonovo: false };
  if (posle.slice(iOdgovora + 1).some((p) => p.smer === "kupac")) return { razlog, predatoU, kupacPonovo: true };
  return null;
}
