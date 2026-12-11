import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import type { AsistentPodesavanja, Razgovor } from "@/lib/asistent/tipovi";
import { izmeniRazgovor, poslednjePoruke } from "@/lib/asistent/db";
import {
  ALAT_IZVLACENJA,
  PORUKA_ZA_IZVLACENJE,
  SEMA_IZVLACENJA,
  UPUTSTVO_IZVLACENJA,
  dopuniPrikupljeno,
  porukaZaIzvlacenje,
  ulazIzvlacenja,
  type IshodCitanja,
} from "@/lib/asistent/izvlacenje-pravila";
import { ROK_MS, anthropic, asistentModel, modelPodesen, napor, opisGreske, upisiTrosakBezbedno } from "@/lib/asistent/mozak";
import { blokBiznisa } from "@/lib/asistent/prompt";
import { potrosnjaIzUsage, trosakPoziva } from "@/lib/asistent/trosak";
import { danasBeograd, potrosenoOvogMeseca, proveriPrikupljeno, type PravilaPorudzbine } from "@/lib/asistent/validacija";

// Čitanje prepiske pre ručnog pravljenja nacrta („Napravi nacrt“ na ekranu
// razgovora). Jedan poziv modela: cela prepiska (i poruke vlasnice) → polja
// porudžbine. Model samo predlaže podatke; proverava ih server
// (`proveriPrikupljeno`), a rezultat se čuva u `razgovori.prikupljeno`, odakle
// se nacrt pravi kao i do sada. Kupcu se ništa ne šalje.
//
// Trošak ide u isti mesečni brojač kao odgovori asistenta; kad je budžet
// potrošen, model se ne zove. Nikad ne baca: ishod kaže šta se desilo, a
// pozivalac odlučuje (nacrt od ranije zapisanog, ili poruka zašto ne može).

const MAX_TOKENA = 3000; // razmišljanje modela + jedan poziv alata

const ALAT: Anthropic.Tool = {
  name: ALAT_IZVLACENJA,
  description: "Upisuje podatke o porudžbini pročitane iz prepiske. Pozovi tačno jednom; izostavi polja kojih u prepisci nema.",
  input_schema: SEMA_IZVLACENJA,
};

export async function procitajPrepisku(u: {
  userId: string;
  razgovor: Razgovor;
  podesavanja: AsistentPodesavanja;
  nazivBiznisa: string;
  pravila: PravilaPorudzbine;
  sada?: Date;
}): Promise<IshodCitanja> {
  const sada = u.sada ?? new Date();
  if (!modelPodesen()) return { status: "preskoceno", razlog: "nema_kljuca" };
  if (potrosenoOvogMeseca(u.podesavanja, sada) >= u.podesavanja.mesecni_budzet_usd) return { status: "preskoceno", razlog: "budzet" };

  let usd = 0;
  const prekid = new AbortController();
  const sat = setTimeout(() => prekid.abort(), ROK_MS);
  const pocetak = Date.now();
  try {
    const poruke = await poslednjePoruke(u.userId, u.razgovor.id, PORUKA_ZA_IZVLACENJE);
    const zaModel = porukaZaIzvlacenje(poruke, sada, u.podesavanja.katalog);
    if (!zaModel) return { status: "preskoceno", razlog: "nema_poruka" };

    const model = asistentModel();
    const effort = napor();
    const odgovor = await anthropic().messages.create(
      {
        model,
        max_tokens: MAX_TOKENA,
        // Uputstvo i katalog su iz sistema; ono što je kupac pisao ide samo u korisničku poruku.
        system: [
          { type: "text", text: UPUTSTVO_IZVLACENJA },
          { type: "text", text: blokBiznisa(u.nazivBiznisa, u.podesavanja, danasBeograd(sada)) },
        ],
        tools: [ALAT],
        messages: [{ role: "user", content: zaModel }],
        ...(effort ? { output_config: { effort } } : {}),
      },
      { signal: prekid.signal }
    );
    usd = trosakPoziva(model, potrosnjaIzUsage(odgovor.usage));
    // Samo ceo poziv alata: odgovor prekinut na pola (max_tokens) može da nosi okrnjena polja.
    const procitano = odgovor.stop_reason === "tool_use" ? ulazIzvlacenja(odgovor.content) : null;
    if (!procitano) throw new Error(`model nije upisao podatke (${odgovor.stop_reason})`);

    const provera = proveriPrikupljeno(dopuniPrikupljeno(u.razgovor.prikupljeno, procitano, poruke), u.pravila);
    await izmeniRazgovor(u.userId, u.razgovor.id, { prikupljeno: provera.prikupljeno });
    // Bez sadržaja: samo koliko je trajalo i koliko polja je model našao.
    console.info(`[asistent] prepiska pročitana za nacrt: ${Date.now() - pocetak} ms, ${poruke.length} poruka, ${Object.keys(procitano).length} polja`);
    return { status: "procitano", prikupljeno: provera.prikupljeno };
  } catch (e) {
    const greska = opisGreske(e, prekid.signal.aborted);
    console.error(`[asistent] čitanje prepiske nije uspelo: ${greska}`);
    return { status: "greska", greska };
  } finally {
    clearTimeout(sat);
    await upisiTrosakBezbedno(u.userId, usd, sada, u.podesavanja.mesecni_budzet_usd);
  }
}
