import { NextResponse, type NextRequest } from "next/server";
import { KorisnickaGreska } from "@/lib/greske";
import { pbUserVerified } from "@/lib/pb/server";
import { podesavanjaAkoPostoje } from "@/lib/asistent/db";
import { proveriState } from "@/lib/asistent/kanali/instagram-pravila";
import { igAppSecret, igPodesen, javniUrl, poveziNalog, PUTANJA_CALLBACK, STATE_KOLACIC } from "@/lib/asistent/kanali/instagram";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Povratak sa Instagrama posle odobrenja (OAuth redirect URI).
// Prolazi samo ako je povezivanje pokrenula ISTA prijavljena korisnica iz
// istog pregledača: token se proverava kod PocketBase-a, a `state` protiv
// kolačića i njenog id-ja. Token Instagrama ostaje na serveru (ig_veze).
export async function GET(request: NextRequest) {
  const baza = javniUrl() || request.nextUrl.origin;
  const nazad = (ishod: string) => {
    const res = NextResponse.redirect(`${baza}/asistent?tab=podesavanja&ig=${ishod}`, 303);
    res.cookies.set(STATE_KOLACIC, "", { path: PUTANJA_CALLBACK, maxAge: 0 });
    return res;
  };
  if (!igPodesen()) return nazad("nije_podeseno");

  const p = request.nextUrl.searchParams;
  const ctx = await pbUserVerified();
  if (!ctx) return nazad("prijava");
  const stateOk = proveriState(p.get("state"), {
    nonceIzKolacica: request.cookies.get(STATE_KOLACIC)?.value,
    userId: ctx.userId,
    tajna: igAppSecret(),
  });
  if (!stateOk) return nazad("state");
  if (p.get("error")) return nazad("odbijeno"); // korisnica je odustala na Instagramu
  const code = p.get("code");
  if (!code || code.length > 2000) return nazad("greska");
  if (!(await podesavanjaAkoPostoje(ctx.userId))) return nazad("nema_asistenta");

  try {
    const { webhook } = await poveziNalog(ctx.userId, code);
    return nazad(webhook ? "ok" : "ok_bez_webhooka");
  } catch (e) {
    // u log ide samo kratak opis (bez koda, tokena i adresa)
    console.error(`[api/asistent/instagram/callback] ${e instanceof Error ? e.message.slice(0, 200) : "nepoznata greška"}`);
    if (e instanceof KorisnickaGreska) return nazad(/drugim nalogom/.test(e.message) ? "zauzet" : "dozvole");
    return nazad("greska");
  }
}
