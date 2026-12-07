import "server-only";
import { isPushConfigured, sendPushToUser, type PushPayload } from "@/lib/push";
import type { NacrtPodaci } from "@/lib/asistent/tipovi";
import { sazetakNacrta } from "@/lib/asistent/nacrt-pravila";

// Push obaveštenja asistenta vlasnici. Greška u slanju nikad ne obara obradu
// razgovora: kupac je svoj odgovor već dobio, a nacrt ionako čeka na ekranu.
export async function obavesti(userId: string, payload: PushPayload): Promise<void> {
  if (!isPushConfigured()) return;
  try {
    await sendPushToUser(userId, payload);
  } catch {
    console.error("[asistent] push vlasnici nije poslat");
  }
}

// Novi nacrt čeka potvrdu (docs/asistent-spec.md §3). Tap vodi pravo na nacrt.
export async function obavestiONacrtu(userId: string, nacrtId: string, podaci: NacrtPodaci): Promise<void> {
  await obavesti(userId, {
    title: "Nova porudžbina čeka potvrdu",
    body: sazetakNacrta(podaci) || "Otvori nacrt i potvrdi ili odbij.",
    url: `/asistent/nacrt/${nacrtId}`,
    tag: `asistent-nacrt-${nacrtId}`,
  });
}
