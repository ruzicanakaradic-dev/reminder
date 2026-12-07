import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import type { Kanal, Nacrt } from "@/lib/asistent/tipovi";
import { preKoliko } from "@/lib/asistent/nacrt-pravila";
import { formatDatum, formatRSD } from "@/lib/format";

// Nacrt koji čeka odluku (tab „Na čekanju“ i sekcija na ekranu „Danas“).
// Ceo red vodi na ekran nacrta, gde se potvrđuje ili odbija.
export function NacrtKartica({ nacrt, test, kanal }: { nacrt: Nacrt; test: boolean; kanal: Kanal | null }) {
  const p = nacrt.podaci;
  const zaOdluku = p?.za_odluku?.length ?? 0;
  const nacin = p?.licno_preuzimanje ? "lično preuzimanje" : p?.grad ? `dostava, ${p.grad}` : "dostava";

  return (
    <Link
      href={`/asistent/nacrt/${nacrt.id}`}
      className="card animate-in flex flex-col gap-1.5 p-3.5"
      style={{ borderLeft: "4px solid var(--brand)" }}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-[16px] font-extrabold leading-tight">{p?.kupac_ime || "Kupac bez imena"}</span>
        <span className="flex flex-wrap justify-end gap-1.5 shrink-0">
          {test && <span className="chip status-primljena">TEST</span>}
          <span className="chip" style={{ background: "var(--brand)", color: "var(--brand-foreground)" }}>
            Čeka potvrdu
          </span>
        </span>
      </div>
      <div className="text-[14px]">{p?.proizvod || "Nacrt bez čitljivih podataka"}</div>
      <div className="text-[12px] text-muted flex flex-wrap gap-x-3 gap-y-0.5">
        {p?.datum_isporuke && <span>Isporuka {formatDatum(p.datum_isporuke)}{p.vreme_isporuke ? ` · ${p.vreme_isporuke}` : ""}</span>}
        {nacrt.okvirna_cena != null && (
          <span className="font-bold" style={{ color: "var(--ink)" }}>
            oko {formatRSD(nacrt.okvirna_cena)}
          </span>
        )}
        {p && <span>{nacin}</span>}
      </div>
      {zaOdluku > 0 && (
        <div className="text-[12px] font-bold flex items-start gap-1.5" style={{ color: "var(--brand)" }}>
          <AlertTriangle size={14} className="mt-px shrink-0" />
          <span>Traži tvoju odluku: {p!.za_odluku!.join(" ")}</span>
        </div>
      )}
      <div className="text-[12px] text-muted">
        Stiglo {preKoliko(nacrt.created_at)}
        {kanal === "instagram" ? " · Instagram" : kanal === "web_test" ? " · test chat" : ""}
      </div>
    </Link>
  );
}
