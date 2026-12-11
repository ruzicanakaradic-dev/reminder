import "server-only";
import { ClientResponseError } from "pocketbase";
import type PocketBase from "pocketbase";
import { KorisnickaGreska } from "@/lib/greske";
import { pbUser, pbUserVerified } from "@/lib/pb/server";
import type { NacrtPodaci, Poruka, Razgovor, RezimRazgovora } from "@/lib/asistent/tipovi";
import {
  izmeniRazgovor,
  nacrtNaCekanju,
  napraviNacrt,
  podesavanjaAkoPostoje,
  porukaIzZapisa,
  postavkeBiznisa,
  razgovorIzZapisa,
  upisiPoruku,
  zauzetostPoDanima,
  type Rec,
} from "@/lib/asistent/db";
import { igStanje, posaljiKupcu, type IgStanje } from "@/lib/asistent/kanali/instagram";
import { prozorOtvoren, rezimPosleRucnePoruke } from "@/lib/asistent/kanali/instagram-pravila";
import { procitajPrepisku } from "@/lib/asistent/izvlacenje";
import { napomenaCitanja, porukaBezPodataka, type IshodCitanja } from "@/lib/asistent/izvlacenje-pravila";
import { MAX_PORUKA_KUPCU, imaPrikupljenog, nacrtIzRazgovora, sazetakPrikupljenog } from "@/lib/asistent/nacrt-pravila";
import { DANA_PRETRAGE, danasBeograd, dodajDane, type PravilaPorudzbine } from "@/lib/asistent/validacija";
import { opisPriloga } from "@/lib/asistent/prilozi";
import { BEZ_FILTERA, graniceFiltera, type FilterRazgovora } from "@/lib/asistent/filter-razgovora";
import { BELESKA_ODBIJENO, cekaVlasnicu, type CekaVlasnicu } from "@/lib/asistent/predaja-pravila";

// Tab „Razgovori“ (docs/asistent-spec.md §6, F4): razgovori sa kupcima na
// Instagramu, prepiska, Preuzmi / Vrati asistentu i ručni odgovor.
//
// ČITANJE ide sa tokenom prijavljene korisnice (pbUser): izolaciju garantuju
// PocketBase pravila, pa tuđ razgovor za nju ne postoji. Razgovor i poruke sme
// samo da čita; režim i nove poruke upisuje `db.ts` (superuser), i to tek sa
// `userId` proverenim kod PocketBase-a (pbUserVerified).

export const NAJVISE_RAZGOVORA = 60; // lista nema strane: starije razgovore otvara filter po datumu
const PORUKA_ZA_PREGLED = 300; // iz njih se vadi poslednja poruka svakog razgovora
const PORUKA_U_PREPISCI = 80;

export type RazgovorUListi = {
  razgovor: Razgovor;
  poslednja: (Pick<Poruka, "smer" | "tekst" | "created_at"> & { prilozi: string }) | null; // prilozi: kratak opis („📷 slika, 🎞️ reel“) ili ""
  prozorOtvoren: boolean;
  nacrtId: string | null; // nacrt ovog razgovora koji čeka potvrdu
};

// Razgovori sa Instagrama, najskoriji prvi. Test chat ima svoj ekran i ovde se ne vidi.
// Filter po datumu (dan kad je kupac poslednji put pisao) ide u sam upit, sa tokenom
// korisnice: granice dana računa `graniceFiltera`, a vrednosti ulaze kao parametri.
export async function listaRazgovora(filter: FilterRazgovora = BEZ_FILTERA): Promise<RazgovorUListi[]> {
  const { pb } = await pbUser();
  const { od, pre } = graniceFiltera(filter);
  // Isti uslov za razgovore i za njihove poruke (tamo preko relacije `razgovor.`).
  // Razgovor u kome kupac još nije pisao nema datum, pa u period ne ulazi.
  const uPeriodu = (polje: "poslednja_kupac" | "razgovor.poslednja_kupac"): string =>
    (od ? ` && ${pb.filter(`${polje} >= {:od}`, { od })}` : "") + (pre ? ` && ${pb.filter(`${polje} != "" && ${polje} < {:pre}`, { pre })}` : "");
  const [razgovori, poruke, nacrti] = await Promise.all([
    pb.collection("razgovori").getList(1, NAJVISE_RAZGOVORA, {
      filter: `kanal = "instagram"${uPeriodu("poslednja_kupac")}`,
      sort: "-poslednja_kupac,-created",
      skipTotal: true,
    }),
    pb.collection("poruke").getList(1, PORUKA_ZA_PREGLED, {
      filter: `smer != "sistem" && razgovor.kanal = "instagram"${uPeriodu("razgovor.poslednja_kupac")}`,
      sort: "-created",
      fields: "id,razgovor,smer,tekst,prilozi,created",
      skipTotal: true,
    }),
    pb.collection("nacrti_porudzbina").getList(1, 100, { filter: 'status = "na_cekanju"', fields: "id,razgovor", sort: "-created", skipTotal: true }),
  ]);
  const poslednje = new Map<string, Poruka>();
  for (const r of poruke.items as Rec[]) {
    const p = porukaIzZapisa(r);
    if (!poslednje.has(p.razgovor_id)) poslednje.set(p.razgovor_id, p);
  }
  const nacrtPoRazgovoru = new Map<string, string>();
  for (const n of nacrti.items as Rec[]) {
    const rid = String(n.razgovor ?? "");
    if (rid && !nacrtPoRazgovoru.has(rid)) nacrtPoRazgovoru.set(rid, n.id);
  }
  const sada = new Date();
  return (razgovori.items as Rec[]).map((r) => {
    const razgovor = razgovorIzZapisa(r);
    const p = poslednje.get(razgovor.id);
    return {
      razgovor,
      poslednja: p ? { smer: p.smer, tekst: p.tekst, created_at: p.created_at, prilozi: opisPriloga(p.prilozi.length, p.drugi_prilozi) } : null,
      prozorOtvoren: prozorOtvoren(razgovor.prozor_do, sada),
      nacrtId: nacrtPoRazgovoru.get(razgovor.id) ?? null,
    };
  });
}

async function svojRazgovor(id: string): Promise<{ razgovor: Razgovor; pb: Awaited<ReturnType<typeof pbUser>>["pb"] } | null> {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(id)) return null;
  const { pb } = await pbUser();
  try {
    return { razgovor: razgovorIzZapisa((await pb.collection("razgovori").getOne(id)) as Rec), pb };
  } catch (e) {
    // tuđ ili nepostojeći razgovor: PocketBase pravila vraćaju 404 u oba slučaja
    if (e instanceof ClientResponseError && e.status === 404) return null;
    throw e;
  }
}

export type RazgovorDetalj = {
  razgovor: Razgovor;
  poruke: Poruka[];
  prozorOtvoren: boolean;
  nacrtId: string | null;
  // Šta je asistent do sada zapisao („Reforma 2 kg · 12.12.2026.“); "" = ništa.
  // Vlasnica može sama da napravi nacrt kad ga asistent nije poslao; tada se
  // prepiska čita ponovo, pa ovo nije sve što će ući u nacrt.
  prikupljeno: string;
  // Asistent je predao razgovor i on čeka vlasnicu (prihvati, odgovori ili odbij); null = ne čeka.
  cekaTebe: CekaVlasnicu | null;
};

export async function ucitajRazgovor(id: string): Promise<RazgovorDetalj | null> {
  const z = await svojRazgovor(id);
  if (!z || z.razgovor.kanal !== "instagram") return null;
  const [poruke, nacrti] = await Promise.all([
    z.pb.collection("poruke").getList(1, PORUKA_U_PREPISCI, { filter: z.pb.filter("razgovor = {:rid}", { rid: id }), sort: "-created", skipTotal: true }),
    z.pb.collection("nacrti_porudzbina").getList(1, 1, {
      filter: z.pb.filter('razgovor = {:rid} && status = "na_cekanju"', { rid: id }),
      fields: "id",
      sort: "-created",
      skipTotal: true,
    }),
  ]);
  const svePoruke = (poruke.items as Rec[]).map(porukaIzZapisa).reverse();
  const nacrtId = (nacrti.items[0] as Rec | undefined)?.id ?? null;
  return {
    razgovor: z.razgovor,
    poruke: svePoruke,
    prozorOtvoren: prozorOtvoren(z.razgovor.prozor_do),
    nacrtId,
    prikupljeno: imaPrikupljenog(z.razgovor.prikupljeno) ? sazetakPrikupljenog(z.razgovor.prikupljeno) : "",
    // Dok nacrt čeka potvrdu, odluka je na ekranu nacrta.
    cekaTebe: nacrtId ? null : cekaVlasnicu(z.razgovor.rezim, svePoruke),
  };
}

async function proverena(): Promise<string> {
  const ctx = await pbUserVerified();
  if (!ctx) throw new KorisnickaGreska("Prijava je istekla. Prijavi se ponovo.");
  return ctx.userId;
}

const BELESKE: Record<RezimRazgovora, string> = {
  ruzica: "Razgovor je preuzet. Asistent više ne odgovara u njemu.",
  bot: "Razgovor je vraćen asistentu.",
  pauza: "Razgovor je pauziran. Asistent u njemu ne odgovara.",
};

// Preuzmi (ruzica) / Vrati asistentu (bot) / Pauza — trajno, dok se ne promeni.
export async function postaviRezim(razgovorId: string, rezim: RezimRazgovora): Promise<RezimRazgovora> {
  if (rezim !== "ruzica" && rezim !== "bot" && rezim !== "pauza") throw new KorisnickaGreska("Nepoznat režim razgovora.");
  const z = await svojRazgovor(razgovorId);
  if (!z) throw new KorisnickaGreska("Razgovor nije pronađen.");
  const userId = await proverena();
  await izmeniRazgovor(userId, z.razgovor.id, { rezim, rezim_do: null });
  await upisiPoruku(userId, z.razgovor.id, { smer: "sistem", tekst: BELESKE[rezim] });
  return rezim;
}

// „Napravi nacrt“ sa ekrana razgovora: pravi nacrt na čekanju i kad ga asistent
// nije poslao (predao je razgovor, stao na pola, proizvod nije u katalogu, ili
// je vlasnica razgovor preuzela i dogovor završila sama). Pre toga se CELA
// prepiska još jednom pročita (`procitajPrepisku`), jer ono što je dogovoreno
// ručno asistent nije zapisao; ako čitanje ne uspe, nacrt se pravi od ranije
// zapisanog, uz napomenu. Nacrt NIJE porudžbina: vlasnica ga dopuni i potvrdi
// na ekranu nacrta, kroz istu formu i istu proveru kao svaki drugi.
// Ako nacrt već čeka, vraća njega (dva dodira ne prave dva nacrta).
export async function napraviNacrtIzRazgovora(razgovorId: string): Promise<string> {
  const z = await svojRazgovor(razgovorId);
  if (!z || z.razgovor.kanal !== "instagram") throw new KorisnickaGreska("Razgovor nije pronađen.");
  const userId = await proverena();
  const postojeci = await nacrtNaCekanju(userId, z.razgovor.id);
  if (postojeci) return postojeci.id;
  const { citanje, nacrt } = await nacrtIzPrepiske(userId, z.razgovor);
  if (!nacrt) throw new KorisnickaGreska(porukaBezPodataka(citanje));
  // Dok je model čitao (nekoliko sekundi) nacrt je mogao da nastane drugim putem (drugi dodir, asistent).
  const uMedjuvremenu = await nacrtNaCekanju(userId, z.razgovor.id);
  if (uMedjuvremenu) return uMedjuvremenu.id;
  const upisan = await napraviNacrt(userId, z.razgovor.id, nacrt.podaci, nacrt.okvirna_cena);
  await upisiPoruku(userId, z.razgovor.id, { smer: "sistem", tekst: "Nacrt porudžbine je napravljen ručno iz razgovora." });
  return upisan.id;
}

// Čita prepisku razgovora i od nje (plus ranije zapisano) sastavlja podatke
// nacrta. Koriste ga „Napravi nacrt“ (ekran razgovora) i „Dopuni iz prepiske“
// (ekran nacrta koji već čeka, `nacrti.ts`). `userId` mora biti proveren
// (`pbUserVerified`), a razgovor pročitan sa tokenom te korisnice.
// Kad čitanje ne uspe, `nacrt` je od ranije zapisanog (ili null), uz napomenu.
export async function nacrtIzPrepiske(
  userId: string,
  razgovor: Razgovor,
  uvod?: string
): Promise<{ citanje: IshodCitanja; nacrt: { podaci: NacrtPodaci; okvirna_cena: number | null } | null }> {
  const podesavanja = await podesavanjaAkoPostoje(userId);
  if (!podesavanja) throw new KorisnickaGreska("Asistent nije podešen za ovaj nalog.");
  const danas = danasBeograd();
  const [biznis, zauzeto] = await Promise.all([
    postavkeBiznisa(userId),
    podesavanja.kapacitet_dnevno > 0 ? zauzetostPoDanima(userId, danas, dodajDane(danas, 365 + DANA_PRETRAGE)) : {},
  ]);
  const pravila: PravilaPorudzbine = {
    katalog: podesavanja.katalog,
    gradovi_dostave: podesavanja.gradovi_dostave,
    termini_isporuke: podesavanja.termini_isporuke,
    min_dana_unapred: podesavanja.min_dana_unapred,
    kapacitet_dnevno: podesavanja.kapacitet_dnevno,
    danas,
    zauzeto,
    besplatna_dostava_od: biznis.besplatna_dostava_od,
  };
  const citanje = await procitajPrepisku({ userId, razgovor, podesavanja, nazivBiznisa: biznis.naziv_biznisa, pravila });
  const prikupljeno = citanje.status === "procitano" ? citanje.prikupljeno : razgovor.prikupljeno;
  const napomena = napomenaCitanja(citanje);
  return { citanje, nacrt: nacrtIzRazgovora(prikupljeno, pravila, napomena ? [napomena] : [], uvod) };
}

// ── Razgovori koje je asistent predao vlasnici (vrh ekrana „Danas“) ─────

export type PredatRazgovor = CekaVlasnicu & {
  razgovor: Razgovor;
  poslednjaKupca: string; // poslednja poruka kupca (tekst ili opis priloga); "" = nema
};

const NAJVISE_PREDATIH = 20;

// Razgovori koje je asistent predao vlasnici i koji još čekaju nju (pravilo je u
// `predaja-pravila.ts`). Razgovor čiji nacrt već čeka potvrdu (`saNacrtom`) se
// preskače: na „Danas“ već stoji kao nacrt. `pb` je klijent sa tokenom prijavljene
// korisnice, pa izolaciju i ovde garantuju PocketBase pravila.
export async function predatiCekaju(pb: PocketBase, saNacrtom: ReadonlySet<string>): Promise<PredatRazgovor[]> {
  // Beleške o predaji u razgovorima koji su još kod vlasnice, najnovije prve.
  const predaje = await pb.collection("poruke").getList(1, 200, {
    filter:
      'smer = "sistem" && razgovor.kanal = "instagram" && razgovor.rezim = "ruzica"' +
      ' && (tekst ~ "Asistent je predao razgovor" || tekst ~ "Razgovor je predat")',
    sort: "-created",
    expand: "razgovor",
    skipTotal: true,
  });
  const poslednja = new Map<string, { razgovor: Razgovor; od: string }>();
  for (const r of predaje.items as Rec[]) {
    const rid = String(r.razgovor ?? "");
    const z = (r.expand as { razgovor?: Rec } | undefined)?.razgovor;
    if (!rid || !z || saNacrtom.has(rid) || poslednja.has(rid)) continue;
    poslednja.set(rid, { razgovor: razgovorIzZapisa(z), od: String(r.created ?? "") });
    if (poslednja.size >= NAJVISE_PREDATIH) break;
  }
  if (poslednja.size === 0) return [];

  // Sve od poslednje predaje (da li je odgovorila, potvrdila, odbila) i poslednja poruka kupca.
  const ids = [...poslednja.keys()];
  const posleUslov = ids.map((rid) => pb.filter("(razgovor = {:rid} && created >= {:od})", { rid, od: poslednja.get(rid)!.od })).join(" || ");
  const kupacUslov = ids.map((rid) => pb.filter("razgovor = {:rid}", { rid })).join(" || ");
  const [posle, kupca] = await Promise.all([
    pb.collection("poruke").getList(1, 500, { filter: posleUslov, sort: "-created", fields: "id,razgovor,smer,tekst,prilozi,created", skipTotal: true }),
    pb.collection("poruke").getList(1, 200, {
      filter: `smer = "kupac" && (${kupacUslov})`,
      sort: "-created",
      fields: "id,razgovor,smer,tekst,prilozi,created",
      skipTotal: true,
    }),
  ]);
  const poRazgovoru = new Map<string, Poruka[]>();
  for (const r of posle.items as Rec[]) {
    const p = porukaIzZapisa(r);
    poRazgovoru.set(p.razgovor_id, [...(poRazgovoru.get(p.razgovor_id) ?? []), p]);
  }
  const poslednjaKupca = new Map<string, string>();
  for (const r of kupca.items as Rec[]) {
    const p = porukaIzZapisa(r);
    if (poslednjaKupca.has(p.razgovor_id)) continue;
    const prilozi = opisPriloga(p.prilozi.length, p.drugi_prilozi);
    poslednjaKupca.set(p.razgovor_id, [p.tekst.trim(), prilozi].filter(Boolean).join(" · "));
  }

  const rezultat: PredatRazgovor[] = [];
  for (const [rid, { razgovor }] of poslednja) {
    const ceka = cekaVlasnicu(razgovor.rezim, poRazgovoru.get(rid) ?? []);
    if (ceka) rezultat.push({ ...ceka, razgovor, poslednjaKupca: poslednjaKupca.get(rid) ?? "" });
  }
  return rezultat;
}

// „Odbij“ na ekranu razgovora koji je asistent predao: vlasnica ne prihvata ono
// što kupac traži, pa razgovor više ne stoji na vrhu „Danas“. Kupcu se NIŠTA ne
// šalje (ako hoće da mu kaže, odgovori pre toga); asistent i dalje ćuti, jer je
// razgovor kod nje. Upisuje se samo beleška u prepisku.
export async function odbijRazgovor(razgovorId: string): Promise<true> {
  const z = await svojRazgovor(razgovorId);
  if (!z || z.razgovor.kanal !== "instagram") throw new KorisnickaGreska("Razgovor nije pronađen.");
  const userId = await proverena();
  await upisiPoruku(userId, z.razgovor.id, { smer: "sistem", tekst: BELESKA_ODBIJENO });
  return true;
}

export type IshodOdgovora = { poruka: Poruka; rezim: RezimRazgovora };

// Ručni odgovor kupcu iz aplikacije. Šalje se samo dok je prozor od 24 h
// otvoren. Kao i kad piše iz Instagrama: asistent posle toga ćuti, a kad kupac
// ponovo napiše, čeka 10 minuta na njen odgovor pa nastavlja (`rokPoslePorukeKupca`).
export async function odgovoriKupcu(razgovorId: string, tekstUnos: unknown): Promise<IshodOdgovora> {
  const tekst = typeof tekstUnos === "string" ? tekstUnos.trim() : "";
  if (!tekst) throw new KorisnickaGreska("Poruka je prazna.");
  if (tekst.length > MAX_PORUKA_KUPCU) throw new KorisnickaGreska(`Poruka je predugačka (najviše ${MAX_PORUKA_KUPCU} znakova).`);
  const z = await svojRazgovor(razgovorId);
  if (!z || z.razgovor.kanal !== "instagram") throw new KorisnickaGreska("Razgovor nije pronađen.");
  const userId = await proverena();
  const s = await posaljiKupcu(userId, z.razgovor, tekst);
  if (!s.poslato) {
    throw new KorisnickaGreska(
      s.razlog === "prozor"
        ? "Prošlo je više od 24 sata od poslednje poruke kupca, pa Instagram ne dozvoljava slanje iz aplikacije. Odgovori ručno u Instagramu."
        : s.razlog === "nema_veze"
          ? "Instagram nalog nije povezan (ili je veza istekla). Poveži ga u podešavanjima asistenta ili odgovori ručno u Instagramu."
          : s.razlog === "odbijeno"
            ? `Poruka nije poslata: ${s.opis}. Zato ne može ni odavde; odgovori kupcu iz Instagrama (poruka kupca koji te ne prati je u Zahtevima).`
            : "Poruka nije poslata. Pokušaj ponovo ili odgovori ručno u Instagramu."
    );
  }
  const poruka = await upisiPoruku(userId, z.razgovor.id, { smer: "ruzica", tekst, mid: s.mid || undefined });
  const izmene = rezimPosleRucnePoruke(z.razgovor);
  if (izmene) await izmeniRazgovor(userId, z.razgovor.id, izmene);
  return { poruka, rezim: izmene?.rezim ?? z.razgovor.rezim };
}

// ── Veza sa Instagramom (tab Podešavanja) ──────────────────────────

const NEPOVEZAN: IgStanje = { povezan: false, ig_username: null, token_istice: null, webhook_aktivan: false, podesen: false, istekao: false };

// Status veze prijavljene korisnice. Ekran dobija samo ovo — nikad token.
export async function stanjeIgVeze(): Promise<IgStanje> {
  try {
    const ctx = await pbUserVerified();
    return ctx ? await igStanje(ctx.userId) : NEPOVEZAN;
  } catch {
    return NEPOVEZAN;
  }
}
