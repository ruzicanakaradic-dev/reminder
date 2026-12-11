"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { AlertTriangle, ArrowLeft, Check, ClipboardList, Copy, ExternalLink, Hand, Loader2, Pause, RotateCcw, Send, X } from "lucide-react";
import { napraviNacrtIzRazgovoraAction, odbijRazgovorAction, odgovoriKupcuAction, rezimRazgovoraPoIdAction } from "@/app/asistent/actions";
import { razumljivaPoruka } from "@/lib/greske";
import { PriloziPoruke } from "@/components/asistent/PriloziPoruke";
import { ObjavaProizvod } from "@/components/asistent/ObjavaProizvod";
import { idObjave } from "@/lib/asistent/prilozi";
import type { KljucProizvoda } from "@/lib/asistent/objave-pravila";
import type { Prilog, RezimRazgovora, SmerPoruke } from "@/lib/asistent/tipovi";
import { BELESKA_ODBIJENO } from "@/lib/asistent/predaja-pravila";

// Jedan razgovor sa kupcem (tab „Razgovori“, docs/asistent-spec.md §6):
// prepiska, ko vodi razgovor (asistent / ti / pauza) i ručni odgovor kupcu.
// Odgovor iz aplikacije ide samo dok Instagram to dozvoljava (24 h od poslednje
// poruke kupca); posle toga se odgovara ručno u Instagramu.

export type PorukaURazgovoru = {
  id: string;
  smer: SmerPoruke;
  tekst: string;
  slike: string[];
  prilozi: Prilog[];
  greska: boolean;
  neposlato: string | null; // asistent je napisao odgovor, ali kupac ga nije dobio (zašto)
  vreme: string;
};

const MAX_ODGOVOR = 1500;

// Deljene objave u ovom razgovoru: aktivni proizvodi za izbor, objave koje je
// vlasnica već vezala za proizvod i predlozi iz opisa objave (po ID-ju objave).
export type ObjaveRazgovora = {
  proizvodi: KljucProizvoda[];
  veze: Record<string, KljucProizvoda>;
  predlozi: Record<string, KljucProizvoda>;
};

// ID-jevi deljenih objava u poruci, bez ponavljanja.
const objaveUPoruci = (m: PorukaURazgovoru): string[] =>
  [...new Set(m.prilozi.map((p) => idObjave(p)).filter((x): x is string => x != null))];

// Asistent je predao razgovor i on čeka vlasnicu (vidi `predaja-pravila.ts`).
export type CekaTebe = { razlog: string; kupacPonovo: boolean; predato: string };

export function RazgovorEkran({
  id,
  nazad = "/asistent?tab=razgovori",
  kupac,
  username,
  rezim: pocetniRezim,
  privremeno,
  nastavljaU: pocetnoNastavljaU,
  prozorOtvoren,
  kupacPisao,
  nacrtId,
  prikupljeno,
  cekaTebe: pocetnoCekaTebe = null,
  objave = null,
  poruke: pocetne,
}: {
  id: string;
  nazad?: string; // adresa liste razgovora, sa filterom po datumu ako je bio izabran
  kupac: string;
  username: string | null;
  rezim: RezimRazgovora;
  privremeno: boolean; // preuzet privremeno (posle ručne poruke), ne trajno
  nastavljaU: string | null; // „19:25“: kupac je pisao i asistent tada nastavlja ako vlasnica ne odgovori
  prozorOtvoren: boolean;
  kupacPisao: string | null; // „pre 2 h“
  nacrtId: string | null;
  prikupljeno: string; // šta je asistent zapisao („Reforma 2 kg · 12.12.2026.“); "" = ništa
  cekaTebe?: CekaTebe | null; // asistent je predao razgovor i čeka se njena odluka
  objave?: ObjaveRazgovora | null; // null = asistent nema katalog (izbor proizvoda se ne prikazuje)
  poruke: PorukaURazgovoru[];
}) {
  const router = useRouter();
  const [rezim, setRezim] = useState(pocetniRezim);
  const [doKrajaDana, setDoKrajaDana] = useState(privremeno);
  const [nastavljaU, setNastavljaU] = useState(pocetnoNastavljaU);
  const [poruke, setPoruke] = useState(pocetne);
  const [tekst, setTekst] = useState("");
  const [greska, setGreska] = useState<string | null>(null);
  const [greskaNacrta, setGreskaNacrta] = useState<string | null>(null);
  const [radi, start] = useTransition();
  const [citaPrepisku, setCitaPrepisku] = useState(false);
  const [kopirano, setKopirano] = useState<string | null>(null);
  const [cekaTebe, setCekaTebe] = useState(pocetnoCekaTebe);
  const [potvrdaOdbijanja, setPotvrdaOdbijanja] = useState(false);
  const [greskaOdluke, setGreskaOdluke] = useState<string | null>(null);
  const [vezeObjava, setVezeObjava] = useState<Record<string, KljucProizvoda>>(objave?.veze ?? {});
  const dno = useRef<HTMLDivElement>(null);
  const poljeOdgovora = useRef<HTMLTextAreaElement>(null);

  // Neposlat odgovor asistenta se kopira, pa nalepi kupcu u Instagramu.
  async function kopiraj(porukaId: string, sadrzaj: string) {
    try {
      await navigator.clipboard.writeText(sadrzaj);
      setKopirano(porukaId);
    } catch {
      setGreska("Kopiranje nije uspelo. Označi tekst poruke i kopiraj ga ručno.");
    }
  }

  // Poruka u kojoj se objava prvi put pojavljuje (tu stoji izbor proizvoda).
  const prvaObjava = new Map<string, string>();
  for (const m of poruke) if (m.smer === "kupac") for (const oid of objaveUPoruci(m)) if (!prvaObjava.has(oid)) prvaObjava.set(oid, m.id);

  useEffect(() => {
    dno.current?.scrollIntoView({ block: "end" });
  }, [poruke.length]);

  function promeniRezim(novi: RezimRazgovora) {
    setGreska(null);
    start(async () => {
      try {
        const res = await rezimRazgovoraPoIdAction(id, novi);
        if (!res.ok) return setGreska(res.greska);
        setRezim(res.data);
        setDoKrajaDana(false);
        setNastavljaU(null);
      } catch (e) {
        setGreska(razumljivaPoruka(e));
      }
    });
  }

  // Asistent nije poslao nacrt (predao je razgovor, stao na pola, ili je dogovor
  // završen ručno): server ponovo pročita celu prepisku, pa napravi nacrt. To
  // traje nekoliko sekundi. Potvrda ide na ekranu nacrta, kao i za svaki drugi.
  function napraviNacrt() {
    setGreskaNacrta(null);
    setCitaPrepisku(true);
    start(async () => {
      try {
        const res = await napraviNacrtIzRazgovoraAction(id);
        if (!res.ok) {
          setCitaPrepisku(false);
          return setGreskaNacrta(res.greska);
        }
        // Dugme ostaje u stanju „Čitam prepisku…“ dok se ne otvori ekran nacrta.
        router.push(`/asistent/nacrt/${res.data}`);
      } catch (e) {
        setCitaPrepisku(false);
        setGreskaNacrta(razumljivaPoruka(e));
      }
    });
  }

  // „Odbij“: vlasnica ne prihvata ono što kupac traži. Kupcu se ništa ne šalje;
  // razgovor samo više ne stoji na vrhu „Danas“ (u prepisku ide beleška).
  function odbij() {
    setGreskaOdluke(null);
    start(async () => {
      try {
        const res = await odbijRazgovorAction(id);
        if (!res.ok) return setGreskaOdluke(res.greska);
        setCekaTebe(null);
        setPotvrdaOdbijanja(false);
        setPoruke((p) => [...p, { id: `odbijeno-${p.length}`, smer: "sistem", tekst: BELESKA_ODBIJENO, slike: [], prilozi: [], greska: false, neposlato: null, vreme: "" }]);
      } catch (e) {
        setGreskaOdluke(razumljivaPoruka(e));
      }
    });
  }

  function idiNaOdgovor() {
    poljeOdgovora.current?.focus();
    poljeOdgovora.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function posalji() {
    const zaSlanje = tekst.trim();
    if (!zaSlanje) return;
    setGreska(null);
    start(async () => {
      try {
        const res = await odgovoriKupcuAction(id, zaSlanje);
        if (!res.ok) return setGreska(res.greska);
        setPoruke((p) => [...p, { id: res.data.id, smer: "ruzica", tekst: res.data.tekst, slike: [], prilozi: [], greska: false, neposlato: null, vreme: "" }]);
        if (res.data.rezim !== rezim) {
          setRezim(res.data.rezim);
          setDoKrajaDana(true);
          setNastavljaU(null); // ručni odgovor prekida odbrojavanje
        }
        setTekst("");
        setCekaTebe(null); // odgovorila je kupcu: razgovor više ne čeka nju
      } catch (e) {
        setGreska(razumljivaPoruka(e));
      }
    });
  }

  // Nacrt može da se napravi i kad asistent ništa nije zapisao: dovoljno je da je kupac nešto napisao.
  const kupacJePisao = poruke.some((m) => m.smer === "kupac");

  const opis =
    rezim === "bot"
      ? "Asistent odgovara kupcu u ovom razgovoru."
      : rezim === "pauza"
        ? "Razgovor je pauziran: asistent ne odgovara dok ga ne vratiš."
        : doKrajaDana
          ? nastavljaU
            ? `Razgovor vodiš ti. Kupac je pisao: ako mu ne odgovoriš do ${nastavljaU}, asistent nastavlja razgovor. Da ga zaustaviš, preuzmi razgovor trajno.`
            : "Razgovor vodiš ti (pisano je ručno). Kad kupac ponovo napiše, asistent čeka 10 minuta da odgovoriš, pa nastavlja sam. Da ga zaustaviš, preuzmi razgovor trajno."
          : "Razgovor vodiš ti: asistent u njemu ne odgovara dok ga ne vratiš.";

  return (
    <div className="space-y-4 animate-in">
      <div className="flex items-center justify-between gap-3">
        <Link href={nazad} className="btn btn-secondary text-sm">
          <ArrowLeft size={16} /> Razgovori
        </Link>
        {nacrtId && (
          <Link href={`/asistent/nacrt/${nacrtId}`} className="btn btn-primary text-sm">
            Nacrt čeka potvrdu
          </Link>
        )}
      </div>

      {cekaTebe && (
        <div
          role="status"
          className="rounded-[16px] p-4 space-y-3"
          style={{ background: "var(--accent-100)", border: "2px solid var(--brand)" }}
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[16px] font-extrabold" style={{ color: "var(--brand)" }}>
              <Hand size={18} className="shrink-0" /> {cekaTebe.kupacPonovo ? "Kupac je ponovo pisao: čeka tebe" : "Čeka tebe"}
            </div>
            <p className="text-sm text-ink break-words">
              Asistent ti je predao ovaj razgovor{cekaTebe.predato ? ` (${cekaTebe.predato})` : ""}: {cekaTebe.razlog}
            </p>
            <p className="text-sm text-muted">
              Prihvati (napravi nacrt, pa potvrdi porudžbinu), odgovori kupcu ili odbij. Dok to ne uradiš, razgovor stoji na vrhu ekrana „Danas“.
              {prikupljeno && (
                <>
                  {" "}Asistent je do sada zapisao: <span className="text-ink">{prikupljeno}</span>.
                </>
              )}
            </p>
          </div>
          {potvrdaOdbijanja ? (
            <div className="space-y-2">
              <p className="text-sm font-bold text-ink">
                Da odbiješ razgovor? Kupcu se ništa ne šalje; ako hoćeš da mu javiš, prvo mu odgovori.
              </p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={odbij} disabled={radi} className="btn btn-primary text-sm">
                  {radi ? <Loader2 size={16} className="animate-spin" /> : <X size={16} />} Da, odbij
                </button>
                <button type="button" onClick={() => setPotvrdaOdbijanja(false)} disabled={radi} className="btn btn-secondary text-sm">
                  Ne
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {(prikupljeno || kupacJePisao) && (
                <button type="button" onClick={napraviNacrt} disabled={radi} className="btn btn-primary text-sm">
                  {citaPrepisku ? <Loader2 size={16} className="animate-spin" /> : <ClipboardList size={16} />}{" "}
                  {citaPrepisku ? "Čitam prepisku…" : "Prihvati: napravi nacrt"}
                </button>
              )}
              {prozorOtvoren && (
                <button type="button" onClick={idiNaOdgovor} disabled={radi} className="btn btn-secondary text-sm">
                  <Send size={16} /> Odgovori
                </button>
              )}
              <button type="button" onClick={() => setPotvrdaOdbijanja(true)} disabled={radi} className="btn btn-secondary text-sm">
                <X size={16} /> Odbij
              </button>
            </div>
          )}
          {(greskaNacrta || greskaOdluke) && (
            <div role="alert" className="text-sm flex items-start gap-2" style={{ color: "var(--brand)" }}>
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              <span>{greskaNacrta || greskaOdluke}</span>
            </div>
          )}
        </div>
      )}

      <div className="card p-4 space-y-3">
        <div>
          <div className="text-lg font-extrabold text-ink break-words">{kupac}</div>
          <div className="text-xs text-muted flex flex-wrap gap-x-3">
            {username && <span>@{username}</span>}
            <span>Instagram</span>
            {kupacPisao && <span>kupac pisao {kupacPisao}</span>}
          </div>
        </div>
        <p className="text-sm text-muted">{opis}</p>
        {username && (
          <p className="text-xs text-muted">
            <a
              href={`https://www.instagram.com/${encodeURIComponent(username)}/`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-bold underline"
              style={{ color: "var(--ink)" }}
            >
              <ExternalLink size={13} /> Otvori profil kupca na Instagramu
            </a>{" "}
            Poruke kupca koji te ne prati Instagram stavlja u Zahteve, ne u glavno sanduče.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {(rezim !== "ruzica" || doKrajaDana) && (
            <button type="button" onClick={() => promeniRezim("ruzica")} disabled={radi} className="btn btn-secondary text-sm">
              <Hand size={16} /> {rezim === "ruzica" ? "Preuzmi trajno" : "Preuzmi razgovor"}
            </button>
          )}
          {rezim !== "bot" && (
            <button type="button" onClick={() => promeniRezim("bot")} disabled={radi} className="btn btn-secondary text-sm">
              <RotateCcw size={16} /> Vrati asistentu
            </button>
          )}
          {rezim !== "pauza" && (
            <button type="button" onClick={() => promeniRezim("pauza")} disabled={radi} className="btn btn-secondary text-sm">
              <Pause size={16} /> Pauziraj
            </button>
          )}
        </div>
      </div>

      {!nacrtId && !cekaTebe && (prikupljeno || kupacJePisao) && (
        <div className="card p-4 space-y-2">
          <div className="text-sm font-bold text-ink">Nacrt porudžbine još nije napravljen</div>
          <p className="text-sm text-muted break-words">
            {prikupljeno && (
              <>
                Asistent je do sada zapisao: <span className="text-ink">{prikupljeno}</span>.{" "}
              </>
            )}
            Kad napraviš nacrt, podaci o porudžbini se čitaju iz cele prepiske, i ono što je dogovoreno ručno. Zatim dopuni šta fali i potvrdi
            porudžbinu.
          </p>
          <button type="button" onClick={napraviNacrt} disabled={radi} className="btn btn-primary text-sm">
            {citaPrepisku ? <Loader2 size={16} className="animate-spin" /> : <ClipboardList size={16} />}{" "}
            {citaPrepisku ? "Čitam prepisku…" : "Napravi nacrt"}
          </button>
          {greskaNacrta && (
            <div role="alert" className="text-sm flex items-start gap-2" style={{ color: "var(--brand)" }}>
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              <span>{greskaNacrta}</span>
            </div>
          )}
        </div>
      )}

      <div className="card p-4">
        {poruke.length === 0 ? (
          <p className="text-sm text-muted">Još nema poruka u ovom razgovoru.</p>
        ) : (
          <div className="space-y-2.5 max-h-[60vh] overflow-y-auto pr-1">
            {poruke.map((m) =>
              m.smer === "sistem" ? (
                <div key={m.id} className="text-center text-xs text-muted px-6">{m.tekst}</div>
              ) : (
                <div key={m.id} className={`flex flex-col ${m.smer === "kupac" ? "items-start" : "items-end"}`}>
                  <span className="text-[10px] font-bold uppercase tracking-wide text-muted mb-0.5">
                    {m.smer === "kupac" ? "kupac" : m.smer === "bot" ? "asistent" : "ti"}
                    {m.vreme ? ` · ${m.vreme}` : ""}
                  </span>
                  <div
                    className="max-w-[85%] rounded-2xl px-3.5 py-2 text-[15px] leading-snug whitespace-pre-wrap break-words"
                    style={
                      m.smer === "kupac"
                        ? { background: "var(--track)", color: "var(--ink)", borderBottomLeftRadius: 6 }
                        : m.neposlato
                          ? { background: "transparent", color: "var(--ink)", border: "1px dashed var(--brand)", borderBottomRightRadius: 6 }
                          : { background: "var(--accent-100)", color: "var(--ink)", border: "1px solid var(--accent-300)", borderBottomRightRadius: 6 }
                    }
                  >
                    <PriloziPoruke slike={m.slike} prilozi={m.prilozi} imaTekst={m.tekst !== ""} />
                    {m.tekst}
                  </div>
                  {objave && m.smer === "kupac" &&
                    objaveUPoruci(m)
                      // ista objava podeljena više puta: izbor samo kod prve
                      .filter((oid) => prvaObjava.get(oid) === m.id)
                      .map((oid) => (
                        <ObjavaProizvod
                          key={oid}
                          objavaId={oid}
                          proizvodi={objave.proizvodi}
                          vezan={vezeObjava[oid] ?? null}
                          predlog={objave.predlozi[oid] ?? null}
                          promenjeno={(id, p) =>
                            setVezeObjava((prev) => {
                              const sledece = { ...prev };
                              if (p) sledece[id] = p;
                              else delete sledece[id];
                              return sledece;
                            })
                          }
                        />
                      ))}
                  {m.greska && <span className="text-[11px] text-muted mt-0.5">asistent nije uspeo da odgovori; poslata je zamenska poruka</span>}
                  {m.neposlato && (
                    <div className="max-w-[85%] mt-1 flex flex-col items-end gap-1 text-right">
                      <span className="text-[11px] font-bold flex items-start gap-1" style={{ color: "var(--brand)" }}>
                        <AlertTriangle size={13} className="mt-px shrink-0" />
                        <span>Nije poslato kupcu: {m.neposlato}</span>
                      </span>
                      <button type="button" onClick={() => kopiraj(m.id, m.tekst)} className="btn btn-secondary text-xs">
                        {kopirano === m.id ? <Check size={14} /> : <Copy size={14} />} {kopirano === m.id ? "Kopirano" : "Kopiraj tekst"}
                      </button>
                    </div>
                  )}
                </div>
              )
            )}
            <div ref={dno} />
          </div>
        )}
      </div>

      <div className="card p-4 space-y-2">
        {prozorOtvoren ? (
          <>
            <label className="label" htmlFor="odgovor-kupcu">Odgovori kupcu</label>
            <textarea
              ref={poljeOdgovora}
              id="odgovor-kupcu"
              value={tekst}
              onChange={(e) => setTekst(e.target.value)}
              className="textarea"
              rows={3}
              maxLength={MAX_ODGOVOR}
              placeholder="Poruka ide kupcu u Instagram poruke"
            />
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-muted">Kad odgovoriš ručno, asistent ćuti. Kad kupac ponovo napiše, čeka 10 minuta na tvoj odgovor, pa nastavlja sam.</p>
              <button type="button" onClick={posalji} disabled={radi || !tekst.trim()} className="btn btn-primary shrink-0">
                {radi ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />} Pošalji
              </button>
            </div>
          </>
        ) : (
          <p className="text-sm flex items-start gap-2" style={{ color: "var(--brand)" }}>
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span>
              Prošlo je više od 24 sata od poslednje poruke kupca, pa Instagram ne dozvoljava slanje iz aplikacije (ni asistentu). Odgovori ručno u
              Instagramu; kad kupac ponovo piše, slanje odavde opet radi.
            </span>
          </p>
        )}
        {greska && (
          <div role="alert" className="text-sm flex items-start gap-2" style={{ color: "var(--brand)" }}>
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span>{greska}</span>
          </div>
        )}
      </div>
    </div>
  );
}
