import Form from "next/form";
import Link from "next/link";
import { CalendarDays, X } from "lucide-react";
import {
  BEZ_FILTERA,
  NAZIV_PERIODA,
  PERIODI,
  adresaRazgovora,
  brojRazgovora,
  filterAktivan,
  opisFiltera,
  oznakaOpsega,
  procitajFilter,
  upitFiltera,
  type FilterRazgovora,
} from "@/lib/asistent/filter-razgovora";

const DUGME = "tag min-h-10 px-3.5 text-[13px]";

// Filter po datumu iznad liste razgovora: brzi izbori i opseg „od–do“.
// Izbor živi u adresi (`period`, ili `od` i `do`), pa su dugmad obični linkovi, a
// datumi GET forma: lista se filtrira na serveru i radi i bez JavaScripta.
export function FilterPoDatumu({ filter, danas, broj }: { filter: FilterRazgovora; danas: string; broj: number }) {
  const aktivan = filterAktivan(filter);
  const rucno = aktivan && filter.period == null;
  const opseg = oznakaOpsega(filter);
  return (
    <section className="card p-3 space-y-3" aria-label="Filter po datumu">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12px] font-extrabold text-muted w-full min-[521px]:w-auto min-[521px]:mr-1">Kupac pisao</span>
        <Link href={adresaRazgovora()} className={`${DUGME} ${aktivan ? "" : "tag-active"}`} aria-current={aktivan ? undefined : "true"}>
          Svi
        </Link>
        {PERIODI.map((p) => {
          const izabran = filter.period === p;
          return (
            <Link
              key={p}
              href={adresaRazgovora(procitajFilter({ period: p }, danas))}
              className={`${DUGME} ${izabran ? "tag-active" : ""}`}
              aria-current={izabran ? "true" : undefined}
            >
              {NAZIV_PERIODA[p]}
            </Link>
          );
        })}
      </div>

      {/* `key`: posle promene filtera deo sa datumima se otvara ili zatvara prema izboru */}
      <details key={upitFiltera(filter)} open={rucno} className="group">
        <summary className={`${DUGME} ${rucno ? "tag-active" : ""} list-none [&::-webkit-details-marker]:hidden w-fit select-none`}>
          <CalendarDays size={15} aria-hidden /> {opseg || "Izaberi datume"}
        </summary>
        <Form action="/asistent" className="mt-3 grid grid-cols-2 gap-2 min-[521px]:flex min-[521px]:items-end">
          <input type="hidden" name="tab" value="razgovori" />
          <label className="min-w-0">
            <span className="label">Od</span>
            <input type="date" name="od" defaultValue={rucno ? filter.od ?? "" : ""} max={danas} className="input w-full" />
          </label>
          <label className="min-w-0">
            <span className="label">Do</span>
            <input type="date" name="do" defaultValue={rucno ? filter.do ?? "" : ""} max={danas} className="input w-full" />
          </label>
          <button type="submit" className="btn btn-primary col-span-2 min-[521px]:col-auto">
            Prikaži
          </button>
        </Form>
        <p className="text-[12px] text-muted mt-2">Može i samo jedan datum: od nekog dana, ili do nekog dana.</p>
      </details>

      {aktivan && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t pt-3" style={{ borderColor: "var(--divider)" }}>
          <p className="text-[13px] min-w-0" role="status">
            <strong>{brojRazgovora(broj)}</strong> · kupac poslednji put pisao {opisFiltera(filter)}
          </p>
          <Link href={adresaRazgovora(BEZ_FILTERA)} className="btn btn-secondary text-sm">
            <X size={15} aria-hidden /> Poništi filter
          </Link>
        </div>
      )}
    </section>
  );
}
