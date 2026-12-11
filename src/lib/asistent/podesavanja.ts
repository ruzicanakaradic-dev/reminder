import "server-only";
import { ClientResponseError } from "pocketbase";
import { KorisnickaGreska } from "@/lib/greske";
import { pbUser } from "@/lib/pb/server";
import {
  DEFAULT_ASISTENT_PODESAVANJA,
  type AsistentPodesavanja,
  type SirovUnosPodesavanja,
} from "@/lib/asistent/tipovi";
import { ocistiPodesavanja, podesavanjaIzZapisa, procitajKatalog } from "@/lib/asistent/validacija";
import { poveziObjavuUKatalogu, zadrziVezeObjava, type KljucProizvoda } from "@/lib/asistent/objave-pravila";

// Podešavanja asistenta PRIJAVLJENE korisnice (ekran /asistent).
// Upiti idu sa njenim tokenom (pbUser), pa izolaciju garantuju PocketBase
// pravila — kao i ostatak data sloja. Za pozadinski rad (webhook, cron) postoji
// zaseban put preko superusera: src/lib/asistent/db.ts.

const KOLEKCIJA = "asistent_podesavanja";

type Rec = Record<string, unknown> & { id: string };

export type UcitanaPodesavanja = {
  podesavanja: AsistentPodesavanja;
  postoji: boolean; // korisnica ima svoj red (inače su ovo podrazumevane vrednosti)
  semaSpremna: boolean; // false = kolekcija još nije uvezena u PocketBase
};

// Kolekcija ne postoji (šema nije uvezena) → PocketBase vraća 404.
function nemaKolekcije(e: unknown): boolean {
  return e instanceof ClientResponseError && e.status === 404;
}

export async function ucitajAsistentPodesavanja(): Promise<UcitanaPodesavanja> {
  const { pb } = await pbUser();
  try {
    const res = await pb.collection(KOLEKCIJA).getList(1, 1);
    const r = res.items[0] as Rec | undefined;
    if (!r) return { podesavanja: { ...DEFAULT_ASISTENT_PODESAVANJA }, postoji: false, semaSpremna: true };
    return { podesavanja: podesavanjaIzZapisa(r), postoji: true, semaSpremna: true };
  } catch (e) {
    if (nemaKolekcije(e)) {
      return { podesavanja: { ...DEFAULT_ASISTENT_PODESAVANJA }, postoji: false, semaSpremna: false };
    }
    throw e;
  }
}

// Da li ova korisnica ima podešen asistent (svoj red). Ulaz u /asistent se
// prikazuje samo tada, pa ostale korisnice ne vide funkciju koja im još ne radi.
// Bilo kakva greška (nema šeme, nema veze) → false: ulaz se jednostavno ne prikaže.
export async function imaAsistenta(): Promise<boolean> {
  try {
    const { pb } = await pbUser();
    const res = await pb.collection(KOLEKCIJA).getList(1, 1, { fields: "id", skipTotal: true });
    return res.items.length > 0;
  } catch (e) {
    // redirect() iz pbUser baca interni Next signal — propusti ga.
    if (e && typeof e === "object" && "digest" in e) throw e;
    return false;
  }
}

// Čuva unos sa ekrana Podešavanja. Brojač troška (potroseno_*) se odavde nikad
// ne šalje — PocketBase pravila bi takav zahtev i odbila.
export async function sacuvajAsistentPodesavanja(
  unos: SirovUnosPodesavanja
): Promise<AsistentPodesavanja> {
  const { pb } = await pbUser();
  const cisto = ocistiPodesavanja(unos);
  const res = await pb.collection(KOLEKCIJA).getList(1, 1, { fields: "id", skipTotal: true });
  const postojeci = res.items[0] as Rec | undefined;
  // Red pravi samo server (seed / superuser): to je ujedno dozvola da asistent
  // za ovu korisnicu troši model. Bez reda nema šta da se sačuva.
  if (!postojeci) throw new KorisnickaGreska("Asistent još nije omogućen za ovaj nalog.");
  // Veze objava sa proizvodima menja samo ekran razgovora (`poveziObjavu`).
  const uBazi = (await pb.collection(KOLEKCIJA).getOne(postojeci.id, { fields: "katalog" })) as Record<string, unknown>;
  cisto.katalog = zadrziVezeObjava(cisto.katalog, procitajKatalog(uBazi.katalog));
  const sacuvan = (await pb.collection(KOLEKCIJA).update(postojeci.id, cisto)) as Rec;
  // Polje koje baza još nema PocketBase tiho preskoči: bez ove provere bi ekran
  // rekao „Sačuvano“, a određeni dani dostave bi nestali.
  if (cisto.termini_isporuke.length > 0 && sacuvan.termini_isporuke === undefined) {
    throw new KorisnickaGreska("Određeni dani dostave još ne mogu da se sačuvaju: baza nema to polje. Ostalo je sačuvano; javi administratoru da uveze šemu.");
  }
  return podesavanjaIzZapisa(sacuvan);
}

// Vlasnica na ekranu razgovora kaže koji proizvod je na deljenoj objavi
// (`proizvod = null` skida vezu). Upisuje se samo `katalog`, sa njenim tokenom;
// od sledeće poruke asistent tu objavu prepoznaje sam.
export async function poveziObjavu(objavaId: string, proizvod: KljucProizvoda | null): Promise<KljucProizvoda | null> {
  const { pb } = await pbUser();
  const res = await pb.collection(KOLEKCIJA).getList(1, 1, { fields: "id,katalog", skipTotal: true });
  const red = res.items[0] as Rec | undefined;
  if (!red) throw new KorisnickaGreska("Asistent još nije omogućen za ovaj nalog.");
  const katalog = poveziObjavuUKatalogu(red.katalog, objavaId, proizvod);
  if (typeof katalog === "string") throw new KorisnickaGreska(katalog);
  await pb.collection(KOLEKCIJA).update(red.id, { katalog });
  return proizvod ? { kategorija: proizvod.kategorija.trim(), naziv: proizvod.naziv.trim() } : null;
}
