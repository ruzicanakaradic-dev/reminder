import "server-only";
import { KorisnickaGreska } from "@/lib/greske";
import type { IgVezaStatus, Razgovor } from "@/lib/asistent/tipovi";
import {
  igVezaStatus,
  izmeniIgVezu,
  obrisiIgVezu,
  sacuvajIgVezu,
  vezaKorisnice,
  type IgVeza,
} from "@/lib/asistent/db";
import {
  DOZVOLA_PORUKE,
  istekTokena,
  KOD_NEISPRAVAN_PARAMETAR,
  OPIS_ODBIJANJA,
  opisZaLog,
  podeliPoruku,
  prozorOtvoren,
  tokenIzOdgovora,
  vrstaOdbijanja,
  WEBHOOK_POLJA_REDOM,
} from "@/lib/asistent/kanali/instagram-pravila";
import { stanjeTokena } from "@/lib/asistent/odrzavanje-pravila";

// Instagram kanal — mrežni deo (docs/asistent-spec.md §5).
// „Instagram API with Instagram Login“: host graph.instagram.com, dozvole
// instagram_business_basic + instagram_business_manage_messages. Obrazac
// povezivanja je isti kao u Studiju (connect → callback → dugotrajni token →
// obnova pre isteka), ali je kod ovde svoj.
//
// PRAVILA OVOG FAJLA:
//  • access token nikad ne ide u browser, u odgovor rute ni u log (zato se
//    u grešci ispisuje samo kod i tip greške, nikad URL ni telo zahteva);
//  • `userId` uvek dolazi iz pouzdanog izvora (pbUserVerified, ig_veze, cron).
//
// Provereno u zvaničnoj dokumentaciji 8. dec 2026 (developers.facebook.com,
// Instagram Platform): adrese, parametri i oblik odgovora ispod. Ono što
// dokumentacija NE potvrđuje označeno je sa „PROVERITI NA STVARNOM WEBHOOKU“.

const VERZIJA = "v27.0"; // verzija iz primera u dokumentaciji (8. dec 2026)
const GRAPH = `https://graph.instagram.com/${VERZIJA}`;
const GRAPH_BEZ_VERZIJE = "https://graph.instagram.com"; // access_token i refresh_access_token su dokumentovani bez verzije
const AUTHORIZE_URL = "https://www.instagram.com/oauth/authorize";
const TOKEN_URL = "https://api.instagram.com/oauth/access_token";
export const IG_DOZVOLE = "instagram_business_basic,instagram_business_manage_messages";
// Polja webhooka na koja se nalog pretplaćuje: WEBHOOK_POLJA_REDOM (instagram-pravila.ts).
// PROVERITI NA STVARNOM WEBHOOKU: da li echo stiže pod `messages` sa is_echo = true
// kad `message_echoes` nije dostupan (kod čita oba isto).
const ROK_ZAHTEVA_MS = 10_000;

export const PUTANJA_CALLBACK = "/api/asistent/instagram/callback";
export const PUTANJA_WEBHOOK = "/api/asistent/instagram/webhook";
// httpOnly kolačić sa nonce-om OAuth `state` parametra (važi samo za callback putanju)
export const STATE_KOLACIC = "rdk_ig_state";

// ── Podešenost (samo imena env promenljivih; vrednosti se nikad ne ispisuju) ──

const env = (ime: string) => process.env[ime]?.trim() || "";

export function igAppId(): string {
  return env("META_IG_APP_ID");
}

// Tajna Instagram aplikacije: razmena koda, potpis `state` parametra, potpis webhooka.
export function igAppSecret(): string {
  return env("META_IG_APP_SECRET");
}

// Tajne kojima se proverava potpis webhooka. PROVERITI NA STVARNOM WEBHOOKU:
// dokumentacija kaže „App Secret“ i ne precizira da li Instagram Login potpisuje
// tajnom Instagram aplikacije ili tajnom Meta aplikacije. Zato se, ako je
// podešen i opcioni META_APP_SECRET, prihvata potpis bilo kojom od te dve.
export function tajnePotpisa(): string[] {
  return [igAppSecret(), env("META_APP_SECRET")].filter(Boolean);
}

export function verifyToken(): string {
  return env("META_WEBHOOK_VERIFY_TOKEN");
}

// Javna adresa aplikacije (redirect URI i webhook URL), bez kose crte na kraju.
export function javniUrl(): string {
  const url = env("ASISTENT_PUBLIC_URL").replace(/\/+$/, "");
  return /^https:\/\/[^/\s]+$/i.test(url) || /^http:\/\/localhost(:\d+)?$/i.test(url) ? url : "";
}

export function redirectUri(): string {
  return `${javniUrl()}${PUTANJA_CALLBACK}`;
}

// Da li server ima sve za povezivanje naloga i slanje poruka.
export function igPodesen(): boolean {
  return Boolean(igAppId() && igAppSecret() && javniUrl());
}

// ── Pozivi API-ja ──────────────────────────────────────────────────

// Greška Instagram API-ja bez osetljivih podataka: samo kod i kratak opis.
export class IgGreska extends Error {
  kod: number | null;
  podkod: number | null;
  opis: string; // vrsta i poruka API-ja, bez osetljivih nizova
  constructor(sta: string, kod: number | null, opis: string, podkod: number | null = null) {
    super(`${sta}${kod != null ? ` (kod ${kod}${podkod != null ? `/${podkod}` : ""})` : ""}${opis ? `: ${opis}` : ""}`);
    this.name = "IgGreska";
    this.kod = kod;
    this.podkod = podkod;
    this.opis = opis;
  }
}

async function procitaj(sta: string, zahtev: Promise<Response>): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await zahtev;
  } catch {
    // poruka mrežne greške može da sadrži URL (a GET adrese nose token) — ne prosleđuje se
    throw new IgGreska(sta, null, "Instagram nije dostupan");
  }
  const telo = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !telo) {
    const g = (telo?.error && typeof telo.error === "object" ? telo.error : telo) as Record<string, unknown> | null;
    const kod = typeof g?.code === "number" ? g.code : res.status;
    // Podkod razdvaja uzroke istog koda (200 = nema dozvole, kupac nedostupan, isključen pristup…).
    const podkod = typeof g?.error_subcode === "number" ? g.error_subcode : null;
    // vrsta + poruka API-ja (bez dugih nizova): sama vrsta („IGApiException“) ne kaže šta ne valja
    throw new IgGreska(sta, kod, opisZaLog([g?.type ?? g?.error_type, g?.message ?? g?.error_message, g?.error_user_msg]), podkod);
  }
  return telo;
}

const rok = () => AbortSignal.timeout(ROK_ZAHTEVA_MS);

function getGraph(sta: string, putanja: string, parametri: Record<string, string>, bezVerzije = false): Promise<Record<string, unknown>> {
  const url = `${bezVerzije ? GRAPH_BEZ_VERZIJE : GRAPH}/${putanja}?${new URLSearchParams(parametri).toString()}`;
  return procitaj(sta, fetch(url, { signal: rok(), cache: "no-store" }));
}

// ── OAuth ──────────────────────────────────────────────────────────

export function authorizeUrl(state: string): string {
  const p = new URLSearchParams({
    client_id: igAppId(),
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: IG_DOZVOLE,
    state,
  });
  return `${AUTHORIZE_URL}?${p.toString()}`;
}

// Kod sa callback-a → kratkotrajni token (važi 1 h).
async function razmeniKod(code: string): Promise<{ token: string; dozvole: string[] }> {
  const telo = await procitaj(
    "Razmena koda nije uspela",
    fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: igAppId(),
        client_secret: igAppSecret(),
        grant_type: "authorization_code",
        redirect_uri: redirectUri(),
        code,
      }),
      signal: rok(),
      cache: "no-store",
    })
  );
  const t = tokenIzOdgovora(telo);
  if (!t) throw new IgGreska("Razmena koda nije uspela", null, "Instagram nije vratio token");
  return t;
}

// Kratkotrajni → dugotrajni token (~60 dana).
async function dugotrajniToken(kratak: string): Promise<{ token: string; istice: string }> {
  const telo = await getGraph(
    "Dugotrajni token nije dobijen",
    "access_token",
    { grant_type: "ig_exchange_token", client_secret: igAppSecret(), access_token: kratak },
    true
  );
  if (typeof telo.access_token !== "string" || !telo.access_token) throw new IgGreska("Dugotrajni token nije dobijen", null, "prazan odgovor");
  return { token: telo.access_token, istice: istekTokena(telo.expires_in) };
}

// Produžava dugotrajni token. Uslovi (dokumentacija): token je star bar 24 h i nije istekao.
export async function obnoviToken(token: string): Promise<{ token: string; istice: string }> {
  const telo = await getGraph("Obnova tokena nije uspela", "refresh_access_token", { grant_type: "ig_refresh_token", access_token: token }, true);
  if (typeof telo.access_token !== "string" || !telo.access_token) throw new IgGreska("Obnova tokena nije uspela", null, "prazan odgovor");
  return { token: telo.access_token, istice: istekTokena(telo.expires_in) };
}

// Nalog kome token pripada. `user_id` je ID profesionalnog naloga — isti onaj
// koji stiže kao entry.id u webhooku (po njemu se nalazi korisnica). Polje `id`
// je drugi, „app-scoped“ ID i NE koristi se za webhook.
async function mojNalog(token: string): Promise<{ igUserId: string; username: string }> {
  const telo = await getGraph("Čitanje Instagram naloga nije uspelo", "me", { fields: "user_id,username", access_token: token });
  const prvi = Array.isArray(telo.data) && telo.data[0] && typeof telo.data[0] === "object" ? (telo.data[0] as Record<string, unknown>) : telo;
  const igUserId = typeof prvi.user_id === "string" || typeof prvi.user_id === "number" ? String(prvi.user_id) : "";
  if (!igUserId) throw new IgGreska("Čitanje Instagram naloga nije uspelo", null, "nema user_id");
  return { igUserId, username: typeof prvi.username === "string" ? prvi.username : "" };
}

// Uključuje slanje webhook događaja za ovaj nalog (polja moraju biti izabrana i u Meta panelu).
async function pretplatiWebhook(igUserId: string, token: string): Promise<boolean> {
  for (const [i, polja] of WEBHOOK_POLJA_REDOM.entries()) {
    try {
      const telo = await procitaj(
        "Pretplata na webhook nije uspela",
        fetch(`${GRAPH}/${encodeURIComponent(igUserId)}/subscribed_apps?${new URLSearchParams({ subscribed_fields: polja }).toString()}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          signal: rok(),
          cache: "no-store",
        })
      );
      if (telo.success !== true) return false;
      if (i > 0) console.warn(`[asistent/instagram] pretplata na webhook radi samo sa poljima: ${polja}`);
      return true;
    } catch (e) {
      console.error(`[asistent/instagram] ${e instanceof IgGreska ? e.message : "pretplata na webhook nije uspela"} (polja: ${polja})`);
      // samo „neispravan parametar“ znači da vredi probati sa manje polja
      const imaJos = i < WEBHOOK_POLJA_REDOM.length - 1;
      if (!(e instanceof IgGreska && e.kod === KOD_NEISPRAVAN_PARAMETAR && imaJos)) return false;
    }
  }
  return false;
}

// Ime i korisničko ime kupca (User Profile API). Radi tek pošto je kupac
// pisao nalogu; greška nije bitna — razgovor radi i bez imena.
export async function profilKupca(veza: Pick<IgVeza, "token">, igsid: string): Promise<{ ime: string | null; username: string | null }> {
  try {
    const telo = await getGraph("Profil kupca nije pročitan", encodeURIComponent(igsid), { fields: "name,username", access_token: veza.token });
    const tekst = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null);
    return { ime: tekst(telo.name), username: tekst(telo.username) };
  } catch {
    return { ime: null, username: null };
  }
}

// ── Povezivanje naloga ─────────────────────────────────────────────

// Callback posle odobrenja na Instagramu: kod → dugotrajni token → ig_veze.
// `userId` mora biti iz pbUserVerified(). Vraća korisničko ime naloga.
export async function poveziNalog(userId: string, code: string): Promise<{ username: string; webhook: boolean }> {
  if (!igPodesen()) throw new KorisnickaGreska("Server još nije podešen za Instagram.");
  const kratak = await razmeniKod(code);
  if (kratak.dozvole.length > 0 && !kratak.dozvole.includes(DOZVOLA_PORUKE)) {
    throw new KorisnickaGreska("Instagram nije dao dozvolu za poruke. Pokušaj ponovo i ostavi uključene sve tražene dozvole.");
  }
  const dug = await dugotrajniToken(kratak.token);
  const nalog = await mojNalog(dug.token);
  const webhook = await pretplatiWebhook(nalog.igUserId, dug.token);
  await sacuvajIgVezu(userId, {
    ig_user_id: nalog.igUserId,
    ig_username: nalog.username,
    access_token: dug.token,
    token_istice: dug.istice,
    webhook_aktivan: webhook,
  });
  return { username: nalog.username, webhook };
}

// Prekid veze: red se briše, pa webhook za taj nalog više ne nalazi korisnicu
// i asistent ne prima ni ne šalje ništa. Odjava pretplate kod Mete se pokušava,
// ali nije uslov (PROVERITI: DELETE subscribed_apps nije u dokumentaciji koju smo čitali).
export async function prekiniVezu(userId: string): Promise<void> {
  const veza = await vezaKorisnice(userId);
  if (veza?.token && veza.ig_user_id) {
    await fetch(`${GRAPH}/${encodeURIComponent(veza.ig_user_id)}/subscribed_apps`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${veza.token}` },
      signal: rok(),
      cache: "no-store",
    }).catch(() => null);
  }
  await obrisiIgVezu(userId);
}

export type IgStanje = IgVezaStatus & { podesen: boolean; istekao: boolean };

// Ono što ekran sme da vidi o vezi (nikad token).
export async function igStanje(userId: string): Promise<IgStanje> {
  const veza = await igVezaStatus(userId);
  return { ...veza, podesen: igPodesen(), istekao: veza.povezan && stanjeTokena(veza.token_istice) === "istekao" };
}

// ── Slanje ─────────────────────────────────────────────────────────

// "odbijeno" = Instagram ne dozvoljava slanje baš ovom kupcu (nema dozvole,
// kupac ne prima poruke): ponovni pokušaj ne pomaže, odgovara se iz Instagrama.
export type RazlogNeslanja = "nema_veze" | "prozor" | "odbijeno" | "greska";

export type IshodSlanja = { poslato: true; mid: string } | { poslato: false; razlog: RazlogNeslanja; opis: string };

async function posaljiDeo(veza: IgVeza, igsid: string, tekst: string): Promise<string> {
  const telo = await procitaj(
    "Slanje poruke nije uspelo",
    fetch(`${GRAPH}/${encodeURIComponent(veza.ig_user_id)}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${veza.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ recipient: { id: igsid }, message: { text: tekst } }),
      signal: rok(),
      cache: "no-store",
    })
  );
  return typeof telo.message_id === "string" ? telo.message_id : "";
}

// Šalje tekst kupcu u Instagram DM. Ne baca: vraća zašto nije poslato.
//  • van prozora od 24 h se NE šalje ništa (pravilo Mete);
//  • poruka duža od 1000 bajtova ide u više delova; vraća se `mid` prvog dela
//    (echo ostalih delova se prepoznaje po tekstu, vidi jeNasEcho).
export async function posaljiKupcu(
  userId: string,
  razgovor: Pick<Razgovor, "kanal" | "spoljni_id" | "prozor_do">,
  tekst: string,
  poznataVeza?: IgVeza | null
): Promise<IshodSlanja> {
  if (razgovor.kanal !== "instagram") return { poslato: false, razlog: "greska", opis: "razgovor nije sa Instagrama" };
  if (!prozorOtvoren(razgovor.prozor_do)) {
    return { poslato: false, razlog: "prozor", opis: "prošlo je više od 24 h od poslednje poruke kupca" };
  }
  const delovi = podeliPoruku(tekst);
  if (delovi.length === 0) return { poslato: false, razlog: "greska", opis: "poruka je prazna" };
  let veza: IgVeza | null;
  try {
    veza = poznataVeza ?? (await vezaKorisnice(userId));
  } catch {
    return { poslato: false, razlog: "greska", opis: "veza sa Instagramom nije pročitana" };
  }
  if (!veza || veza.userId !== userId || !veza.token || !veza.ig_user_id) {
    return { poslato: false, razlog: "nema_veze", opis: "Instagram nalog nije povezan" };
  }
  let prviMid = "";
  for (const [i, deo] of delovi.entries()) {
    try {
      const mid = await posaljiDeo(veza, razgovor.spoljni_id, deo);
      if (i === 0) prviMid = mid;
    } catch (e) {
      const opis = e instanceof IgGreska ? e.message : "slanje nije uspelo";
      console.error(`[asistent/instagram] ${opis}`);
      // prvi deo nije otišao → ništa nije poslato; kasniji deo → kupac ima početak poruke
      if (i > 0) break;
      if (!(e instanceof IgGreska)) return { poslato: false, razlog: "greska", opis };
      const vrsta = vrstaOdbijanja(e.kod, e.podkod);
      if (vrsta === "ostalo") return { poslato: false, razlog: "greska", opis };
      if (vrsta === "token" || vrsta === "pristup_iskljucen") return { poslato: false, razlog: "nema_veze", opis: OPIS_ODBIJANJA[vrsta] };
      if (vrsta === "prozor") return { poslato: false, razlog: "prozor", opis: OPIS_ODBIJANJA.prozor };
      // Uz rečenicu ide i ono što je Instagram javio (kod i poruka), da se uzrok vidi i bez loga.
      const tehnicki = `kod ${e.kod}${e.podkod != null ? `/${e.podkod}` : ""}${e.opis ? `: ${e.opis}` : ""}`;
      return { poslato: false, razlog: "odbijeno", opis: `${OPIS_ODBIJANJA[vrsta]} (${tehnicki})` };
    }
  }
  return { poslato: true, mid: prviMid };
}

// ── Obnova tokena (cron) ───────────────────────────────────────────

// Obnavlja token korisnice i upisuje novi rok. Baca IgGreska ako ne uspe.
export async function obnoviTokenKorisnice(userId: string, veza: IgVeza): Promise<string> {
  const novi = await obnoviToken(veza.token);
  await izmeniIgVezu(userId, { access_token: novi.token, token_istice: novi.istice });
  return novi.istice;
}
