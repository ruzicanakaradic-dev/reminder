import Link from "next/link";
import { MessageCircle } from "lucide-react";
import { pocketbaseConfigured } from "@/lib/pb/server";
import { ucitajAsistentPodesavanja } from "@/lib/asistent/podesavanja";
import { nacrtiNaCekanju } from "@/lib/asistent/nacrti";
import { danasBeograd, potrosenoOvogMeseca } from "@/lib/asistent/validacija";
import { SetupNotice } from "@/components/SetupNotice";
import { EmptyState, PageHeader } from "@/components/ui";
import { PodesavanjaForma } from "@/components/asistent/PodesavanjaForma";
import { NacrtKartica } from "@/components/asistent/NacrtKartica";
import { RazgovorKartica } from "@/components/asistent/RazgovorKartica";
import { InstagramVeza } from "@/components/asistent/InstagramVeza";
import { FilterPoDatumu } from "@/components/asistent/FilterPoDatumu";
import { NAJVISE_RAZGOVORA, listaRazgovora, stanjeIgVeze } from "@/lib/asistent/razgovori";
import { BEZ_FILTERA, adresaRazgovora, filterAktivan, procitajFilter, recenicaBezRazgovora } from "@/lib/asistent/filter-razgovora";

export const dynamic = "force-dynamic";

const TABOVI = ["cekanje", "razgovori", "podesavanja"] as const;
type Tab = (typeof TABOVI)[number];

// Asistent za poruke: tab „Na čekanju“ (nacrti koje treba potvrditi ili odbiti),
// tab „Razgovori“ (prepiske sa Instagrama) i tab „Podešavanja“.
// Tab „Razgovori“ ima filter po datumu u adresi (`period`, ili `od` i `do`).
export default async function AsistentPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!pocketbaseConfigured()) return <SetupNotice />;
  const upit = await searchParams;
  const tab: Tab = TABOVI.find((t) => t === upit.tab) ?? "cekanje";
  const danas = danasBeograd();
  const filter = tab === "razgovori" ? procitajFilter(upit, danas) : BEZ_FILTERA;
  const filtrirano = filterAktivan(filter);
  const igIshod = typeof upit.ig === "string" ? upit.ig : null;
  const { podesavanja, postoji, semaSpremna } = await ucitajAsistentPodesavanja();

  if (!semaSpremna) {
    return (
      <div className="card p-6 animate-in">
        <div className="text-4xl mb-2">🔧</div>
        <h1 className="display text-2xl font-semibold text-ink">Asistent još nije pripremljen</h1>
        <p className="text-muted mt-1 text-sm">
          Baza još nema tabele za asistenta. Kad se uvezu, ovde se pojavljuju podešavanja.
        </p>
      </div>
    );
  }

  // Red podešavanja pravi samo server; bez njega asistent za ovaj nalog ne radi.
  if (!postoji) {
    return (
      <div className="card p-6 animate-in">
        <div className="text-4xl mb-2">💬</div>
        <h1 className="display text-2xl font-semibold text-ink">Asistent još nije omogućen</h1>
        <p className="text-muted mt-1 text-sm">
          Asistent za poruke se uključuje po nalogu. Kad bude omogućen za tvoj nalog, ovde se pojavljuju podešavanja.
        </p>
      </div>
    );
  }

  const [nacrti, razgovori, ig] = await Promise.all([
    nacrtiNaCekanju(),
    tab === "razgovori" ? listaRazgovora(filter) : [],
    tab === "cekanje" ? null : stanjeIgVeze(),
  ]);
  const pravih = nacrti.filter((z) => !z.test).length;

  return (
    <div className="space-y-5 animate-in">
      <PageHeader
        title="Asistent"
        subtitle="Odgovara kupcima u porukama i priprema nacrt porudžbine. Svaku porudžbinu potvrđuješ ti."
        action={
          <Link href="/asistent/test" className="btn btn-secondary text-sm shrink-0">
            <MessageCircle size={16} /> Test chat
          </Link>
        }
      />

      <nav className="seg" aria-label="Delovi asistenta">
        <Link href="/asistent" className={`seg-opt ${tab === "cekanje" ? "active" : ""}`} aria-current={tab === "cekanje" ? "page" : undefined}>
          Na čekanju{pravih > 0 ? ` (${pravih})` : ""}
        </Link>
        <Link href="/asistent?tab=razgovori" className={`seg-opt ${tab === "razgovori" ? "active" : ""}`} aria-current={tab === "razgovori" ? "page" : undefined}>
          Razgovori
        </Link>
        <Link href="/asistent?tab=podesavanja" className={`seg-opt ${tab === "podesavanja" ? "active" : ""}`} aria-current={tab === "podesavanja" ? "page" : undefined}>
          Podešavanja
        </Link>
      </nav>

      {tab === "podesavanja" ? (
        <div className="space-y-5">
          {ig && (
            <InstagramVeza
              ishod={igIshod}
              veza={{
                podesen: ig.podesen,
                povezan: ig.povezan,
                ig_username: ig.ig_username,
                token_istice: ig.token_istice ? ig.token_istice.slice(0, 10) : null,
                istekao: ig.istekao,
                webhook_aktivan: ig.webhook_aktivan,
              }}
            />
          )}
          <PodesavanjaForma
            pocetno={podesavanja}
            potroseno={potrosenoOvogMeseca(podesavanja)}
            igPovezan={Boolean(ig?.povezan && ig.webhook_aktivan && !ig.istekao)}
          />
        </div>
      ) : tab === "razgovori" ? (
        razgovori.length === 0 && !filtrirano ? (
          <EmptyState
            emoji="💬"
            title="Još nema razgovora"
            hint={
              ig?.povezan
                ? "Kad kupac piše na Instagramu, razgovor se pojavljuje ovde."
                : "Poveži Instagram nalog u podešavanjima, pa se razgovori sa kupcima pojavljuju ovde."
            }
            cta={ig?.povezan ? undefined : { href: "/asistent?tab=podesavanja", label: "Otvori podešavanja" }}
          />
        ) : (
          <div className="space-y-3">
            <FilterPoDatumu filter={filter} danas={danas} broj={razgovori.length} />
            {razgovori.length === 0 ? (
              <EmptyState
                emoji="🗓️"
                title="Nema razgovora za izabrani period"
                hint={recenicaBezRazgovora(filter)}
                cta={{ href: adresaRazgovora(), label: "Prikaži sve razgovore" }}
              />
            ) : (
              <div className="grid grid-cols-1 min-[861px]:grid-cols-2 gap-3">
                {razgovori.map((r) => (
                  <RazgovorKartica key={r.razgovor.id} stavka={r} filter={filter} />
                ))}
              </div>
            )}
            {razgovori.length >= NAJVISE_RAZGOVORA && (
              <p className="text-[12px] text-muted">
                {filtrirano
                  ? `Prikazano je ${NAJVISE_RAZGOVORA} najskorijih razgovora iz ovog perioda. Za ostale izaberi kraći period.`
                  : `Prikazano je ${NAJVISE_RAZGOVORA} najskorijih razgovora. Starije nalaziš filterom po datumu.`}
              </p>
            )}
          </div>
        )
      ) : nacrti.length === 0 ? (
        <EmptyState
          emoji="💬"
          title="Nema nacrta na čekanju"
          hint="Kad asistent iz poruka pripremi porudžbinu, pojaviće se ovde da je potvrdiš ili odbiješ."
        />
      ) : (
        <div className="grid grid-cols-1 min-[861px]:grid-cols-2 gap-3">
          {nacrti.map((z) => (
            <NacrtKartica key={z.nacrt.id} nacrt={z.nacrt} test={z.test} kanal={z.razgovor?.kanal ?? null} />
          ))}
        </div>
      )}
    </div>
  );
}
