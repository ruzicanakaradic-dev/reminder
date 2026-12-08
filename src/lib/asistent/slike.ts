import "server-only";
import { dozvoljenaAdresaSlike, MAX_BAJTOVA_SLIKE, vrstaSlike, type SlikaZaModel } from "@/lib/asistent/prilozi";

// Preuzimanje slika koje je kupac poslao, da bi ih model video
// (docs/asistent-spec.md, dodatak „prilozi“). Slika se NE čuva: preuzme se,
// pošalje modelu uz taj jedan odgovor i zaboravi.
//
// Bezbednost: preuzima se samo sa Metinih adresa za fajlove (i svako
// preusmerenje se proverava), sa rokom i ograničenom veličinom, a vrsta slike
// se čita iz samih bajtova. Ništa odavde ne baca: slika koja ne može da se
// preuzme jednostavno ne stiže do modela (on tada dobija oznaku umesto slike).

const ROK_MS = 5000;
const MAX_PREUSMERENJA = 3;
const MAX_UKUPNO_BAJTOVA = 8_000_000;

// Isključivanje bez nove verzije: ASISTENT_SLIKE=0 → model ne dobija slike (samo oznake).
export function slikeZaModelUkljucene(): boolean {
  const v = process.env.ASISTENT_SLIKE?.trim().toLowerCase();
  return !(v === "0" || v === "ne" || v === "off" || v === "false");
}

async function procitaj(telo: ReadableStream<Uint8Array>, max: number): Promise<Uint8Array | null> {
  const citac = telo.getReader();
  const delovi: Uint8Array[] = [];
  let ukupno = 0;
  for (;;) {
    const { done, value } = await citac.read();
    if (done) break;
    ukupno += value.byteLength;
    if (ukupno > max) {
      await citac.cancel().catch(() => undefined);
      return null;
    }
    delovi.push(value);
  }
  const sve = new Uint8Array(ukupno);
  let pomak = 0;
  for (const d of delovi) {
    sve.set(d, pomak);
    pomak += d.byteLength;
  }
  return sve;
}

async function preuzmi(adresa: string, signal: AbortSignal): Promise<Uint8Array | null> {
  let url = adresa;
  for (let skok = 0; skok <= MAX_PREUSMERENJA; skok++) {
    if (!dozvoljenaAdresaSlike(url)) return null;
    const res = await fetch(url, { redirect: "manual", signal, cache: "no-store", headers: { Accept: "image/*" } });
    if (res.status >= 300 && res.status < 400) {
      const dalje = res.headers.get("location");
      await res.body?.cancel().catch(() => undefined);
      if (!dalje) return null;
      url = new URL(dalje, url).toString();
      continue;
    }
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }
    const duzina = Number(res.headers.get("content-length"));
    if (Number.isFinite(duzina) && duzina > MAX_BAJTOVA_SLIKE) {
      await res.body.cancel().catch(() => undefined);
      return null;
    }
    return procitaj(res.body, MAX_BAJTOVA_SLIKE);
  }
  return null;
}

// Adrese → preuzete slike (po adresi). Redosled adresa je prioritet: kad se
// pređe ukupna veličina, kasnije slike ispadaju.
export async function preuzmiSlikeZaModel(adrese: string[]): Promise<Map<string, SlikaZaModel>> {
  const slike = new Map<string, SlikaZaModel>();
  if (!adrese.length || !slikeZaModelUkljucene()) return slike;
  const signal = AbortSignal.timeout(ROK_MS);
  const preuzete = await Promise.all(adrese.map((a) => preuzmi(a, signal).catch(() => null)));
  let ukupno = 0;
  adrese.forEach((adresa, i) => {
    const bajtovi = preuzete[i];
    const vrsta = bajtovi ? vrstaSlike(bajtovi) : null;
    if (!bajtovi || !vrsta || ukupno + bajtovi.byteLength > MAX_UKUPNO_BAJTOVA) return;
    ukupno += bajtovi.byteLength;
    slike.set(adresa, { media_type: vrsta, data: Buffer.from(bajtovi).toString("base64") });
  });
  // Bez adresa i bez sadržaja: samo koliko je slika stiglo do modela.
  console.info(`[asistent] slike za model: ${slike.size} od ${adrese.length}`);
  return slike;
}
