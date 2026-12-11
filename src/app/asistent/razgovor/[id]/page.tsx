import { notFound } from "next/navigation";
import { pocketbaseConfigured } from "@/lib/pb/server";
import { ucitajRazgovor } from "@/lib/asistent/razgovori";
import { vremeNastavka } from "@/lib/asistent/kanali/instagram-pravila";
import { preKoliko } from "@/lib/asistent/nacrt-pravila";
import { razlogNeposlate } from "@/lib/asistent/tipovi";
import { adresaRazgovora, procitajFilter } from "@/lib/asistent/filter-razgovora";
import { danasBeograd } from "@/lib/asistent/validacija";
import { SetupNotice } from "@/components/SetupNotice";
import { RazgovorEkran, type ObjaveRazgovora } from "@/components/asistent/RazgovorEkran";
import { ucitajAsistentPodesavanja } from "@/lib/asistent/podesavanja";
import { objaveZaEkran } from "@/lib/asistent/objave-pravila";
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
  // Katalog za izbor „koji proizvod je na objavi“. Bez njega ekran radi kao ranije.
  const objave: ObjaveRazgovora | null = await ucitajAsistentPodesavanja()
    .then((u) => objaveZaEkran(u.podesavanja.katalog, poruke.flatMap((m) => (m.smer === "kupac" ? m.drugi_prilozi : []))))
    .catch((e: unknown) => {
      if (e && typeof e === "object" && "digest" in e) throw e;
      return null;
    });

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
      objave={objave}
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
