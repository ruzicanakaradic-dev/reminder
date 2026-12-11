import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { obavesti } from "@/lib/asistent/obavestenja";
import { oznakaNeposlate, type AsistentPodesavanja, type Poruka, type Razgovor } from "@/lib/asistent/tipovi";
import { ALATI, izvrsiAlat, type KontekstAlata } from "@/lib/asistent/alati";
import {
  izmeniRazgovor,
  nacrtNaCekanju,
  otkljucajRazgovor,
  podesavanjaAkoPostoje,
  poslednjaPorukaKupca,
  poslednjePoruke,
  postavkeBiznisa,
  razgovorKorisnice,
  upisiPoruku,
  upisiTrosak,
  zakljucajRazgovor,
  zauzetostPoDanima,
} from "@/lib/asistent/db";
import { porukeZaModel, sistemskiPrompt } from "@/lib/asistent/prompt";
import { adreseSlikaZaModel } from "@/lib/asistent/prilozi";
import { preuzmiSlikeZaModel } from "@/lib/asistent/slike";
import {
  BEZ_POTROSNJE,
  PODRAZUMEVANI_MODEL,
  potrosnjaIzUsage,
  predjeniPragovi,
  saberiPotrosnju,
  trosakPoziva,
  type Potrosnja,
} from "@/lib/asistent/trosak";
import {
  DANA_PRETRAGE,
  danasBeograd,
  dodajDane,
  odgovorJeSuvisan,
  odlukaOObradi,
  proveriPrikupljeno,
  rokPotvrde,
  tekuciMesec,
  type RazlogCutanja,
} from "@/lib/asistent/validacija";

// Mozak asistenta (docs/asistent-spec.md §1, §4): jedna funkcija,
// `obradiRazgovor`, koju zovu svi kanali (test chat sada, Instagram u F4).
//
//   debounce → brava → provere (uključen? režim? budžet? radno vreme?)
//   → model + alati (najviše 5 krugova, ukupno najviše 20 s) → odgovor
//
// Ako bilo šta pukne, kupac JEDNOM dobija neutralnu poruku, a razgovor
// prelazi vlasnici. Asistent nikad ne potvrđuje porudžbinu: jedino što može
// da napravi je nacrt (alat posalji_na_potvrdu).

export const FALLBACK_PORUKA = "Hvala na poruci 💜 Odgovorićemo vam lično uskoro.";

const MAX_KRUGOVA_ALATA = 5;
export const ROK_MS = 20_000; // Meta traži odgovor u roku od 30 s
const MAX_TOKENA = 4000; // razmišljanje modela + odgovor (odgovor je par rečenica)
const PORUKA_U_ISTORIJI = 30;
const MAX_DUZINA_ODGOVORA = 2000;
// Kupac često pošalje dve-tri poruke zaredom, pa se pre odgovora kratko čeka.
// Čekanje je čisto kašnjenje za kupca: 2,5 s (ranije 4 s). Ako nova poruka stigne
// posle toga, ovaj poziv odgovara na prvu, a nova dobija svoj odgovor.
export const DEBOUNCE_MS = 2500;
const CEKANJE_BRAVE_MS = 30_000;

// Šta se desilo u jednom pozivu alata (za test chat i eval izveštaj; ne čuva se u bazi).
export type Korak = { alat: string; ulaz: unknown; rezultat: unknown; greska: boolean };

export type RazlogPreskakanja =
  | RazlogCutanja // asistent namerno ćuti: isključen, režim, budžet, radno vreme
  | "novija_poruka" // posle ove je stigla novija poruka kupca; nju obrađuje drugi poziv
  | "zauzeto" // razgovor obrađuje drugi poziv i nije završio na vreme
  | "nema_poruke" // nema kupčeve poruke na koju treba odgovoriti
  | "nema_razgovora"
  | "nema_podesavanja"; // korisnici asistent nije omogućen

export type IshodObrade =
  | { status: "odgovoreno"; poruka: Poruka; koraci: Korak[]; trosak_usd: number; nacrtId: string | null; predato: string | null }
  | { status: "preskoceno"; razlog: RazlogPreskakanja }
  | { status: "greska"; greska: string; poruka: Poruka | null; koraci: Korak[]; trosak_usd: number };

export type OpcijeObrade = {
  // Poruka kupca koja je pokrenula obradu. Kad je zadata, radi debounce:
  // posle čekanja obrađuje se samo ako je i dalje poslednja.
  porukaId?: string;
  debounceMs?: number;
  // Slanje odgovora kupcu (Instagram Send API u F4). Test chat ne šalje ništa:
  // odgovor se čita iz baze. Kad kanal ne isporuči poruku, vraća `neposlato`
  // (zašto): odgovor tada ostaje u prepisci kao neposlat, a razgovor ide vlasnici.
  posalji?: (razgovor: Razgovor, tekst: string) => Promise<{ mid?: string; neposlato?: string } | void>;
  // SAMO za eval skriptu: zamena podešavanja i zauzetosti, da scenario ne zavisi
  // od toga šta je trenutno u bazi. API rute ovo nikad ne prosleđuju.
  proba?: { podesavanja?: Partial<AsistentPodesavanja>; zauzeto?: Record<string, number> };
};

const pauza = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// Slanje kupcu koje ne baca: neuspeh je podatak (`neposlato`), ne izuzetak, da
// napisan odgovor ne nestane zajedno sa greškom kanala.
async function isporuci(opcije: OpcijeObrade, razgovor: Razgovor, tekst: string): Promise<{ mid?: string; neposlato?: string }> {
  try {
    return (await opcije.posalji?.(razgovor, tekst)) ?? {};
  } catch (e) {
    return { neposlato: e instanceof Error && e.message ? e.message.slice(0, 200) : "slanje nije uspelo" };
  }
}

export function asistentModel(): string {
  return process.env.ASISTENT_MODEL?.trim() || PODRAZUMEVANI_MODEL;
}

// Da li server uopšte može da zove model (ključ se nikad ne ispisuje).
export function modelPodesen(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

const NAPORI = ["low", "medium", "high", "xhigh", "max"] as const;
type Napor = (typeof NAPORI)[number];

// ASISTENT_EFFORT je opcion; bez njega važi podrazumevani napor modela.
export function napor(): Napor | null {
  const v = process.env.ASISTENT_EFFORT?.trim().toLowerCase();
  return NAPORI.includes(v as Napor) ? (v as Napor) : null;
}

let klijent: Anthropic | null = null;
// Izvozi se i za čitanje prepiske (izvlacenje.ts): isti ključ, isti klijent.
export function anthropic(): Anthropic {
  // Ključ se prosleđuje izričito: bez njega bi SDK potražio druge prijave na
  // mašini (npr. lični nalog onoga ko razvija), a asistent sme da troši samo
  // ključ namenjen njemu. Bez ključa → greška → fallback.
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new Error("server nema ANTHROPIC_API_KEY");
  klijent ??= new Anthropic({ apiKey, maxRetries: 1 });
  return klijent;
}

// Kratak opis greške za zapis i za vlasnicu. Bez sadržaja poruka i bez tajni.
export function opisGreske(e: unknown, prekinuto: boolean): string {
  if (prekinuto || e instanceof Anthropic.APIConnectionTimeoutError || e instanceof Anthropic.APIUserAbortError) {
    return `model nije odgovorio za ${ROK_MS / 1000} s`;
  }
  if (e instanceof Anthropic.APIError) {
    if (e.status === 401) return "model: API ključ nije ispravan (401)";
    if (e.status === 429) return "model: previše zahteva ili potrošen kredit (429)";
    return `model: greška ${e.status ?? "veze"}`;
  }
  const poruka = e instanceof Error ? e.message : String(e);
  if (/ANTHROPIC_API_KEY|apiKey|authToken/i.test(poruka)) return "server nema ANTHROPIC_API_KEY";
  return poruka.slice(0, 300);
}

type IshodPetlje = { tekst: string; koraci: Korak[] };

// Razgovor sa modelom: najviše MAX_KRUGOVA_ALATA krugova alata, pa odgovor.
// Trošak se sabira u `racun` i kad petlja pukne (ono što je potrošeno, plaća se).
async function petlja(
  sistem: Anthropic.TextBlockParam[],
  poruke: Anthropic.MessageParam[],
  k: KontekstAlata,
  racun: { potrosnja: Potrosnja; usd: number; poziva: number },
  koraci: Korak[],
  signal: AbortSignal
): Promise<IshodPetlje> {
  const model = asistentModel();
  const effort = napor();
  for (let krug = 0; krug <= MAX_KRUGOVA_ALATA; krug++) {
    const poslednji = krug === MAX_KRUGOVA_ALATA;
    const odgovor = await anthropic().messages.create(
      {
        model,
        max_tokens: MAX_TOKENA,
        system: sistem,
        tools: ALATI,
        messages: poruke,
        // posle petog kruga alata model mora da odgovori tekstom
        ...(poslednji ? { tool_choice: { type: "none" as const } } : {}),
        ...(effort ? { output_config: { effort } } : {}),
      },
      { signal }
    );
    racun.poziva += 1;
    const potrosnja = potrosnjaIzUsage(odgovor.usage);
    racun.potrosnja = saberiPotrosnju(racun.potrosnja, potrosnja);
    racun.usd += trosakPoziva(model, potrosnja);

    if (odgovor.stop_reason === "tool_use" && !poslednji) {
      const pozivi = odgovor.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
      const rezultati: Anthropic.ToolResultBlockParam[] = [];
      for (const poziv of pozivi) {
        const r = await izvrsiAlat(poziv.name, poziv.input, k);
        koraci.push({ alat: poziv.name, ulaz: poziv.input, rezultat: r.rezultat, greska: r.greska });
        rezultati.push({ type: "tool_result", tool_use_id: poziv.id, content: JSON.stringify(r.rezultat), ...(r.greska ? { is_error: true } : {}) });
      }
      // Odgovor modela se vraća ceo i neizmenjen (i blokovi razmišljanja), a
      // svi rezultati alata idu u JEDNOJ korisničkoj poruci.
      poruke.push({ role: "assistant", content: odgovor.content }, { role: "user", content: rezultati });
      continue;
    }
    if (odgovor.stop_reason !== "end_turn") throw new Error(`model je stao bez odgovora (${odgovor.stop_reason})`);
    const tekst = odgovor.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("")
      .replace(/\*\*/g, "")
      .trim()
      .slice(0, MAX_DUZINA_ODGOVORA);
    if (!tekst) throw new Error("model je vratio prazan odgovor");
    return { tekst, koraci };
  }
  throw new Error("model nije završio odgovor");
}

// Ako model odbije zahtev sa slikama (400 = neispravan sadržaj, 413 = prevelik),
// pokušava se još jednom bez slika — ali samo dok nijedan alat nije izvršen,
// da se ništa ne uradi dvaput.
async function saSlikamaPaBez<T>(saSlikama: () => Promise<T>, bezSlika: (() => Promise<T>) | null, bezbedno: () => boolean): Promise<T> {
  try {
    return await saSlikama();
  } catch (e) {
    if (!bezSlika || !(e instanceof Anthropic.APIError) || (e.status !== 400 && e.status !== 413) || !bezbedno()) throw e;
    console.warn(`[asistent] model je odbio zahtev sa slikama (${e.status}); ponavljam bez slika`);
    return bezSlika();
  }
}

const PORUKE_CUTANJA: Partial<Record<RazlogCutanja, string>> = {
  rezim: "Razgovor je predat vlasnici, pa asistent više ne odgovara. Za novu probu resetuj razgovor.",
  budzet: "Mesečni budžet asistenta je potrošen, pa asistent ne odgovara do početka sledećeg meseca (ili dok se budžet ne poveća u podešavanjima).",
};

export async function obradiRazgovor(userId: string, razgovorId: string, opcije: OpcijeObrade = {}): Promise<IshodObrade> {
  const pocetak = Date.now();
  // 1) Debounce: sačekaj da kupac završi sa kucanjem.
  if (opcije.porukaId) {
    await pauza(opcije.debounceMs ?? DEBOUNCE_MS);
    if ((await poslednjaPorukaKupca(userId, razgovorId)) !== opcije.porukaId) return { status: "preskoceno", razlog: "novija_poruka" };
  }

  // 2) Brava: jedan razgovor obrađuje jedan poziv.
  let kljuc: string | null = null;
  const cekajDo = Date.now() + CEKANJE_BRAVE_MS;
  while (!(kljuc = await zakljucajRazgovor(userId, razgovorId))) {
    if (Date.now() > cekajDo) return { status: "preskoceno", razlog: "zauzeto" };
    await pauza(1000);
  }

  try {
    // Dok smo čekali bravu mogla je da stigne novija poruka: nju obrađuje njen poziv.
    if (opcije.porukaId && (await poslednjaPorukaKupca(userId, razgovorId)) !== opcije.porukaId) {
      return { status: "preskoceno", razlog: "novija_poruka" };
    }
    return await obradiZakljucan(userId, razgovorId, opcije, Date.now() - pocetak);
  } finally {
    await otkljucajRazgovor(userId, razgovorId, kljuc).catch(() => console.error("[asistent] brava nije otključana"));
  }
}

// `cekanjeMs`: koliko je prošlo pre brave (debounce + čekanje na bravu) — samo za log trajanja.
async function obradiZakljucan(userId: string, razgovorId: string, opcije: OpcijeObrade, cekanjeMs: number): Promise<IshodObrade> {
  const sada = new Date();
  const [razgovor, sacuvana, biznis] = await Promise.all([
    razgovorKorisnice(userId, razgovorId),
    podesavanjaAkoPostoje(userId),
    postavkeBiznisa(userId),
  ]);
  if (!razgovor) return { status: "preskoceno", razlog: "nema_razgovora" };
  if (!sacuvana) return { status: "preskoceno", razlog: "nema_podesavanja" };
  // Brojač troška i budžet su uvek pravi, i u probi.
  const podesavanja: AsistentPodesavanja = {
    ...sacuvana,
    ...opcije.proba?.podesavanja,
    mesecni_budzet_usd: sacuvana.mesecni_budzet_usd,
    potroseno_usd: sacuvana.potroseno_usd,
    potroseno_mesec: sacuvana.potroseno_mesec,
  };
  const test = razgovor.kanal === "web_test";

  // 3) Da li asistent sme da odgovori?
  const odluka = odlukaOObradi({ kanal: razgovor.kanal, podesavanja, rezim: razgovor.rezim, rezim_do: razgovor.rezim_do, sada });
  if (!odluka.odgovori) {
    // U test chatu se vidi ZAŠTO asistent ćuti; pravi kupac ne dobija ništa.
    const objasnjenje = PORUKE_CUTANJA[odluka.razlog];
    if (test && objasnjenje) await upisiPoruku(userId, razgovorId, { smer: "sistem", tekst: objasnjenje });
    return { status: "preskoceno", razlog: odluka.razlog };
  }
  // 4) Prepiska. Pre vraćanja razgovora asistentu: ako kupac ne čeka odgovor
  // (poslednja je poruka vlasnice ili asistenta), ništa se ne dira.
  const istorija = await poslednjePoruke(userId, razgovorId, PORUKA_U_ISTORIJI);
  if (!porukeZaModel(istorija)) return { status: "preskoceno", razlog: "nema_poruke" };
  if (odluka.vratiNaBot) {
    await izmeniRazgovor(userId, razgovorId, { rezim: "bot", rezim_do: null });
    razgovor.rezim = "bot";
    razgovor.rezim_do = null;
  }
  // Slike iz kupčevih poruka (i deljene objave koje su slika) model dobija da ih
  // vidi. Preuzimaju se samo za ovaj odgovor; ono što ne stigne ostaje oznaka.
  const slikeZaModel = await preuzmiSlikeZaModel(adreseSlikaZaModel(istorija));
  const zaModel = porukeZaModel(istorija, slikeZaModel, podesavanja.katalog);
  if (!zaModel) return { status: "preskoceno", razlog: "nema_poruke" };

  // Slike koje je kupac poslao idu u podatke porudžbine (pa u nacrt) bez modela.
  const slike = [...new Set([...(razgovor.prikupljeno.prilozi ?? []), ...istorija.filter((p) => p.smer === "kupac").flatMap((p) => p.prilozi)])];
  if (slike.length !== (razgovor.prikupljeno.prilozi ?? []).length) {
    razgovor.prikupljeno = { ...razgovor.prikupljeno, prilozi: slike };
    await izmeniRazgovor(userId, razgovorId, { prikupljeno: razgovor.prikupljeno });
  }

  const danas = danasBeograd(sada);
  const [nacrt, zauzeto] = await Promise.all([
    nacrtNaCekanju(userId, razgovorId),
    opcije.proba?.zauzeto ??
      (podesavanja.kapacitet_dnevno > 0 ? zauzetostPoDanima(userId, danas, dodajDane(danas, 365 + DANA_PRETRAGE)) : {}),
  ]);

  const k: KontekstAlata = {
    userId,
    razgovor,
    podesavanja,
    besplatna_dostava_od: biznis.besplatna_dostava_od,
    zauzeto,
    sada,
    test,
    nacrtPoslat: nacrt != null,
    nacrtId: null,
    predato: null,
  };
  const provera = proveriPrikupljeno(razgovor.prikupljeno, {
    katalog: podesavanja.katalog,
    gradovi_dostave: podesavanja.gradovi_dostave,
    termini_isporuke: podesavanja.termini_isporuke,
    min_dana_unapred: podesavanja.min_dana_unapred,
    kapacitet_dnevno: podesavanja.kapacitet_dnevno,
    danas,
    zauzeto,
    besplatna_dostava_od: biznis.besplatna_dostava_od,
  });
  const sistem = sistemskiPrompt({
    nazivBiznisa: biznis.naziv_biznisa,
    podesavanja,
    sada,
    stanje: { provera, nacrtPoslat: k.nacrtPoslat, rokPotvrde: rokPotvrde(podesavanja, sada), imaSliku: slike.length > 0, vidiSliku: slikeZaModel.size > 0 },
  });

  // 5) Model + alati, sa ukupnim rokom.
  const racun = { potrosnja: { ...BEZ_POTROSNJE }, usd: 0, poziva: 0 };
  const pripremaMs = Date.now() - sada.getTime();
  const modelOd = Date.now();
  const koraci: Korak[] = [];
  const prekid = new AbortController();
  const sat = setTimeout(() => prekid.abort(), ROK_MS);
  let ishod: IshodObrade;
  try {
    const { tekst } = await saSlikamaPaBez(
      () => petlja(sistem, zaModel, k, racun, koraci, prekid.signal),
      // Slika koju model odbije (oštećena, prevelika) ne sme da ućutka asistenta: isti razgovor još jednom, samo sa oznakama.
      slikeZaModel.size > 0 ? () => petlja(sistem, porukeZaModel(istorija, new Map(), podesavanja.katalog) ?? [], k, racun, koraci, prekid.signal) : null,
      () => koraci.length === 0
    );
    const modelMs = Date.now() - modelOd;
    // Model je pisao nekoliko sekundi. Ako se za to vreme javila vlasnica (odgovorila
    // je iz Instagrama, preuzela ili pauzirala razgovor), odgovor se NE šalje: kupac
    // ne treba da dobije dva odgovora. Šta su alati već uradili (sačuvani podaci,
    // nacrt) ostaje.
    if (await vlasnicaSeJavila(userId, razgovorId, k.predato != null)) {
      console.info(`[asistent] odgovor nije poslat: vlasnica se javila dok je asistent pisao (model ${modelMs} ms, ${koraci.length} alata)`);
      await upisiTrosakBezbedno(userId, racun.usd, sada, podesavanja.mesecni_budzet_usd);
      return { status: "preskoceno", razlog: "rezim" };
    }
    const slanjeOd = Date.now();
    const poslato = await isporuci(opcije, razgovor, tekst);
    // Gde odlazi vreme do odgovora (bez sadržaja): po ovome se podešava brzina.
    console.info(
      `[asistent] trajanje: čekanje ${cekanjeMs} ms, priprema ${pripremaMs} ms, model ${modelMs} ms (${racun.poziva} poziva, ${koraci.length} alata), slanje ${Date.now() - slanjeOd} ms${poslato.neposlato ? " (nije poslato)" : ""}`
    );
    const poruka = await upisiPoruku(userId, razgovorId, {
      smer: "bot",
      tekst,
      mid: poslato.mid,
      tokeni_ulaz: racun.potrosnja.ulaz,
      tokeni_izlaz: racun.potrosnja.izlaz,
      tokeni_kes: racun.potrosnja.kes_citanje,
      trosak_usd: racun.usd,
      greska: poslato.neposlato ? oznakaNeposlate(poslato.neposlato) : undefined,
    });
    if (poslato.neposlato) {
      // Odgovor je napisan, ali kupac ga nije dobio: ostaje u prepisci kao neposlat,
      // razgovor ide vlasnici (da asistent ne piše dalje u prazno) i ona to odmah saznaje.
      ishod = { status: "greska", greska: `odgovor nije poslat: ${poslato.neposlato}`, poruka, koraci, trosak_usd: racun.usd };
      await izmeniRazgovor(userId, razgovorId, { rezim: "ruzica", rezim_do: null });
      await upisiPoruku(userId, razgovorId, {
        smer: "sistem",
        tekst: `Odgovor asistenta nije poslat kupcu: ${poslato.neposlato}. Razgovor je predat tebi; odgovori kupcu iz Instagrama.`,
      });
      if (!test) {
        await obavesti(userId, {
          title: "Asistent nije mogao da pošalje odgovor",
          body: `Kupac čeka odgovor. Odgovori mu iz Instagrama. (${poslato.neposlato})`,
          url: `/asistent/razgovor/${razgovorId}`,
          tag: `asistent-slanje-${razgovorId}`,
        });
      }
    } else {
      ishod = { status: "odgovoreno", poruka, koraci, trosak_usd: racun.usd, nacrtId: k.nacrtId, predato: k.predato };
      if (k.predato && !test) {
        await obavesti(userId, { title: "Asistent ti je predao razgovor", body: k.predato, url: "/asistent", tag: `asistent-predaja-${razgovorId}` });
      }
    }
  } catch (e) {
    // 6) Fallback: kupac jednom dobija neutralnu poruku, razgovor ide vlasnici.
    const greska = opisGreske(e, prekid.signal.aborted);
    console.error(`[asistent] obrada nije uspela: ${greska}`);
    ishod = { status: "greska", greska, poruka: null, koraci, trosak_usd: racun.usd };
    try {
      const poslato = await isporuci(opcije, razgovor, FALLBACK_PORUKA);
      ishod.poruka = await upisiPoruku(userId, razgovorId, {
        smer: "bot",
        tekst: FALLBACK_PORUKA,
        mid: poslato.mid,
        tokeni_ulaz: racun.potrosnja.ulaz,
        tokeni_izlaz: racun.potrosnja.izlaz,
        tokeni_kes: racun.potrosnja.kes_citanje,
        trosak_usd: racun.usd,
        greska: poslato.neposlato ? oznakaNeposlate(poslato.neposlato) : greska,
      });
      await izmeniRazgovor(userId, razgovorId, { rezim: "ruzica", rezim_do: null });
      await upisiPoruku(userId, razgovorId, {
        smer: "sistem",
        tekst:
          `Asistent nije uspeo da odgovori (${greska}). Razgovor je predat vlasnici.` +
          (poslato.neposlato ? ` Ni zamenska poruka nije poslata kupcu: ${poslato.neposlato}.` : ""),
      });
      if (!test) {
        await obavesti(userId, { title: "Asistent nije uspeo da odgovori", body: `Kupac čeka odgovor. (${greska})`, url: "/asistent", tag: `asistent-greska-${razgovorId}` });
      }
    } catch {
      console.error("[asistent] ni fallback nije upisan");
    }
  } finally {
    clearTimeout(sat);
  }

  // 7) Trošak u mesečni brojač + obaveštenje kad se pređe prag budžeta.
  await upisiTrosakBezbedno(userId, racun.usd, sada, podesavanja.mesecni_budzet_usd);
  return ishod;
}

// Stanje razgovora neposredno pre slanja: da li kupac i dalje čeka odgovor
// asistenta, ili je razgovor u međuvremenu preuzela vlasnica.
async function vlasnicaSeJavila(userId: string, razgovorId: string, predaoAsistent: boolean): Promise<boolean> {
  try {
    const [sveze, poruke] = await Promise.all([razgovorKorisnice(userId, razgovorId), poslednjePoruke(userId, razgovorId, PORUKA_U_ISTORIJI)]);
    if (!sveze) return false;
    return odgovorJeSuvisan({ rezim: sveze.rezim, predaoAsistent, kupacCeka: porukeZaModel(poruke) != null });
  } catch {
    // Provera je dodatna zaštita: ako baza ne odgovori, odgovor se šalje kao i do sada.
    return false;
  }
}

export async function upisiTrosakBezbedno(userId: string, usd: number, sada: Date, budzet: number): Promise<void> {
  try {
    const brojac = await upisiTrosak(userId, usd, tekuciMesec(sada));
    for (const prag of brojac ? predjeniPragovi(brojac.pre, brojac.posle, budzet) : []) {
      await obavesti(
        userId,
        prag === 100
          ? { title: "Asistent je pauziran", body: "Mesečni budžet je potrošen. Do početka sledećeg meseca na poruke odgovaraš ručno.", url: "/asistent", tag: "asistent-budzet-100" }
          : { title: "Asistent: 80% budžeta", body: "Potrošeno je 80% mesečnog budžeta asistenta.", url: "/asistent", tag: "asistent-budzet-80" }
      );
    }
  } catch {
    console.error("[asistent] trošak nije upisan");
  }
}
