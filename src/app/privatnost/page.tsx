import type { Metadata } from "next";
import Link from "next/link";
import { TrustLogo } from "@/components/TrustLogo";

// Javna strana (bez prijave): politika privatnosti i uputstvo za brisanje podataka.
// Adresa se upisuje u Meta aplikaciju (Privacy policy URL), pa mora da radi bez kolačića —
// zato je `privatnost` izuzeta iz middleware-a, a AppChrome je renderuje golu.
// Tekst opisuje ono što kod zaista radi: kad se promeni šta se čuva ili kome se šalje
// (npr. rok u CUVAJ_PORUKE_DANA), promeni i ovde.

export const metadata: Metadata = {
  title: "Politika privatnosti — Trust",
  description: "Koje podatke aplikacija Trust obrađuje, zašto, koliko dugo ih čuva i kako se brišu.",
};

const IZMENA = "8. decembar 2026.";
const INSTAGRAM = "https://www.instagram.com/ruzinidomacikolaci/";

function Odeljak({ naslov, children }: { naslov: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-bold text-ink">{naslov}</h2>
      <div className="space-y-2 text-sm leading-relaxed text-muted">{children}</div>
    </section>
  );
}

export default function PrivatnostPage() {
  return (
    <div className="min-h-dvh px-5 py-10">
      <div className="mx-auto w-full max-w-2xl">
        <div className="mb-6 flex justify-center">
          <TrustLogo markSize={48} />
        </div>

        <article className="card p-6 space-y-6">
          <header className="space-y-1">
            <div className="kicker" style={{ color: "var(--brand-plum)" }}>
              Politika privatnosti
            </div>
            <h1 className="text-xl font-bold text-ink">Kako Trust čuva podatke</h1>
            <p className="text-xs text-muted">Poslednja izmena: {IZMENA}</p>
          </header>

          <Odeljak naslov="1. Na šta se ovo odnosi">
            <p>
              Trust je aplikacija za vođenje porudžbina za male biznise (poslastičarnice i slične radnje), na adresi
              app.rdkolaci.com. Aplikaciju održavaju Ružini domaći kolači (rdkolaci.com).
            </p>
            <p>
              Ova strana važi za dve grupe ljudi: za one koji aplikaciju koriste da vode svoj biznis, i za kupce koji
              tom biznisu pišu ili od njega poručuju — uključujući poruke poslate na Instagram nalog biznisa koji je
              povezan sa aplikacijom.
            </p>
          </Odeljak>

          <Odeljak naslov="2. Koje podatke obrađujemo">
            <p>
              <strong className="text-ink">Nalog u aplikaciji:</strong> email adresa, naziv biznisa i lozinka (čuva se
              u zaštićenom obliku, ne kao čitljiv tekst). Kod prijave Google nalogom dobijamo email adresu sa tog
              naloga.
            </p>
            <p>
              <strong className="text-ink">Porudžbine i kupci:</strong> ono što biznis unese ili potvrdi — ime kupca,
              telefon, adresa i mesto dostave, sadržaj i cena porudžbine, datum, napomene i slika primera ako je
              priložena.
            </p>
            <p>
              <strong className="text-ink">Poruke sa Instagrama:</strong> kada biznis poveže svoj Instagram nalog,
              aplikacija prima poruke koje kupci pošalju tom nalogu: tekst poruke, linkove ka slikama i drugim prilozima
              iz poruke (video, glasovna poruka, deljena objava ili reel), ime i korisničko ime pošiljaoca na Instagramu
              i oznaku razgovora. Čuvaju se i odgovori poslati kupcu. Sami prilozi se ne čuvaju u aplikaciji: ostaju
              na Instagramu, a čuva se samo link. Aplikacija ne čita objave, pratioce ni druge razgovore kupca.
            </p>
            <p>
              <strong className="text-ink">Obaveštenja:</strong> ako uključiš obaveštenja, čuva se tehnička adresa
              tvog uređaja preko koje stižu.
            </p>
          </Odeljak>

          <Odeljak naslov="3. Zašto ih obrađujemo">
            <p>
              Da bi biznis mogao da vodi porudžbine, isporuke i podsetnike, i da bi na poruke kupaca stigao odgovor i
              bio pripremljen nacrt porudžbine. Podatke ne prodajemo i ne koristimo za oglašavanje.
            </p>
          </Odeljak>

          <Odeljak naslov="4. Automatski odgovori">
            <p>
              Na poruke poslate povezanom Instagram nalogu može da odgovara AI asistent. On prikuplja podatke potrebne
              za porudžbinu i od njih pravi nacrt. Asistent ne potvrđuje porudžbine: svaku porudžbinu pregleda i
              potvrđuje ili odbija osoba iz biznisa, koja u svakom trenutku može i da preuzme razgovor.
            </p>
          </Odeljak>

          <Odeljak naslov="5. Ko još dolazi u dodir sa podacima">
            <p>Podaci se obrađuju uz pomoć ovih servisa, samo koliko je potrebno da aplikacija radi:</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>Meta (Instagram) — prijem i slanje poruka preko zvaničnog Instagram API-ja;</li>
              <li>Anthropic — obrada teksta poruka i slika koje kupac pošalje, radi sastavljanja odgovora asistenta;</li>
              <li>Vercel i Railway — hosting aplikacije i baze podataka;</li>
              <li>
                OpenStreetMap (Nominatim) i OSRM — adresa dostave se šalje radi izračunavanja rastojanja, bez imena
                kupca.
              </li>
            </ul>
            <p>
              Svaki biznis vidi samo svoje podatke: porudžbine, kupci i razgovori jednog naloga nisu dostupni drugim
              nalozima.
            </p>
          </Odeljak>

          <Odeljak naslov="6. Koliko dugo čuvamo podatke">
            <ul className="list-disc space-y-1 pl-5">
              <li>Poruke iz razgovora brišu se automatski posle 180 dana.</li>
              <li>Porudžbine i podaci o kupcima čuvaju se dok ih biznis ne obriše ili dok se nalog ne obriše.</li>
              <li>
                Pristup Instagram nalogu čuva se dok biznis ne prekine vezu u podešavanjima aplikacije; tada se briše
                odmah.
              </li>
            </ul>
          </Odeljak>

          <Odeljak naslov="7. Brisanje podataka i tvoja prava">
            <p>
              Možeš da tražiš uvid u svoje podatke, njihovu ispravku ili brisanje. Ako si kupac, javi se biznisu sa
              kojim se dopisuješ ili nama (kontakt je ispod) i navedi svoje korisničko ime na Instagramu ili broj
              telefona sa porudžbine — obrisaćemo razgovor, poruke i podatke o tebi u roku od 30 dana.
            </p>
            <p>
              Ako koristiš aplikaciju za svoj biznis, Instagram vezu možeš da prekineš u delu Asistent → Podešavanja,
              a brisanje celog naloga sa svim podacima možeš da tražiš preko istog kontakta.
            </p>
          </Odeljak>

          <Odeljak naslov="8. Kontakt">
            <p>
              Za sva pitanja o privatnosti i zahteve za brisanje piši nam na Instagramu:{" "}
              <a href={INSTAGRAM} className="font-semibold" style={{ color: "var(--brand-plum)" }} rel="noopener noreferrer">
                @ruzinidomacikolaci
              </a>
              .
            </p>
          </Odeljak>

          <Odeljak naslov="9. Izmene">
            <p>
              Ako se promeni način na koji obrađujemo podatke, izmenićemo ovu stranu i datum na vrhu.
            </p>
          </Odeljak>
        </article>

        <p className="mt-6 text-center text-sm text-muted">
          <Link href="/prijava" className="font-semibold" style={{ color: "var(--brand-plum)" }}>
            Nazad na prijavu
          </Link>
        </p>
      </div>
    </div>
  );
}
