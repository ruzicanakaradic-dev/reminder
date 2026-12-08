"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { AlertTriangle, CheckCircle2, Link2, Loader2, Unlink } from "lucide-react";
import { prekiniIgVezuAction } from "@/app/asistent/actions";
import { formatDatum } from "@/lib/format";
import { razumljivaPoruka } from "@/lib/greske";

// Veza sa Instagram nalogom (tab Podešavanja). Ekran vidi samo status veze —
// token ostaje na serveru. Povezivanje ide preko Instagrama (OAuth): dugme
// vodi na /api/asistent/instagram/connect.

export type IgVezaZaEkran = {
  podesen: boolean; // server ima Meta ključeve
  povezan: boolean;
  ig_username: string | null;
  token_istice: string | null; // YYYY-MM-DD
  istekao: boolean;
  webhook_aktivan: boolean;
};

// Ishod povratka sa Instagrama (?ig=… u adresi).
const ISHODI: Record<string, { ok: boolean; tekst: string }> = {
  ok: { ok: true, tekst: "Instagram nalog je povezan." },
  ok_bez_webhooka: {
    ok: false,
    tekst: "Nalog je povezan, ali prijem poruka još nije uključen kod Instagrama. Pokušaj da ga povežeš ponovo; ako se ponovi, javi podršci.",
  },
  odbijeno: { ok: false, tekst: "Povezivanje je otkazano na Instagramu." },
  dozvole: { ok: false, tekst: "Instagram nije dao dozvolu za poruke. Pokušaj ponovo i ostavi uključene sve tražene dozvole." },
  zauzet: { ok: false, tekst: "Ovaj Instagram nalog je već povezan sa drugim nalogom u aplikaciji." },
  state: { ok: false, tekst: "Povezivanje nije prošlo bezbednosnu proveru (isteklo je ili je pokrenuto u drugom pregledaču). Pokušaj ponovo." },
  prijava: { ok: false, tekst: "Prijava je istekla tokom povezivanja. Prijavi se i pokušaj ponovo." },
  nije_podeseno: { ok: false, tekst: "Server još nije podešen za Instagram." },
  nema_asistenta: { ok: false, tekst: "Asistent još nije omogućen za ovaj nalog." },
  greska: { ok: false, tekst: "Povezivanje nije uspelo. Pokušaj ponovo za koji minut." },
};

export function InstagramVeza({ veza, ishod }: { veza: IgVezaZaEkran; ishod: string | null }) {
  const router = useRouter();
  const [potvrdi, setPotvrdi] = useState(false);
  const [greska, setGreska] = useState<string | null>(null);
  const [radi, start] = useTransition();
  const poruka = ishod ? ISHODI[ishod] ?? null : null;

  function prekini() {
    setGreska(null);
    start(async () => {
      try {
        const res = await prekiniIgVezuAction();
        if (!res.ok) return setGreska(res.greska);
        setPotvrdi(false);
        router.replace("/asistent?tab=podesavanja");
        router.refresh();
      } catch (e) {
        setGreska(razumljivaPoruka(e));
      }
    });
  }

  const neRadi = veza.povezan && (veza.istekao || !veza.webhook_aktivan);

  return (
    <section className="card p-5 space-y-3" aria-labelledby="ig-veza-naslov">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="ig-veza-naslov" className="font-extrabold text-ink">Instagram</h2>
          <p className="text-sm text-muted">Nalog sa kog asistent prima i šalje poruke kupcima.</p>
        </div>
        {veza.povezan && <span className={`chip ${neRadi ? "status-primljena" : "status-zavrseno"}`}>{neRadi ? "Ne radi" : "Povezan"}</span>}
      </div>

      {poruka && (
        <div role={poruka.ok ? "status" : "alert"} className="text-sm flex items-start gap-2" style={{ color: poruka.ok ? "var(--ink)" : "var(--brand)" }}>
          {poruka.ok ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <AlertTriangle size={16} className="mt-0.5 shrink-0" />}
          <span>{poruka.tekst}</span>
        </div>
      )}

      {!veza.povezan ? (
        veza.podesen ? (
          <>
            <p className="text-sm text-muted">
              Otvoriće se Instagram, gde odobravaš pristup porukama. Nalog mora biti profesionalni (biznis ili kreator). Asistent i dalje odgovara
              samo kad je uključen u podešavanjima ispod.
            </p>
            {/* obična veza, ne <Link>: ruta preusmerava na instagram.com */}
            <a href="/api/asistent/instagram/connect" className="btn btn-primary inline-flex">
              <Link2 size={18} /> Poveži Instagram
            </a>
          </>
        ) : (
          <p className="text-sm text-muted">Povezivanje sa Instagramom još nije podešeno na serveru. Do tada asistent radi samo u test chatu.</p>
        )
      ) : (
        <>
          <dl className="text-sm grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted">Nalog</dt>
            <dd className="font-bold break-words">{veza.ig_username ? `@${veza.ig_username}` : "povezan"}</dd>
            <dt className="text-muted">Pristup važi do</dt>
            <dd>{veza.token_istice ? formatDatum(veza.token_istice) : "nepoznato"}</dd>
            <dt className="text-muted">Prijem poruka</dt>
            <dd>{veza.webhook_aktivan && !veza.istekao ? "uključen" : "ne radi"}</dd>
          </dl>
          <p className="text-xs text-muted">
            {veza.istekao
              ? "Pristup je istekao. Poveži nalog ponovo da bi asistent mogao da odgovara."
              : !veza.webhook_aktivan
                ? "Instagram ne šalje poruke aplikaciji. Poveži nalog ponovo."
                : "Pristup se produžava sam, pre isteka."}
          </p>
          <div className="flex flex-wrap gap-2">
            {veza.podesen && (
              <a href="/api/asistent/instagram/connect" className={`btn ${neRadi ? "btn-primary" : "btn-secondary"} text-sm inline-flex`}>
                <Link2 size={16} /> Poveži ponovo
              </a>
            )}
            {!potvrdi ? (
              <button type="button" onClick={() => setPotvrdi(true)} disabled={radi} className="btn btn-secondary text-sm">
                <Unlink size={16} /> Prekini vezu
              </button>
            ) : (
              <>
                <button type="button" onClick={prekini} disabled={radi} className="btn btn-primary text-sm">
                  {radi ? <Loader2 size={16} className="animate-spin" /> : <Unlink size={16} />} Da, prekini vezu
                </button>
                <button type="button" onClick={() => setPotvrdi(false)} disabled={radi} className="btn btn-secondary text-sm">
                  Odustani
                </button>
              </>
            )}
          </div>
          {potvrdi && <p className="text-xs text-muted">Asistent posle toga ne prima ni ne šalje poruke. Razgovori i nacrti ostaju sačuvani.</p>}
        </>
      )}

      {greska && (
        <div role="alert" className="text-sm flex items-start gap-2" style={{ color: "var(--brand)" }}>
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>{greska}</span>
        </div>
      )}
    </section>
  );
}
