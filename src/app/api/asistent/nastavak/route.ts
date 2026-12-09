import { after, NextResponse } from "next/server";
import { pocketbaseConfigured } from "@/lib/pb/server";
import { istiTekst, trenutakRoka } from "@/lib/asistent/kanali/instagram-pravila";
import { korakNastavka, type ZahtevNastavka } from "@/lib/asistent/kanali/instagram-nastavak";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Tajmer za nastavak razgovora koji vlasnica privremeno vodi (dodatak „pauza posle
// ručnog odgovora“ u docs/asistent-spec.md). Rutu zove SAMO sam server: prvi put
// webhook kad kupac napiše, a zatim svaki poziv sledeći, dok rok ne prođe.
// Zaštita kao kod crona: Authorization: Bearer <CRON_SECRET>; bez tajne je zatvorena.
// Odgovor 200 ide odmah, a čekanje i obrada rade posle odgovora (`after`).
const ID = /^[a-z0-9]{15}$/;

export async function POST(req: Request) {
  const tajna = process.env.CRON_SECRET?.trim();
  const dato = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (!tajna || !istiTekst(dato, tajna)) {
    return NextResponse.json({ error: "Neautorizovano" }, { status: 401 });
  }
  if (!pocketbaseConfigured()) return NextResponse.json({ ok: true, preskoceno: "nema baze" });

  const telo = (await req.json().catch(() => null)) as Partial<Record<keyof ZahtevNastavka, unknown>> | null;
  const { userId, razgovorId, rok, korak } = telo ?? {};
  if (
    typeof userId !== "string" || !ID.test(userId) ||
    typeof razgovorId !== "string" || !ID.test(razgovorId) ||
    typeof rok !== "string" || !Number.isFinite(trenutakRoka(rok)) ||
    typeof korak !== "number"
  ) {
    return NextResponse.json({ error: "Neispravan zahtev" }, { status: 400 });
  }
  after(() =>
    korakNastavka({ userId, razgovorId, rok, korak }).catch((e) =>
      console.error(`[asistent/nastavak] ${e instanceof Error ? e.message.slice(0, 200) : "nepoznata greška"}`)
    )
  );
  return NextResponse.json({ ok: true });
}
