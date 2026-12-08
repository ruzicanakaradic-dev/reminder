"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ImagePlus, Loader2, RotateCcw, Send, Wrench } from "lucide-react";
import { formatDatum, formatNum, formatRSD } from "@/lib/format";
import type { TestStanje } from "@/lib/asistent/kanali/web";
import type { IshodObrade, Korak } from "@/lib/asistent/mozak";
import { OZNAKA_JEDINICE } from "@/lib/asistent/tipovi";

// Test chat asistenta (/asistent/test). Poruke idu na /api/asistent/test, koji
// ih pušta kroz isti „mozak“ kao Instagram. Ništa ne izlazi iz aplikacije.
//
// Slanje nije blokirano dok asistent „kuca“: pravi kupac često pošalje dve-tri
// poruke zaredom, i ovde se vidi da asistent na sve odgovori jednom porukom.

type Odgovor = { stanje?: TestStanje; ishod?: IshodObrade; spreman?: boolean; model?: string; error?: string };

const PRAZNO: TestStanje = { poruke: [], rezim: "bot", prikupljeno: { stavke: [] }, nacrt: null };

const NAZIVI_ALATA: Record<string, string> = {
  proveri_datum: "proverio datum",
  sacuvaj_podatke: "sačuvao podatke",
  posalji_na_potvrdu: "poslao nacrt na potvrdu",
  predaj_vlasnici: "predao razgovor",
};

async function pozovi(metod: "GET" | "POST" | "DELETE", telo?: unknown): Promise<Odgovor> {
  try {
    const res = await fetch("/api/asistent/test", {
      method: metod,
      headers: telo ? { "Content-Type": "application/json" } : undefined,
      body: telo ? JSON.stringify(telo) : undefined,
    });
    const json = (await res.json().catch(() => ({}))) as Odgovor;
    if (!res.ok && !json.error) json.error = res.status === 401 ? "Prijava je istekla. Prijavi se ponovo." : "Nešto nije u redu. Pokušaj ponovo.";
    return json;
  } catch {
    return { error: "Nema veze sa serverom. Proveri internet i pokušaj ponovo." };
  }
}

function Red({ naziv, children }: { naziv: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 text-sm">
      <span className="text-muted shrink-0">{naziv}</span>
      <span className="text-ink text-right font-semibold">{children}</span>
    </div>
  );
}

export function TestChat() {
  const [stanje, setStanje] = useState<TestStanje>(PRAZNO);
  const [ucitano, setUcitano] = useState(false);
  const [spreman, setSpreman] = useState(true);
  const [model, setModel] = useState("");
  const [tekst, setTekst] = useState("");
  const [slika, setSlika] = useState(false);
  const [uToku, setUToku] = useState<{ kljuc: number; tekst: string; slika: boolean }[]>([]);
  const [koraci, setKoraci] = useState<Record<string, Korak[]>>({});
  const [greska, setGreska] = useState<string | null>(null);
  const [resetuje, setResetuje] = useState(false);
  const brojac = useRef(0);
  const dno = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let zivo = true;
    pozovi("GET").then((r) => {
      if (!zivo) return;
      if (r.stanje) setStanje(r.stanje);
      if (r.spreman === false) setSpreman(false);
      if (r.model) setModel(r.model);
      if (r.error) setGreska(r.error);
      setUcitano(true);
    });
    return () => {
      zivo = false;
    };
  }, []);

  useEffect(() => {
    dno.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [stanje.poruke.length, uToku.length]);

  const posalji = useCallback(async () => {
    const t = tekst.trim();
    if (!t && !slika) return;
    const kljuc = ++brojac.current;
    setUToku((l) => [...l, { kljuc, tekst: t, slika }]);
    setTekst("");
    setSlika(false);
    setGreska(null);
    const r = await pozovi("POST", { tekst: t, slika });
    if (r.stanje) setStanje(r.stanje);
    if (r.error) setGreska(r.error);
    const ishod = r.ishod;
    if (ishod && ishod.status !== "preskoceno" && ishod.poruka && ishod.koraci.length) {
      const id = ishod.poruka.id;
      setKoraci((k) => ({ ...k, [id]: ishod.koraci }));
    }
    setUToku((l) => l.filter((x) => x.kljuc !== kljuc));
  }, [tekst, slika]);

  const resetuj = useCallback(async () => {
    setResetuje(true);
    setGreska(null);
    const r = await pozovi("DELETE");
    if (r.stanje) setStanje(r.stanje);
    if (r.error) setGreska(r.error);
    setKoraci({});
    setResetuje(false);
  }, []);

  // Poruke koje server još nije vratio prikazuju se odmah (da se vidi šta je poslato).
  const poslate = new Set(stanje.poruke.filter((p) => p.smer === "kupac").map((p) => p.tekst));
  const naCekanju = uToku.filter((x) => !poslate.has(x.tekst));
  const kuca = uToku.length > 0;
  const p = stanje.prikupljeno;
  const imaPodataka = p.stavke.length > 0 || Boolean(p.datum_isporuke || p.nacin || p.ime || p.telefon);
  const nacrt = stanje.nacrt;

  return (
    <div className="space-y-4 animate-in">
      <div className="flex items-center justify-between gap-3">
        <Link href="/asistent" className="btn btn-ghost text-sm -ml-2">
          <ArrowLeft size={16} /> Asistent
        </Link>
        <button type="button" onClick={resetuj} disabled={resetuje || stanje.poruke.length === 0} className="btn btn-secondary text-sm disabled:opacity-50 disabled:cursor-default">
          {resetuje ? <Loader2 size={16} className="animate-spin" /> : <RotateCcw size={16} />} Resetuj razgovor
        </button>
      </div>

      <p className="text-sm text-muted">
        Ovo je proba. Pišeš kao kupac, a asistent odgovara isto kao što bi u porukama na Instagramu. Ništa se ne šalje kupcima, a nacrti odavde nose oznaku TEST i ne postaju porudžbine.
      </p>

      {!spreman && (
        <div className="card p-4 text-sm" role="status">
          <b className="text-ink">Asistent još ne može da odgovara.</b>{" "}
          <span className="text-muted">Server nema ključ za model (ANTHROPIC_API_KEY). Kad se doda, proba radi bez drugih izmena.</span>
        </div>
      )}

      <div className="grid gap-4 min-[861px]:grid-cols-[minmax(0,1fr)_300px] items-start">
        {/* ── Prepiska ── */}
        <div className="card p-0 overflow-hidden flex flex-col" style={{ minHeight: 420 }}>
          <div className="flex-1 p-4 space-y-3 overflow-y-auto" style={{ maxHeight: "60dvh" }} aria-live="polite">
            {ucitano && stanje.poruke.length === 0 && naCekanju.length === 0 && (
              <div className="text-center text-sm text-muted py-10">
                Napiši prvu poruku kao kupac, npr. <span className="text-ink font-semibold">„Dobar dan, koliko košta torta?“</span>
              </div>
            )}
            {!ucitano && (
              <div className="flex justify-center py-10 text-muted">
                <Loader2 size={20} className="animate-spin" aria-label="Učitavanje" />
              </div>
            )}
            {stanje.poruke.map((m) =>
              m.smer === "sistem" ? (
                <div key={m.id} className="text-center text-xs text-muted px-6">{m.tekst}</div>
              ) : (
                <div key={m.id} className={`flex flex-col ${m.smer === "kupac" ? "items-end" : "items-start"}`}>
                  <div
                    className="max-w-[85%] rounded-2xl px-3.5 py-2 text-[15px] leading-snug whitespace-pre-wrap break-words"
                    style={
                      m.smer === "kupac"
                        ? { background: "var(--brand)", color: "var(--brand-foreground)", borderBottomRightRadius: 6 }
                        : { background: "var(--track)", color: "var(--ink)", borderBottomLeftRadius: 6 }
                    }
                  >
                    {m.slika && <div className="text-xs opacity-80 mb-0.5">📷 slika</div>}
                    {m.tekst}
                  </div>
                  {m.smer === "ruzica" && <div className="mt-1 text-xs text-muted">tvoja poruka kupcu, sa ekrana nacrta</div>}
                  {m.smer === "bot" && (m.greska || koraci[m.id] || m.trosak_usd > 0) && (
                    <details className="max-w-[85%] mt-1 text-xs text-muted">
                      <summary className="cursor-pointer select-none inline-flex items-center gap-1">
                        <Wrench size={12} />
                        {m.greska
                          ? "nije uspelo, poslata je rezervna poruka"
                          : koraci[m.id]
                            ? koraci[m.id].map((k) => NAZIVI_ALATA[k.alat] ?? k.alat).join(" · ")
                            : "bez alata"}
                        {m.trosak_usd > 0 && <span> · {formatNum(m.trosak_usd, 4)} USD</span>}
                      </summary>
                      {m.greska && <div className="mt-1">Razlog: {m.greska}</div>}
                      {koraci[m.id]?.map((k, i) => (
                        <pre key={i} className="mt-1 p-2 rounded-md overflow-x-auto text-[11px] leading-snug" style={{ background: "var(--track)" }}>
                          {`${k.alat}${k.greska ? " (greška)" : ""}\n→ ${JSON.stringify(k.ulaz)}\n← ${JSON.stringify(k.rezultat, null, 1)}`}
                        </pre>
                      ))}
                    </details>
                  )}
                </div>
              )
            )}
            {naCekanju.map((m) => (
              <div key={m.kljuc} className="flex flex-col items-end opacity-70">
                <div className="max-w-[85%] rounded-2xl px-3.5 py-2 text-[15px] leading-snug whitespace-pre-wrap break-words" style={{ background: "var(--brand)", color: "var(--brand-foreground)", borderBottomRightRadius: 6 }}>
                  {m.slika && <div className="text-xs opacity-80 mb-0.5">📷 slika</div>}
                  {m.tekst}
                </div>
              </div>
            ))}
            {kuca && (
              <div className="flex items-center gap-2 text-sm text-muted">
                <Loader2 size={14} className="animate-spin" /> Asistent piše…
              </div>
            )}
            <div ref={dno} />
          </div>

          {greska && (
            <div className="px-4 py-2 text-sm border-t-2 border-[var(--divider)]" role="alert" style={{ color: "var(--destructive)" }}>
              {greska}
            </div>
          )}

          <form
            className="flex items-end gap-2 p-3 border-t-2 border-[var(--divider)]"
            onSubmit={(e) => {
              e.preventDefault();
              posalji();
            }}
          >
            <button
              type="button"
              onClick={() => setSlika((s) => !s)}
              aria-pressed={slika}
              title="Uz poruku ide slika (proba)"
              aria-label="Uz poruku ide slika (proba)"
              className={`btn btn-icon shrink-0 ${slika ? "btn-primary" : "btn-secondary"}`}
            >
              <ImagePlus size={18} />
            </button>
            <textarea
              className="textarea flex-1"
              rows={1}
              maxLength={2000}
              value={tekst}
              placeholder={slika ? "Poruka uz sliku (može i prazno)" : "Napiši poruku kao kupac…"}
              aria-label="Poruka"
              disabled={!spreman}
              onChange={(e) => setTekst(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  posalji();
                }
              }}
              style={{ minHeight: 46, resize: "none" }}
            />
            <button type="submit" disabled={!spreman || (!tekst.trim() && !slika)} className="btn btn-primary shrink-0 disabled:opacity-50 disabled:cursor-default" aria-label="Pošalji">
              <Send size={18} />
            </button>
          </form>
        </div>

        {/* ── Šta je asistent zapisao ── */}
        <div className="space-y-4">
          {nacrt && (
            <div className="card p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <b className="text-ink">Nacrt porudžbine</b>
                <span className="chip status-primljena">TEST</span>
              </div>
              <Red naziv="Kupac">{nacrt.podaci?.kupac_ime || "—"}</Red>
              <Red naziv="Proizvod">{nacrt.podaci?.proizvod || "—"}</Red>
              <Red naziv="Isporuka">{nacrt.podaci?.datum_isporuke ? formatDatum(nacrt.podaci.datum_isporuke) : "—"}</Red>
              <Red naziv="Način">{nacrt.podaci?.licno_preuzimanje ? "lično preuzimanje" : `dostava${nacrt.podaci?.grad ? `, ${nacrt.podaci.grad}` : ""}`}</Red>
              <Red naziv="Okvirna cena">{nacrt.okvirna_cena != null ? formatRSD(nacrt.okvirna_cena) : "—"}</Red>
              <p className="text-xs text-muted pt-1">Na Instagramu bi ovakav nacrt stigao na potvrdu. Iz probe ne nastaje porudžbina.</p>
              <Link href={`/asistent/nacrt/${nacrt.id}`} className="btn btn-secondary btn-block text-sm">
                Otvori nacrt
              </Link>
            </div>
          )}

          <div className="card p-4 space-y-2">
            <b className="text-ink">Zapisano iz razgovora</b>
            {imaPodataka ? (
              <>
                {p.stavke.map((s, i) => (
                  <Red key={i} naziv={s.kategorija ?? "Proizvod"}>
                    {s.naziv}
                    {s.kolicina > 0 ? `, ${formatNum(s.kolicina, s.kolicina % 1 ? 1 : 0)} ${OZNAKA_JEDINICE[s.jedinica] ?? "kg"}` : ""}
                  </Red>
                ))}
                {p.datum_isporuke && <Red naziv="Datum">{/^\d{4}-\d{2}-\d{2}$/.test(p.datum_isporuke) ? formatDatum(p.datum_isporuke) : p.datum_isporuke}</Red>}
                {p.vreme_isporuke && <Red naziv="Vreme">{p.vreme_isporuke}</Red>}
                {p.nacin && <Red naziv="Način">{p.nacin === "preuzimanje" ? "lično preuzimanje" : "dostava"}</Red>}
                {p.grad && <Red naziv="Grad">{p.grad}</Red>}
                {p.adresa && <Red naziv="Adresa">{p.adresa}</Red>}
                {p.ime && <Red naziv="Ime">{p.ime}</Red>}
                {p.telefon && <Red naziv="Telefon">{p.telefon}</Red>}
                {p.natpis && <Red naziv="Natpis">{p.natpis}</Red>}
                {p.alergije && <Red naziv="Alergije">{p.alergije}</Red>}
                {p.napomena && <Red naziv="Napomena">{p.napomena}</Red>}
                {(p.prilozi?.length ?? 0) > 0 && <Red naziv="Slike">{p.prilozi!.length}</Red>}
              </>
            ) : (
              <p className="text-sm text-muted">Još ništa. Ovde se pojavljuje ono što asistent prikupi za porudžbinu.</p>
            )}
          </div>

          {stanje.rezim !== "bot" && (
            <div className="card p-4 text-sm text-muted">
              Razgovor je predat vlasnici, pa asistent više ne odgovara. Za novu probu klikni „Resetuj razgovor“.
            </div>
          )}
          {model && <p className="text-xs text-muted px-1">Model: {model}</p>}
        </div>
      </div>
    </div>
  );
}
