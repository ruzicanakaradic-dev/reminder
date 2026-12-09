// ČISTA pravila Instagram kanala (docs/asistent-spec.md §5): potpis webhooka,
// čitanje webhook poruke, odluka o echo-u, prozor za slanje, OAuth `state`.
// Bez baze i bez mreže, pa je sve ovde pokriveno unit testovima
// (`instagram-pravila.test.ts`). Mrežni deo je u `instagram.ts`.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Prilog, Razgovor, RezimRazgovora, SmerPoruke } from "@/lib/asistent/tipovi";
import { jeHttps, napraviPrilog, OZNAKA_NEOTVORIVOG, vrstaPriloga } from "@/lib/asistent/prilozi";

// ── Potpis webhooka ────────────────────────────────────────────────
// Meta potpisuje SIROVO telo zahteva: zaglavlje X-Hub-Signature-256 je
// "sha256=" + HMAC-SHA256(telo, app secret), heksadecimalno.

export function potpisTela(sirovoTelo: string, tajna: string): string {
  return "sha256=" + createHmac("sha256", tajna).update(sirovoTelo, "utf8").digest("hex");
}

// Tačno ako potpis odgovara BAR jednoj od zadatih tajni. Poređenje je
// vremenski bezbedno. Bez tajne ili bez zaglavlja → netačno.
export function proveriPotpis(sirovoTelo: string, zaglavlje: string | null | undefined, tajne: (string | null | undefined)[]): boolean {
  if (typeof zaglavlje !== "string" || !/^sha256=[0-9a-f]{64}$/i.test(zaglavlje.trim())) return false;
  const dobijen = Buffer.from(zaglavlje.trim().toLowerCase(), "utf8");
  let ispravan = false;
  for (const tajna of tajne) {
    if (!tajna) continue;
    const ocekivan = Buffer.from(potpisTela(sirovoTelo, tajna), "utf8");
    // bez ranog izlaska: uvek se uporede sve tajne
    if (ocekivan.length === dobijen.length && timingSafeEqual(ocekivan, dobijen)) ispravan = true;
  }
  return ispravan;
}

// Vremenski bezbedno poređenje dva teksta (verify token, CRON_SECRET).
export function istiTekst(a: string | null | undefined, b: string | null | undefined): boolean {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const x = createHmac("sha256", "poredjenje").update(a, "utf8").digest();
  const y = createHmac("sha256", "poredjenje").update(b, "utf8").digest();
  return timingSafeEqual(x, y);
}

// ── Čitanje webhook poruke ─────────────────────────────────────────
// Oblik (Instagram API with Instagram Login, object = "instagram"):
//   { object, entry: [{ id: <IG nalog biznisa>, time, messaging: [{
//       sender: {id}, recipient: {id}, timestamp,
//       message: { mid, text?, attachments?: [{type, payload: {url, title?}}],
//                  reply_to?: { mid } | { story: {url, id} },
//                  is_echo?, is_deleted?, is_unsupported?, is_self?, referral? } }] }] }
// Vrste priloga (type): image, video, audio, file, share, ig_post, reel, ig_reel,
// story_mention…; nestajuća poruka stiže kao "ephemeral", bez adrese.
// "template" je kartica koju pravi SAM Instagram, ne kupac: npr. od broja telefona
// u poruci napravi karticu kontakta i pošalje je kao zaseban događaj, bez teksta i
// bez adrese (viđeno na produkciji 8. dec 2026; Metina dokumentacija to ne opisuje).
// Lajk na priču (srce) Metina dokumentacija ne opisuje, a na produkciji je stigao kao
// poruka i asistent je na njega odgovorio (9. dec 2026). Zato se reakcijom na priču
// smatra svaka poruka uz priču (reply_to.story) koja ne nosi ništa što je kupac
// napisao: vidi `jeReakcijaNaPricu`.
// Za poruku kupca: sender = kupac (IGSID), recipient = nalog biznisa.
// Za echo (poruka poslata SA naloga biznisa): sender = nalog biznisa, recipient = kupac.

export type WebhookDogadjaj = {
  // "reakcija" = lajk ili emodži na priču: ne upisuje se i na nju se ne odgovara
  vrsta: "poruka" | "echo" | "reakcija";
  igNalog: string; // entry.id — po njemu se nalazi korisnica (ig_veze)
  kupacId: string; // IGSID kupca
  mid: string;
  tekst: string;
  slike: string[]; // URL-ovi slika koje je kupac poslao
  prilozi: Prilog[]; // video, glas, deljena objava, reel, priča… (sa adresom)
  neotvorivo: boolean; // sadržaj bez adrese: nestajuća poruka, nepodržana vrsta
  vrstePriloga: string[]; // samo nazivi vrsta iz webhooka, za log (bez sadržaja)
  oglas: boolean; // prva poruka posle klika na oglas (referral sa source = ADS)
  vreme: number; // ms
};

const MAX_TEKST = 4000;
const MAX_SLIKA = 10;
const MAX_PRILOGA = 10;
const MAX_DOGADJAJA = 200;

const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const id = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, 100) : "");
// `mid` se NE SME skraćivati: Instagram mid ima ~170 znakova, a poruke istog
// razgovora dele prvih ~100 (razlikuju se tek na kraju). Skraćen mid je isti za
// ceo razgovor, pa `porukaPostoji` svaku sledeću poruku odbaci kao ponovljenu
// (greška sa produkcije, 8. dec 2026). Predugačak mid se odbacuje, ne seče.
const MAX_MID = 2000;
const idPoruke = (v: unknown): string => {
  const t = typeof v === "string" ? v.trim() : "";
  return t.length <= MAX_MID ? t : "";
};
// Kartica koju Instagram sam dodaje uz poruku (vidi opis oblika gore).
const VRSTA_KARTICE = "template";
// Naziv vrste priloga za log: samo mala slova i donja crta, da u log ne uđe ništa drugo.
const vrstaZaLog = (v: unknown): string => (typeof v === "string" && /^[a-z_]{1,30}$/i.test(v) ? v.toLowerCase() : "nepoznato");

// Samo emodžiji (i razmaci): brza reakcija na priču, bez ijedne reči. Preko
// `new RegExp`, jer TypeScript za cilj ES2017 ne prima \p{…} u regex literalu.
const SAMO_EMODZI = new RegExp("^[\\p{Extended_Pictographic}\\p{Emoji_Modifier}\\u{FE0F}\\u{200D}\\s]+$", "u");

// Reakcija na priču: poruka uz priču u kojoj kupac nije ništa napisao ni poslao.
// To je lajk (srce) ili brza reakcija emodžijem. Komentar ili pitanje uz priču
// („Koliko košta ova?“) ima reči, pa ostaje poruka na koju asistent odgovara.
export function jeReakcijaNaPricu(p: { uzPricu: boolean; tekst: string; slika: number; drugihPriloga: number }): boolean {
  if (!p.uzPricu || p.slika > 0 || p.drugihPriloga > 0) return false;
  return p.tekst === "" || SAMO_EMODZI.test(p.tekst);
}

// Vraća događaje koje asistent razume: poruke kupca, echo poruke i reakcije na
// priču (ove se dalje samo broje, vidi `primiDogadjaje`).
// Sve ostalo (pročitano, reakcije na poruke, obrisane poruke, postback…) se preskače.
// Nikad ne baca: neočekivan oblik → prazan spisak.
export function parsirajWebhook(telo: unknown): WebhookDogadjaj[] {
  const koren = obj(telo);
  if (!koren || koren.object !== "instagram" || !Array.isArray(koren.entry)) return [];
  const dogadjaji: WebhookDogadjaj[] = [];
  for (const e of koren.entry) {
    const entry = obj(e);
    const igNalog = id(entry?.id);
    if (!entry || !igNalog || !Array.isArray(entry.messaging)) continue;
    for (const m of entry.messaging) {
      if (dogadjaji.length >= MAX_DOGADJAJA) return dogadjaji;
      const stavka = obj(m);
      const poruka = obj(stavka?.message);
      if (!stavka || !poruka) continue;
      const mid = idPoruke(poruka.mid);
      const posiljalac = id(obj(stavka.sender)?.id);
      const primalac = id(obj(stavka.recipient)?.id);
      if (!mid || !posiljalac || !primalac) continue;
      if (poruka.is_deleted === true) continue;
      const echo = poruka.is_echo === true;
      // is_self = poruka naloga samom sebi (proba iz Meta panela); nije kupac
      if (!echo && (poruka.is_self === true || posiljalac === igNalog)) continue;
      const kupacId = echo ? primalac : posiljalac;
      if (!kupacId || kupacId === igNalog) continue;

      const slike: string[] = [];
      const prilozi: Prilog[] = [];
      const vrstePriloga: string[] = [];
      let neotvorivo = poruka.is_unsupported === true;
      if (neotvorivo) vrstePriloga.push("unsupported");
      for (const a of Array.isArray(poruka.attachments) ? poruka.attachments : []) {
        const prilog = obj(a);
        const payload = obj(prilog?.payload);
        const tip = vrstaZaLog(prilog?.type);
        if (vrstePriloga.length < MAX_PRILOGA * 2) vrstePriloga.push(tip);
        const url = payload?.url;
        if (!jeHttps(url)) {
          // Kartica bez adrese nije sadržaj kupca: da se računa kao „neotvoriv
          // sadržaj“, asistent bi predao razgovor baš kad kupac pošalje telefon.
          if (tip !== VRSTA_KARTICE) neotvorivo = true; // npr. nestajuća slika ("ephemeral") ili vrsta bez adrese
        } else if (tip === "image") {
          if (slike.length < MAX_SLIKA && !slike.includes(url)) slike.push(url);
        } else {
          const p = napraviPrilog(vrstaPriloga(tip), url, payload?.title);
          if (p && prilozi.length < MAX_PRILOGA) prilozi.push(p);
        }
      }
      // Odgovor na priču sa profila: priča stiže uz poruku, ne kao prilog.
      const story = obj(obj(poruka.reply_to)?.story);
      const drugihPriloga = prilozi.length;
      const prica = napraviPrilog("prica", story?.url);
      if (prica && prilozi.length < MAX_PRILOGA) prilozi.push(prica);
      if (story) vrstePriloga.push("reply_to_story");
      const tekst = typeof poruka.text === "string" ? poruka.text.trim().slice(0, MAX_TEKST) : "";
      const reakcija = jeReakcijaNaPricu({ uzPricu: story != null, tekst, slika: slike.length, drugihPriloga });
      if (!reakcija && !tekst && slike.length === 0 && prilozi.length === 0 && !neotvorivo) continue;
      const referral = obj(poruka.referral);
      const vreme = typeof stavka.timestamp === "number" && stavka.timestamp > 0 ? stavka.timestamp : Date.now();
      dogadjaji.push({
        vrsta: reakcija ? "reakcija" : echo ? "echo" : "poruka",
        igNalog,
        kupacId,
        mid,
        tekst,
        slike,
        prilozi,
        neotvorivo,
        vrstePriloga,
        oglas: !echo && String(referral?.source ?? "").toUpperCase() === "ADS",
        vreme,
      });
    }
  }
  return dogadjaji;
}

// Oznaka za sadržaj koji nema adresu (nestajuća poruka, nepodržana vrsta): njega
// ne mogu da otvore ni asistent ni vlasnica u aplikaciji, samo u Instagramu.
export const OZNAKA_DRUGOG_PRILOGA = OZNAKA_NEOTVORIVOG;

// Tekst kupčeve poruke kakav se upisuje u prepisku. Prilozi sa adresom se čuvaju
// posebno (`poruke.prilozi`), pa u tekst ulazi samo oznaka za ono što adrese nema.
export function tekstPorukeKupca(d: Pick<WebhookDogadjaj, "tekst" | "neotvorivo">): string {
  if (!d.neotvorivo) return d.tekst;
  return d.tekst ? `${d.tekst}\n${OZNAKA_DRUGOG_PRILOGA}` : OZNAKA_DRUGOG_PRILOGA;
}

// Tekst poruke koju je vlasnica poslala ručno iz Instagrama (echo). Njeni
// prilozi sa adresom se čuvaju kao i kupčevi; oznaka ide samo kad nema ničeg drugog.
export function tekstRucnePoruke(d: Pick<WebhookDogadjaj, "tekst" | "slike" | "prilozi">): string {
  if (d.tekst) return d.tekst;
  return d.slike.length > 0 || d.prilozi.length > 0 ? "" : "[prilog koji se ovde ne može prikazati]";
}

// Red za log kad poruka nosi priloge: samo vrste, nikad sadržaj ni adrese.
// Red za log o preskočenoj reakciji na priču: oblik događaja, bez sadržaja. Iz njega
// se vidi kako Instagram stvarno šalje lajk (dokumentacija to ne kaže).
export function logReakcije(d: Pick<WebhookDogadjaj, "tekst" | "neotvorivo" | "vrstePriloga">): string {
  const oblik = [d.tekst ? "emodži" : "bez teksta", ...(d.neotvorivo ? ["nepodržan sadržaj"] : [])];
  return `reakcija na priču, bez odgovora (${oblik.join(", ")}; ${d.vrstePriloga.join(", ") || "bez priloga"})`;
}

export function logPriloga(d: Pick<WebhookDogadjaj, "vrstePriloga">): string | null {
  return d.vrstePriloga.length ? `prilozi: ${d.vrstePriloga.join(", ")}` : null;
}

// ── Echo: naša poruka ili je vlasnica pisala ručno? ─────────────────
// Echo stiže za SVAKU poruku poslatu sa naloga biznisa — i za one koje je
// poslala aplikacija. Naše poruke prepoznajemo po `mid`-u iz Send API odgovora.
// Echo ume da stigne pre nego što je `mid` upisan u bazu (i duga poruka se
// šalje u delovima), pa se poredi i tekst sa onim što je aplikacija upravo poslala.

export const ECHO_PROZOR_TEKSTA_MS = 3 * 60_000;

export type NedavnaPoruka = { smer: SmerPoruke; tekst: string; mid: string | null; vreme: number };

const sabij = (t: string) => t.replace(/\s+/g, " ").trim();

export function jeNasEcho(echo: { mid: string; tekst: string; vreme: number }, nedavne: NedavnaPoruka[]): boolean {
  const tekst = sabij(echo.tekst);
  for (const p of nedavne) {
    if (p.smer !== "bot" && p.smer !== "ruzica") continue;
    if (p.mid && p.mid === echo.mid) return true;
    if (!tekst || Math.abs(echo.vreme - p.vreme) > ECHO_PROZOR_TEKSTA_MS) continue;
    const nase = sabij(p.tekst);
    // ceo tekst, ili jedan od delova duge poruke (delovi su dugi, pa slučajno poklapanje nije realno)
    if (nase === tekst || (tekst.length >= 40 && nase.includes(tekst))) return true;
  }
  return false;
}

// Kraj današnjeg dana u Beogradu (23:59:59) kao trenutak.
export function krajDanaBeograd(sada: Date = new Date()): Date {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Belgrade",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const d: Record<string, number> = {};
  for (const deo of f.formatToParts(sada)) if (deo.type !== "literal") d[deo.type] = Number(deo.value);
  const sat = d.hour === 24 ? 0 : d.hour;
  const proteklo = sat * 3600 + d.minute * 60 + d.second; // sekundi od ponoći, po beogradskom satu
  return new Date(Math.floor(sada.getTime() / 1000) * 1000 + (86_399 - proteklo) * 1000);
}

// Vlasnica je kupcu pisala ručno (iz Instagrama ili iz aplikacije): asistent
// ćuti. Rok je kraj dana, ali ga sledeća poruka kupca skraćuje na
// CEKANJE_VLASNICE_MS (vidi `rokPoslePorukeKupca`); svaka nova ručna poruka ga
// vraća na kraj dana. Razgovor koji je već trajno preuzet ili pauziran se ne dira.
export function rezimPosleRucnePoruke(
  r: Pick<Razgovor, "rezim" | "rezim_do">,
  sada: Date = new Date()
): { rezim: RezimRazgovora; rezim_do: string } | null {
  if (r.rezim === "pauza") return null;
  if (r.rezim === "ruzica" && !r.rezim_do) return null;
  return { rezim: "ruzica", rezim_do: krajDanaBeograd(sada).toISOString() };
}

// ── Čekanje na vlasnicu posle poruke kupca ─────────────────────────
// Razgovor koji vlasnica vodi privremeno (posle ručne poruke): kad kupac ponovo
// napiše, ona ima CEKANJE_VLASNICE_MS da odgovori. Ako ne odgovori, razgovor se
// vraća asistentu i on odgovara na ono što je kupac pitao.

export const CEKANJE_VLASNICE_MS = 10 * 60_000;

// Datum iz baze ("2026-12-09 18:24:00.000Z") ili ISO → milisekunde; NaN ako nije datum.
export const trenutakRoka = (v: string): number => Date.parse(v.replace(" ", "T"));

// Novi `rezim_do` posle poruke kupca, ili null kad se ne menja: razgovor nije
// privremeno preuzet, rok je već prošao (asistent odgovara odmah), ili odbrojavanje
// već teče od ranije poruke (rok se ne produžava svakom novom porukom kupca).
export function rokPoslePorukeKupca(r: Pick<Razgovor, "rezim" | "rezim_do">, sada: Date = new Date()): string | null {
  if (r.rezim !== "ruzica" || !r.rezim_do) return null;
  const postojeci = trenutakRoka(r.rezim_do);
  const rok = sada.getTime() + CEKANJE_VLASNICE_MS;
  if (!Number.isFinite(postojeci) || postojeci <= rok) return null;
  return new Date(rok).toISOString();
}

// Da li razgovor i dalje čeka na ISTI rok (vlasnica nije odgovorila, nije ga
// preuzela trajno ni vratila asistentu). Svaka od tih radnji menja `rezim_do`.
export function cekaNaRok(r: Pick<Razgovor, "rezim" | "rezim_do"> | null, rok: string): boolean {
  if (!r || r.rezim !== "ruzica" || !r.rezim_do) return false;
  const a = trenutakRoka(r.rezim_do);
  return Number.isFinite(a) && a === trenutakRoka(rok);
}

// Tajmer za nastavak je lanac kratkih poziva (`/api/asistent/nastavak`): jedan
// poziv ne sme da traje 10 minuta, pa svaki sačeka najviše KORAK_NASTAVKA_MS i
// pozove sledeći. Ovde se odlučuje šta jedan poziv radi.
export const KORAK_NASTAVKA_MS = 45_000;
export const MAX_KORAKA_NASTAVKA = 30; // 30 × 45 s je dvostruko više od roka: lanac ne može da traje beskonačno

export type PlanNastavka = { radnja: "odustani" } | { radnja: "cekaj"; ms: number } | { radnja: "obradi" };

export function planNastavka(u: { razgovor: Pick<Razgovor, "rezim" | "rezim_do"> | null; rok: string; korak: number; sada?: Date }): PlanNastavka {
  const rok = trenutakRoka(u.rok);
  const preostalo = rok - (u.sada ?? new Date()).getTime();
  if (!Number.isFinite(rok) || preostalo > 2 * CEKANJE_VLASNICE_MS) return { radnja: "odustani" };
  if (!Number.isInteger(u.korak) || u.korak < 0 || u.korak > MAX_KORAKA_NASTAVKA) return { radnja: "odustani" };
  if (!cekaNaRok(u.razgovor, u.rok)) return { radnja: "odustani" };
  return preostalo > 0 ? { radnja: "cekaj", ms: Math.min(preostalo, KORAK_NASTAVKA_MS) } : { radnja: "obradi" };
}

// U koliko sati asistent nastavlja razgovor (po beogradskom vremenu), ili null
// kad odbrojavanje ne teče: rok „kraj dana“ znači samo da kupac još nije pisao.
export function vremeNastavka(rezim_do: string | null | undefined): string | null {
  if (!rezim_do) return null;
  const t = trenutakRoka(rezim_do);
  if (!Number.isFinite(t)) return null;
  const sat = new Intl.DateTimeFormat("sr-Latn-RS", { timeZone: "Europe/Belgrade", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date(t));
  const [h, m, s] = sat.split(":");
  if (h === "23" && m === "59" && s === "59") return null;
  return `${h}:${m}`;
}

// ── Prozor za slanje ───────────────────────────────────────────────
// Kupcu smemo da pišemo 24 h od NJEGOVE poslednje poruke.

export const PROZOR_MS = 24 * 3600_000;

export function prozorDo(poslednjaKupac: Date | number): string {
  return new Date(new Date(poslednjaKupac).getTime() + PROZOR_MS).toISOString();
}

export function prozorOtvoren(prozor_do: string | null | undefined, sada: Date = new Date()): boolean {
  if (!prozor_do) return false;
  const t = Date.parse(prozor_do.replace(" ", "T"));
  return Number.isFinite(t) && t > sada.getTime();
}

// ── Dužina poruke ──────────────────────────────────────────────────
// Send API prima tekst do 1000 BAJTOVA (UTF-8), ne znakova: ćirilica, kvačice
// i emoji zauzimaju više. Duža poruka se deli na delove, po mogućstvu na
// granici pasusa, rečenice ili reči.

export const MAX_BAJTOVA_PORUKE = 1000;
const bajtova = (t: string) => Buffer.byteLength(t, "utf8");

export function podeliPoruku(tekst: string, max: number = MAX_BAJTOVA_PORUKE): string[] {
  const delovi: string[] = [];
  let ostatak = tekst.trim();
  while (ostatak && bajtova(ostatak) > max) {
    // najduži početak koji staje (po znakovima, ne po bajtovima — ne seče se emoji)
    const znakovi = Array.from(ostatak);
    let duzina = 0;
    let zauzeto = 0;
    while (duzina < znakovi.length && zauzeto + bajtova(znakovi[duzina]) <= max) zauzeto += bajtova(znakovi[duzina++]);
    if (duzina === 0) break; // max manji od jednog znaka: nema smisla deliti
    const komad = znakovi.slice(0, duzina).join("");
    let rez = Math.max(komad.lastIndexOf("\n\n"), komad.lastIndexOf("\n"));
    if (rez < komad.length * 0.4) rez = Math.max(komad.lastIndexOf(". "), komad.lastIndexOf("? "), komad.lastIndexOf("! ")) + 1;
    if (rez < komad.length * 0.4) rez = komad.lastIndexOf(" ");
    if (rez < komad.length * 0.4) rez = komad.length;
    delovi.push(komad.slice(0, rez).trim());
    ostatak = ostatak.slice(rez).trim();
  }
  if (ostatak) delovi.push(ostatak);
  return delovi.filter(Boolean);
}

// ── OAuth `state` ──────────────────────────────────────────────────
// state = <nonce>.<HMAC(nonce + korisnica)>. Nonce je i u httpOnly kolačiću
// pregledača koji je pokrenuo povezivanje, pa callback prolazi samo ako ga je
// pokrenula ISTA prijavljena korisnica iz ISTOG pregledača (zaštita od CSRF-a:
// napadač ne može da joj podmetne svoj Instagram nalog).

const NONCE = /^[A-Za-z0-9_-]{20,100}$/;

function potpisStatea(nonce: string, userId: string, tajna: string): string {
  return createHmac("sha256", tajna).update(`ig-oauth|${nonce}|${userId}`, "utf8").digest("base64url");
}

export function napraviState(nonce: string, userId: string, tajna: string): string {
  if (!NONCE.test(nonce) || !userId || !tajna) throw new Error("state: nedostaje nonce, korisnica ili tajna");
  return `${nonce}.${potpisStatea(nonce, userId, tajna)}`;
}

export function proveriState(
  state: string | null | undefined,
  u: { nonceIzKolacica: string | null | undefined; userId: string; tajna: string }
): boolean {
  if (typeof state !== "string" || !u.nonceIzKolacica || !u.userId || !u.tajna) return false;
  const tacka = state.indexOf(".");
  if (tacka < 1) return false;
  const nonce = state.slice(0, tacka);
  if (!NONCE.test(nonce) || !istiTekst(nonce, u.nonceIzKolacica)) return false;
  return istiTekst(state.slice(tacka + 1), potpisStatea(nonce, u.userId, u.tajna));
}

// ── Odgovori Instagram API-ja ──────────────────────────────────────

// Razmena koda vraća { data: [{ access_token, user_id, permissions }] }
// (stariji oblik je bio bez omotača `data`); podržana su oba.
export function tokenIzOdgovora(odgovor: unknown): { token: string; dozvole: string[] } | null {
  const koren = obj(odgovor);
  const prvi = Array.isArray(koren?.data) ? obj(koren.data[0]) : null;
  const izvor = prvi ?? koren;
  const token = typeof izvor?.access_token === "string" ? izvor.access_token : "";
  if (!token) return null;
  const d = izvor?.permissions;
  const dozvole = (Array.isArray(d) ? d.map(String) : typeof d === "string" ? d.split(",") : []).map((x) => x.trim()).filter(Boolean);
  return { token, dozvole };
}

export const DOZVOLA_PORUKE = "instagram_business_manage_messages";

// Polja za `subscribed_apps`, redom kojim se probaju. Instagram odbija ceo
// zahtev (kod 100) ako ijedno polje ne postoji za tu aplikaciju, a
// `message_echoes` ne nudi svaka (potvrđeno na produkciji 8. dec 2026: panel
// ga nema, zahtev pada). Zato drugi pokušaj ide samo sa `messages` — bez njega
// nema nikakvog prijema. Echo tada stiže (ako stiže) pod `messages` sa is_echo.
export const WEBHOOK_POLJA_REDOM: readonly string[] = ["messages,message_echoes", "messages"];
export const KOD_NEISPRAVAN_PARAMETAR = 100;

// Kratak opis greške za log. Dugi nizovi bez razmaka (sve što liči na token,
// kod ili potpis) se izbacuju, pa poruka API-ja može u log bez straha.
export function opisZaLog(delovi: unknown[], max = 200): string {
  return delovi
    .filter((d): d is string => typeof d === "string" && d.trim() !== "")
    .map((d) => d.replace(/[A-Za-z0-9_\-|.%=]{24,}/g, "[…]").replace(/\s+/g, " ").trim())
    .join(" — ")
    .slice(0, max);
}

// Zašto je Instagram odbio slanje, po kodu i podkodu greške. Izvor: Metina tabela
// kodova za poruke (developers.facebook.com/docs/messenger-platform/error-codes,
// pročitano 8. dec 2026). Kod 200 bez poznatog podkoda je „Permission Error“:
// aplikacija ne sme da piše tom kupcu (najčešće kupac nema ulogu u Meta
// aplikaciji, a aplikacija još nema odobren pristup za sve kupce).
export type VrstaOdbijanja = "token" | "prozor" | "bez_dozvole" | "nedostupan" | "pristup_iskljucen" | "ostalo";

export function vrstaOdbijanja(kod: number | null, podkod: number | null): VrstaOdbijanja {
  if (kod === 190) return "token";
  if (kod === 10 && (podkod === 2534022 || podkod === 2018278 || podkod === 2018065)) return "prozor";
  if ((kod === 200 && podkod === 1545041) || (kod === 10 && podkod === 2018108) || kod === 551) return "nedostupan";
  if (kod === 200 && podkod === 2534041) return "pristup_iskljucen";
  if (kod === 200) return "bez_dozvole";
  return "ostalo";
}

// Rečenica za vlasnicu (beleška u razgovoru, obaveštenje, greška na ekranu).
export const OPIS_ODBIJANJA: Record<Exclude<VrstaOdbijanja, "ostalo">, string> = {
  token: "Instagram je odbio pristup: nalog treba ponovo povezati",
  prozor: "prošlo je više od 24 h od poslednje poruke kupca",
  bez_dozvole: "Instagram nije dozvolio slanje ovom kupcu",
  nedostupan: "kupac trenutno ne može da prima poruke",
  pristup_iskljucen: "na Instagram nalogu je isključen pristup porukama za aplikaciju",
};

// Kada ističe dugotrajni token (odgovor nosi `expires_in` u sekundama; ~60 dana).
export function istekTokena(expiresIn: unknown, sada: Date = new Date()): string {
  const s = typeof expiresIn === "number" && expiresIn > 0 ? expiresIn : 60 * 86_400;
  return new Date(sada.getTime() + s * 1000).toISOString();
}
