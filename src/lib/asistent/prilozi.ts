// ČISTA pravila priloga iz poruka (docs/asistent-spec.md, dodatak „prilozi“):
// koje vrste postoje, kako se čuvaju u `poruke.prilozi`, kako se zovu na
// ekranu, šta model dobija umesto onoga što ne može da otvori, i koje slike
// smeju da se preuzmu za model. Bez baze i bez mreže (`prilozi.test.ts`).
import type { Prilog, VrstaPriloga } from "@/lib/asistent/tipovi";

export const VRSTE_PRILOGA: readonly VrstaPriloga[] = ["video", "audio", "objava", "reel", "prica", "pominjanje", "prilog"];

// Vrsta priloga u Instagram webhooku → naša vrsta. Slika ("image") nije ovde:
// slike se čuvaju posebno, kao obične adrese.
// Izvor: Meta, „Instagram messaging webhook“ (type: audio, file, image, share,
// story_mention, video, ig_reel, reel) i primeri (ig_post, post, media, ig_story).
const VRSTA_PO_TIPU: Record<string, VrstaPriloga> = {
  video: "video",
  audio: "audio",
  share: "objava",
  post: "objava",
  ig_post: "objava",
  media: "objava",
  reel: "reel",
  ig_reel: "reel",
  story_mention: "pominjanje",
  story: "prica",
  ig_story: "prica",
};

// Nepoznata vrsta sa adresom se ne baca: vlasnica dobija link „Prilog“.
export function vrstaPriloga(tip: string): VrstaPriloga {
  return VRSTA_PO_TIPU[tip.toLowerCase()] ?? "prilog";
}

const MAX_URL = 2000;
const MAX_NASLOV = 200;

export const jeHttps = (u: unknown): u is string => typeof u === "string" && /^https:\/\/\S+$/i.test(u) && u.length <= MAX_URL;

// Naslov (opis objave ili reela) je tuđ tekst: jedan red, bez uglastih zagrada
// (da ne liči na naše oznake), skraćen.
export function cistNaslov(v: unknown): string {
  if (typeof v !== "string") return "";
  const t = v.replace(/[\[\]]/g, " ").replace(/\s+/g, " ").trim();
  return t.length > MAX_NASLOV ? `${t.slice(0, MAX_NASLOV - 1).trimEnd()}…` : t;
}

export function napraviPrilog(vrsta: VrstaPriloga, url: unknown, naslov?: unknown): Prilog | null {
  if (!jeHttps(url)) return null;
  const n = cistNaslov(naslov);
  return n ? { vrsta, url, naslov: n } : { vrsta, url };
}

// ── Koja je objava ─────────────────────────────────────────────────
// Deljena objava (i reel) stiže kao adresa Metinog CDN-a sa parametrom
// `asset_id`: to je Instagram ID objave, isti za svakog kupca koji je podeli
// (potpis u adresi se menja, ID ne). Po njemu se objava vezuje za proizvod iz
// kataloga (`KatalogStavka.objave`), pa asistent zna šta je na njoj.

export const MAX_OBJAVA_PO_PROIZVODU = 30;
const ID_OBJAVE = /^\d{6,25}$/;

export const jeIdObjave = (v: unknown): v is string => typeof v === "string" && ID_OBJAVE.test(v);

export function idObjave(p: Pick<Prilog, "vrsta" | "url">): string | null {
  if (p.vrsta !== "objava" && p.vrsta !== "reel") return null;
  if (!dozvoljenaAdresaSlike(p.url)) return null;
  try {
    const id = new URL(p.url).searchParams.get("asset_id");
    return jeIdObjave(id) ? id : null;
  } catch {
    return null;
  }
}

// ID-jevi objava iz baze ili sa forme: samo brojevi, bez ponavljanja, ograničeno.
export function ocistiObjave(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    const id = typeof x === "number" && Number.isSafeInteger(x) ? String(x) : x;
    if (jeIdObjave(id) && !out.includes(id)) out.push(id);
    if (out.length >= MAX_OBJAVA_PO_PROIZVODU) break;
  }
  return out;
}

// ── Čuvanje ────────────────────────────────────────────────────────
// `poruke.prilozi` je JSON niz. Slika je običan tekst (adresa), kao i do sada;
// svaki drugi prilog je objekat { vrsta, url, naslov? }. Tako stare poruke
// ostaju ispravne, a šema baze se ne menja.

export function priloziZaUpis(slike: string[], drugi: Prilog[] = []): (string | Prilog)[] {
  return [...slike, ...drugi];
}

export function slikeIzZapisa(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : [];
}

export function drugiPriloziIzZapisa(v: unknown): Prilog[] {
  if (!Array.isArray(v)) return [];
  const prilozi: Prilog[] = [];
  for (const x of v) {
    if (!x || typeof x !== "object" || Array.isArray(x)) continue;
    const o = x as Record<string, unknown>;
    const vrsta = VRSTE_PRILOGA.includes(o.vrsta as VrstaPriloga) ? (o.vrsta as VrstaPriloga) : "prilog";
    const p = napraviPrilog(vrsta, o.url, o.naslov);
    if (p) prilozi.push(p);
  }
  return prilozi;
}

// ── Nazivi na ekranu ───────────────────────────────────────────────

export const NAZIV_PRILOGA: Record<VrstaPriloga, string> = {
  video: "Video",
  audio: "Glasovna poruka",
  objava: "Deljena objava",
  reel: "Reel",
  prica: "Odgovor na priču",
  pominjanje: "Pominjanje u priči",
  prilog: "Prilog",
};

const ZNAK_PRILOGA: Record<VrstaPriloga, string> = {
  video: "🎬",
  audio: "🎤",
  objava: "🖼️",
  reel: "🎞️",
  prica: "💬",
  pominjanje: "📣",
  prilog: "📎",
};

export const znakPriloga = (v: VrstaPriloga): string => ZNAK_PRILOGA[v];

// Kratak opis priloga za spisak razgovora, kad poruka nema teksta.
export function opisPriloga(brojSlika: number, drugi: Pick<Prilog, "vrsta">[]): string {
  const delovi: string[] = [];
  if (brojSlika === 1) delovi.push("📷 slika");
  else if (brojSlika > 1) delovi.push(`📷 ${brojSlika} ${brojSlika < 5 ? "slike" : "slika"}`);
  for (const p of drugi) {
    const d = `${ZNAK_PRILOGA[p.vrsta]} ${NAZIV_PRILOGA[p.vrsta].toLowerCase()}`;
    if (!delovi.includes(d)) delovi.push(d);
  }
  return delovi.join(", ");
}

// ── Šta model dobija ───────────────────────────────────────────────
// Sliku model vidi (kad je preuzimanje uspelo). Za sve ostalo, i za sliku
// koja nije mogla da se preuzme, dobija oznaku u uglastim zagradama.

export const OZNAKA_SLIKE = "[Kupac je poslao sliku]";
export const OZNAKA_NEOTVORIVOG = "[Kupac je poslao sadržaj koji asistent ne može da otvori]";

// Proizvod iz kataloga koji je na deljenoj objavi (`proizvodNaObjavi` u
// `objave-pravila.ts`): „oznaka“ = vlasnica je objavu vezala za proizvod,
// „opis“ = opis objave pominje naziv proizvoda.
export type ProizvodNaObjavi = { naziv: string; kategorija?: string; izvor: "oznaka" | "opis" };

function recenicaOProizvodu(pr: ProizvodNaObjavi | null | undefined): string {
  if (!pr) return "";
  const kat = pr.kategorija ? ` (${pr.kategorija})` : "";
  return pr.izvor === "oznaka"
    ? `; na ovoj objavi je proizvod iz kataloga „${pr.naziv}“${kat}, tako ju je označila vlasnica`
    : `; opis objave pominje proizvod iz kataloga „${pr.naziv}“${kat}`;
}

export function oznakaPriloga(p: Prilog, vidiSe = false, proizvod?: ProizvodNaObjavi | null): string {
  const naslov = p.naslov ? `, opis: „${p.naslov}“` : "";
  const slika = vidiSe ? " (slika je priložena)" : "";
  const sta = p.vrsta === "objava" || p.vrsta === "reel" ? recenicaOProizvodu(proizvod) : "";
  switch (p.vrsta) {
    case "video":
      return "[Kupac je poslao video koji ne možeš da pogledaš]";
    case "audio":
      return "[Kupac je poslao glasovnu poruku koju ne možeš da preslušaš]";
    case "objava":
      return `[Kupac je podelio objavu sa Instagrama${naslov}${sta}]${slika}`;
    case "reel":
      return `[Kupac je podelio reel sa Instagrama${naslov}${sta}; video ne možeš da pogledaš]`;
    case "prica":
      return `[Kupac odgovara na priču sa ovog profila]${slika}`;
    case "pominjanje":
      return `[Kupac je pomenuo ovaj profil u svojoj priči]${slika}`;
    default:
      return OZNAKA_NEOTVORIVOG;
  }
}

// ── Slike za model ─────────────────────────────────────────────────

export const MAX_SLIKA_ZA_MODEL = 4;
export const MAX_BAJTOVA_SLIKE = 3_500_000; // API prima do 5 MB po slici (base64 je za trećinu veći)

// Preuzima se samo sa Metinih adresa za fajlove. Adresa stiže iz potpisanog
// webhooka, ali server ipak ne sme da otvara proizvoljne adrese.
const DOMENI_SLIKA = ["fbsbx.com", "fbcdn.net", "cdninstagram.com"];

export function dozvoljenaAdresaSlike(adresa: string): boolean {
  if (!jeHttps(adresa)) return false;
  let u: URL;
  try {
    u = new URL(adresa);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
  const host = u.hostname.toLowerCase();
  return DOMENI_SLIKA.some((d) => host === d || host.endsWith(`.${d}`));
}

export type VrstaSlike = "image/jpeg" | "image/png" | "image/gif" | "image/webp";

// Preuzeta slika, spremna za model (base64). Ne čuva se nigde: živi samo dok traje jedan odgovor.
export type SlikaZaModel = { media_type: VrstaSlike; data: string };

// Vrsta slike po prvim bajtovima, ne po zaglavlju odgovora (kome se ne veruje).
export function vrstaSlike(b: Uint8Array): VrstaSlike | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return "image/gif";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

// Prilozi koji MOGU biti slika: deljena objava i priča (Instagram za njih šalje
// adresu sadržaja, koji je slika ili video). Video, glas i reel nisu.
export const mozeBitiSlika = (p: Pick<Prilog, "vrsta">): boolean => p.vrsta === "objava" || p.vrsta === "prica" || p.vrsta === "pominjanje";

type PorukaSaPrilozima = { smer: string; prilozi: string[]; drugi_prilozi?: Prilog[] };

// Adrese koje vredi preuzeti za model: iz kupčevih poruka, od najnovije unazad,
// najviše `max`, bez ponavljanja i samo sa dozvoljenih adresa.
export function adreseSlikaZaModel(poruke: PorukaSaPrilozima[], max = MAX_SLIKA_ZA_MODEL): string[] {
  const adrese: string[] = [];
  for (let i = poruke.length - 1; i >= 0 && adrese.length < max; i--) {
    const p = poruke[i];
    if (p.smer !== "kupac") continue;
    const kandidati = [...p.prilozi, ...(p.drugi_prilozi ?? []).filter(mozeBitiSlika).map((x) => x.url)];
    for (const u of kandidati) {
      if (adrese.length >= max) break;
      if (dozvoljenaAdresaSlike(u) && !adrese.includes(u)) adrese.push(u);
    }
  }
  return adrese;
}
