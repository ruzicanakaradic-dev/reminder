import Link from "next/link";
import { ArrowRight, MessageCircle } from "lucide-react";
import type { NacrtSaRazgovorom } from "@/lib/asistent/nacrti";
import type { PredatRazgovor } from "@/lib/asistent/razgovori";
import { NacrtKartica } from "@/components/asistent/NacrtKartica";
import { PredatRazgovorKartica } from "@/components/asistent/PredatRazgovorKartica";

// „2 porudžbine čekaju“, „5 porudžbina čeka“ …
function cekaTekst(n: number): string {
  const j = n % 10;
  const d = n % 100;
  if (j === 1 && d !== 11) return `${n} porudžbina iz poruka čeka tvoju potvrdu`;
  if (j >= 2 && j <= 4 && (d < 12 || d > 14)) return `${n} porudžbine iz poruka čekaju tvoju potvrdu`;
  return `${n} porudžbina iz poruka čeka tvoju potvrdu`;
}

// „1 razgovor koji ti je asistent predao čeka tvoj odgovor“, „3 razgovora …“
function predatiTekst(n: number): string {
  const j = n % 10;
  const d = n % 100;
  if (j === 1 && d !== 11) return `${n} razgovor koji ti je asistent predao čeka tebe`;
  if (j >= 2 && j <= 4 && (d < 12 || d > 14)) return `${n} razgovora koje ti je asistent predao čekaju tebe`;
  return `${n} razgovora koje ti je asistent predao čeka tebe`;
}

// Sekcija na samom vrhu ekrana „Danas“: samo ono iz poruka što čeka vlasnicu.
// 1) razgovori koje joj je asistent predao, a ona ih još nije prihvatila,
//    odgovorila ili odbila (`predatiCekaju`);
// 2) nacrti koji ČEKAJU potvrdu (uz njih i šta traži odluku).
// Potvrđen nacrt je obična porudžbina i stoji među ostalima (Za danas, Naredne),
// kao da ju je vlasnica unela ručno. Kad ništa ne čeka, sekcije nema.
export function AsistentNaDanas({
  predati,
  cekaju,
  naCekanju,
}: {
  predati: PredatRazgovor[];
  cekaju: NacrtSaRazgovorom[];
  naCekanju: number; // pravi nacrti (bez test)
}) {
  if (predati.length === 0 && cekaju.length === 0) return null;

  return (
    <section
      aria-label="Čeka tebe"
      className="rounded-[16px] p-4 space-y-4"
      style={{ background: "var(--accent-100)", border: "2px solid var(--brand)" }}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-[17px] font-extrabold m-0" style={{ color: "var(--brand)" }}>
          <MessageCircle size={20} className="shrink-0" /> Iz poruka: čeka tebe
        </h2>
        <Link href="/asistent" className="btn btn-ghost text-sm shrink-0 !px-2">
          Asistent <ArrowRight size={16} />
        </Link>
      </div>

      {predati.length > 0 && (
        <div className="space-y-2.5">
          <div className="text-sm font-extrabold text-ink">{predatiTekst(predati.length)}</div>
          <div className="grid grid-cols-1 min-[861px]:grid-cols-2 gap-3">
            {predati.map((p) => (
              <PredatRazgovorKartica key={p.razgovor.id} predat={p} />
            ))}
          </div>
        </div>
      )}

      {cekaju.length > 0 && (
        <div className="space-y-2.5">
          <div className="text-sm font-extrabold text-ink">
            {naCekanju > 0 ? cekaTekst(naCekanju) : "Nacrt iz test chata čeka da ga pregledaš"}
          </div>
          <div className="grid grid-cols-1 min-[861px]:grid-cols-2 gap-3">
            {cekaju.map((z) => (
              <NacrtKartica key={z.nacrt.id} nacrt={z.nacrt} test={z.test} kanal={z.razgovor?.kanal ?? null} />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
