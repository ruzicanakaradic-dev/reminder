import Link from "next/link";
import type { RazgovorUListi } from "@/lib/asistent/razgovori";
import { vremeNastavka } from "@/lib/asistent/kanali/instagram-pravila";
import { preKoliko } from "@/lib/asistent/nacrt-pravila";
import type { Razgovor } from "@/lib/asistent/tipovi";
import { adresaPrepiske, type FilterRazgovora } from "@/lib/asistent/filter-razgovora";

// Kako se kupac zove na ekranu: ime, pa korisničko ime, pa neutralno.
export function nazivKupca(r: Pick<Razgovor, "kupac_ime" | "kupac_username">): string {
  return r.kupac_ime || (r.kupac_username ? `@${r.kupac_username}` : "Kupac sa Instagrama");
}

// Ko trenutno vodi razgovor. Posle ručne poruke razgovor vodi vlasnica privremeno:
// kad kupac ponovo napiše, asistent čeka 10 minuta, pa nastavlja (tada se vidi u koliko).
export function opisRezima(r: Pick<Razgovor, "rezim" | "rezim_do">): string {
  if (r.rezim === "bot") return "Asistent odgovara";
  if (r.rezim === "pauza") return "Pauzirano";
  if (!r.rezim_do) return "Vodiš ti";
  const u = vremeNastavka(r.rezim_do);
  return u ? `Vodiš ti (asistent nastavlja u ${u})` : "Vodiš ti (privremeno)";
}

// Jedan razgovor u tabu „Razgovori“. Ceo red vodi na prepisku; adresa nosi
// izabrani filter po datumu, da povratak sa prepiske vrati na isti izbor.
export function RazgovorKartica({ stavka, filter }: { stavka: RazgovorUListi; filter?: FilterRazgovora }) {
  const { razgovor: r, poslednja, prozorOtvoren, nacrtId } = stavka;
  const ko = poslednja?.smer === "kupac" ? "" : poslednja?.smer === "bot" ? "Asistent: " : "Ti: ";
  const tekst = poslednja ? [poslednja.prilozi, poslednja.tekst].filter(Boolean).join(" · ") : "";
  return (
    <Link href={adresaPrepiske(r.id, filter)} className="card animate-in flex flex-col gap-1.5 p-3.5">
      <div className="flex items-start justify-between gap-2">
        <span className="text-[16px] font-extrabold leading-tight break-words min-w-0">{nazivKupca(r)}</span>
        <span className="flex flex-wrap justify-end gap-1.5 shrink-0">
          {nacrtId && (
            <span className="chip" style={{ background: "var(--brand)", color: "var(--brand-foreground)" }}>
              Čeka potvrdu
            </span>
          )}
          <span className={`chip ${r.rezim === "bot" ? "status-zavrseno" : "status-primljena"}`}>{opisRezima(r)}</span>
        </span>
      </div>
      {r.kupac_ime && r.kupac_username && <div className="text-[12px] text-muted">@{r.kupac_username}</div>}
      <div className="text-[14px] line-clamp-2 break-words">
        {tekst ? (
          <>
            <span className="text-muted">{ko}</span>
            {tekst}
          </>
        ) : (
          <span className="text-muted">Još nema poruka.</span>
        )}
      </div>
      <div className="text-[12px] text-muted flex flex-wrap gap-x-3 gap-y-0.5">
        {r.poslednja_kupac && <span>Kupac pisao {preKoliko(r.poslednja_kupac)}</span>}
        <span>{prozorOtvoren ? "Možeš da odgovoriš iz aplikacije" : "Odgovor samo ručno u Instagramu"}</span>
        {r.izvor === "ad" && <span>Došao sa oglasa</span>}
      </div>
    </Link>
  );
}
