"use server";

import { revalidatePath } from "next/cache";
import { imaAsistenta, sacuvajAsistentPodesavanja } from "@/lib/asistent/podesavanja";
import type { AsistentPodesavanja, SirovUnosPodesavanja } from "@/lib/asistent/tipovi";
import { razumljivaPoruka, type Rezultat } from "@/lib/greske";

// Čuva podešavanja asistenta prijavljene korisnice. Vraća Rezultat umesto
// bacanja greške (u produkciji Next.js sakriva poruku bačene greške); puna
// greška ide u serverski log.
export async function sacuvajAsistentPodesavanjaAction(
  unos: SirovUnosPodesavanja
): Promise<Rezultat<AsistentPodesavanja>> {
  try {
    const data = await sacuvajAsistentPodesavanja(unos);
    revalidatePath("/asistent");
    return { ok: true, data };
  } catch (e) {
    // redirect() (istekla prijava) baca interni Next signal — propusti ga.
    if (e && typeof e === "object" && "digest" in e) throw e;
    console.error("[sacuvajAsistentPodesavanja]", e);
    return { ok: false, greska: razumljivaPoruka(e) };
  }
}

// Da li da se korisnici prikaže ulaz u /asistent (ima svoj red podešavanja).
export async function asistentDostupanAction(): Promise<boolean> {
  return imaAsistenta();
}
