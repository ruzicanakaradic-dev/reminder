// ČISTA pravila: koji proizvod iz kataloga je na objavi koju je kupac podelio
// (docs/asistent-spec.md, dodatak „deljene objave“). Bez baze i bez mreže
// (`objave-pravila.test.ts`).
//
// 1. Oznaka vlasnice: ID objave stoji u `objave` jednog proizvoda iz kataloga
//    (vlasnica ga je vezala na ekranu razgovora). To je pouzdano.
// 2. Opis objave: ako opis pominje naziv TAČNO JEDNOG aktivnog proizvoda,
//    model to dobija kao nagoveštaj (kupcu i dalje potvrđuje jednom rečenicom).
// Inače ništa: model pita kupca, kao i pre.
import { idObjave, ocistiObjave, type ProizvodNaObjavi } from "@/lib/asistent/prilozi";
import type { KatalogStavka, Prilog } from "@/lib/asistent/tipovi";
import { bezKvacica, procitajKatalog } from "@/lib/asistent/validacija";

// Kraći naziv („Žito“) bi se u opisu našao slučajno.
const MIN_DUZINA_NAZIVA = 6;

// Ključ proizvoda u katalogu: isti naziv sme da postoji u dve kategorije.
export type KljucProizvoda = { kategorija: string; naziv: string };

const isti = (k: KatalogStavka, kljuc: KljucProizvoda) =>
  k.kategorija.toLowerCase() === kljuc.kategorija.trim().toLowerCase() && k.naziv.toLowerCase() === kljuc.naziv.trim().toLowerCase();

export function proizvodPoOznaci(katalog: KatalogStavka[], id: string): KatalogStavka | null {
  return katalog.find((k) => k.aktivan && (k.objave ?? []).includes(id)) ?? null;
}

function proizvodPoOpisu(katalog: KatalogStavka[], naslov: string | undefined): ProizvodNaObjavi | null {
  const opis = naslov ? ` ${bezKvacica(naslov)} ` : "";
  if (!opis.trim()) return null;
  const nadjeni = new Map<string, KatalogStavka[]>();
  for (const k of katalog) {
    if (!k.aktivan) continue;
    const n = bezKvacica(k.naziv);
    if (n.length < MIN_DUZINA_NAZIVA || !opis.includes(` ${n} `)) continue;
    nadjeni.set(n, [...(nadjeni.get(n) ?? []), k]);
  }
  if (nadjeni.size !== 1) return null; // nijedan ili više različitih: ne nagađa se
  const [stavke] = [...nadjeni.values()];
  // Isti naziv u dve kategorije („Pistać Malina“): kategoriju bira razgovor.
  return stavke.length === 1 ? { naziv: stavke[0].naziv, kategorija: stavke[0].kategorija, izvor: "opis" } : { naziv: stavke[0].naziv, izvor: "opis" };
}

export function proizvodNaObjavi(p: Prilog, katalog: KatalogStavka[]): ProizvodNaObjavi | null {
  if (p.vrsta !== "objava" && p.vrsta !== "reel") return null;
  const id = idObjave(p);
  const oznacen = id ? proizvodPoOznaci(katalog, id) : null;
  if (oznacen) return { naziv: oznacen.naziv, kategorija: oznacen.kategorija, izvor: "oznaka" };
  return proizvodPoOpisu(katalog, p.naslov);
}

// Vlasnica vezuje objavu za proizvod (ili je odvezuje, `proizvod = null`).
// Objava pripada najviše jednom proizvodu, pa se prvo skida sa svih. Radi nad
// redovima kataloga KAKO SU U BAZI: ostala polja i redovi se ne diraju (ni oni
// koje `procitajKatalog` preskače). Vraća nove redove ili tekst greške.
export function poveziObjavuUKatalogu(redovi: unknown, id: string, proizvod: KljucProizvoda | null): unknown[] | string {
  if (!ocistiObjave([id]).length) return "Objava nema ispravan ID.";
  if (!Array.isArray(redovi)) return "Katalog je prazan.";
  if (proizvod && !procitajKatalog(redovi).some((k) => k.aktivan && isti(k, proizvod))) {
    return "Tog proizvoda nema u katalogu (ili je sakriven).";
  }
  let vezano = false;
  return redovi.map((red) => {
    if (!red || typeof red !== "object" || Array.isArray(red)) return red;
    const r = red as Record<string, unknown>;
    const bez = ocistiObjave(r.objave).filter((x) => x !== id);
    const ovaj =
      !vezano && proizvod != null && r.aktivan !== false && typeof r.naziv === "string" && typeof r.kategorija === "string" &&
      isti({ naziv: r.naziv.trim(), kategorija: r.kategorija.trim() } as KatalogStavka, proizvod);
    if (ovaj) vezano = true;
    const nove = ovaj ? ocistiObjave([id, ...bez]) : bez;
    const { objave: _staro, ...ostalo } = r;
    void _staro;
    return nove.length ? { ...ostalo, objave: nove } : ostalo;
  });
}

// Čuvanje forme Podešavanja: veze objava se menjaju samo na ekranu razgovora,
// pa forma (koja je mogla biti otvorena ranije) ne sme da ih vrati na staro.
// Proizvod koji postoji u bazi zadržava veze iz baze; preimenovan ili nov
// zadržava ono što je forma donela. Jedna objava ostaje na jednom proizvodu.
export function zadrziVezeObjava(novi: KatalogStavka[], uBazi: KatalogStavka[]): KatalogStavka[] {
  const zauzete = new Set<string>();
  return novi.map((k) => {
    const stari = uBazi.find((s) => isti(s, k));
    const objave = (stari ? (stari.objave ?? []) : (k.objave ?? [])).filter((id) => !zauzete.has(id));
    objave.forEach((id) => zauzete.add(id));
    const { objave: _o, ...ostalo } = k;
    void _o;
    return objave.length ? { ...ostalo, objave } : ostalo;
  });
}

// Za ekran razgovora: aktivni proizvodi (za izbor), već vezane objave i
// predlozi iz opisa, samo za objave iz ovog razgovora. `null` = nema aktivnog
// proizvoda, pa izbor nema smisla.
export function objaveZaEkran(
  katalog: KatalogStavka[],
  prilozi: Prilog[]
): { proizvodi: KljucProizvoda[]; veze: Record<string, KljucProizvoda>; predlozi: Record<string, KljucProizvoda> } | null {
  const aktivni = katalog.filter((k) => k.aktivan);
  if (!aktivni.length) return null;
  const veze: Record<string, KljucProizvoda> = {};
  const predlozi: Record<string, KljucProizvoda> = {};
  for (const p of prilozi) {
    const id = idObjave(p);
    if (!id || veze[id] || predlozi[id]) continue;
    const oznacen = proizvodPoOznaci(katalog, id);
    if (oznacen) {
      veze[id] = { kategorija: oznacen.kategorija, naziv: oznacen.naziv };
      continue;
    }
    const izOpisa = proizvodPoOpisu(katalog, p.naslov);
    // predlog samo kad je kategorija jasna (inače bira vlasnica)
    if (izOpisa?.kategorija) predlozi[id] = { kategorija: izOpisa.kategorija, naziv: izOpisa.naziv };
  }
  return { proizvodi: aktivni.map((k) => ({ kategorija: k.kategorija, naziv: k.naziv })), veze, predlozi };
}
