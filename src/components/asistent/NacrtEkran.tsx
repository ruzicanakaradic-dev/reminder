"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState, useTransition } from "react";
import { AlertTriangle, ArrowLeft, Check, Copy, Hand, Loader2, MessageCircle, RefreshCw, RotateCcw, X } from "lucide-react";
import { dopuniNacrtIzPrepiskeAction, odbijNacrtAction, potvrdiNacrtAction, rezimRazgovoraAction } from "@/app/asistent/actions";
import { OrderForm } from "@/components/OrderForm";
import { ASISTENT_PROMENA } from "@/components/asistent/AsistentNav";
import type { IshodOdbijanja, IshodPotvrde, Isporuka, PorukeOdbijanja } from "@/lib/asistent/nacrti";
import { RAZLOZI_ODBIJANJA, nacrtKaoPorudzbina, type RazlogOdbijanja } from "@/lib/asistent/nacrt-pravila";
import { PriloziPoruke } from "@/components/asistent/PriloziPoruke";
import type { Kanal, NacrtPodaci, Prilog, RezimRazgovora, SmerPoruke, StatusNacrta } from "@/lib/asistent/tipovi";
import { formatDatum, formatRSD } from "@/lib/format";
import { razumljivaPoruka, type Rezultat } from "@/lib/greske";
import type { TransportSettings } from "@/lib/transport";

// Ekran jednog nacrta (docs/asistent-spec.md §6): prepiska sa kupcem + nacrt u
// istoj formi kao ručna porudžbina. Vlasnica može sve da ispravi, pa POTVRDI
// (nastaje porudžbina), ODBIJE ili PREUZME razgovor. Asistent sam ne potvrđuje.

export type NacrtZaEkran = {
  id: string;
  status: StatusNacrta;
  podaci: NacrtPodaci | null;
  okvirna_cena: number | null;
  order_id: string | null;
  razlog_odbijanja: string | null;
  stiglo: string; // „pre 5 min“
  izmenjen: string; // kad su podaci nacrta poslednji put menjani (forma se tada učitava iznova)
};

export type RazgovorZaEkran = {
  kanal: Kanal;
  rezim: RezimRazgovora;
  kupac_username: string | null;
};

export type PorukaZaEkran = { id: string; smer: SmerPoruke; tekst: string; slike: string[]; prilozi: Prilog[]; neposlato?: boolean };

type CustomerLite = { ime: string; telefon: string | null; grad: string | null; adresa: string | null };

const jeVeza = (u: string) => /^https?:\/\//i.test(u);

export function NacrtEkran({
  nacrt,
  test,
  razgovor,
  poruke,
  odbijanje,
  customers,
  products,
  settings,
}: {
  nacrt: NacrtZaEkran;
  test: boolean;
  razgovor: RazgovorZaEkran | null;
  poruke: PorukaZaEkran[];
  odbijanje: PorukeOdbijanja;
  customers: CustomerLite[];
  products: string[];
  settings?: TransportSettings;
}) {
  const router = useRouter();
  const [potvrda, setPotvrda] = useState<IshodPotvrde | null>(null);
  const [odbijeno, setOdbijeno] = useState<IshodOdbijanja | null>(null);
  const status: StatusNacrta = potvrda ? "potvrdjen" : odbijeno ? "odbijen" : nacrt.status;
  const p = nacrt.podaci;
  const zaOdluku = p?.za_odluku ?? [];
  const prilozi = p?.prilozi ?? [];
  const order = useMemo(() => (p ? nacrtKaoPorudzbina(p) : null), [p]);

  // „Dopuni iz prepiske“: server ponovo pročita celu prepisku (i ono što je
  // dogovoreno ručno) i upiše podatke u ovaj nacrt. Traje nekoliko sekundi.
  const [dopunjava, startDopune] = useTransition();
  const [greskaDopune, setGreskaDopune] = useState<string | null>(null);
  const [dopunjeno, setDopunjeno] = useState(false);
  function dopuniIzPrepiske() {
    setGreskaDopune(null);
    setDopunjeno(false);
    startDopune(async () => {
      try {
        const res = await dopuniNacrtIzPrepiskeAction(nacrt.id);
        if (!res.ok) return setGreskaDopune(res.greska);
        setDopunjeno(true);
        router.refresh();
      } catch (e) {
        setGreskaDopune(razumljivaPoruka(e));
      }
    });
  }

  const osvezi = useCallback(() => {
    window.dispatchEvent(new Event(ASISTENT_PROMENA));
    router.refresh();
    window.scrollTo({ top: 0 });
  }, [router]);

  // Potvrda ide kroz istu formu kao ručna porudžbina; server je pravi i proverava.
  const potvrdi = useCallback(
    async (fd: FormData): Promise<Rezultat<{ id: string }>> => {
      const res = await potvrdiNacrtAction(nacrt.id, fd);
      if (!res.ok) return res;
      setPotvrda(res.data);
      return { ok: true, data: { id: res.data.orderId } };
    },
    [nacrt.id]
  );

  const upozorenjeOdluke =
    zaOdluku.length > 0 ? (
      <div className="card p-4 text-sm" style={{ borderColor: "var(--brand)", borderWidth: 2 }}>
        <div className="flex items-center gap-2 font-extrabold" style={{ color: "var(--brand)" }}>
          <AlertTriangle size={16} className="shrink-0" /> Kupac traži nešto van redovnih pravila
        </div>
        <ul className="mt-2 space-y-1 list-disc pl-5">
          {zaOdluku.map((z, i) => (
            <li key={i}>{z}</li>
          ))}
        </ul>
        <p className="text-muted mt-2">Asistent kupcu ništa nije obećao. Ako potvrdiš, prihvataš i ovo.</p>
      </div>
    ) : null;

  return (
    <div className="space-y-4 max-w-2xl animate-in">
      <Link href="/asistent" className="btn btn-ghost text-sm -ml-2">
        <ArrowLeft size={16} /> Na čekanju
      </Link>

      {/* ── Ko i kada ── */}
      <div className="card p-5" style={{ borderLeft: "4px solid var(--brand)" }}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="kicker">Nacrt iz poruka</div>
            <h2 className="text-2xl mt-1 break-words">{p?.kupac_ime || "Kupac bez imena"}</h2>
          </div>
          <span className="flex flex-wrap justify-end gap-1.5 shrink-0">
            {test && <span className="chip status-primljena">TEST</span>}
            <StatusOznaka status={status} />
          </span>
        </div>
        <div className="text-sm text-muted mt-2 flex flex-wrap gap-x-3 gap-y-0.5">
          {nacrt.stiglo && <span>Stiglo {nacrt.stiglo}</span>}
          {razgovor && <span>{razgovor.kanal === "instagram" ? `Instagram${razgovor.kupac_username ? ` · @${razgovor.kupac_username}` : ""}` : "test chat"}</span>}
          {nacrt.okvirna_cena != null && <span>okvirno {formatRSD(nacrt.okvirna_cena)}</span>}
        </div>
      </div>

      {/* ── Ishod ── */}
      {status === "potvrdjen" && (
        <div className="card p-5 space-y-3">
          <div className="flex items-center gap-2 font-extrabold text-ink">
            <Check size={18} style={{ color: "var(--brand)" }} />
            {potvrda ? `Porudžbina #${potvrda.redniBroj} je napravljena` : "Nacrt je potvrđen"}
          </div>
          {potvrda?.upozorenje && (
            <div role="alert" className="text-sm flex items-start gap-2" style={{ color: "var(--brand)" }}>
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              <span>{potvrda.upozorenje}</span>
            </div>
          )}
          {potvrda?.poruka && <PorukaKupcu tekst={potvrda.poruka} isporuka={potvrda.isporuka} />}
          {(potvrda?.orderId ?? nacrt.order_id) && (
            <Link href={`/porudzbine/${potvrda?.orderId ?? nacrt.order_id}`} className="btn btn-primary inline-flex">
              Otvori porudžbinu
            </Link>
          )}
        </div>
      )}

      {status === "odbijen" && (
        <div className="card p-5 space-y-3">
          <div className="flex items-center gap-2 font-extrabold text-ink">
            <X size={18} /> Nacrt je odbijen
          </div>
          {(odbijeno?.razlog ?? nacrt.razlog_odbijanja) && (
            <p className="text-sm">
              <span className="text-muted">Razlog:</span> {odbijeno?.razlog ?? nacrt.razlog_odbijanja}
            </p>
          )}
          {odbijeno?.poruka && <PorukaKupcu tekst={odbijeno.poruka} isporuka={odbijeno.isporuka} />}
        </div>
      )}

      {status === "istekao" && (
        <div className="card p-5 text-sm text-muted">Ovaj nacrt je istekao: niko ga nije potvrdio na vreme.</div>
      )}

      {status === "na_cekanju" && upozorenjeOdluke}

      {/* ── Prepiska ── */}
      {poruke.length > 0 && (
        <details className="card p-4" open={status === "na_cekanju"}>
          <summary className="cursor-pointer select-none font-extrabold text-ink flex items-center gap-2">
            <MessageCircle size={16} /> Prepiska sa kupcem
            <span className="text-xs font-normal text-muted">poslednjih {poruke.length}</span>
          </summary>
          <div className="mt-3 space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
            {poruke.map((m) =>
              m.smer === "sistem" ? (
                <div key={m.id} className="text-center text-xs text-muted px-6">{m.tekst}</div>
              ) : (
                <div key={m.id} className={`flex flex-col ${m.smer === "kupac" ? "items-start" : "items-end"}`}>
                  <span className="text-[10px] font-bold uppercase tracking-wide text-muted mb-0.5">
                    {m.smer === "kupac" ? "kupac" : m.smer === "bot" ? "asistent" : "ti"}
                  </span>
                  <div
                    className="max-w-[85%] rounded-2xl px-3.5 py-2 text-[15px] leading-snug whitespace-pre-wrap break-words"
                    style={
                      m.smer === "kupac"
                        ? { background: "var(--track)", color: "var(--ink)", borderBottomLeftRadius: 6 }
                        : { background: "var(--accent-100)", color: "var(--ink)", border: "1px solid var(--accent-300)", borderBottomRightRadius: 6 }
                    }
                  >
                    <PriloziPoruke slike={m.slike} prilozi={m.prilozi} imaTekst={m.tekst !== ""} />
                    {m.tekst}
                  </div>
                  {m.neposlato && <span className="text-[11px] font-bold mt-0.5" style={{ color: "var(--brand)" }}>nije poslato kupcu</span>}
                </div>
              )
            )}
          </div>
        </details>
      )}

      {/* ── Slike koje je kupac poslao ── */}
      {prilozi.length > 0 && (
        <div className="card p-4">
          <div className="label">Slike od kupca</div>
          {prilozi.some(jeVeza) ? (
            <div className="flex flex-wrap gap-2">
              {prilozi.filter(jeVeza).map((u, i) => (
                <a key={i} href={u} target="_blank" rel="noopener noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={u} alt={`Slika ${i + 1} od kupca`} referrerPolicy="no-referrer" className="h-28 rounded-[10px] border border-[var(--divider)] object-cover" />
                </a>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted">Kupac je poslao sliku ({prilozi.length}). U probi se slike ne čuvaju.</p>
          )}
        </div>
      )}

      {/* ── Dopuna iz prepiske (dogovor je nastavljen posle nacrta, ili završen ručno) ── */}
      {status === "na_cekanju" && !test && razgovor?.kanal === "instagram" && (
        <div className="card p-4 space-y-2">
          <div className="text-sm font-bold text-ink">Fale podaci iz razgovora?</div>
          <p className="text-sm text-muted">
            Ako je dogovor nastavljen posle ovog nacrta, ili je završen ručno, podaci mogu ponovo da se pročitaju iz cele prepiske. Ono što je
            izmenjeno u formi ispod, a nije potvrđeno, biće zamenjeno.
          </p>
          <button type="button" onClick={dopuniIzPrepiske} disabled={dopunjava} className="btn btn-secondary text-sm">
            {dopunjava ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />} {dopunjava ? "Čitam prepisku…" : "Dopuni iz prepiske"}
          </button>
          {dopunjeno && !dopunjava && (
            <div role="status" className="text-sm flex items-start gap-2 text-ink">
              <Check size={16} className="mt-0.5 shrink-0" style={{ color: "var(--brand)" }} />
              <span>Nacrt je dopunjen iz prepiske. Proveri podatke pre potvrde.</span>
            </div>
          )}
          {greskaDopune && (
            <div role="alert" className="text-sm flex items-start gap-2" style={{ color: "var(--brand)" }}>
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              <span>{greskaDopune}</span>
            </div>
          )}
        </div>
      )}

      {/* ── Nacrt: forma (čeka) ili sažetak (rešeno) ── */}
      {status === "na_cekanju" && order ? (
        <OrderForm
          key={nacrt.izmenjen}
          order={order}
          customers={customers}
          products={products}
          settings={settings}
          akcija={potvrdi}
          posleUspeha={osvezi}
          tekstDugmeta="Potvrdi porudžbinu"
          zakljucano={test ? "Ovo je nacrt iz test chata, pa ne može da postane porudžbina. Možeš da ga odbiješ ili da resetuješ test razgovor." : undefined}
          iznadDugmeta={upozorenjeOdluke}
        />
      ) : (
        p && <Sazetak podaci={p} okvirna={nacrt.okvirna_cena} />
      )}

      {status === "na_cekanju" && !order && (
        <div className="card p-5 text-sm text-muted">Ovaj nacrt nema čitljive podatke, pa ne može da se potvrdi. Možeš da ga odbiješ.</div>
      )}

      {status === "na_cekanju" && (
        <DrugeOdluke
          nacrtId={nacrt.id}
          razgovor={razgovor}
          odbijanje={odbijanje}
          onOdbijeno={(ishod) => {
            setOdbijeno(ishod);
            osvezi();
          }}
        />
      )}
    </div>
  );
}

function StatusOznaka({ status }: { status: StatusNacrta }) {
  if (status === "na_cekanju") {
    return (
      <span className="chip" style={{ background: "var(--brand)", color: "var(--brand-foreground)" }}>
        Čeka potvrdu
      </span>
    );
  }
  const naziv = status === "potvrdjen" ? "Potvrđen" : status === "odbijen" ? "Odbijen" : "Istekao";
  return <span className="chip status-primljena">{naziv}</span>;
}

// Poruka za kupca posle odluke. Na Instagramu se šalje sama; ako nije mogla da
// se pošalje, ekran kaže zašto i tekst može da se kopira i pošalje ručno.
const OPIS_ISPORUKE: Record<Isporuka, string> = {
  test_chat: "Upisana je u test chat, kao da je stigla kupcu.",
  poslato: "Poslata je kupcu u Instagram poruke.",
  prozor:
    "NIJE poslata: prošlo je više od 24 sata od poslednje poruke kupca, pa Instagram ne dozvoljava slanje iz aplikacije. Kopiraj je i pošalji ručno u Instagramu.",
  nema_veze: "NIJE poslata: Instagram nalog nije povezan (ili je veza istekla). Kopiraj je i pošalji ručno u Instagramu.",
  nije_poslato: "NIJE poslata: slanje preko Instagrama nije uspelo. Kopiraj je i pošalji ručno u Instagramu.",
  ceka_kanal: "Ovaj razgovor nema vezu ka kupcu. Kopiraj poruku i pošalji je ručno.",
};

function PorukaKupcu({ tekst, isporuka }: { tekst: string; isporuka: Isporuka }) {
  const [kopirano, setKopirano] = useState(false);
  const neposlata = isporuka !== "poslato" && isporuka !== "test_chat";
  async function kopiraj() {
    try {
      await navigator.clipboard.writeText(tekst);
      setKopirano(true);
      setTimeout(() => setKopirano(false), 2000);
    } catch {
      // bez dozvole za clipboard tekst ostaje na ekranu za ručno kopiranje
    }
  }
  return (
    <div>
      <div className="label">Poruka kupcu</div>
      <div className="rounded-[12px] p-3 text-[15px] leading-snug whitespace-pre-wrap break-words" style={{ background: "var(--track)" }}>
        {tekst}
      </div>
      <div className="flex items-center justify-between gap-3 mt-2">
        <p
          className={`text-xs ${neposlata ? "font-bold flex items-start gap-1.5" : "text-muted"}`}
          style={neposlata ? { color: "var(--brand)" } : undefined}
          role={neposlata ? "alert" : undefined}
        >
          {neposlata && <AlertTriangle size={14} className="mt-px shrink-0" />}
          <span>{OPIS_ISPORUKE[isporuka]}</span>
        </p>
        <button type="button" onClick={kopiraj} className="btn btn-secondary text-sm shrink-0">
          {kopirano ? <Check size={16} /> : <Copy size={16} />} {kopirano ? "Kopirano" : "Kopiraj"}
        </button>
      </div>
    </div>
  );
}

function Red({ naziv, children }: { naziv: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 text-sm">
      <span className="text-muted shrink-0">{naziv}</span>
      <span className="text-right break-words min-w-0">{children}</span>
    </div>
  );
}

// Šta je bilo u nacrtu (za potvrđene, odbijene i istekle — samo za čitanje).
function Sazetak({ podaci: p, okvirna }: { podaci: NacrtPodaci; okvirna: number | null }) {
  return (
    <div className="card p-5 space-y-2">
      <div className="label">Šta je bilo u nacrtu</div>
      <Red naziv="Kupac">{p.kupac_ime || "—"}</Red>
      {p.kupac_telefon && <Red naziv="Telefon">{p.kupac_telefon}</Red>}
      {(p.items ?? []).map((i, idx) => (
        <Red key={idx} naziv={idx === 0 ? "Proizvodi" : ""}>
          {i.naziv}
          {i.tezina_kg != null ? ` · ${i.tezina_kg} kg` : ""}
          {i.total != null ? ` · ${formatRSD(i.total)}` : ""}
        </Red>
      ))}
      <Red naziv="Isporuka">
        {p.datum_isporuke ? formatDatum(p.datum_isporuke) : "—"}
        {p.vreme_isporuke ? ` · ${p.vreme_isporuke}` : ""}
      </Red>
      <Red naziv="Način">{p.licno_preuzimanje ? "lično preuzimanje" : ["dostava", p.grad, p.adresa].filter(Boolean).join(", ")}</Red>
      {p.napomena && <Red naziv="Napomena">{p.napomena}</Red>}
      {(p.za_odluku ?? []).length > 0 && <Red naziv="Tražilo odluku">{p.za_odluku!.join(" ")}</Red>}
      {okvirna != null && <Red naziv="Okvirna cena">{formatRSD(okvirna)}</Red>}
    </div>
  );
}

// Odbij i Preuzmi razgovor — odluke koje ne prave porudžbinu.
function DrugeOdluke({
  nacrtId,
  razgovor,
  odbijanje,
  onOdbijeno,
}: {
  nacrtId: string;
  razgovor: RazgovorZaEkran | null;
  odbijanje: PorukeOdbijanja;
  onOdbijeno: (ishod: IshodOdbijanja) => void;
}) {
  const [otvoreno, setOtvoreno] = useState(false);
  const [razlog, setRazlog] = useState<RazlogOdbijanja>("datum");
  const [tekst, setTekst] = useState("");
  // Predlog poruke prati razlog dok ga korisnik ne izmeni ručno.
  const [rucnaPoruka, setRucnaPoruka] = useState<string | null>(null);
  const predlog = razlog === "datum" ? odbijanje.saTerminom : odbijanje.osnovna;
  const poruka = rucnaPoruka ?? predlog;
  const [rezim, setRezim] = useState<RezimRazgovora | null>(razgovor?.rezim ?? null);
  const [greska, setGreska] = useState<string | null>(null);
  const [radi, start] = useTransition();

  function odbij() {
    setGreska(null);
    start(async () => {
      try {
        const res = await odbijNacrtAction(nacrtId, { razlog, tekst, poruka });
        if (!res.ok) {
          setGreska(res.greska);
          return;
        }
        onOdbijeno(res.data);
      } catch (e) {
        setGreska(razumljivaPoruka(e));
      }
    });
  }

  function promeniRezim(novi: "ruzica" | "bot") {
    setGreska(null);
    start(async () => {
      try {
        const res = await rezimRazgovoraAction(nacrtId, novi);
        if (!res.ok) {
          setGreska(res.greska);
          return;
        }
        setRezim(res.data);
      } catch (e) {
        setGreska(razumljivaPoruka(e));
      }
    });
  }

  return (
    <div className="card p-5 space-y-4">
      <div className="font-extrabold text-ink">Druge odluke</div>

      {!otvoreno ? (
        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={() => setOtvoreno(true)} disabled={radi} className="btn btn-secondary">
            <X size={18} /> Odbij
          </button>
          {razgovor &&
            (rezim === "ruzica" ? (
              <button type="button" onClick={() => promeniRezim("bot")} disabled={radi} className="btn btn-secondary">
                {radi ? <Loader2 size={18} className="animate-spin" /> : <RotateCcw size={18} />} Vrati asistentu
              </button>
            ) : (
              <button type="button" onClick={() => promeniRezim("ruzica")} disabled={radi} className="btn btn-secondary">
                {radi ? <Loader2 size={18} className="animate-spin" /> : <Hand size={18} />} Preuzmi razgovor
              </button>
            ))}
        </div>
      ) : (
        <div className="space-y-3">
          <div>
            <div className="label">Zašto odbijaš?</div>
            <div className="flex flex-wrap gap-2">
              {RAZLOZI_ODBIJANJA.map((r) => (
                <button key={r.id} type="button" onClick={() => setRazlog(r.id)} className={`tag ${razlog === r.id ? "tag-active" : ""}`} aria-pressed={razlog === r.id}>
                  {r.naziv}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="label" htmlFor="razlog-tekst">
              {razlog === "drugo" ? "Razlog *" : "Beleška (samo za tebe, nije obavezno)"}
            </label>
            <input id="razlog-tekst" value={tekst} onChange={(e) => setTekst(e.target.value)} className="input" maxLength={500} />
          </div>
          <div>
            <label className="label" htmlFor="poruka-kupcu">Poruka kupcu</label>
            <textarea id="poruka-kupcu" value={poruka} onChange={(e) => setRucnaPoruka(e.target.value)} className="textarea" rows={4} maxLength={1500} />
            <p className="text-xs text-muted mt-1">
              Po tvom šablonu iz podešavanja{razlog === "datum" && odbijanje.saTerminom !== odbijanje.osnovna ? ", uz najbliži slobodan termin" : ""}. Možeš da je izmeniš; prazna znači da se kupcu ništa ne javlja.
            </p>
          </div>
          <div className="flex gap-3">
            <button type="button" onClick={odbij} disabled={radi} className="btn btn-primary flex-1">
              {radi ? <Loader2 size={18} className="animate-spin" /> : <X size={18} />} Odbij nacrt
            </button>
            <button type="button" onClick={() => setOtvoreno(false)} disabled={radi} className="btn btn-secondary">
              Nazad
            </button>
          </div>
        </div>
      )}

      {rezim === "ruzica" && !otvoreno && (
        <p className="text-sm text-muted">Razgovor vodiš ti: asistent u njemu više ne odgovara dok ga ne vratiš.</p>
      )}

      {greska && (
        <div role="alert" className="text-sm flex items-start gap-2" style={{ color: "var(--brand)" }}>
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>{greska}</span>
        </div>
      )}
    </div>
  );
}
