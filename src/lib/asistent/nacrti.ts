import "server-only";
import { ClientResponseError } from "pocketbase";
import type PocketBase from "pocketbase";
import { KorisnickaGreska } from "@/lib/greske";
import { pbUser, pbUserOrNull, pbUserVerified } from "@/lib/pb/server";
import { saveOrder } from "@/lib/data";
import type { OrderInput } from "@/lib/types";
import type { Nacrt, Poruka, Razgovor, RezimRazgovora, StatusNacrta } from "@/lib/asistent/tipovi";
import {
  izmeniRazgovor,
  nacrtIzZapisa,
  porukaIzZapisa,
  razgovorIzZapisa,
  upisiPoruku,
  zauzetostPoDanima,
  type Rec,
} from "@/lib/asistent/db";
import { DANA_PRETRAGE, danasBeograd, dodajDane, podesavanjaIzZapisa } from "@/lib/asistent/validacija";
import { porukaBezDopune } from "@/lib/asistent/izvlacenje-pravila";
import { nacrtIzPrepiske, predatiCekaju, type PredatRazgovor } from "@/lib/asistent/razgovori";
import {
  MAX_PORUKA_KUPCU,
  UVOD_DOPUNJENOG_NACRTA,
  jeTestNacrt,
  popuniSablon,
  porukaOdbijanja,
  predlogDatuma,
  tekstRazloga,
  unosZaPotvrdu,
} from "@/lib/asistent/nacrt-pravila";
import { posaljiKupcu } from "@/lib/asistent/kanali/instagram";

// Nacrti porudžbina na ekranu vlasnice (docs/asistent-spec.md §6, F3).
//
// Čitanje i sve izmene NACRTA idu sa tokenom prijavljene korisnice (pbUser):
// izolaciju garantuju PocketBase pravila, a potvrda zove postojeći saveOrder()
// — isti put kojim porudžbina nastaje i ručno. Asistent sam ne potvrđuje ništa.
//
// Razgovor i poruke korisnica sme samo da čita (pravila kolekcija), pa se
// beleška u prepisci i režim razgovora upisuju preko `db.ts` (superuser), i to
// tek sa `userId` proverenim kod PocketBase-a (pbUserVerified).

const NACRTI = "nacrti_porudzbina";
const PORUKA_U_PREPISCI = 20;
const NAJVISE_NA_CEKANJU = 100;

export type NacrtSaRazgovorom = {
  nacrt: Nacrt;
  razgovor: Razgovor | null;
  test: boolean; // nacrt iz test chata: vidi se sa oznakom TEST i ne može da se potvrdi
};

export type NacrtDetalj = NacrtSaRazgovorom & { poruke: Poruka[] };

// Kako je poruka stigla do kupca:
//   test_chat    — upisana u test chat (proba);
//   poslato      — poslata kupcu u Instagram DM;
//   prozor       — NIJE poslata: prošlo je više od 24 h od poslednje poruke kupca;
//   nema_veze    — NIJE poslata: Instagram nalog nije povezan (ili je veza istekla);
//   nije_poslato — NIJE poslata: slanje nije uspelo;
//   ceka_kanal   — razgovor nema kanal ka kupcu.
// Kad nije poslata, ekran nudi tekst za kopiranje i kaže zašto.
export type Isporuka = "test_chat" | "poslato" | "prozor" | "nema_veze" | "nije_poslato" | "ceka_kanal";

function izZapisa(r: Rec): NacrtSaRazgovorom {
  const prosiren = (r.expand as { razgovor?: Rec } | undefined)?.razgovor;
  const razgovor = prosiren ? razgovorIzZapisa(prosiren) : null;
  const nacrt = nacrtIzZapisa(r);
  return { nacrt, razgovor, test: jeTestNacrt(nacrt.podaci, razgovor?.kanal ?? null) };
}

function nijeNadjeno(e: unknown): boolean {
  return e instanceof ClientResponseError && e.status === 404;
}

// ── Čitanje ────────────────────────────────────────────────────────

// Nacrti koji čekaju odluku, najnoviji prvi (tab „Na čekanju“). Test nacrti su
// u listi, sa oznakom — da proba iz test chata ima gde da se vidi.
export async function nacrtiNaCekanju(): Promise<NacrtSaRazgovorom[]> {
  const { pb } = await pbUser();
  const res = await pb.collection(NACRTI).getList(1, NAJVISE_NA_CEKANJU, {
    filter: 'status = "na_cekanju"',
    sort: "-created",
    expand: "razgovor",
    skipTotal: true,
  });
  const svi = (res.items as Rec[]).map(izZapisa);
  return [...svi.filter((z) => !z.test), ...svi.filter((z) => z.test)];
}

export type StanjeAsistenta = { dostupan: boolean; naCekanju: number };

export type PregledAsistenta = {
  dostupan: boolean; // nalog ima asistenta (svoj red podešavanja)
  cekaju: NacrtSaRazgovorom[]; // čekaju odluku: pravi nacrti prvi, test nacrti na kraju
  naCekanju: number; // koliko PRAVIH nacrta čeka (test se ne broji)
  predati: PredatRazgovor[]; // razgovori koje je asistent predao vlasnici i koji čekaju nju
};

const NEMA_PREGLEDA: PregledAsistenta = { dostupan: false, cekaju: [], naCekanju: 0, predati: [] };

// Sve što početna („Danas“) i navigacija treba da znaju o asistentu.
// Nikad ne baca i nikad ne preusmerava: bez prijave, bez šeme ili bez veze
// vraća „nema“, pa početna i navigacija rade kao i pre asistenta.
// `predati: false` (bedž u navigaciji) preskače čitanje predatih razgovora.
export async function pregledAsistenta({ predati: saPredatima = true }: { predati?: boolean } = {}): Promise<PregledAsistenta> {
  try {
    const ctx = await pbUserOrNull();
    if (!ctx) return NEMA_PREGLEDA;
    const red = await ctx.pb.collection("asistent_podesavanja").getList(1, 1, { fields: "id", skipTotal: true });
    if (red.items.length === 0) return NEMA_PREGLEDA;
    const cekaju = await ctx.pb.collection(NACRTI).getList(1, NAJVISE_NA_CEKANJU, {
      filter: 'status = "na_cekanju"',
      sort: "-created",
      expand: "razgovor",
      skipTotal: true,
    });
    const svi = (cekaju.items as Rec[]).map(izZapisa);
    const pravi = svi.filter((z) => !z.test);
    // Predati razgovori su dodatak: ako njihovo čitanje ne uspe, nacrti se i dalje vide.
    const saNacrtom = new Set(svi.map((z) => z.nacrt.razgovor_id).filter(Boolean));
    const predati = !saPredatima ? [] : await predatiCekaju(ctx.pb, saNacrtom).catch((e: unknown) => {
      console.error("[asistent] predati razgovori nisu pročitani:", e instanceof Error ? e.message : e);
      return [];
    });
    return {
      dostupan: true,
      cekaju: [...pravi, ...svi.filter((z) => z.test)],
      naCekanju: pravi.length,
      predati,
    };
  } catch {
    return NEMA_PREGLEDA;
  }
}

// Za bedž u navigaciji: ima li nalog asistenta i koliko nacrta čeka potvrdu.
export async function stanjeAsistenta(): Promise<StanjeAsistenta> {
  const p = await pregledAsistenta({ predati: false });
  return { dostupan: p.dostupan, naCekanju: p.naCekanju };
}

async function svojNacrt(pb: PocketBase, id: string): Promise<NacrtSaRazgovorom | null> {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(id)) return null;
  try {
    return izZapisa((await pb.collection(NACRTI).getOne(id, { expand: "razgovor" })) as Rec);
  } catch (e) {
    // tuđ ili nepostojeći nacrt: PocketBase pravila vraćaju 404 u oba slučaja
    if (nijeNadjeno(e)) return null;
    throw e;
  }
}

async function obavezanNacrt(pb: PocketBase, id: string): Promise<NacrtSaRazgovorom> {
  const z = await svojNacrt(pb, id);
  if (!z) throw new KorisnickaGreska("Nacrt nije pronađen. Možda je u međuvremenu obrisan.");
  return z;
}

// Nacrt sa razgovorom i poslednjim porukama (ekran /asistent/nacrt/[id]).
export async function ucitajNacrt(id: string): Promise<NacrtDetalj | null> {
  const { pb } = await pbUser();
  const z = await svojNacrt(pb, id);
  if (!z) return null;
  if (!z.razgovor) return { ...z, poruke: [] };
  const res = await pb.collection("poruke").getList(1, PORUKA_U_PREPISCI, {
    filter: pb.filter("razgovor = {:rid}", { rid: z.razgovor.id }),
    sort: "-created",
    skipTotal: true,
  });
  return { ...z, poruke: (res.items as Rec[]).map(porukaIzZapisa).reverse() };
}

// Podešavanja prijavljene korisnice (šabloni poruka, rok, kapacitet).
async function podesavanja(pb: PocketBase) {
  const res = await pb.collection("asistent_podesavanja").getList(1, 1, { skipTotal: true });
  const r = res.items[0] as Rec | undefined;
  if (!r) throw new KorisnickaGreska("Asistent još nije omogućen za ovaj nalog.");
  return podesavanjaIzZapisa(r);
}

export type PorukeOdbijanja = { osnovna: string; saTerminom: string };

// Predlog poruke kupcu za odbijanje: po šablonu, i varijanta sa najbližim
// slobodnim terminom (kad je razlog datum). Vlasnica tekst vidi i može da ga
// izmeni pre nego što odbije.
export async function porukeZaOdbijanje(z: NacrtSaRazgovorom): Promise<PorukeOdbijanja> {
  const { pb } = await pbUser();
  let osnovna = "";
  try {
    const p = await podesavanja(pb);
    const podaci = { ime: z.nacrt.podaci?.kupac_ime, datum: z.nacrt.podaci?.datum_isporuke, proizvod: z.nacrt.podaci?.proizvod };
    osnovna = porukaOdbijanja(p.poruka_odbijanja, podaci, null);
    const ctx = await pbUserVerified();
    if (!ctx) return { osnovna, saTerminom: osnovna };
    const danas = danasBeograd();
    const zauzeto =
      p.kapacitet_dnevno > 0
        ? await zauzetostPoDanima(ctx.userId, danas, dodajDane(danas, DANA_PRETRAGE + Math.max(0, p.min_dana_unapred)))
        : {};
    const predlog = predlogDatuma(z.nacrt.podaci?.datum_isporuke, {
      danas,
      min_dana_unapred: p.min_dana_unapred,
      kapacitet_dnevno: p.kapacitet_dnevno,
      zauzeto,
    });
    return { osnovna, saTerminom: porukaOdbijanja(p.poruka_odbijanja, podaci, predlog) };
  } catch {
    // bez šablona ili bez predloga termina nacrt i dalje može da se odbije
    return { osnovna, saTerminom: osnovna };
  }
}

// ── Odluke vlasnice ────────────────────────────────────────────────

const VEC_RESENO: Record<Exclude<StatusNacrta, "na_cekanju">, string> = {
  potvrdjen: "Ovaj nacrt je već potvrđen.",
  odbijen: "Ovaj nacrt je već odbijen.",
  istekao: "Ovaj nacrt je istekao.",
};

function moraDaCeka(z: NacrtSaRazgovorom): void {
  if (z.nacrt.status !== "na_cekanju") throw new KorisnickaGreska(VEC_RESENO[z.nacrt.status]);
}

// Posle odluke: beleška u prepisci i poruka kupcu (Instagram: stvarno slanje;
// test chat: upis u prepisku). Ništa odavde ne sme da obori odluku koja je već
// upisana — ni neuspelo slanje — pa se greška samo beleži.
async function posleOdluke(
  razgovor: Razgovor,
  o: { beleska: string; poruka: string; novaPorudzbina: boolean }
): Promise<Isporuka> {
  let isporuka: Isporuka = "ceka_kanal";
  try {
    const ctx = await pbUserVerified();
    if (!ctx) return isporuka;
    // Potvrđena porudžbina je završena priča: sledeća poruka kupca kreće od
    // praznog lista, da asistent ne pošalje isti nacrt još jednom.
    if (o.novaPorudzbina) await izmeniRazgovor(ctx.userId, razgovor.id, { prikupljeno: { stavke: [] } });
    await upisiPoruku(ctx.userId, razgovor.id, { smer: "sistem", tekst: o.beleska });
    if (o.poruka && razgovor.kanal === "web_test") {
      // Test chat je sam sebi kanal: poruka vlasnice se vidi u probi.
      await upisiPoruku(ctx.userId, razgovor.id, { smer: "ruzica", tekst: o.poruka });
      isporuka = "test_chat";
    } else if (o.poruka && razgovor.kanal === "instagram") {
      // Instagram: poruka se stvarno šalje, ako Meta to još dozvoljava (prozor 24 h).
      // posaljiKupcu ne baca; odluka o nacrtu je već upisana i ne zavisi od slanja.
      const s = await posaljiKupcu(ctx.userId, razgovor, o.poruka);
      if (s.poslato) {
        isporuka = "poslato";
        await upisiPoruku(ctx.userId, razgovor.id, { smer: "ruzica", tekst: o.poruka, mid: s.mid || undefined });
      } else {
        isporuka = s.razlog === "prozor" ? "prozor" : s.razlog === "nema_veze" ? "nema_veze" : "nije_poslato";
        await upisiPoruku(ctx.userId, razgovor.id, { smer: "sistem", tekst: `Poruka kupcu nije poslata (${s.opis}).` });
      }
    }
  } catch {
    console.error("[asistent] stanje razgovora posle odluke o nacrtu nije upisano");
  }
  return isporuka;
}

export type IshodPotvrde = {
  orderId: string;
  redniBroj: number;
  poruka: string; // poruka kupcu po šablonu
  isporuka: Isporuka;
  upozorenje: string | null;
};

// POTVRDI: nacrt postaje porudžbina kroz postojeći saveOrder(), sa tokenom
// vlasnice. `forma` je ono što je ona poslala sa ekrana (može da ispravi sve).
// Test nacrt nikad ne postaje porudžbina.
export async function potvrdiNacrt(id: string, forma: OrderInput): Promise<IshodPotvrde> {
  const { pb } = await pbUser();
  const z = await obavezanNacrt(pb, id);
  moraDaCeka(z);
  if (z.test) throw new KorisnickaGreska("Ovo je nacrt iz test chata. Iz probe ne nastaje porudžbina.");
  if (!z.razgovor) throw new KorisnickaGreska("Razgovor ovog nacrta nije dostupan, pa nacrt ne može da se potvrdi.");

  const order = await saveOrder(unosZaPotvrdu(forma));

  let upozorenje: string | null = null;
  try {
    await pb.collection(NACRTI).update(id, { status: "potvrdjen", order: order.id });
  } catch {
    console.error("[asistent] porudžbina je napravljena, ali nacrt nije označen kao potvrđen");
    upozorenje =
      `Porudžbina #${order.redni_broj} je napravljena, ali nacrt nije zatvoren. ` +
      "Nemoj ga potvrđivati ponovo, da ne nastane duplikat: osveži stranicu i, ako i dalje čeka, odbij ga.";
  }

  let poruka = "";
  try {
    const p = await podesavanja(pb);
    poruka = popuniSablon(p.poruka_potvrde, { ime: order.kupac_ime, datum: order.datum_isporuke, proizvod: order.proizvod });
  } catch {
    // porudžbina postoji; poruka kupcu se može napisati i ručno
  }
  const isporuka = await posleOdluke(z.razgovor, {
    beleska: `Porudžbina #${order.redni_broj} je potvrđena.`,
    poruka,
    novaPorudzbina: true,
  });
  return { orderId: order.id, redniBroj: order.redni_broj, poruka, isporuka, upozorenje };
}

// DOPUNI IZ PREPISKE: nacrt koji već čeka (poslao ga je asistent, ili je napravljen
// ručno pre nego što je dogovor završen) dobija podatke iz cele prepiske, i ono
// što je vlasnica dogovorila sama. I dalje je samo nacrt: potvrda ide posebno.
// Ako prepiska ne može da se pročita, nacrt se ne dira.
export async function dopuniNacrtIzPrepiske(id: string): Promise<void> {
  const { pb } = await pbUser();
  const z = await obavezanNacrt(pb, id);
  moraDaCeka(z);
  if (z.test || !z.razgovor || z.razgovor.kanal !== "instagram") throw new KorisnickaGreska("Ovaj nacrt ne može da se dopuni iz prepiske.");
  const ctx = await pbUserVerified();
  if (!ctx) throw new KorisnickaGreska("Prijava je istekla. Prijavi se ponovo.");
  const { citanje, nacrt } = await nacrtIzPrepiske(ctx.userId, z.razgovor, UVOD_DOPUNJENOG_NACRTA);
  if (citanje.status !== "procitano" || !nacrt) throw new KorisnickaGreska(porukaBezDopune(citanje));
  // Čitanje traje nekoliko sekundi: nacrt je za to vreme mogao da bude potvrđen ili odbijen.
  moraDaCeka(await obavezanNacrt(pb, id));
  await pb.collection(NACRTI).update(id, { podaci: nacrt.podaci, okvirna_cena: nacrt.okvirna_cena ?? 0 });
  await upisiPoruku(ctx.userId, z.razgovor.id, { smer: "sistem", tekst: "Nacrt je dopunjen iz prepiske." });
}

export type UnosOdbijanja = { razlog: unknown; tekst: unknown; poruka: unknown };
export type IshodOdbijanja = { razlog: string; poruka: string; isporuka: Isporuka };

// ODBIJ: nacrt se zatvara sa razlogom. `poruka` je tekst za kupca koji je
// vlasnica videla (i možda izmenila); prazan = ne javljaj ništa.
export async function odbijNacrt(id: string, unos: UnosOdbijanja): Promise<IshodOdbijanja> {
  const { pb } = await pbUser();
  const z = await obavezanNacrt(pb, id);
  moraDaCeka(z);
  const razlog = tekstRazloga(unos.razlog, unos.tekst);
  const poruka = typeof unos.poruka === "string" ? unos.poruka.trim().slice(0, MAX_PORUKA_KUPCU) : "";
  await pb.collection(NACRTI).update(id, { status: "odbijen", razlog_odbijanja: razlog });
  const isporuka = z.razgovor
    ? await posleOdluke(z.razgovor, { beleska: `Nacrt je odbijen. Razlog: ${razlog}`, poruka, novaPorudzbina: false })
    : "ceka_kanal";
  return { razlog, poruka, isporuka };
}

// PREUZMI RAZGOVOR / vrati asistentu. U režimu „ruzica“ asistent ne odgovara
// dok ga vlasnica ne vrati.
export async function postaviRezimRazgovora(nacrtId: string, rezim: "ruzica" | "bot"): Promise<RezimRazgovora> {
  if (rezim !== "ruzica" && rezim !== "bot") throw new KorisnickaGreska("Nepoznat režim razgovora.");
  const { pb } = await pbUser();
  const z = await obavezanNacrt(pb, nacrtId);
  if (!z.razgovor) throw new KorisnickaGreska("Razgovor ovog nacrta nije dostupan.");
  const ctx = await pbUserVerified();
  if (!ctx) throw new KorisnickaGreska("Prijava je istekla. Prijavi se ponovo.");
  await izmeniRazgovor(ctx.userId, z.razgovor.id, { rezim, rezim_do: null });
  await upisiPoruku(ctx.userId, z.razgovor.id, {
    smer: "sistem",
    tekst: rezim === "ruzica" ? "Razgovor je preuzet. Asistent više ne odgovara u njemu." : "Razgovor je vraćen asistentu.",
  });
  return rezim;
}
