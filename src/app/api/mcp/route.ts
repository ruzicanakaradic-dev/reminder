import { NextResponse } from "next/server";
import { pocketbaseConfigured } from "@/lib/pb/server";
import { napraviIzvor } from "@/lib/mcp/izvor";
import { obradiTelo, opsegIzEnv, tokenIzZaglavlja, tokenVazi } from "@/lib/mcp/pravila";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// MCP server SAMO ZA ČITANJE nad PocketBase bazom (Claude konektor).
// Protokol: MCP „Streamable HTTP“ bez sesija — POST sa JSON-RPC porukom, odgovor JSON.
// Zaštita: `Authorization: Bearer <READONLY_MCP_TOKEN>` (ili `x-api-key`).
// Bez tokena (ili kraćeg od 32 znaka) ruta je zatvorena. Opseg: READONLY_MCP_USER_ID
// (jedna korisnica) ili READONLY_MCP_SVE_KORISNICE=1; bez toga takođe zatvorena.
// Pravila i alati: src/lib/mcp/pravila.ts, pristup bazi: src/lib/mcp/izvor.ts.

const NEAUTORIZOVANO = () => NextResponse.json({ error: "Neautorizovano" }, { status: 401 });

export async function POST(req: Request) {
  if (!tokenVazi(tokenIzZaglavlja(req.headers), process.env.READONLY_MCP_TOKEN)) return NEAUTORIZOVANO();

  const opseg = opsegIzEnv(process.env);
  if (!opseg || !pocketbaseConfigured()) {
    return NextResponse.json({ error: "MCP nije podešen (opseg ili baza)." }, { status: 503 });
  }

  let telo: unknown;
  try {
    telo = await req.json();
  } catch {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  }

  const odgovor = await obradiTelo(telo, napraviIzvor(opseg));
  if (odgovor === null) return new Response(null, { status: 202 });
  return NextResponse.json(odgovor);
}

// Bez SSE toka i bez sesija: GET i DELETE nisu podržani (MCP to dozvoljava sa 405).
export async function GET(req: Request) {
  if (!tokenVazi(tokenIzZaglavlja(req.headers), process.env.READONLY_MCP_TOKEN)) return NEAUTORIZOVANO();
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}

export async function DELETE(req: Request) {
  if (!tokenVazi(tokenIzZaglavlja(req.headers), process.env.READONLY_MCP_TOKEN)) return NEAUTORIZOVANO();
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}
