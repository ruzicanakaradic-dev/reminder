import "server-only";
import {
  izmeniIgVezu,
  izmeniRazgovor,
  kandidatiZaFollowUp,
  korisniceSaAsistentom,
  nacrtNaCekanju,
  nacrtiNaCekanjuKorisnice,
  obrisiStarePoruke,
  oznaciNacrt,
  podesavanjaAkoPostoje,
  razgovoriZaNastavak,
  upisiPoruku,
  vezaKorisnice,
} from "@/lib/asistent/db";
import { obavesti } from "@/lib/asistent/obavestenja";
import { IgGreska, igPodesen, obnoviTokenKorisnice, posaljiKupcu } from "@/lib/asistent/kanali/instagram";
import { nastaviRazgovor } from "@/lib/asistent/kanali/instagram-nastavak";
import { jeTestNacrt, sazetakNacrta } from "@/lib/asistent/nacrt-pravila";
import {
  FOLLOW_UP_DO_H,
  FOLLOW_UP_OD_H,
  granicaBrisanjaPoruka,
  nacrtIstekao,
  odlukaOFollowUpu,
  stanjeTokena,
  tekstFollowUpa,
  trebaPodsetnik,
  uDnevnomTerminu,
} from "@/lib/asistent/odrzavanje-pravila";
import { danasBeograd } from "@/lib/asistent/validacija";

// Pozadinski posao asistenta (docs/asistent-spec.md §9), za SVE korisnice koje
// imaju asistenta, jednu po jednu. Svaki upit ide kroz db.ts sa `userId` te
// korisnice (iz njenog zapisa podešavanja). Greška kod jedne korisnice ne
// zaustavlja ostale. Odluke „da li“ su u odrzavanje-pravila.ts (čisto, testirano).

const SAT = 3600_000;
const BRISI_PORUKA_PO_POZIVU = 200;
const FOLLOW_UPA_PO_POZIVU = 10;

export type IzvestajOdrzavanja = {
  korisnica: number;
  tokena_obnovljeno: number;
  follow_up: number;
  podsetnika: number;
  nacrta_isteklo: number;
  poruka_obrisano: number;
  nastavljeno: number;
  gresaka: number;
};

const opis = (e: unknown) => (e instanceof Error ? e.message.slice(0, 200) : "nepoznata greška");

// 1) Instagram token: obnova pre isteka; istekao → vlasnica mora ponovo da poveže nalog.
async function odrzavajToken(userId: string, sada: Date): Promise<number> {
  const veza = await vezaKorisnice(userId);
  if (!veza?.token) return 0;
  const stanje = stanjeTokena(veza.token_istice, sada);
  if (stanje === "vazi") return 0;
  if (stanje === "obnovi") {
    try {
      await obnoviTokenKorisnice(userId, veza);
      return 1;
    } catch (e) {
      // još važi; sledeći poziv pokušava ponovo
      console.error(`[cron/asistent] ${e instanceof IgGreska ? e.message : "obnova tokena nije uspela"}`);
      return 0;
    }
  }
  // Istekao: javi vlasnici JEDNOM. `webhook_aktivan = false` je ujedno i oznaka
  // „već javljeno“ i ono što ekran prikazuje kao vezu koja ne radi.
  if (veza.webhook_aktivan) {
    await izmeniIgVezu(userId, { webhook_aktivan: false });
    await obavesti(userId, {
      title: "Veza sa Instagramom je istekla",
      body: "Asistent ne može da odgovara kupcima dok ponovo ne povežeš Instagram nalog.",
      url: "/asistent?tab=podesavanja",
      tag: "asistent-ig-istekao",
    });
  }
  return 0;
}

// 2) Follow-up: jedna nežna poruka kupcu koji je stao na pola.
async function posaljiFollowUpe(userId: string, sada: Date): Promise<number> {
  if (!igPodesen() || !uDnevnomTerminu(sada)) return 0;
  const podesavanja = await podesavanjaAkoPostoje(userId);
  if (!podesavanja?.ukljucen) return 0;
  const kandidati = await kandidatiZaFollowUp(userId, new Date(sada.getTime() - FOLLOW_UP_DO_H * SAT), new Date(sada.getTime() - FOLLOW_UP_OD_H * SAT));
  if (kandidati.length === 0) return 0;
  const veza = await vezaKorisnice(userId);
  if (!veza?.token) return 0;
  let poslato = 0;
  for (const razgovor of kandidati.slice(0, FOLLOW_UPA_PO_POZIVU)) {
    const imaNacrt = (await nacrtNaCekanju(userId, razgovor.id)) != null;
    if (!odlukaOFollowUpu({ razgovor, podesavanja, imaNacrt, sada }).posalji) continue;
    // Prvo oznaka, pa slanje: i ako slanje pukne, druga poruka nikad ne ide.
    await izmeniRazgovor(userId, razgovor.id, { follow_up_poslat: true });
    const tekst = tekstFollowUpa(razgovor.prikupljeno, danasBeograd(sada));
    const s = await posaljiKupcu(userId, razgovor, tekst, veza);
    if (!s.poslato) continue;
    await upisiPoruku(userId, razgovor.id, { smer: "bot", tekst, mid: s.mid || undefined });
    poslato++;
  }
  return poslato;
}

// 3) Nacrti: prošao datum → istekao; čeka duže od 24 h → jedan podsetnik vlasnici.
async function odrzavajNacrte(userId: string, sada: Date): Promise<{ isteklo: number; podsetnika: number }> {
  const danas = danasBeograd(sada);
  let isteklo = 0;
  let podsetnika = 0;
  for (const z of await nacrtiNaCekanjuKorisnice(userId)) {
    if (nacrtIstekao(z.nacrt.podaci, danas)) {
      await oznaciNacrt(userId, z.nacrt.id, { status: "istekao" });
      if (z.nacrt.razgovor_id) {
        await upisiPoruku(userId, z.nacrt.razgovor_id, { smer: "sistem", tekst: "Nacrt je istekao: datum isporuke je prošao, a nije potvrđen." }).catch(() => null);
      }
      isteklo++;
      continue;
    }
    const test = jeTestNacrt(z.nacrt.podaci, z.kanal);
    if (!trebaPodsetnik({ created_at: z.nacrt.created_at, podsetnik_poslat: z.podsetnik_poslat, test }, sada)) continue;
    // Prvo oznaka, pa push: podsetnik se ne ponavlja na svakih 30 min.
    await oznaciNacrt(userId, z.nacrt.id, { podsetnik_poslat: true });
    await obavesti(userId, {
      title: "Porudžbina iz poruka i dalje čeka potvrdu",
      body: (z.nacrt.podaci && sazetakNacrta(z.nacrt.podaci)) || "Otvori nacrt i potvrdi ili odbij.",
      url: `/asistent/nacrt/${z.nacrt.id}`,
      tag: `asistent-nacrt-${z.nacrt.id}`,
    });
    podsetnika++;
  }
  return { isteklo, podsetnika };
}

// Rezerva za tajmer nastavka (`instagram-nastavak.ts`): razgovor koji vlasnica
// privremeno vodi, kupac je pisao u poslednjih sat vremena, a rok za njen odgovor
// je prošao. Tajmer to redovno uradi sam; ovde stiže samo ono što je on propustio.
// Najviše dva po pozivu, da cron ne pređe svoje vreme (jedan odgovor traje ~10 s).
const NASTAVAK_KUPAC_PISAO_MS = 60 * 60_000;
const NASTAVAKA_PO_POZIVU = 2;

async function nastaviZaostale(userId: string, sada: Date): Promise<number> {
  let nastavljeno = 0;
  const zaostali = await razgovoriZaNastavak(userId, new Date(sada.getTime() - NASTAVAK_KUPAC_PISAO_MS), sada);
  for (const r of zaostali.slice(0, NASTAVAKA_PO_POZIVU)) {
    if (!r.rezim_do) continue;
    const ishod = await nastaviRazgovor(userId, r.id, r.rezim_do);
    if (ishod?.status === "odgovoreno") nastavljeno++;
  }
  return nastavljeno;
}

export async function odrzavanje(sada: Date = new Date()): Promise<IzvestajOdrzavanja> {
  const izvestaj: IzvestajOdrzavanja = { korisnica: 0, tokena_obnovljeno: 0, follow_up: 0, podsetnika: 0, nacrta_isteklo: 0, poruka_obrisano: 0, nastavljeno: 0, gresaka: 0 };
  const granica = granicaBrisanjaPoruka(sada);
  for (const userId of await korisniceSaAsistentom()) {
    izvestaj.korisnica++;
    const koraci: [string, () => Promise<void>][] = [
      ["token", async () => void (izvestaj.tokena_obnovljeno += await odrzavajToken(userId, sada))],
      ["follow-up", async () => void (izvestaj.follow_up += await posaljiFollowUpe(userId, sada))],
      [
        "nacrti",
        async () => {
          const n = await odrzavajNacrte(userId, sada);
          izvestaj.nacrta_isteklo += n.isteklo;
          izvestaj.podsetnika += n.podsetnika;
        },
      ],
      ["brisanje", async () => void (izvestaj.poruka_obrisano += await obrisiStarePoruke(userId, granica, BRISI_PORUKA_PO_POZIVU))],
      ["nastavak", async () => void (izvestaj.nastavljeno += await nastaviZaostale(userId, sada))],
    ];
    for (const [naziv, korak] of koraci) {
      try {
        await korak();
      } catch (e) {
        izvestaj.gresaka++;
        console.error(`[cron/asistent] korak „${naziv}“ nije uspeo: ${opis(e)}`);
      }
    }
  }
  return izvestaj;
}
