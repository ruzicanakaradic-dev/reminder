import { after } from "next/server";
import { parsirajWebhook, istiTekst, proveriPotpis } from "@/lib/asistent/kanali/instagram-pravila";
import { tajnePotpisa, verifyToken } from "@/lib/asistent/kanali/instagram";
import { primiDogadjaje } from "@/lib/asistent/kanali/instagram-prijem";

export const dynamic = "force-dynamic";
// Obrada ide u after(): debounce (4 s) + čekanje brave + model (najviše 20 s).
export const maxDuration = 60;

// Instagram webhook (docs/asistent-spec.md §5). Ruta je javna (middleware ne
// pokriva /api) i sama proverava pristup:
//   GET  — Meta proverava adresu: `hub.verify_token` mora biti naš;
//   POST — svaki zahtev mora da nosi ispravan potpis SIROVOG tela.
// Korisnica se nalazi preko `ig_veze` po Instagram nalogu iz omotača webhooka.

const NAJVECE_TELO = 1_000_000; // znakova; pravi webhook je mnogo manji

export async function GET(request: Request) {
  const p = new URL(request.url).searchParams;
  const izazov = p.get("hub.challenge") ?? "";
  if (p.get("hub.mode") === "subscribe" && istiTekst(p.get("hub.verify_token"), verifyToken()) && izazov) {
    return new Response(izazov, { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return new Response("Zabranjeno", { status: 403 });
}

export async function POST(request: Request) {
  const sirovo = await request.text();
  if (sirovo.length > NAJVECE_TELO || !proveriPotpis(sirovo, request.headers.get("x-hub-signature-256"), tajnePotpisa())) {
    return new Response("Neispravan potpis", { status: 401 });
  }
  let telo: unknown = null;
  try {
    telo = JSON.parse(sirovo);
  } catch {
    // potpisano, ali nije JSON: nema šta da se obradi, a Meta ne treba da ponavlja
  }
  const dogadjaji = parsirajWebhook(telo);
  // Odgovor 200 ide ODMAH (Meta ponavlja webhook koji ne dobije brz odgovor);
  // upis poruke, model i slanje odgovora rade se posle odgovora.
  if (dogadjaji.length > 0) after(() => primiDogadjaje(dogadjaji));
  return new Response("EVENT_RECEIVED", { status: 200 });
}
