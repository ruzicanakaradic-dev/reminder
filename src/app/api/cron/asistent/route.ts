import { NextResponse } from "next/server";
import { pocketbaseConfigured } from "@/lib/pb/server";
import { istiTekst } from "@/lib/asistent/kanali/instagram-pravila";
import { odrzavanje } from "@/lib/asistent/odrzavanje";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Pozadinski posao asistenta (docs/asistent-spec.md §9): obnova Instagram
// tokena, follow-up, podsetnik i istek nacrta, brisanje starih poruka.
// Poziva ga GitHub Actions na 30 min (.github/workflows/reminders.yml).
// Zaštita: Authorization: Bearer <CRON_SECRET>. Bez podešenog CRON_SECRET
// ruta je zatvorena (ne radi „otvoreno“ kad tajna nedostaje).
export async function GET(req: Request) {
  const tajna = process.env.CRON_SECRET?.trim();
  const dato = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (!tajna || !istiTekst(dato, tajna)) {
    return NextResponse.json({ error: "Neautorizovano" }, { status: 401 });
  }
  if (!pocketbaseConfigured()) return NextResponse.json({ ok: true, preskoceno: "nema baze" });
  try {
    // izveštaj nosi samo brojeve — bez imena, poruka i tokena
    return NextResponse.json({ ok: true, ...(await odrzavanje()) });
  } catch (e) {
    console.error(`[cron/asistent] ${e instanceof Error ? e.message.slice(0, 200) : "nepoznata greška"}`);
    return NextResponse.json({ error: "Greška" }, { status: 500 });
  }
}
