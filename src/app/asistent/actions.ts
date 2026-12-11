"use server";

import { revalidatePath } from "next/cache";
import { imaAsistenta, poveziObjavu, sacuvajAsistentPodesavanja } from "@/lib/asistent/podesavanja";
import type { KljucProizvoda } from "@/lib/asistent/objave-pravila";
import {
  dopuniNacrtIzPrepiske,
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
import { pbUserVerified } from "@/lib/pb/server";
import { napraviNacrtIzRazgovora, odbijRazgovor, odgovoriKupcu, postaviRezim } from "@/lib/asistent/razgovori";
import { prekiniVezu } from "@/lib/asistent/kanali/instagram";
import { KorisnickaGreska } from "@/lib/greske";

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

// DOPUNI IZ PREPISKE: nacrt koji čeka dobija podatke pročitane iz cele prepiske.
export async function dopuniNacrtIzPrepiskeAction(id: string): Promise<Rezultat<true>> {
  return pokusaj("dopuniNacrtIzPrepiske", async () => {
    await dopuniNacrtIzPrepiske(String(id));
    revalidatePath("/");
    revalidatePath("/asistent");
    return true as const;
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

// ── Razgovori (F4) ─────────────────────────────────────────────────

// Preuzmi / Vrati asistentu / Pauza, sa ekrana razgovora.
export async function rezimRazgovoraPoIdAction(razgovorId: string, rezim: RezimRazgovora): Promise<Rezultat<RezimRazgovora>> {
  return pokusaj("rezimRazgovoraPoId", async () => {
    const novi = await postaviRezim(String(razgovorId), rezim);
    revalidatePath("/");
    revalidatePath("/asistent");
    return novi;
  });
}

// „Napravi nacrt“ sa ekrana razgovora, kad ga asistent nije poslao. Vraća id
// nacrta (novog ili onog koji već čeka); potvrda ide posebno, na ekranu nacrta.
export async function napraviNacrtIzRazgovoraAction(razgovorId: string): Promise<Rezultat<string>> {
  return pokusaj("napraviNacrtIzRazgovora", async () => {
    const nacrtId = await napraviNacrtIzRazgovora(String(razgovorId));
    revalidatePath("/");
    revalidatePath("/asistent");
    return nacrtId;
  });
}

// „Odbij“ razgovor koji je asistent predao: skida ga sa vrha „Danas“. Kupcu se ništa ne šalje.
export async function odbijRazgovorAction(razgovorId: string): Promise<Rezultat<true>> {
  return pokusaj("odbijRazgovor", async () => {
    const ok = await odbijRazgovor(String(razgovorId));
    revalidatePath("/");
    revalidatePath("/asistent");
    return ok;
  });
}

// Deljena objava → proizvod iz kataloga (ili `null` = ukloni vezu). Važi za sve
// buduće razgovore u kojima kupac podeli istu objavu.
export async function poveziObjavuAction(objavaId: string, proizvod: KljucProizvoda | null): Promise<Rezultat<KljucProizvoda | null>> {
  return pokusaj("poveziObjavu", async () => {
    const p = proizvod ? { kategorija: String(proizvod.kategorija ?? ""), naziv: String(proizvod.naziv ?? "") } : null;
    const data = await poveziObjavu(String(objavaId), p);
    revalidatePath("/asistent");
    return data;
  });
}

export type PoslataPoruka = { id: string; tekst: string; rezim: RezimRazgovora };

// Ručni odgovor kupcu u Instagram DM (samo dok je prozor od 24 h otvoren).
export async function odgovoriKupcuAction(razgovorId: string, tekst: string): Promise<Rezultat<PoslataPoruka>> {
  return pokusaj("odgovoriKupcu", async () => {
    const { poruka, rezim } = await odgovoriKupcu(String(razgovorId), tekst);
    revalidatePath("/");
    revalidatePath("/asistent");
    return { id: poruka.id, tekst: poruka.tekst, rezim };
  });
}

// „Prekini vezu“ sa Instagramom: asistent posle toga ne prima ni ne šalje poruke.
export async function prekiniIgVezuAction(): Promise<Rezultat<true>> {
  return pokusaj("prekiniIgVezu", async () => {
    const ctx = await pbUserVerified();
    if (!ctx) throw new KorisnickaGreska("Prijava je istekla. Prijavi se ponovo.");
    await prekiniVezu(ctx.userId);
    revalidatePath("/asistent");
    return true as const;
  });
}
