"use client";

import { useMemo, useRef, useState } from "react";
import {
  AlertTriangle, Check, ChevronDown, Clock, EyeOff, Loader2, MapPin, MessageCircle,
  MessageSquareText, Plus, Save, ScrollText, Trash2, Wallet, X,
} from "lucide-react";
import { sacuvajAsistentPodesavanjaAction } from "@/app/asistent/actions";
import {
  NAZIV_JEDINICE, OZNAKA_JEDINICE,
  type AsistentPodesavanja, type Jedinica, type RezimRada, type SirovUnosPodesavanja,
} from "@/lib/asistent/tipovi";
import { razumljivaPoruka } from "@/lib/greske";
import { formatNum, formatRSD } from "@/lib/format";
import {
  AlertDialog, AlertDialogContent, AlertDialogTitle, AlertDialogDescription,
  AlertDialogFooter, AlertDialogCancel,
} from "@/components/ui/alert-dialog";

// Ekran „Podešavanja“ asistenta: prekidač i radno vreme, katalog, pravila
// porudžbine, šabloni poruka i mesečni budžet. Sve se čuva jednim dugmetom;
// server proverava unos (src/lib/asistent/validacija.ts) i vraća jasnu poruku.

// Red kataloga u formi: brojevi su tekst dok se kucaju, `kljuc` je stabilan React key.
type Red = {
  kljuc: string;
  kategorija: string;
  naziv: string;
  cena: string;
  min: string;
  jedinica: Jedinica;
  aktivan: boolean;
  objave: string[]; // deljene objave vezane za proizvod (menjaju se na ekranu razgovora)
};

// Određen dan dostave u formi; `kljuc` je stabilan React key.
type RedTermina = { kljuc: string; datum: string; vazi_od: string; vazi_do: string; mesta: string[] };

type Forma = {
  ukljucen: boolean;
  rezim_rada: RezimRada;
  radno_od: string;
  radno_do: string;
  katalog: Red[];
  min_dana: string;
  kapacitet: string;
  gradovi: string[];
  termini: RedTermina[];
  adresa: string;
  pravila: string;
  poruka_potvrde: string;
  poruka_odbijanja: string;
  budzet: string;
};

const brojUTekst = (n: number): string => (n ? String(n).replace(".", ",") : "0");

// Sačuvani redovi dobijaju ključ po mestu ("s0", "s1"…); redovi dodati u formi
// dobijaju "n1", "n2"… pa se ključevi nikad ne sudaraju.
function uFormu(p: AsistentPodesavanja): Forma {
  return {
    ukljucen: p.ukljucen,
    rezim_rada: p.rezim_rada,
    radno_od: p.radno_od,
    radno_do: p.radno_do,
    katalog: p.katalog.map((k, i) => ({
      kljuc: `s${i}`,
      kategorija: k.kategorija,
      naziv: k.naziv,
      cena: brojUTekst(k.cena_po_kg),
      min: brojUTekst(k.min_kolicina),
      jedinica: k.jedinica,
      aktivan: k.aktivan,
      objave: k.objave ?? [],
    })),
    min_dana: String(p.min_dana_unapred),
    kapacitet: String(p.kapacitet_dnevno),
    gradovi: p.gradovi_dostave,
    termini: (p.termini_isporuke ?? []).map((t, i) => ({ kljuc: `s${i}`, datum: t.datum, vazi_od: t.vazi_od, vazi_do: t.vazi_do, mesta: t.mesta })),
    adresa: p.licno_preuzimanje_adresa,
    pravila: p.dodatna_pravila,
    poruka_potvrde: p.poruka_potvrde,
    poruka_odbijanja: p.poruka_odbijanja,
    budzet: brojUTekst(p.mesecni_budzet_usd),
  };
}

// Forma → ono što ide serveru (brojevi kao tekst; server ih čisti i proverava).
function uUnos(f: Forma): SirovUnosPodesavanja {
  return {
    ukljucen: f.ukljucen,
    rezim_rada: f.rezim_rada,
    radno_od: f.radno_od,
    radno_do: f.radno_do,
    katalog: f.katalog.map((r) => ({
      kategorija: r.kategorija,
      naziv: r.naziv,
      cena_po_kg: r.cena,
      min_kolicina: r.min,
      jedinica: r.jedinica,
      aktivan: r.aktivan,
      objave: r.objave,
    })),
    min_dana_unapred: f.min_dana,
    kapacitet_dnevno: f.kapacitet,
    gradovi_dostave: f.gradovi,
    termini_isporuke: f.termini.map((t) => ({ datum: t.datum, vazi_od: t.vazi_od, vazi_do: t.vazi_do, mesta: t.mesta })),
    licno_preuzimanje_adresa: f.adresa,
    dodatna_pravila: f.pravila,
    poruka_potvrde: f.poruka_potvrde,
    poruka_odbijanja: f.poruka_odbijanja,
    mesecni_budzet_usd: f.budzet,
  };
}

// Otisak sadržaja forme (bez React ključeva) — za „ima nesačuvanih izmena“.
const otisak = (f: Forma): string => JSON.stringify(uUnos(f));

function NaslovKartice({ ikona, children }: { ikona: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 text-ink font-semibold">
      <span className="text-[var(--brand)] flex">{ikona}</span> {children}
    </div>
  );
}

function Prekidac({ ukljuceno, onChange, oznaka }: { ukljuceno: boolean; onChange: (v: boolean) => void; oznaka: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={ukljuceno}
      aria-label={oznaka}
      onClick={() => onChange(!ukljuceno)}
      className="relative inline-flex h-8 w-14 shrink-0 rounded-full transition-colors cursor-pointer"
      style={{ background: ukljuceno ? "var(--brand)" : "var(--divider)" }}
    >
      <span
        className="absolute top-1 left-1 h-6 w-6 rounded-full bg-white shadow transition-transform"
        style={{ transform: ukljuceno ? "translateX(24px)" : "none" }}
      />
    </button>
  );
}

export function PodesavanjaForma({
  pocetno,
  potroseno,
  igPovezan = false,
}: {
  pocetno: AsistentPodesavanja;
  potroseno: number;
  igPovezan?: boolean; // Instagram nalog je povezan i poruke stižu
}) {
  const brojac = useRef(0); // za ključeve novih redova (koristi se samo u handlerima)

  const [f, setF] = useState<Forma>(() => uFormu(pocetno));
  const [sacuvano, setSacuvano] = useState<string>(() => otisak(uFormu(pocetno)));
  const [otvoren, setOtvoren] = useState<string | null>(null); // kljuc reda koji se menja
  const [zaBrisanje, setZaBrisanje] = useState<string | null>(null);
  const [noviGrad, setNoviGrad] = useState("");
  const brojacTermina = useRef(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [tone, setTone] = useState<"ok" | "warn">("ok");

  const imaIzmena = useMemo(() => otisak(f) !== sacuvano, [f, sacuvano]);
  const kategorije = useMemo(
    () => Array.from(new Set(f.katalog.map((r) => r.kategorija.trim()).filter(Boolean))),
    [f.katalog]
  );

  function izmeni(patch: Partial<Forma>) {
    setF((prev) => ({ ...prev, ...patch }));
    setMsg(null);
  }
  function izmeniRed(kljuc: string, patch: Partial<Red>) {
    setF((prev) => ({ ...prev, katalog: prev.katalog.map((r) => (r.kljuc === kljuc ? { ...r, ...patch } : r)) }));
    setMsg(null);
  }
  function dodajProizvod() {
    const kljuc = `n${++brojac.current}`;
    const poslednji = f.katalog[f.katalog.length - 1];
    setF((prev) => ({
      ...prev,
      katalog: [
        ...prev.katalog,
        // nov proizvod nasleđuje kategoriju i jedinicu prethodnog — najčešće se dodaje u nizu
        { kljuc, kategorija: poslednji?.kategorija ?? "", naziv: "", cena: "", min: "", jedinica: poslednji?.jedinica ?? "kg", aktivan: true, objave: [] },
      ],
    }));
    setOtvoren(kljuc);
    setMsg(null);
  }
  function obrisiRed(kljuc: string) {
    setF((prev) => ({ ...prev, katalog: prev.katalog.filter((r) => r.kljuc !== kljuc) }));
    setZaBrisanje(null);
    setOtvoren(null);
    setMsg(null);
  }
  function dodajGrad() {
    // dozvoli i više odjednom, odvojeno zarezom
    const novi = noviGrad
      .split(",")
      // odmah veliko početno slovo svake reči ("novi sad" → "Novi Sad"); server radi isto
      .map((g) => g.trim().replace(/\s+/g, " ").toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase()))
      .filter(Boolean);
    if (novi.length === 0) return;
    const postoji = new Set(f.gradovi.map((g) => g.toLowerCase()));
    const dodati = novi.filter((g) => !postoji.has(g.toLowerCase()));
    izmeni({ gradovi: [...f.gradovi, ...dodati] });
    setNoviGrad("");
  }

  function izmeniTermin(kljuc: string, patch: Partial<RedTermina>) {
    setF((prev) => ({ ...prev, termini: prev.termini.map((t) => (t.kljuc === kljuc ? { ...t, ...patch } : t)) }));
    setMsg(null);
  }
  function dodajTermin() {
    brojacTermina.current += 1;
    // period podrazumevano počinje danas; „važi do“ i dan dostave bira korisnica
    const d = new Date();
    const danas = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    izmeni({ termini: [...f.termini, { kljuc: `n${brojacTermina.current}`, datum: "", vazi_od: danas, vazi_do: "", mesta: [] }] });
  }

  async function sacuvaj() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await sacuvajAsistentPodesavanjaAction(uUnos(f));
      if (res.ok) {
        const nova = uFormu(res.data);
        setF(nova);
        setSacuvano(otisak(nova));
        setOtvoren(null);
        setTone("ok");
        setMsg("Sačuvano.");
      } else {
        setTone("warn");
        setMsg(`Nije sačuvano. ${res.greska}`);
      }
    } catch (err) {
      setTone("warn");
      setMsg(`Nije sačuvano. ${razumljivaPoruka(err)}`);
    } finally {
      setBusy(false);
    }
  }

  const budzet = parseFloat(f.budzet.replace(",", ".")) || 0;
  const udeo = budzet > 0 ? Math.min(100, Math.round((potroseno / budzet) * 100)) : 0;
  const redZaBrisanje = f.katalog.find((r) => r.kljuc === zaBrisanje);
  const brojSakrivenih = f.katalog.filter((r) => !r.aktivan).length;

  return (
    <div className="space-y-5">
      {/* ── Traka za čuvanje: vidi se čim nešto promeniš, gde god da si na strani ── */}
      {(imaIzmena || msg) && (
        <div
          className="card sticky top-[72px] z-20 px-4 py-3 flex items-center justify-between gap-3"
          style={{ borderLeft: `4px solid ${tone === "warn" && msg ? "#dc2626" : "var(--brand)"}` }}
          role="status"
        >
          <div className={`text-sm font-semibold flex items-start gap-1.5 ${msg && tone === "warn" ? "text-red-600" : "text-ink"}`}>
            {msg ? (
              <>
                {tone === "warn" ? <AlertTriangle size={16} className="mt-0.5 shrink-0" /> : <Check size={16} className="mt-0.5 shrink-0 text-[var(--brand)]" />}
                <span>{msg}</span>
              </>
            ) : (
              <span>Imaš izmene koje nisu sačuvane.</span>
            )}
          </div>
          {imaIzmena && (
            <button onClick={sacuvaj} disabled={busy} className="btn btn-primary text-sm shrink-0">
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Sačuvaj
            </button>
          )}
        </div>
      )}

      {/* ── Prekidač i radno vreme ── */}
      <div className="card p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <NaslovKartice ikona={<MessageCircle size={18} />}>Asistent za poruke</NaslovKartice>
          <Prekidac ukljuceno={f.ukljucen} onChange={(v) => izmeni({ ukljucen: v })} oznaka="Asistent uključen" />
        </div>
        <p className="text-sm text-muted -mt-2">
          {!igPovezan ? (
            <>
              {f.ukljucen ? "Uključen." : "Isključen."} Instagram još nije povezan, pa asistent za sada ne piše kupcima.
              Katalog i pravila možeš da pripremiš unapred.
            </>
          ) : f.ukljucen ? (
            <>Uključen. Asistent odgovara kupcima na Instagramu.</>
          ) : (
            <>Isključen. Poruke kupaca i dalje stižu u Razgovore, ali asistent na njih ne odgovara.</>
          )}
        </p>

        <div className="space-y-2">
          <div className="label">Kada odgovara</div>
          <div className="seg max-[520px]:flex">
            {([
              ["van_radnog_vremena", "Van radnog vremena"],
              ["uvek", "Uvek"],
            ] as const).map(([v, tekst]) => (
              <button
                key={v}
                type="button"
                onClick={() => izmeni({ rezim_rada: v })}
                className={`seg-opt max-[520px]:flex-1 ${f.rezim_rada === v ? "active" : ""}`}
              >
                {tekst}
              </button>
            ))}
          </div>
          <p className="text-sm text-muted">
            {f.rezim_rada === "uvek"
              ? "Asistent odgovara u bilo koje doba."
              : "U radno vreme na poruke odgovaraš ti, a asistent preuzima van njega."}
          </p>
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-ink">
            <Clock size={15} className="text-[var(--brand)]" /> Radno vreme
          </div>
          <div className="grid grid-cols-2 gap-4 max-w-sm">
            <div>
              <label className="label" htmlFor="radno_od">Od</label>
              <input id="radno_od" type="time" className="input" value={f.radno_od} onChange={(e) => izmeni({ radno_od: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="radno_do">Do</label>
              <input id="radno_do" type="time" className="input" value={f.radno_do} onChange={(e) => izmeni({ radno_do: e.target.value })} />
            </div>
          </div>
          <p className="text-sm text-muted">Po radnom vremenu kupac saznaje i kada da očekuje potvrdu porudžbine.</p>
        </div>
      </div>

      {/* ── Katalog ── */}
      <div className="card p-5 space-y-3">
        <NaslovKartice ikona={<ScrollText size={18} />}>Katalog</NaslovKartice>
        <p className="text-sm text-muted -mt-1">
          Asistent kupcima nudi samo ono što je ovde upisano, po ovim cenama i sa ovim najmanjim količinama.
          Najmanja količina važi kad kupac poručuje samo taj proizvod. U porudžbini sa više proizvoda na kilogram
          dovoljno je da cela porudžbina ima bar toliko kilograma.
        </p>

        {f.katalog.length === 0 ? (
          <div className="rounded-[10px] px-4 py-6 text-center text-sm text-muted" style={{ background: "var(--track)" }}>
            Katalog je prazan. Dodaj proizvode koje primaš kao porudžbinu.
          </div>
        ) : (
          <ul className="divide-y" style={{ borderColor: "var(--divider-1)" }}>
            {f.katalog.map((r) => {
              const jeOtvoren = otvoren === r.kljuc;
              const cena = parseFloat(r.cena.replace(/\./g, "").replace(",", "."));
              const sazetak = [
                r.kategorija.trim() || "Bez kategorije",
                isNaN(cena) ? "bez cene" : `${formatRSD(cena)} / ${NAZIV_JEDINICE[r.jedinica]}`,
                r.min.trim() ? `najmanje ${r.min.trim()} ${OZNAKA_JEDINICE[r.jedinica]}` : null,
              ].filter(Boolean).join(" · ");
              return (
                <li key={r.kljuc} style={{ borderColor: "var(--divider-1)" }}>
                  <button
                    type="button"
                    onClick={() => setOtvoren(jeOtvoren ? null : r.kljuc)}
                    aria-expanded={jeOtvoren}
                    className="w-full flex items-center gap-3 py-3 text-left cursor-pointer"
                  >
                    <span className="flex-1 min-w-0">
                      <span className={`block font-bold truncate ${r.aktivan ? "text-ink" : "text-muted"}`}>
                        {r.naziv.trim() || "Nov proizvod"}
                      </span>
                      <span className="block text-xs text-muted truncate">{sazetak}</span>
                    </span>
                    {!r.aktivan && (
                      <span className="chip shrink-0" style={{ background: "var(--track)", color: "var(--neutral-700)" }}>
                        <EyeOff size={12} /> Sakriven
                      </span>
                    )}
                    <ChevronDown size={18} className={`shrink-0 text-muted transition-transform ${jeOtvoren ? "rotate-180" : ""}`} />
                  </button>

                  {jeOtvoren && (
                    <div className="pb-4 space-y-3">
                      <div className="grid sm:grid-cols-2 gap-3">
                        <div>
                          <label className="label" htmlFor={`naziv-${r.kljuc}`}>Naziv proizvoda</label>
                          <input id={`naziv-${r.kljuc}`} className="input" value={r.naziv} placeholder="npr. Reforma"
                            onChange={(e) => izmeniRed(r.kljuc, { naziv: e.target.value })} />
                        </div>
                        <div>
                          <label className="label" htmlFor={`kat-${r.kljuc}`}>Kategorija</label>
                          <input id={`kat-${r.kljuc}`} className="input" value={r.kategorija} placeholder="npr. Klasične torte"
                            list="asistent-kategorije" onChange={(e) => izmeniRed(r.kljuc, { kategorija: e.target.value })} />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="label" htmlFor={`cena-${r.kljuc}`}>Cena (RSD / {NAZIV_JEDINICE[r.jedinica]})</label>
                          <input id={`cena-${r.kljuc}`} className="input" inputMode="decimal" value={r.cena}
                            onChange={(e) => izmeniRed(r.kljuc, { cena: e.target.value })} />
                        </div>
                        <div>
                          <label className="label" htmlFor={`min-${r.kljuc}`}>Najmanje ({OZNAKA_JEDINICE[r.jedinica]})</label>
                          <input id={`min-${r.kljuc}`} className="input" inputMode="decimal" value={r.min}
                            onChange={(e) => izmeniRed(r.kljuc, { min: e.target.value })} />
                        </div>
                        <div className="col-span-2 sm:col-span-1">
                          <div className="label">Prodaje se na</div>
                          <div className="seg flex">
                            {([["kg", "Kilogram"], ["box", "Kutiju"], ["kom", "Komad"]] as const).map(([v, tekst]) => (
                              <button key={v} type="button" onClick={() => izmeniRed(r.kljuc, { jedinica: v })}
                                className={`seg-opt flex-1 ${r.jedinica === v ? "active" : ""}`}>
                                {tekst}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-3 flex-wrap">
                        <label className="flex items-center gap-2.5 cursor-pointer text-sm font-semibold text-ink">
                          <input type="checkbox" className="w-5 h-5 accent-[var(--brand)]" checked={r.aktivan}
                            onChange={(e) => izmeniRed(r.kljuc, { aktivan: e.target.checked })} />
                          Asistent nudi ovaj proizvod
                        </label>
                        <button type="button" onClick={() => setZaBrisanje(r.kljuc)} className="btn btn-ghost text-sm text-[var(--brand)]">
                          <Trash2 size={16} /> Obriši
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <datalist id="asistent-kategorije">
          {kategorije.map((k) => <option key={k} value={k} />)}
        </datalist>

        <div className="flex items-center justify-between gap-3 flex-wrap">
          <button type="button" onClick={dodajProizvod} className="btn btn-secondary text-sm">
            <Plus size={16} /> Dodaj proizvod
          </button>
          {f.katalog.length > 0 && (
            <span className="text-xs text-muted">
              {f.katalog.length} proizvoda{brojSakrivenih > 0 ? `, sakriveno ${brojSakrivenih}` : ""}
            </span>
          )}
        </div>
      </div>

      {/* ── Pravila porudžbine ── */}
      <div className="card p-5 space-y-4">
        <NaslovKartice ikona={<MapPin size={18} />}>Pravila porudžbine</NaslovKartice>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="label" htmlFor="min_dana">Najmanje dana unapred</label>
            <input id="min_dana" className="input" inputMode="numeric" value={f.min_dana} onChange={(e) => izmeni({ min_dana: e.target.value })} />
            <p className="text-xs text-muted mt-1">
              Redovan rok. Kraći rok asistent ne odbija: šalje ti ga kao zahtev uz nacrt, a ti odlučuješ.
            </p>
          </div>
          <div>
            <label className="label" htmlFor="kapacitet">Najviše porudžbina po danu</label>
            <input id="kapacitet" className="input" inputMode="numeric" value={f.kapacitet} onChange={(e) => izmeni({ kapacitet: e.target.value })} />
            <p className="text-xs text-muted mt-1">Upiši 0 ako ne želiš ograničenje.</p>
          </div>
        </div>

        <div className="space-y-2">
          <div className="label">Gradovi u koje dostavljaš</div>
          <p className="text-xs text-muted">
            Za mesto koje nije na spisku asistent ne obećava dostavu: šalje ti zahtev uz nacrt, a ti odlučuješ.
          </p>
          {f.gradovi.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {f.gradovi.map((g) => (
                <span key={g} className="tag" style={{ cursor: "default" }}>
                  {g}
                  <button type="button" aria-label={`Ukloni ${g}`} className="cursor-pointer -mr-1 p-0.5"
                    onClick={() => izmeni({
                      gradovi: f.gradovi.filter((x) => x !== g),
                      termini: f.termini.map((t) => ({ ...t, mesta: t.mesta.filter((x) => x !== g) })),
                    })}>
                    <X size={14} />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted">Nema gradova. Asistent će nuditi samo lično preuzimanje.</p>
          )}
          <div className="flex gap-2 max-w-sm">
            <input className="input" placeholder="npr. Novi Sad" value={noviGrad} aria-label="Novi grad"
              onChange={(e) => setNoviGrad(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); dodajGrad(); } }} />
            <button type="button" onClick={dodajGrad} className="btn btn-secondary text-sm shrink-0">
              <Plus size={16} /> Dodaj
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <div className="label">Određeni dani dostave</div>
          <p className="text-xs text-muted">
            Pred slavu ili praznik: za izabrana mesta dostava ide samo jednog dana. Asistent kupcu sam kaže taj dan i ne prihvata
            drugi datum u tom periodu. Lično preuzimanje, ostala mesta i datumi van perioda idu po redovnim pravilima.
          </p>
          {f.termini.map((t, i) => (
            <div key={t.kljuc} className="rounded-[10px] p-3 space-y-3" style={{ border: "1px solid var(--divider)" }}>
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="label" htmlFor={`termin-datum-${t.kljuc}`}>Dan dostave</label>
                  <input id={`termin-datum-${t.kljuc}`} type="date" className="input w-full" value={t.datum}
                    onChange={(e) => izmeniTermin(t.kljuc, { datum: e.target.value })} />
                </div>
                <div>
                  <label className="label" htmlFor={`termin-od-${t.kljuc}`}>Važi za datume od</label>
                  <input id={`termin-od-${t.kljuc}`} type="date" className="input w-full" value={t.vazi_od}
                    onChange={(e) => izmeniTermin(t.kljuc, { vazi_od: e.target.value })} />
                </div>
                <div>
                  <label className="label" htmlFor={`termin-do-${t.kljuc}`}>do</label>
                  <input id={`termin-do-${t.kljuc}`} type="date" className="input w-full" value={t.vazi_do}
                    onChange={(e) => izmeniTermin(t.kljuc, { vazi_do: e.target.value })} />
                </div>
              </div>
              <div>
                <div className="text-xs text-muted mb-1.5">Mesta za koja važi (dodirni da izabereš)</div>
                {f.gradovi.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {f.gradovi.map((g) => {
                      const izabran = t.mesta.includes(g);
                      return (
                        <button key={g} type="button" aria-pressed={izabran} className={`tag ${izabran ? "tag-active" : ""}`}
                          onClick={() => izmeniTermin(t.kljuc, { mesta: izabran ? t.mesta.filter((x) => x !== g) : [...t.mesta, g] })}>
                          {g}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-sm text-muted">Prvo dodaj gradove u koje dostavljaš.</p>
                )}
              </div>
              <button type="button" className="btn btn-ghost text-sm text-[var(--brand)]" aria-label={`Obriši dan dostave ${i + 1}`}
                onClick={() => izmeni({ termini: f.termini.filter((x) => x.kljuc !== t.kljuc) })}>
                <Trash2 size={15} /> Obriši
              </button>
            </div>
          ))}
          <button type="button" onClick={dodajTermin} className="btn btn-secondary text-sm">
            <Plus size={16} /> Dodaj dan dostave
          </button>
        </div>

        <div>
          <label className="label" htmlFor="adresa">Mesto ličnog preuzimanja</label>
          <input id="adresa" className="input" value={f.adresa} placeholder="npr. Inđija" onChange={(e) => izmeni({ adresa: e.target.value })} />
          <p className="text-xs text-muted mt-1">
            Asistent kupcu šalje tačno ono što ovde piše, kad kupac izabere lično preuzimanje. Upiši samo mesto ako ulicu i broj
            ne treba da dobije svako ko pošalje poruku; tačnu adresu tada šalješ ti, uz potvrdu porudžbine.
          </p>
        </div>

        <div>
          <label className="label" htmlFor="pravila">Dodatna pravila</label>
          <textarea id="pravila" className="textarea" rows={4} value={f.pravila} placeholder="npr. Ne radimo torte sa fondanom."
            onChange={(e) => izmeni({ pravila: e.target.value })} />
          <p className="text-xs text-muted mt-1">Napiši svojim rečima šta asistent treba da zna. Drži se ovoga u svakom razgovoru.</p>
        </div>
      </div>

      {/* ── Poruke kupcu ── */}
      <div className="card p-5 space-y-4">
        <NaslovKartice ikona={<MessageSquareText size={18} />}>Poruke kupcu</NaslovKartice>
        <p className="text-sm text-muted -mt-2">
          Šalju se kad potvrdiš ili odbiješ porudžbinu. Umesto <b>{"{ime}"}</b>, <b>{"{datum}"}</b> i <b>{"{proizvod}"}</b> upisuju se podaci iz porudžbine.
          {" "}Ime se upisuje onako kako stoji u porudžbini, bez promene padeža („Pera“, ne „Pero“), pa ga ne stavljaj u obraćanje kao „Poštovani {"{ime}"}“.
        </p>
        <div>
          <label className="label" htmlFor="poruka_potvrde">Kad potvrdiš porudžbinu</label>
          <textarea id="poruka_potvrde" className="textarea" rows={3} value={f.poruka_potvrde} onChange={(e) => izmeni({ poruka_potvrde: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="poruka_odbijanja">Kad odbiješ porudžbinu</label>
          <textarea id="poruka_odbijanja" className="textarea" rows={3} value={f.poruka_odbijanja} onChange={(e) => izmeni({ poruka_odbijanja: e.target.value })} />
        </div>
      </div>

      {/* ── Budžet ── */}
      <div className="card p-5 space-y-3">
        <NaslovKartice ikona={<Wallet size={18} />}>Mesečni budžet</NaslovKartice>
        <p className="text-sm text-muted -mt-1">
          Svaki odgovor asistenta košta po malo. Kad se budžet potroši, asistent staje do kraja meseca i na poruke odgovaraš ti.
        </p>
        <div className="max-w-[200px]">
          <label className="label" htmlFor="budzet">Budžet (USD mesečno)</label>
          <input id="budzet" className="input" inputMode="decimal" value={f.budzet} onChange={(e) => izmeni({ budzet: e.target.value })} />
        </div>
        <div>
          <div className="flex items-baseline justify-between text-sm">
            <span className="text-muted">Potrošeno ovog meseca</span>
            <span className="font-bold text-ink">
              {formatNum(potroseno)} USD{budzet > 0 ? ` od ${formatNum(budzet)}` : ""}
            </span>
          </div>
          <div className="mt-1.5 h-2 rounded-full overflow-hidden" style={{ background: "var(--track)" }}
            role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={udeo} aria-label="Potrošeno od budžeta">
            <div className="h-full rounded-full" style={{ width: `${udeo}%`, background: "var(--brand)" }} />
          </div>
        </div>
      </div>

      <button onClick={sacuvaj} disabled={busy || !imaIzmena} className="btn btn-primary w-full sm:w-auto disabled:opacity-50 disabled:cursor-default">
        {busy ? <Loader2 size={18} className="animate-spin" /> : <Save size={18} />}
        {imaIzmena ? "Sačuvaj podešavanja" : "Sve je sačuvano"}
      </button>

      {/* ── Potvrda brisanja proizvoda ── */}
      <AlertDialog open={zaBrisanje !== null} onOpenChange={(o) => { if (!o) setZaBrisanje(null); }}>
        <AlertDialogContent>
          <AlertDialogTitle>Obriši proizvod?</AlertDialogTitle>
          <AlertDialogDescription>
            „{redZaBrisanje?.naziv.trim() || "Nov proizvod"}“ se uklanja iz kataloga. Ako želiš samo da ga asistent
            privremeno ne nudi, isključi „Asistent nudi ovaj proizvod“.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel render={<button className="btn btn-secondary">Otkaži</button>} />
            <button onClick={() => zaBrisanje && obrisiRed(zaBrisanje)} className="btn btn-primary">
              <Trash2 size={18} /> Obriši
            </button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
