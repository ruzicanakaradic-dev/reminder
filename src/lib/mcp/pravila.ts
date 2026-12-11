// MCP server SAMO ZA ČITANJE (Claude kao konektor) — ČISTA pravila, bez baze i mreže.
//
// Šta je ovde:
//   • ko sme da pita (token iz zaglavlja, vremenski bezbedno poređenje),
//   • koje kolekcije i polja se uopšte vide (spisak dozvoljenih; tajne nikad),
//   • provera filtera, sortiranja i polja pre nego što odu u PocketBase,
//   • MCP protokol (JSON-RPC 2.0 preko „Streamable HTTP“, bez sesija i bez SSE):
//     initialize, ping, tools/list, tools/call.
// Pristup bazi dobija se spolja kao `IzvorPodataka` (src/lib/mcp/izvor.ts), pa se
// ceo protokol testira bez PocketBase-a (pravila.test.ts).
//
// NEMA upisa: nijedan alat ne pravi, ne menja i ne briše zapise.
import { istiTekst } from "@/lib/asistent/kanali/instagram-pravila";

// ── Pristup ────────────────────────────────────────────────────────

// Najkraći dozvoljen token. Kraći (ili nepodešen) = ruta je zatvorena.
export const MIN_DUZINA_TOKENA = 32;

// Token iz zahteva: `Authorization: Bearer <token>` ili `x-api-key: <token>`.
export function tokenIzZaglavlja(zaglavlja: { get(ime: string): string | null }): string | null {
  const auth = zaglavlja.get("authorization");
  if (auth && /^Bearer\s+/i.test(auth)) {
    const t = auth.replace(/^Bearer\s+/i, "").trim();
    if (t) return t;
  }
  const kljuc = zaglavlja.get("x-api-key")?.trim();
  return kljuc || null;
}

// true samo kad je tajna podešena (bar MIN_DUZINA_TOKENA znakova) i dati token je isti.
export function tokenVazi(dato: string | null | undefined, tajna: string | null | undefined): boolean {
  const t = tajna?.trim();
  if (!t || t.length < MIN_DUZINA_TOKENA) return false;
  return istiTekst(dato?.trim(), t);
}

// Čiji podaci se vide. Ili jedna korisnica (READONLY_MCP_USER_ID), ili sve
// (READONLY_MCP_SVE_KORISNICE=1). Bez ijednog od ta dva ruta je zatvorena.
export type Opseg = { vrsta: "korisnica"; userId: string } | { vrsta: "sve" };

export function opsegIzEnv(env: Record<string, string | undefined>): Opseg | null {
  const uid = env.READONLY_MCP_USER_ID?.trim();
  if (uid) return /^[A-Za-z0-9_]{1,50}$/.test(uid) ? { vrsta: "korisnica", userId: uid } : null;
  if (env.READONLY_MCP_SVE_KORISNICE?.trim() === "1") return { vrsta: "sve" };
  return null;
}

// ── Kolekcije i polja ──────────────────────────────────────────────

// Samo ove kolekcije se vide. NIKAD: `_superusers`, `ig_veze` (Instagram tokeni),
// `push_subscriptions` (ključevi uređaja), niti bilo koja nova kolekcija dok se ne doda ovde.
export const DOZVOLJENE_KOLEKCIJE = [
  "orders",
  "order_items",
  "customers",
  "app_settings",
  "asistent_podesavanja",
  "nacrti_porudzbina",
  "razgovori",
  "poruke",
  "users",
] as const;
export type Kolekcija = (typeof DOZVOLJENE_KOLEKCIJE)[number];

export function jeDozvoljenaKolekcija(k: unknown): k is Kolekcija {
  return typeof k === "string" && (DOZVOLJENE_KOLEKCIJE as readonly string[]).includes(k);
}

// Iz `users` (auth kolekcija) vidi se samo ovo — bez emaila, lozinke i tokena.
export const POLJA_KORISNICE = ["id", "ime_biznisa", "plan", "trial_do", "blokiran", "created", "updated"] as const;

// Polja koja se nikad ne vraćaju, ma u kojoj kolekciji bila (odbrana u dubinu).
const SKRIVENA_POLJA = new Set(["password", "passwordConfirm", "tokenKey", "email", "emailVisibility", "access_token", "p256dh", "auth", "endpoint", "expand"]);

// Polje kroz koje se zapis vezuje za korisnicu (za opseg jedne korisnice).
export function poljeVlasnice(k: Kolekcija): "id" | "user" {
  return k === "users" ? "id" : "user";
}

type Rec = Record<string, unknown>;

// Zapis spreman za odgovor: bez skrivenih polja; `users` samo dozvoljena polja.
export function ocistiZapis(k: Kolekcija, zapis: Rec): Rec {
  const izlaz: Rec = {};
  for (const [kljuc, vrednost] of Object.entries(zapis)) {
    if (SKRIVENA_POLJA.has(kljuc)) continue;
    if (k === "users" && !(POLJA_KORISNICE as readonly string[]).includes(kljuc)) continue;
    izlaz[kljuc] = vrednost;
  }
  return izlaz;
}

// Šema kolekcije za alat `spisak_kolekcija`: samo imena i tipovi polja (bez pravila pristupa).
export type PoljeSeme = { ime: string; tip: string };
export function ocistiSemu(k: Kolekcija, polja: { name?: unknown; type?: unknown; hidden?: unknown }[]): PoljeSeme[] {
  return polja
    .filter((p) => typeof p.name === "string" && p.hidden !== true && !SKRIVENA_POLJA.has(p.name))
    .filter((p) => k !== "users" || (POLJA_KORISNICE as readonly string[]).includes(p.name as string))
    .map((p) => ({ ime: p.name as string, tip: typeof p.type === "string" ? p.type : "?" }));
}

// ── Provera ulaza ──────────────────────────────────────────────────

export class GreskaUlaza extends Error {}

// Reči koje filter i sortiranje ne smeju da sadrže: tajna polja, druge kolekcije
// (`@collection`), podaci zahteva i nedozvoljene kolekcije preko povratnih veza (`_via_`).
const ZABRANJENE_RECI = /@collection|@request|password|tokenkey|access_token|p256dh|endpoint|_superusers|ig_veze|push_subscriptions|\bemail\b|\bauth\b/i;

export const MAX_DUZINA_FILTERA = 1000;

// Filter u PocketBase sintaksi (npr. `status = "primljena" && datum_isporuke >= "2026-12-01"`).
// Zagrade moraju biti uravnotežene VAN navodnika: filter se spaja sa opsegom kao
// `(user = "...") && (<filter>)`, pa ne sme da „izađe“ iz svoje zagrade.
export function proveriFilter(filter: unknown): string | null {
  if (filter === undefined || filter === null) return null;
  if (typeof filter !== "string") throw new GreskaUlaza("filter mora biti tekst");
  const f = filter.trim();
  if (!f) return null;
  if (f.length > MAX_DUZINA_FILTERA) throw new GreskaUlaza(`filter je duži od ${MAX_DUZINA_FILTERA} znakova`);
  if (ZABRANJENE_RECI.test(f)) throw new GreskaUlaza("filter sadrži nedozvoljeno polje ili kolekciju");
  let dubina = 0;
  let navodnik: string | null = null;
  for (let i = 0; i < f.length; i++) {
    const z = f[i];
    if (navodnik) {
      if (z === "\\") i++;
      else if (z === navodnik) navodnik = null;
      continue;
    }
    if (z === '"' || z === "'") navodnik = z;
    else if (z === "(") dubina++;
    else if (z === ")") {
      dubina--;
      if (dubina < 0) throw new GreskaUlaza("filter ima neuravnotežene zagrade");
    }
  }
  if (navodnik) throw new GreskaUlaza("filter ima nezatvoren navodnik");
  if (dubina !== 0) throw new GreskaUlaza("filter ima neuravnotežene zagrade");
  return f;
}

// Sortiranje: imena polja sa opcionim `-`/`+`, odvojena zarezom (npr. `-datum_isporuke,redni_broj`).
export function proveriSort(sort: unknown): string | null {
  if (sort === undefined || sort === null) return null;
  if (typeof sort !== "string") throw new GreskaUlaza("sort mora biti tekst");
  const s = sort.replace(/\s+/g, "");
  if (!s) return null;
  if (!/^[-+]?[A-Za-z0-9_.]+(,[-+]?[A-Za-z0-9_.]+)*$/.test(s) || s.length > 200) {
    throw new GreskaUlaza("sort: imena polja odvojena zarezom, sa - za opadajuće");
  }
  if (ZABRANJENE_RECI.test(s)) throw new GreskaUlaza("sort sadrži nedozvoljeno polje");
  return s;
}

// Lista polja za odgovor (PocketBase `fields`). Za `users` samo dozvoljena.
export function proveriPolja(k: Kolekcija, polja: unknown): string | null {
  if (polja === undefined || polja === null) return k === "users" ? POLJA_KORISNICE.join(",") : null;
  if (!Array.isArray(polja) || polja.some((p) => typeof p !== "string" || !/^[A-Za-z0-9_]{1,60}$/.test(p))) {
    throw new GreskaUlaza("polja: niz imena polja");
  }
  const lista = (polja as string[]).filter((p) => !SKRIVENA_POLJA.has(p));
  const dozvoljena = k === "users" ? lista.filter((p) => (POLJA_KORISNICE as readonly string[]).includes(p)) : lista;
  if (!dozvoljena.length) throw new GreskaUlaza("nijedno traženo polje nije dozvoljeno");
  return [...new Set(dozvoljena)].join(",");
}

export function proveriId(id: unknown): string {
  if (typeof id !== "string" || !/^[A-Za-z0-9_]{1,50}$/.test(id)) throw new GreskaUlaza("id: PocketBase id zapisa");
  return id;
}

export const PODRAZUMEVANO_PO_STRANI = 50;
export const MAX_PO_STRANI = 200;

export function proveriStranu(strana: unknown, poStrani: unknown): { strana: number; poStrani: number } {
  const s = strana === undefined || strana === null ? 1 : Number(strana);
  const p = poStrani === undefined || poStrani === null ? PODRAZUMEVANO_PO_STRANI : Number(poStrani);
  if (!Number.isInteger(s) || s < 1 || s > 100000) throw new GreskaUlaza("strana: ceo broj od 1");
  if (!Number.isInteger(p) || p < 1 || p > MAX_PO_STRANI) throw new GreskaUlaza(`po_strani: ceo broj od 1 do ${MAX_PO_STRANI}`);
  return { strana: s, poStrani: p };
}

// ── Izvor podataka (ubacuje se spolja) ─────────────────────────────

export type UpitListe = {
  kolekcija: Kolekcija;
  filter: string | null; // već provereno; opseg dodaje izvor
  sort: string | null;
  polja: string | null;
  strana: number;
  poStrani: number;
};
export type StranaZapisa = { strana: number; po_strani: number; ukupno: number; ukupno_strana: number; zapisi: Rec[] };

export interface IzvorPodataka {
  sema(): Promise<{ kolekcija: Kolekcija; polja: PoljeSeme[] }[]>;
  lista(upit: UpitListe): Promise<StranaZapisa>;
  // null = nema zapisa (ili nije u opsegu)
  zapis(kolekcija: Kolekcija, id: string, polja: string | null): Promise<Rec | null>;
}

// ── MCP alati ──────────────────────────────────────────────────────

const OPIS_KOLEKCIJA =
  "orders = porudžbine, order_items = stavke porudžbine, customers = kupci, app_settings = podešavanja (transport, brend), " +
  "asistent_podesavanja = AI asistent (katalog proizvoda, cene, pravila), nacrti_porudzbina = nacrti iz poruka, " +
  "razgovori i poruke = Instagram prepiska, users = nalozi poslastičarki (bez emaila).";

export const ALATI = [
  {
    name: "spisak_kolekcija",
    title: "Spisak kolekcija",
    description:
      "Lista kolekcija RDK baze (PocketBase) koje mogu da se čitaju, sa imenima i tipovima polja. Pozovi prvo, pre filtera. " +
      OPIS_KOLEKCIJA,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "lista_zapisa",
    title: "Lista zapisa",
    description:
      "Čita zapise iz jedne kolekcije, sa filterom, sortiranjem i stranicama. Samo čitanje. " +
      'Filter je PocketBase sintaksa, npr. status != "isporuceno" && datum_isporuke >= "2026-12-01" ' +
      "(datumi porudžbina su tekst YYYY-MM-DD; statusi: primljena, u_radu, zavrseno, isporuceno). " +
      "Za stavke jedne porudžbine: kolekcija order_items, filter order = \"<id porudžbine>\".",
    inputSchema: {
      type: "object",
      properties: {
        kolekcija: { type: "string", enum: [...DOZVOLJENE_KOLEKCIJE], description: OPIS_KOLEKCIJA },
        filter: { type: "string", description: "PocketBase filter (opciono)." },
        sort: { type: "string", description: "Npr. -datum_isporuke ili -created,redni_broj (opciono)." },
        polja: { type: "array", items: { type: "string" }, description: "Samo ova polja u odgovoru (opciono)." },
        strana: { type: "integer", minimum: 1, description: "Strana, od 1 (podrazumevano 1)." },
        po_strani: { type: "integer", minimum: 1, maximum: MAX_PO_STRANI, description: `Zapisa po strani (podrazumevano ${PODRAZUMEVANO_PO_STRANI}).` },
      },
      required: ["kolekcija"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "jedan_zapis",
    title: "Jedan zapis",
    description: "Čita jedan zapis po id-ju iz kolekcije. Samo čitanje.",
    inputSchema: {
      type: "object",
      properties: {
        kolekcija: { type: "string", enum: [...DOZVOLJENE_KOLEKCIJE] },
        id: { type: "string", description: "PocketBase id zapisa." },
        polja: { type: "array", items: { type: "string" }, description: "Samo ova polja (opciono)." },
      },
      required: ["kolekcija", "id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
] as const;

type RezultatAlata = { content: { type: "text"; text: string }[]; isError?: boolean };

function tekst(podaci: unknown): RezultatAlata {
  return { content: [{ type: "text", text: JSON.stringify(podaci, null, 2) }] };
}
function greskaAlata(poruka: string): RezultatAlata {
  return { content: [{ type: "text", text: poruka }], isError: true };
}

function kolekcijaIz(arg: unknown): Kolekcija {
  if (!jeDozvoljenaKolekcija(arg)) throw new GreskaUlaza(`kolekcija: jedna od ${DOZVOLJENE_KOLEKCIJE.join(", ")}`);
  return arg;
}

export async function pozoviAlat(ime: unknown, args: unknown, izvor: IzvorPodataka): Promise<RezultatAlata> {
  const a = (args && typeof args === "object" ? args : {}) as Rec;
  try {
    if (ime === "spisak_kolekcija") return tekst(await izvor.sema());
    if (ime === "lista_zapisa") {
      const kolekcija = kolekcijaIz(a.kolekcija);
      const { strana, poStrani } = proveriStranu(a.strana, a.po_strani);
      const rezultat = await izvor.lista({
        kolekcija,
        filter: proveriFilter(a.filter),
        sort: proveriSort(a.sort),
        polja: proveriPolja(kolekcija, a.polja),
        strana,
        poStrani,
      });
      return tekst({ ...rezultat, zapisi: rezultat.zapisi.map((z) => ocistiZapis(kolekcija, z)) });
    }
    if (ime === "jedan_zapis") {
      const kolekcija = kolekcijaIz(a.kolekcija);
      const zapis = await izvor.zapis(kolekcija, proveriId(a.id), proveriPolja(kolekcija, a.polja));
      if (!zapis) return greskaAlata("Zapis nije pronađen.");
      return tekst(ocistiZapis(kolekcija, zapis));
    }
    return greskaAlata(`Nepoznat alat: ${String(ime).slice(0, 60)}`);
  } catch (e) {
    if (e instanceof GreskaUlaza) return greskaAlata(`Neispravan unos: ${e.message}`);
    if (e instanceof GreskaIzvora) return greskaAlata(e.message);
    throw e;
  }
}

// Greška koju izvor sme da pokaže modelu (npr. PocketBase odbio filter) — bez tajni.
export class GreskaIzvora extends Error {}

// ── JSON-RPC / MCP protokol ────────────────────────────────────────

export const PODRZANE_VERZIJE = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;
export const SERVER_INFO = { name: "rdk-pocketbase-citanje", title: "RDK baza (samo čitanje)", version: "1.0.0" };

type JsonRpcId = string | number | null;
type Odgovor = { jsonrpc: "2.0"; id: JsonRpcId; result?: unknown; error?: { code: number; message: string } };

function greskaRpc(id: JsonRpcId, code: number, message: string): Odgovor {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

// Jedna JSON-RPC poruka → odgovor, ili null za obaveštenje (bez id-ja) i odgovore klijenta.
export async function obradiPoruku(poruka: unknown, izvor: IzvorPodataka): Promise<Odgovor | null> {
  if (!poruka || typeof poruka !== "object" || Array.isArray(poruka)) return greskaRpc(null, -32600, "Invalid Request");
  const p = poruka as Rec;
  const imaId = "id" in p && (typeof p.id === "string" || typeof p.id === "number");
  if (typeof p.method !== "string") {
    // odgovor klijenta na naš zahtev (ne šaljemo ih) — samo se primi
    return imaId || "result" in p || "error" in p ? null : greskaRpc(null, -32600, "Invalid Request");
  }
  if (!imaId) return null; // obaveštenje, npr. notifications/initialized
  const id = p.id as JsonRpcId;
  const params = (p.params && typeof p.params === "object" ? p.params : {}) as Rec;

  switch (p.method) {
    case "initialize": {
      const trazena = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const verzija = (PODRZANE_VERZIJE as readonly string[]).includes(trazena) ? trazena : PODRZANE_VERZIJE[1];
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: verzija,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions:
            "Baza aplikacije Ružini domaći kolači (RDK Reminder), SAMO ZA ČITANJE. Prvo spisak_kolekcija, pa lista_zapisa / jedan_zapis. " +
            "Podaci kupaca su lični: koristi ih samo za ono što korisnik traži.",
        },
      };
    }
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: ALATI } };
    case "tools/call": {
      try {
        return { jsonrpc: "2.0", id, result: await pozoviAlat(params.name, params.arguments, izvor) };
      } catch {
        // neočekivana greška (mreža, baza): bez detalja u odgovoru
        return { jsonrpc: "2.0", id, result: greskaAlata("Baza trenutno nije dostupna. Pokušaj ponovo.") };
      }
    }
    default:
      return greskaRpc(id, -32601, `Method not found: ${p.method.slice(0, 60)}`);
  }
}

// Telo POST zahteva (jedna poruka ili niz) → telo odgovora, ili null kad nema šta da se vrati (HTTP 202).
export async function obradiTelo(telo: unknown, izvor: IzvorPodataka): Promise<unknown | null> {
  if (Array.isArray(telo)) {
    if (!telo.length) return greskaRpc(null, -32600, "Invalid Request");
    const odgovori = (await Promise.all(telo.map((m) => obradiPoruku(m, izvor)))).filter((o): o is Odgovor => o !== null);
    return odgovori.length ? odgovori : null;
  }
  return obradiPoruku(telo, izvor);
}
