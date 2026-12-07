import { pocketbaseConfigured } from "@/lib/pb/server";
import { ucitajAsistentPodesavanja } from "@/lib/asistent/podesavanja";
import { potrosenoOvogMeseca } from "@/lib/asistent/validacija";
import { SetupNotice } from "@/components/SetupNotice";
import { PageHeader } from "@/components/ui";
import { PodesavanjaForma } from "@/components/asistent/PodesavanjaForma";

export const dynamic = "force-dynamic";

// Asistent za poruke. U ovoj fazi (F1) samo Podešavanja; tabovi „Na čekanju“
// i „Razgovori“ dolaze sa nacrtima (F3) i Instagramom (F4).
export default async function AsistentPage() {
  if (!pocketbaseConfigured()) return <SetupNotice />;
  const { podesavanja, semaSpremna } = await ucitajAsistentPodesavanja();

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

  return (
    <div className="space-y-5 animate-in">
      <PageHeader
        title="Asistent"
        subtitle="Odgovara kupcima u porukama i priprema nacrt porudžbine. Svaku porudžbinu potvrđuješ ti."
      />
      <PodesavanjaForma pocetno={podesavanja} potroseno={potrosenoOvogMeseca(podesavanja)} />
    </div>
  );
}
