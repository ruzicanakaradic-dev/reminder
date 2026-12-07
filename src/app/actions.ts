"use server";

import { revalidatePath } from "next/cache";
import { saveOrder, updateStatus, deleteOrder, getSettings, getBrendKorisnice, updateSettings, updateCustomer, uploadBrendLogo, removeBrendLogo } from "@/lib/data";
import { pbUserOrNull } from "@/lib/pb/server";
import type { AppSettings, CustomerInput, Status } from "@/lib/types";
import { orderInputIzForme } from "@/lib/porudzbina-forma";
import { KorisnickaGreska, razumljivaPoruka, type Rezultat } from "@/lib/greske";

// Izvrši akciju i vrati Rezultat umesto bacanja greške — u produkciji Next.js
// sakriva poruku bačene greške, pa korisnik ne bi znao šta nije u redu.
// Puna greška ide u serverski log (Vercel → Logs) radi dijagnoze.
async function pokusaj<T>(naziv: string, fn: () => Promise<T>): Promise<Rezultat<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    console.error(`[${naziv}]`, e);
    return { ok: false, greska: razumljivaPoruka(e) };
  }
}

function str(v: FormDataEntryValue | null): string {
  return v == null ? "" : String(v).trim();
}
function bool(v: FormDataEntryValue | null): boolean {
  const s = String(v ?? "").toLowerCase();
  return s === "1" || s === "true" || s === "on";
}

export async function saveOrderAction(formData: FormData): Promise<Rezultat<{ id: string }>> {
  return pokusaj("saveOrder", async () => {
    const order = await saveOrder(orderInputIzForme(formData));
    revalidatePath("/");
    revalidatePath("/porudzbine");
    revalidatePath("/kalendar");
    revalidatePath("/kupci");
    revalidatePath("/statistika");
    return { id: order.id };
  });
}

export async function updateCustomerAction(formData: FormData): Promise<Rezultat<{ id: string }>> {
  return pokusaj("updateCustomer", async () => {
    const input: CustomerInput = {
      id: str(formData.get("id")),
      ime: str(formData.get("ime")),
      telefon: str(formData.get("telefon")) || null,
      grad: str(formData.get("grad")) || null,
      adresa: str(formData.get("adresa")) || null,
      napomena: str(formData.get("napomena")) || null,
      primeni_adresu_na_porudzbine: bool(formData.get("primeni_adresu_na_porudzbine")),
    };
    if (!input.id) throw new KorisnickaGreska("Nedostaje ID kupca.");
    if (!input.ime) throw new KorisnickaGreska("Ime kupca je obavezno.");

    const kupac = await updateCustomer(input);
    revalidatePath("/kupci");
    revalidatePath(`/kupci/${input.id}`);
    revalidatePath("/");
    revalidatePath("/porudzbine");
    revalidatePath("/kalendar");
    revalidatePath("/statistika");
    return { id: kupac.id };
  });
}

export async function setStatusAction(id: string, status: Status): Promise<Rezultat<null>> {
  return pokusaj("setStatus", async () => {
    await updateStatus(id, status);
    revalidatePath("/");
    revalidatePath("/porudzbine");
    revalidatePath("/kalendar");
    revalidatePath(`/porudzbine/${id}`);
    return null;
  });
}

// ── Podešavanja troškova prevoza ────────────────────────────────────
export async function getSettingsAction(): Promise<AppSettings> {
  return getSettings();
}

// Brend korisnice (nivo 2) — boja/naziv/logo za radni prostor.
export async function getBrendAction() {
  return getBrendKorisnice();
}

// Upload logoa korisnice (nivo 2). Prima FormData sa poljem "logo".
export async function uploadBrendLogoAction(formData: FormData) {
  return pokusaj("uploadBrendLogo", async () => {
    const file = formData.get("logo");
    if (!(file instanceof File) || file.size === 0) throw new KorisnickaGreska("Izaberi sliku.");
    if (!file.type.startsWith("image/")) throw new KorisnickaGreska("Dozvoljene su samo slike.");
    if (file.size > 2 * 1024 * 1024) throw new KorisnickaGreska("Slika mora biti manja od 2 MB.");
    return uploadBrendLogo(file);
  });
}

// Uklanjanje logoa korisnice.
export async function removeBrendLogoAction() {
  return pokusaj("removeBrendLogo", () => removeBrendLogo());
}

// Status probnog perioda za baner u aplikaciji (faza 4). Čita sopstveni red
// (korisnica sme da vidi sebe). paid (Ružica) → bez banera.
export async function getTrialStatusAction(): Promise<{
  trial: boolean;
  danaLeft: number;
  istice_danas: boolean;
}> {
  const prazno = { trial: false, danaLeft: 0, istice_danas: false };
  const ctx = await pbUserOrNull();
  if (!ctx) return prazno;
  try {
    const u = await ctx.pb.collection("users").getOne(ctx.userId, { fields: "plan,trial_do" });
    const rec = u as unknown as { plan?: string; trial_do?: string };
    if (rec.plan === "paid" || !rec.trial_do) return prazno;
    const danas = new Date();
    danas.setHours(0, 0, 0, 0);
    const kraj = new Date(`${rec.trial_do}T00:00:00`);
    const diff = Math.floor((kraj.getTime() - danas.getTime()) / 86_400_000);
    if (diff < 0) return { trial: true, danaLeft: 0, istice_danas: true };
    return { trial: true, danaLeft: diff, istice_danas: diff === 0 };
  } catch {
    return prazno;
  }
}

export async function saveSettingsAction(patch: Partial<AppSettings>): Promise<Rezultat<AppSettings>> {
  return pokusaj("saveSettings", async () => {
    const saved = await updateSettings(patch);
    // Nove porudžbine koriste nove vrednosti; postojeći snapshot ostaje.
    revalidatePath("/porudzbine/nova");
    revalidatePath("/statistika");
    return saved;
  });
}

export async function deleteOrderAction(id: string): Promise<Rezultat<null>> {
  return pokusaj("deleteOrder", async () => {
    await deleteOrder(id);
    revalidatePath("/");
    revalidatePath("/porudzbine");
    revalidatePath("/kalendar");
    revalidatePath("/statistika");
    return null;
  });
}
