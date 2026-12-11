import { notFound } from "next/navigation";
import { pocketbaseConfigured } from "@/lib/pb/server";
import { ucitajRazgovor } from "@/lib/asistent/razgovori";
import { vremeNastavka } from "@/lib/asistent/kanali/instagram-pravila";
import { preKoliko } from "@/lib/asistent/nacrt-pravila";
import { razlogNeposlate } from "@/lib/asistent/tipovi";
import { adresaRazgovora, procitajFilter } from "@/lib/asistent/filter-razgovora";
import { danasBeograd } from "@/lib/asistent/validacija";
import { SetupNotice } from "@/components/SetupNotice";
import { RazgovorEkran } from "@/components/asistent/RazgovorEkran";
import { nazivKupca } from "@/components/asistent/RazgovorKartica";

export const dynamic = "force-dynamic";

// Prepiska jednog razgovora sa Instagrama. Čita se sa tokenom prijavljene
// korisnice, pa tuđ razgovor ovde ne postoji (404). Filter po datumu iz liste
// stiže u adresi samo da bi dugme „Razgovori“ vratilo na isti izbor.
export default async function RazgovorPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!pocketbaseConfigured()) return <SetupNotice />;
  const { id } = await params;
  const nazad = adresaRazgovora(procitajFilter(await searchParams, danasBeograd()));
  const detalj = await ucitajRazgovor(id);
  if (!detalj) notFound();
  const { razgovor, poruke, prozorOtvoren, nacrtId, prikupljeno, cekaTebe } = detalj;

  return (
    <RazgovorEkran
      id={razgovor.id}
      nazad={nazad}
      kupac={nazivKupca(razgovor)}
      username={razgovor.kupac_username}
      rezim={razgovor.rezim}
      privremeno={razgovor.rezim === "ruzica" && razgovor.rezim_do != null}
      nastavljaU={razgovor.rezim === "ruzica" ? vremeNastavka(razgovor.rezim_do) : null}
      prozorOtvoren={prozorOtvoren}
      kupacPisao={razgovor.poslednja_kupac ? preKoliko(razgovor.poslednja_kupac) : null}
      nacrtId={nacrtId}
      prikupljeno={prikupljeno}
      cekaTebe={cekaTebe ? { razlog: cekaTebe.razlog, kupacPonovo: cekaTebe.kupacPonovo, predato: preKoliko(cekaTebe.predatoU) } : null}
      poruke={poruke.map((m) => {
        const neposlato = razlogNeposlate(m.greska);
        return {
          id: m.id,
          smer: m.smer,
          tekst: m.tekst,
          slike: m.prilozi,
          prilozi: m.drugi_prilozi,
          greska: m.greska != null && neposlato == null,
          neposlato,
          vreme: preKoliko(m.created_at),
        };
      })}
    />
  );
}
