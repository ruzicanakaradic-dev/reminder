import Link from "next/link";
import { Hand } from "lucide-react";
import type { PredatRazgovor } from "@/lib/asistent/razgovori";
import { preKoliko } from "@/lib/asistent/nacrt-pravila";
import { nazivKupca } from "@/components/asistent/RazgovorKartica";

// Razgovor koji je asistent predao vlasnici i koji čeka nju (vrh ekrana „Danas“).
// Ceo red vodi na prepisku, gde ga prihvata (Napravi nacrt → potvrda), odgovara
// kupcu ili ga odbija.
export function PredatRazgovorKartica({ predat }: { predat: PredatRazgovor }) {
  const { razgovor, razlog, predatoU, kupacPonovo, poslednjaKupca } = predat;

  return (
    <Link
      href={`/asistent/razgovor/${razgovor.id}`}
      className="card animate-in flex flex-col gap-1.5 p-3.5"
      style={{ borderLeft: "4px solid var(--brand)" }}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-[16px] font-extrabold leading-tight break-words">{nazivKupca(razgovor)}</span>
        <span className="chip shrink-0" style={{ background: "var(--brand)", color: "var(--brand-foreground)" }}>
          Čeka tebe
        </span>
      </div>
      <div className="text-[13px] font-bold flex items-start gap-1.5" style={{ color: "var(--brand)" }}>
        <Hand size={14} className="mt-px shrink-0" />
        <span>
          {kupacPonovo ? "Kupac je ponovo pisao. " : ""}Asistent ti je predao razgovor: {razlog}
        </span>
      </div>
      {poslednjaKupca && <div className="text-[14px] line-clamp-2 break-words">„{poslednjaKupca}“</div>}
      <div className="text-[12px] text-muted">
        Prihvati, odgovori ili odbij · predato {preKoliko(predatoU)} · Instagram
      </div>
    </Link>
  );
}
