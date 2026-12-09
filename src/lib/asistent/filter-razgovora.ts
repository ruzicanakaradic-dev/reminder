// ČISTA pravila filtera po datumu u tabu „Razgovori“ (bez baze i bez mreže):
// čitanje parametara iz adrese, granice dana i tekstovi za ekran.
//
// Filtrira se po danu kad je kupac POSLEDNJI put pisao (`razgovori.poslednja_kupac`).
// Dani su beogradski: „danas“ traje od ponoći do ponoći u Beogradu, a u bazi je
// vreme u UTC, pa se granice ovde prevode u UTC tekst kakav PocketBase poredi.
import { datumZaKupca, dodajDane, jeDatum } from "@/lib/asistent/validacija";

export const PERIODI = ["danas", "juce", "7dana"] as const;
export type Period = (typeof PERIODI)[number];

export const NAZIV_PERIODA: Record<Period, string> = { danas: "Danas", juce: "Juče", "7dana": "7 dana" };

export type FilterRazgovora = {
  period: Period | null; // brzi izbor; null uz `od`/`do` = ručno izabrani datumi
  od: string | null; // prvi dan (uključen), YYYY-MM-DD po Beogradu
  do: string | null; // poslednji dan (uključen)
};

export const BEZ_FILTERA: FilterRazgovora = { period: null, od: null, do: null };

export function filterAktivan(f: FilterRazgovora): boolean {
  return f.od != null || f.do != null;
}

type Upit = Record<string, string | string[] | undefined>;

const jedan = (v: string | string[] | undefined): string => (typeof v === "string" ? v.trim() : "");

// Parametri iz adrese → filter. Brzi izbor (`period`) se računa od današnjeg dana,
// pa sačuvana adresa „danas“ i sutra znači sutrašnji dan. Bez njega važe `od` i `do`
// (može i samo jedan); neispravan datum se zanemaruje, a obrnut opseg se okreće.
export function procitajFilter(upit: Upit, danas: string): FilterRazgovora {
  const period = PERIODI.find((p) => p === jedan(upit.period)) ?? null;
  if (period === "danas") return { period, od: danas, do: danas };
  if (period === "juce") return { period, od: dodajDane(danas, -1), do: dodajDane(danas, -1) };
  if (period === "7dana") return { period, od: dodajDane(danas, -6), do: danas };
  const od = jeDatum(jedan(upit.od)) ? jedan(upit.od) : null;
  const d = jeDatum(jedan(upit.do)) ? jedan(upit.do) : null;
  if (od && d && od > d) return { period: null, od: d, do: od };
  return { period: null, od, do: d };
}

// Filter nazad u parametre adrese ("" = bez filtera). Brzi izbor ostaje reč, ne datum.
export function upitFiltera(f: FilterRazgovora): string {
  const q = new URLSearchParams();
  if (f.period) q.set("period", f.period);
  else {
    if (f.od) q.set("od", f.od);
    if (f.do) q.set("do", f.do);
  }
  return q.toString();
}

// Adresa taba „Razgovori“ sa filterom.
export function adresaRazgovora(f: FilterRazgovora = BEZ_FILTERA): string {
  const q = upitFiltera(f);
  return `/asistent?tab=razgovori${q ? `&${q}` : ""}`;
}

// Adresa prepiske: nosi filter, da dugme „Razgovori“ vrati na isti izbor.
export function adresaPrepiske(id: string, f: FilterRazgovora = BEZ_FILTERA): string {
  const q = upitFiltera(f);
  return `/asistent/razgovor/${id}${q ? `?${q}` : ""}`;
}

// ── Granice dana ───────────────────────────────────────────────────

const DATUM = /^(\d{4})-(\d{2})-(\d{2})$/;

// Koliko je beogradski sat ispred UTC-a u datom trenutku (ms): zimi 1 h, leti 2 h.
function pomakBeograd(t: number): number {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Belgrade",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const d: Record<string, number> = {};
  for (const deo of f.formatToParts(new Date(t))) if (deo.type !== "literal") d[deo.type] = Number(deo.value);
  return Date.UTC(d.year, d.month - 1, d.day, d.hour, d.minute, d.second) - Math.floor(t / 1000) * 1000;
}

// Ponoć kojom dan počinje u Beogradu, kao trenutak. Neispravan datum → Invalid Date.
export function pocetakDanaBeograd(datum: string): Date {
  const m = DATUM.exec(datum);
  if (!m || !jeDatum(datum)) return new Date(NaN);
  const ponocUtc = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  // Pomak se čita dva puta: prvi put u UTC ponoć, drugi put u nađenom trenutku
  // (razlikuju se samo oko pomeranja sata).
  const prvi = ponocUtc - pomakBeograd(ponocUtc);
  return new Date(ponocUtc - pomakBeograd(prvi));
}

const pbTekst = (d: Date): string => d.toISOString().replace("T", " ");

// Granice za upit: `poslednja_kupac >= od` i `poslednja_kupac < pre` (UTC tekst kao
// u PocketBase-u). `pre` je ponoć POSLE poslednjeg dana, pa je taj dan ceo uključen.
export function graniceFiltera(f: FilterRazgovora): { od: string | null; pre: string | null } {
  return {
    od: f.od && jeDatum(f.od) ? pbTekst(pocetakDanaBeograd(f.od)) : null,
    pre: f.do && jeDatum(f.do) ? pbTekst(pocetakDanaBeograd(dodajDane(f.do, 1))) : null,
  };
}

// ── Tekstovi za ekran ──────────────────────────────────────────────

// Nastavak rečenice „kupac je pisao …“: „danas“, „u poslednjih 7 dana“, „9.12.2026.“.
export function opisFiltera(f: FilterRazgovora): string {
  if (f.period === "danas") return "danas";
  if (f.period === "juce") return "juče";
  if (f.period === "7dana") return "u poslednjih 7 dana";
  if (f.od && f.do) return f.od === f.do ? datumZaKupca(f.od) : `od ${datumZaKupca(f.od)} do ${datumZaKupca(f.do)}`;
  if (f.od) return `od ${datumZaKupca(f.od)}`;
  if (f.do) return `do ${datumZaKupca(f.do)}`;
  return "";
}

// Ručno izabrani datumi na dugmetu: „1.12.2026. – 9.12.2026.“; "" kad nisu izabrani.
export function oznakaOpsega(f: FilterRazgovora): string {
  if (f.period || !filterAktivan(f)) return "";
  if (f.od && f.do) return f.od === f.do ? datumZaKupca(f.od) : `${datumZaKupca(f.od)} – ${datumZaKupca(f.do)}`;
  return opisFiltera(f);
}

// „1 razgovor“, „3 razgovora“, „21 razgovor“.
export function brojRazgovora(n: number): string {
  return `${n} ${n % 10 === 1 && n % 100 !== 11 ? "razgovor" : "razgovora"}`;
}

// Prazno stanje: „Nijedan kupac nije pisao danas.“ (datum već nosi tačku na kraju).
export function recenicaBezRazgovora(f: FilterRazgovora): string {
  const opis = opisFiltera(f);
  return `Nijedan kupac nije pisao ${opis}${opis.endsWith(".") ? "" : "."}`;
}
