import Link from "next/link";
import { ArrowRight, MessageCircle } from "lucide-react";
import type { Order } from "@/lib/types";
import type { NacrtSaRazgovorom } from "@/lib/asistent/nacrti";
import { OrderCard } from "@/components/OrderCard";
import { NacrtKartica } from "@/components/asistent/NacrtKartica";

// „2 porudžbine čekaju“, „5 porudžbina čeka“ …
function cekaTekst(n: number): string {
  const j = n % 10;
  const d = n % 100;
  if (j === 1 && d !== 11) return `${n} porudžbina iz poruka čeka tvoju potvrdu`;
  if (j >= 2 && j <= 4 && (d < 12 || d > 14)) return `${n} porudžbine iz poruka čekaju tvoju potvrdu`;
  return `${n} porudžbina iz poruka čeka tvoju potvrdu`;
}

// Sekcija na vrhu ekrana „Danas“: sve što je stiglo preko asistenta.
//   1) nacrti koji ČEKAJU potvrdu i pregled (istaknuti; uz njih i šta traži odluku),
//   2) porudžbine koje su iz nacrta već potvrđene, a još nisu isporučene.
// Kad nema ni jednog ni drugog, sekcije nema — ekran izgleda kao i pre.
export function AsistentNaDanas({
  cekaju,
  naCekanju,
  potvrdjene,
}: {
  cekaju: NacrtSaRazgovorom[];
  naCekanju: number; // pravi nacrti (bez test)
  potvrdjene: Order[];
}) {
  if (cekaju.length === 0 && potvrdjene.length === 0) return null;

  return (
    <section
      aria-label="Porudžbine iz poruka"
      className="rounded-[16px] p-4 space-y-4"
      style={{ background: "var(--accent-100)", border: "2px solid var(--brand)" }}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-[17px] font-extrabold m-0" style={{ color: "var(--brand)" }}>
          <MessageCircle size={20} className="shrink-0" /> Porudžbine iz poruka
        </h2>
        <Link href="/asistent" className="btn btn-ghost text-sm shrink-0 !px-2">
          Asistent <ArrowRight size={16} />
        </Link>
      </div>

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

      {potvrdjene.length > 0 && (
        <div className="space-y-2.5">
          <div className="text-sm font-extrabold text-ink">Potvrđene, još nisu isporučene</div>
          <div className="grid grid-cols-1 min-[861px]:grid-cols-2 gap-3">
            {potvrdjene.map((o) => (
              <OrderCard key={o.id} order={o} />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
