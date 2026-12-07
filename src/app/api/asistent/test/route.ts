import { NextResponse } from "next/server";
import { KorisnickaGreska, razumljivaPoruka } from "@/lib/greske";
import { pbUserVerified } from "@/lib/pb/server";
import { podesavanjaAkoPostoje } from "@/lib/asistent/db";
import { primiTestPoruku, resetujTest, testStanje } from "@/lib/asistent/kanali/web";
import { asistentModel, modelPodesen } from "@/lib/asistent/mozak";

export const dynamic = "force-dynamic";
// Debounce + čekanje brave + model (najviše 20 s) staju u minut.
export const maxDuration = 60;

// Test chat asistenta (docs/asistent-spec.md §6). Ruta radi preko superuser
// klijenta, pa sama proverava pristup:
//   1) token se PROVERAVA kod PocketBase-a (pbUserVerified) — lažan token ne prolazi;
//   2) korisnica mora da ima svoj red u asistent_podesavanja. Taj red pravi samo
//      server, pa je to dozvola da se za nju troši model.
async function pristup(): Promise<{ userId: string } | NextResponse> {
  const ctx = await pbUserVerified();
  if (!ctx) return NextResponse.json({ error: "Neautorizovano" }, { status: 401 });
  if (!(await podesavanjaAkoPostoje(ctx.userId))) {
    return NextResponse.json({ error: "Asistent još nije omogućen za ovaj nalog." }, { status: 403 });
  }
  return { userId: ctx.userId };
}

function greska(e: unknown): NextResponse {
  if (e instanceof KorisnickaGreska) return NextResponse.json({ error: e.message }, { status: 400 });
  console.error("[api/asistent/test]", e instanceof Error ? e.message : "nepoznata greška");
  return NextResponse.json({ error: razumljivaPoruka(e) }, { status: 500 });
}

// Prepiska i stanje test razgovora.
export async function GET() {
  try {
    const p = await pristup();
    if (p instanceof NextResponse) return p;
    return NextResponse.json({ stanje: await testStanje(p.userId), spreman: modelPodesen(), model: asistentModel() });
  } catch (e) {
    return greska(e);
  }
}

// Nova poruka „kupca“ → odgovor asistenta (kroz isti obradiRazgovor kao Instagram).
export async function POST(request: Request) {
  try {
    const p = await pristup();
    if (p instanceof NextResponse) return p;
    if (!modelPodesen()) {
      return NextResponse.json({ error: "Server još nema ključ za model (ANTHROPIC_API_KEY), pa asistent ne može da odgovori." }, { status: 503 });
    }
    const telo = (await request.json().catch(() => null)) as { tekst?: unknown; slika?: unknown } | null;
    const tekst = typeof telo?.tekst === "string" ? telo.tekst : "";
    const ishod = await primiTestPoruku(p.userId, { tekst, slika: telo?.slika === true });
    return NextResponse.json({ ishod, stanje: await testStanje(p.userId) });
  } catch (e) {
    return greska(e);
  }
}

// „Resetuj razgovor“.
export async function DELETE() {
  try {
    const p = await pristup();
    if (p instanceof NextResponse) return p;
    await resetujTest(p.userId);
    return NextResponse.json({ stanje: await testStanje(p.userId) });
  } catch (e) {
    return greska(e);
  }
}
