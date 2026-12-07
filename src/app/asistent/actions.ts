"use server";

import { revalidatePath } from "next/cache";
import { imaAsistenta, sacuvajAsistentPodesavanja } from "@/lib/asistent/podesavanja";
import {
  odbijNacrt,
  postaviRezimRazgovora,
  potvrdiNacrt,
  stanjeAsistenta,
  type IshodOdbijanja,
  type IshodPotvrde,
  type StanjeAsistenta,
} from "@/lib/asistent/nacrti";
import type { AsistentPodesavanja, RezimRazgovora, SirovUnosPodesavanja } from "@/lib/asistent/tipovi";
import { razumljivaPoruka, type Rezultat } from "@/lib/greske";
import { orderInputIzForme } from "@/lib/porudzbina-forma";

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

// ── Nacrti porudžbina (F3) ─────────────────────────────────────────
// Akcije vraćaju Rezultat (poruka greške stiže do ekrana); pristup proverava
// data sloj: nacrt se čita i menja sa tokenom prijavljene korisnice.

async function pokusaj<T>(naziv: string, fn: () => Promise<T>): Promise<Rezultat<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    // redirect() (istekla prijava, neaktivan nalog) baca interni Next signal — propusti ga.
    if (e && typeof e === "object" && "digest" in e) throw e;
    console.error(`[${naziv}]`, e instanceof Error ? e.message : "nepoznata greška");
    return { ok: false, greska: razumljivaPoruka(e) };
  }
}

// Bedž u navigaciji: ima li nalog asistenta i koliko nacrta čeka potvrdu.
export async function stanjeAsistentaAction(): Promise<StanjeAsistenta> {
  return stanjeAsistenta();
}

// POTVRDI: nacrt → porudžbina, kroz postojeći saveOrder() sa tokenom vlasnice.
// Čita se forma koju je ona poslala (ista kao za ručnu porudžbinu).
export async function potvrdiNacrtAction(id: string, formData: FormData): Promise<Rezultat<IshodPotvrde>> {
  return pokusaj("potvrdiNacrt", async () => {
    const ishod = await potvrdiNacrt(String(id), orderInputIzForme(formData));
    revalidatePath("/");
    revalidatePath("/porudzbine");
    revalidatePath("/kalendar");
    revalidatePath("/kupci");
    revalidatePath("/statistika");
    revalidatePath("/asistent");
    return ishod;
  });
}

export async function odbijNacrtAction(
  id: string,
  unos: { razlog: string; tekst: string; poruka: string }
): Promise<Rezultat<IshodOdbijanja>> {
  return pokusaj("odbijNacrt", async () => {
    const ishod = await odbijNacrt(String(id), { razlog: unos?.razlog, tekst: unos?.tekst, poruka: unos?.poruka });
    revalidatePath("/");
    revalidatePath("/asistent");
    return ishod;
  });
}

// PREUZMI RAZGOVOR (asistent ućuti) ili ga vrati asistentu.
export async function rezimRazgovoraAction(nacrtId: string, rezim: "ruzica" | "bot"): Promise<Rezultat<RezimRazgovora>> {
  return pokusaj("rezimRazgovora", async () => {
    const novi = await postaviRezimRazgovora(String(nacrtId), rezim);
    revalidatePath("/asistent");
    return novi;
  });
}
