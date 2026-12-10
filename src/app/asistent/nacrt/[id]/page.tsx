import { notFound } from "next/navigation";
import { pocketbaseConfigured } from "@/lib/pb/server";
import { getCustomers, getProductNames, getSettings } from "@/lib/data";
import { porukeZaOdbijanje, ucitajNacrt } from "@/lib/asistent/nacrti";
import { preKoliko } from "@/lib/asistent/nacrt-pravila";
import { razlogNeposlate } from "@/lib/asistent/tipovi";
import { SetupNotice } from "@/components/SetupNotice";
import { NacrtEkran } from "@/components/asistent/NacrtEkran";

export const dynamic = "force-dynamic";

// Jedan nacrt porudžbine iz poruka: prepiska + forma + Potvrdi / Odbij / Preuzmi.
// Nacrt se čita sa tokenom prijavljene korisnice, pa tuđ nacrt ovde ne postoji (404).
export default async function NacrtPage({ params }: { params: Promise<{ id: string }> }) {
  if (!pocketbaseConfigured()) return <SetupNotice />;
  const { id } = await params;
  const detalj = await ucitajNacrt(id);
  if (!detalj) notFound();

  const { nacrt, razgovor, test, poruke } = detalj;
  const ceka = nacrt.status === "na_cekanju";
  // Forma i predlog poruke trebaju samo dok nacrt čeka odluku.
  const [customers, products, settings, odbijanje] = ceka
    ? await Promise.all([getCustomers(), getProductNames(), getSettings(), porukeZaOdbijanje(detalj)])
    : [[], [], undefined, { osnovna: "", saTerminom: "" }];

  return (
    <NacrtEkran
      nacrt={{
        id: nacrt.id,
        status: nacrt.status,
        podaci: nacrt.podaci,
        okvirna_cena: nacrt.okvirna_cena,
        order_id: nacrt.order_id,
        razlog_odbijanja: nacrt.razlog_odbijanja,
        stiglo: preKoliko(nacrt.created_at),
        izmenjen: nacrt.updated_at,
      }}
      test={test}
      razgovor={razgovor ? { kanal: razgovor.kanal, rezim: razgovor.rezim, kupac_username: razgovor.kupac_username } : null}
      poruke={poruke.map((m) => ({ id: m.id, smer: m.smer, tekst: m.tekst, slike: m.prilozi, prilozi: m.drugi_prilozi, neposlato: razlogNeposlate(m.greska) != null }))}
      odbijanje={odbijanje}
      customers={customers.map((c) => ({ ime: c.ime, telefon: c.telefon, grad: c.grad, adresa: c.adresa }))}
      products={products}
      settings={settings}
    />
  );
}
