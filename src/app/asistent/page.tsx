import Link from "next/link";
import { MessageCircle } from "lucide-react";
import { pocketbaseConfigured } from "@/lib/pb/server";
import { ucitajAsistentPodesavanja } from "@/lib/asistent/podesavanja";
import { nacrtiNaCekanju } from "@/lib/asistent/nacrti";
import { potrosenoOvogMeseca } from "@/lib/asistent/validacija";
import { SetupNotice } from "@/components/SetupNotice";
import { EmptyState, PageHeader } from "@/components/ui";
import { PodesavanjaForma } from "@/components/asistent/PodesavanjaForma";
import { NacrtKartica } from "@/components/asistent/NacrtKartica";

export const dynamic = "force-dynamic";

// Asistent za poruke: tab „Na čekanju“ (nacrti koje treba potvrditi ili odbiti)
// i tab „Podešavanja“. Tab „Razgovori“ dolazi sa Instagramom (F4).
export default async function AsistentPage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  if (!pocketbaseConfigured()) return <SetupNotice />;
  const tab = (await searchParams).tab === "podesavanja" ? "podesavanja" : "cekanje";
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

  const nacrti = await nacrtiNaCekanju();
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
        <Link href="/asistent?tab=podesavanja" className={`seg-opt ${tab === "podesavanja" ? "active" : ""}`} aria-current={tab === "podesavanja" ? "page" : undefined}>
          Podešavanja
        </Link>
      </nav>

      {tab === "podesavanja" ? (
        <PodesavanjaForma pocetno={podesavanja} potroseno={potrosenoOvogMeseca(podesavanja)} />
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
