import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { cookieOptions } from "@/lib/auth";
import { pbUserVerified } from "@/lib/pb/server";
import { podesavanjaAkoPostoje } from "@/lib/asistent/db";
import { napraviState } from "@/lib/asistent/kanali/instagram-pravila";
import { authorizeUrl, igAppSecret, igPodesen, javniUrl, PUTANJA_CALLBACK, STATE_KOLACIC } from "@/lib/asistent/kanali/instagram";

export const dynamic = "force-dynamic";

const STATE_TRAJE_S = 600;

function nazad(ishod: string): NextResponse {
  return NextResponse.redirect(`${javniUrl()}/asistent?tab=podesavanja&ig=${ishod}`, 303);
}

// „Poveži Instagram“: šalje prijavljenu korisnicu na Instagram da odobri pristup.
// `state` je vezan za nju i za ovaj pregledač (httpOnly kolačić), vidi proveriState().
export async function GET() {
  if (!igPodesen()) return NextResponse.json({ error: "Server još nije podešen za Instagram." }, { status: 503 });
  const ctx = await pbUserVerified();
  if (!ctx) return NextResponse.redirect(`${javniUrl()}/prijava?next=${encodeURIComponent("/asistent?tab=podesavanja")}`, 303);
  if (!(await podesavanjaAkoPostoje(ctx.userId))) return nazad("nema_asistenta");

  const nonce = randomBytes(24).toString("base64url");
  const res = NextResponse.redirect(authorizeUrl(napraviState(nonce, ctx.userId, igAppSecret())), 303);
  res.cookies.set(STATE_KOLACIC, nonce, { ...cookieOptions(), maxAge: STATE_TRAJE_S, path: PUTANJA_CALLBACK });
  return res;
}
