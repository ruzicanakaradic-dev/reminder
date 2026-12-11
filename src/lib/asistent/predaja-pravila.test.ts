// Unit testovi pravila „razgovor koji je asistent predao čeka vlasnicu“ (`npm test`).
// Bez baze i bez mreže.
import test from "node:test";
import assert from "node:assert/strict";
import { BELESKA_ODBIJENO, cekaVlasnicu, jeZavrsetak, razlogPredaje, type PorukaPredaje } from "@/lib/asistent/predaja-pravila";

let sat = 0;
const p = (smer: PorukaPredaje["smer"], tekst: string): PorukaPredaje => {
  sat += 1;
  return { smer, tekst, created_at: `2026-12-10 10:${String(sat).padStart(2, "0")}:00.000Z` };
};

test("prepoznaje sve vrste predaje", () => {
  assert.equal(razlogPredaje("Asistent je predao razgovor: kupac nudi saradnju"), "kupac nudi saradnju");
  assert.equal(razlogPredaje("Asistent je predao razgovor: "), "asistent nije naveo razlog");
  assert.equal(
    razlogPredaje("Odgovor asistenta nije poslat kupcu: blokiran. Razgovor je predat tebi; odgovori kupcu iz Instagrama."),
    "asistentov odgovor nije stigao do kupca"
  );
  assert.equal(razlogPredaje("Asistent nije uspeo da odgovori (rok). Razgovor je predat vlasnici."), "asistent nije uspeo da odgovori");
  assert.equal(razlogPredaje("Razgovor je preuzet. Asistent više ne odgovara u njemu."), null);
  assert.equal(razlogPredaje("Porudžbina #12 je potvrđena."), null);
});

test("dug razlog se skraćuje", () => {
  const r = razlogPredaje(`Asistent je predao razgovor: ${"a".repeat(400)}`)!;
  assert.ok(r.length <= 160);
  assert.ok(r.endsWith("…"));
});

test("završetak: potvrda, odbijen nacrt, odbijen razgovor", () => {
  assert.equal(jeZavrsetak("Porudžbina #188 je potvrđena."), true);
  assert.equal(jeZavrsetak("Nacrt je odbijen. Razlog: pun dan"), true);
  assert.equal(jeZavrsetak(BELESKA_ODBIJENO), true);
  assert.equal(jeZavrsetak("Nacrt porudžbine je napravljen ručno iz razgovora."), false);
});

test("predat razgovor bez odgovora vlasnice čeka nju", () => {
  const poruke = [p("kupac", "Zdravo, nudim saradnju"), p("sistem", "Asistent je predao razgovor: saradnja"), p("bot", "Prosleđujem vlasnici.")];
  const c = cekaVlasnicu("ruzica", poruke);
  assert.deepEqual(c, { razlog: "saradnja", predatoU: poruke[1].created_at, kupacPonovo: false });
});

test("redosled ulaza nije bitan", () => {
  const poruke = [p("kupac", "Pitanje"), p("sistem", "Asistent je predao razgovor: venčanje"), p("bot", "Javiće vam se.")];
  assert.equal(cekaVlasnicu("ruzica", [...poruke].reverse())?.razlog, "venčanje");
});

test("posle odgovora vlasnice više ne čeka, dok kupac ponovo ne piše", () => {
  const osnova = [p("kupac", "Torta za venčanje?"), p("sistem", "Asistent je predao razgovor: venčanje"), p("ruzica", "Može, javite datum.")];
  assert.equal(cekaVlasnicu("ruzica", osnova), null);
  const kupac = [...osnova, p("kupac", "20. januar")];
  assert.equal(cekaVlasnicu("ruzica", kupac)?.kupacPonovo, true);
  assert.equal(cekaVlasnicu("ruzica", [...kupac, p("ruzica", "Zapisano.")]), null);
});

test("potvrda, odbijanje i „Odbij“ završavaju čekanje", () => {
  const osnova = [p("kupac", "Bajadere"), p("sistem", "Asistent je predao razgovor: van kataloga")];
  assert.equal(cekaVlasnicu("ruzica", [...osnova, p("sistem", "Porudžbina #190 je potvrđena.")]), null);
  assert.equal(cekaVlasnicu("ruzica", [...osnova, p("sistem", "Nacrt je odbijen. Razlog: ne radim to")]), null);
  assert.equal(cekaVlasnicu("ruzica", [...osnova, p("sistem", BELESKA_ODBIJENO)]), null);
  // „hvala“ posle potvrde ne vraća razgovor na vrh
  assert.equal(cekaVlasnicu("ruzica", [...osnova, p("sistem", "Porudžbina #191 je potvrđena."), p("kupac", "Hvala!")]), null);
});

test("nova predaja posle završetka ponovo čeka", () => {
  const poruke = [
    p("sistem", "Asistent je predao razgovor: prvo"),
    p("sistem", "Porudžbina #5 je potvrđena."),
    p("sistem", "Razgovor je vraćen asistentu."),
    p("kupac", "Još jedna torta za firmu"),
    p("sistem", "Asistent je predao razgovor: firma"),
  ];
  assert.equal(cekaVlasnicu("ruzica", poruke)?.razlog, "firma");
});

test("vraćen asistentu ili pauziran razgovor ne čeka", () => {
  const poruke = [p("kupac", "Pitanje"), p("sistem", "Asistent je predao razgovor: x")];
  assert.equal(cekaVlasnicu("bot", poruke), null);
  assert.equal(cekaVlasnicu("pauza", poruke), null);
});

test("razgovor koji je vlasnica sama preuzela (bez predaje) ne čeka", () => {
  const poruke = [p("kupac", "Pitanje"), p("sistem", "Razgovor je preuzet. Asistent više ne odgovara u njemu.")];
  assert.equal(cekaVlasnicu("ruzica", poruke), null);
});

test("neuspela predaja (odgovor nije stigao) čeka vlasnicu", () => {
  const poruke = [
    p("kupac", "Cena?"),
    p("bot", "Cena je …"),
    p("sistem", "Odgovor asistenta nije poslat kupcu: korisnik nije dostupan. Razgovor je predat tebi; odgovori kupcu iz Instagrama."),
  ];
  assert.equal(cekaVlasnicu("ruzica", poruke)?.razlog, "asistentov odgovor nije stigao do kupca");
});
