import "server-only";
import type { Poruka, Razgovor } from "@/lib/asistent/tipovi";
import {
  izmeniRazgovor,
  nadjiIliNapraviRazgovor,
  porukaPostoji,
  poslednjePoruke,
  upisiPoruku,
  vezaPoIgNalogu,
  type IgVeza,
  type IzmeneRazgovora,
} from "@/lib/asistent/db";
import { obradiRazgovor } from "@/lib/asistent/mozak";
import { profilKupca } from "@/lib/asistent/kanali/instagram";
import { slanjeNaInstagram, zakaziNastavak } from "@/lib/asistent/kanali/instagram-nastavak";
import {
  jeNasEcho,
  logPriloga,
  logReakcije,
  prozorDo,
  rezimPosleRucnePoruke,
  rokPoslePorukeKupca,
  tekstPorukeKupca,
  tekstRucnePoruke,
  type NedavnaPoruka,
  type WebhookDogadjaj,
} from "@/lib/asistent/kanali/instagram-pravila";
import { trenutak } from "@/lib/asistent/validacija";

// Prijem webhook događaja sa Instagrama (docs/asistent-spec.md §1, §5).
// Poziva se iz `after()` webhook rute, POSLE provere potpisa i odgovora 200.
//
// Korisnica se određuje ISKLJUČIVO iz `ig_veze` po Instagram nalogu iz
// omotača webhooka (entry.id) — nikad iz sadržaja poruke.

const pauza = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// Echo naše poruke ume da stigne pre nego što je njen `mid` upisan u bazu
// (slanje → echo → upis). Zato se pre odluke „vlasnica je pisala ručno“
// proverava više puta, sa pauzama.
const ECHO_CEKANJA_MS = [0, 2500, 5000];
const PORUKA_ZA_ECHO = 15;

function nedavne(poruke: Poruka[]): NedavnaPoruka[] {
  return poruke.map((p) => ({ smer: p.smer, tekst: p.tekst, mid: p.mid, vreme: trenutak(p.created_at) || 0 }));
}

// Jedinstveni indeks na `poruke.mid`: isti webhook poslat dvaput daje grešku pri upisu.
async function upisiJednom(userId: string, razgovorId: string, p: Parameters<typeof upisiPoruku>[2]): Promise<Poruka | null> {
  try {
    return await upisiPoruku(userId, razgovorId, p);
  } catch (e) {
    if (p.mid && (await porukaPostoji(userId, p.mid))) return null;
    throw e;
  }
}

async function primiEcho(userId: string, razgovor: Razgovor, d: WebhookDogadjaj): Promise<void> {
  for (const cekaj of ECHO_CEKANJA_MS) {
    if (cekaj) await pauza(cekaj);
    if (await porukaPostoji(userId, d.mid)) return;
    if (jeNasEcho({ mid: d.mid, tekst: d.tekst, vreme: d.vreme }, nedavne(await poslednjePoruke(userId, razgovor.id, PORUKA_ZA_ECHO)))) return;
  }
  // Nije naša poruka: vlasnica je kupcu pisala ručno, iz Instagrama.
  const upisana = await upisiJednom(userId, razgovor.id, {
    smer: "ruzica",
    tekst: tekstRucnePoruke(d),
    prilozi: d.slike,
    drugi_prilozi: d.prilozi,
    mid: d.mid,
  });
  if (!upisana) return;
  const izmene = rezimPosleRucnePoruke(razgovor);
  if (izmene) await izmeniRazgovor(userId, razgovor.id, izmene);
}

type Nastavak = () => Promise<void>;

// Upisuje poruku kupca i vraća „nastavak“: obradu kroz mozak. Upis i obrada su
// razdvojeni da bi se, kad jedan webhook nosi više poruka istog kupca, prvo
// upisale SVE, pa tek onda obrađivalo (debounce tada odgovara jednom, na poslednju).
async function primiPoruku(veza: IgVeza, razgovor: Razgovor, d: WebhookDogadjaj): Promise<Nastavak | null> {
  const userId = veza.userId;
  const poruka = await upisiJednom(userId, razgovor.id, {
    smer: "kupac",
    tekst: tekstPorukeKupca(d),
    prilozi: d.slike,
    drugi_prilozi: d.prilozi,
    mid: d.mid,
  });
  if (!poruka) return null; // već primljena (Meta ponavlja webhook)
  // Koje vrste priloga kupci stvarno šalju vidi se samo iz loga (vrste, bez sadržaja i adresa).
  const prilozi = logPriloga(d);
  if (prilozi) console.info(`[asistent/instagram] ${prilozi}`);

  const izmene: IzmeneRazgovora = {
    poslednja_kupac: new Date(d.vreme).toISOString(),
    // Prozor je uvek 24 h. Dokumentacija kaže da posle klika na oglas prozor
    // „može“ da traje do 7 dana, ali to ne garantuje, pa se na to ne oslanjamo;
    // izvor se samo beleži.
    prozor_do: prozorDo(d.vreme),
  };
  // Razgovor koji vlasnica privremeno vodi (pisala je ručno): od ove poruke ima
  // 10 minuta da odgovori. Ako ne odgovori, asistent nastavlja (tajmer ispod).
  const rok = rokPoslePorukeKupca(razgovor);
  if (rok) izmene.rezim_do = rok;
  if (d.oglas && !razgovor.izvor) izmene.izvor = "ad";
  if (!razgovor.kupac_username && !razgovor.kupac_ime) {
    const profil = await profilKupca(veza, d.kupacId);
    if (profil.username) izmene.kupac_username = profil.username;
    if (profil.ime) izmene.kupac_ime = profil.ime;
  }
  await izmeniRazgovor(userId, razgovor.id, izmene);

  return async () => {
    if (rok) {
      // Asistent sada ćuti; tajmer ga budi kad rok prođe, ako vlasnica ne odgovori.
      console.info("[asistent/instagram] bez odgovora: čeka se vlasnica (10 min), pa asistent nastavlja");
      await zakaziNastavak({ userId, razgovorId: razgovor.id, rok, korak: 0 });
      return;
    }
    // Kad Instagram ne isporuči odgovor, mozak ga čuva kao neposlat, predaje
    // razgovor vlasnici i javlja joj (obradiRazgovor); ovde se samo kaže zašto.
    const ishod = await obradiRazgovor(userId, razgovor.id, { porukaId: poruka.id, posalji: slanjeNaInstagram(userId, veza) });
    if (ishod.status === "greska") console.error(`[asistent/instagram] obrada poruke nije uspela: ${ishod.greska}`);
    // Kad asistent ne odgovori, u logu mora da piše zašto (isključen, radno vreme,
    // režim, budžet…) — inače se „nema odgovora“ ne može razjasniti. Bez sadržaja poruke.
    if (ishod.status === "preskoceno") console.info(`[asistent/instagram] bez odgovora: ${ishod.razlog}`);
  };
}

const opis = (e: unknown) => (e instanceof Error ? e.message.slice(0, 200) : "nepoznata greška");

async function upisiDogadjaj(d: WebhookDogadjaj): Promise<Nastavak | null> {
  const veza = await vezaPoIgNalogu(d.igNalog);
  if (!veza) return null; // nalog nije (više) povezan ni sa jednom korisnicom
  if (await porukaPostoji(veza.userId, d.mid)) return null;
  const razgovor = await nadjiIliNapraviRazgovor(veza.userId, "instagram", d.kupacId);
  if (d.vrsta === "poruka") return await primiPoruku(veza, razgovor, d);
  await primiEcho(veza.userId, razgovor, d);
  return null;
}

const PONOVI_UPIS_POSLE_MS = 1000;

// Jedan događaj iz webhooka. Ne baca (greška se beleži bez sadržaja poruke).
// Upis koji ne uspe se pokušava još jednom: izgubljen echo znači da asistent ne
// zna da je vlasnica odgovorila, a izgubljena poruka kupca da on ostaje bez
// odgovora. Ponavljanje je bezbedno, jer se već upisana poruka prepoznaje po `mid`.
async function primiDogadjaj(d: WebhookDogadjaj): Promise<Nastavak | null> {
  try {
    return await upisiDogadjaj(d);
  } catch (e) {
    console.warn(`[asistent/instagram] događaj nije upisan iz prve (${opis(e)}); ponavljam`);
  }
  try {
    await pauza(PONOVI_UPIS_POSLE_MS);
    return await upisiDogadjaj(d);
  } catch (e) {
    console.error(`[asistent/instagram] događaj nije upisan: ${opis(e)}`);
  }
  return null;
}

// Svi događaji jednog webhook poziva. Različiti razgovori idu uporedo; unutar
// jednog razgovora se upisuje redom (da druga poruka ne pretekne prvu), pa se obrađuje.
export async function primiDogadjaje(dogadjaji: WebhookDogadjaj[]): Promise<void> {
  const poRazgovoru = new Map<string, WebhookDogadjaj[]>();
  for (const d of dogadjaji) {
    // Lajk ili emodži na priču nije upit: ne pravi razgovor, ne upisuje se i ne
    // budi asistenta (ni kad je to uradila vlasnica sa svog naloga, kao echo).
    if (d.vrsta === "reakcija") {
      console.info(`[asistent/instagram] ${logReakcije(d)}`);
      continue;
    }
    const kljuc = `${d.igNalog}|${d.kupacId}`;
    poRazgovoru.set(kljuc, [...(poRazgovoru.get(kljuc) ?? []), d]);
  }
  await Promise.allSettled(
    [...poRazgovoru.values()].map(async (niz) => {
      const nastavci: Nastavak[] = [];
      for (const d of niz) {
        const n = await primiDogadjaj(d);
        if (n) nastavci.push(n);
      }
      await Promise.allSettled(nastavci.map((n) => n().catch((e) => console.error(`[asistent/instagram] događaj nije obrađen: ${opis(e)}`))));
    })
  );
}
