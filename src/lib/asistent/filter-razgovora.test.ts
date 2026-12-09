// Unit testovi filtera po datumu u tabu „Razgovori“ (`npm test`): čitanje
// parametara iz adrese, granice beogradskog dana u UTC i tekstovi. Bez baze i bez mreže.
import test from "node:test";
import assert from "node:assert/strict";
import {
  BEZ_FILTERA,
  adresaPrepiske,
  adresaRazgovora,
  brojRazgovora,
  filterAktivan,
  graniceFiltera,
  opisFiltera,
  oznakaOpsega,
  pocetakDanaBeograd,
  procitajFilter,
  recenicaBezRazgovora,
  upitFiltera,
} from "@/lib/asistent/filter-razgovora";
import { danasBeograd, dodajDane } from "@/lib/asistent/validacija";

const DANAS = "2026-12-09";

test("bez parametara nema filtera", () => {
  assert.deepEqual(procitajFilter({}, DANAS), BEZ_FILTERA);
  assert.deepEqual(procitajFilter({ tab: "razgovori" }, DANAS), BEZ_FILTERA);
  assert.equal(filterAktivan(BEZ_FILTERA), false);
});

test("brzi izbori se računaju od današnjeg dana", () => {
  assert.deepEqual(procitajFilter({ period: "danas" }, DANAS), { period: "danas", od: "2026-12-09", do: "2026-12-09" });
  assert.deepEqual(procitajFilter({ period: "juce" }, DANAS), { period: "juce", od: "2026-12-08", do: "2026-12-08" });
  assert.deepEqual(procitajFilter({ period: "7dana" }, DANAS), { period: "7dana", od: "2026-12-03", do: "2026-12-09" });
  // preko granice meseca i godine
  assert.deepEqual(procitajFilter({ period: "juce" }, "2027-01-01"), { period: "juce", od: "2026-12-31", do: "2026-12-31" });
  assert.deepEqual(procitajFilter({ period: "7dana" }, "2027-01-03"), { period: "7dana", od: "2026-12-28", do: "2027-01-03" });
});

test("brzi izbor ima prednost nad datumima u adresi", () => {
  assert.deepEqual(procitajFilter({ period: "danas", od: "2026-01-01", do: "2026-01-31" }, DANAS), {
    period: "danas",
    od: DANAS,
    do: DANAS,
  });
});

test("ručni datumi: oba, samo jedan, obrnuti", () => {
  assert.deepEqual(procitajFilter({ od: "2026-12-01", do: "2026-12-05" }, DANAS), { period: null, od: "2026-12-01", do: "2026-12-05" });
  assert.deepEqual(procitajFilter({ od: "2026-12-01" }, DANAS), { period: null, od: "2026-12-01", do: null });
  assert.deepEqual(procitajFilter({ od: "", do: "2026-12-05" }, DANAS), { period: null, od: null, do: "2026-12-05" });
  assert.deepEqual(procitajFilter({ od: "2026-12-05", do: "2026-12-01" }, DANAS), { period: null, od: "2026-12-01", do: "2026-12-05" });
  assert.deepEqual(procitajFilter({ od: " 2026-12-01 " }, DANAS), { period: null, od: "2026-12-01", do: null });
});

test("neispravni parametri se zanemaruju", () => {
  assert.deepEqual(procitajFilter({ period: "sutra" }, DANAS), BEZ_FILTERA);
  assert.deepEqual(procitajFilter({ od: "2026-02-30", do: "9.12.2026." }, DANAS), BEZ_FILTERA);
  assert.deepEqual(procitajFilter({ od: '2026-12-01" || user != "', do: "2026-12-05" }, DANAS), { period: null, od: null, do: "2026-12-05" });
  // ponovljen parametar (niz) nije jedna vrednost
  assert.deepEqual(procitajFilter({ period: ["danas", "juce"], od: ["2026-12-01", "2026-12-02"] }, DANAS), BEZ_FILTERA);
});

test("filter u adresi i nazad", () => {
  assert.equal(upitFiltera(BEZ_FILTERA), "");
  assert.equal(adresaRazgovora(), "/asistent?tab=razgovori");
  assert.equal(adresaPrepiske("abc123"), "/asistent/razgovor/abc123");

  const danas = procitajFilter({ period: "danas" }, DANAS);
  assert.equal(upitFiltera(danas), "period=danas"); // reč, ne datum: sutra znači sutrašnji dan
  assert.equal(adresaRazgovora(danas), "/asistent?tab=razgovori&period=danas");
  assert.equal(adresaPrepiske("abc123", danas), "/asistent/razgovor/abc123?period=danas");

  const opseg = procitajFilter({ od: "2026-12-01", do: "2026-12-05" }, DANAS);
  assert.equal(adresaRazgovora(opseg), "/asistent?tab=razgovori&od=2026-12-01&do=2026-12-05");
  assert.equal(adresaPrepiske("abc123", opseg), "/asistent/razgovor/abc123?od=2026-12-01&do=2026-12-05");
  assert.equal(upitFiltera({ period: null, od: null, do: "2026-12-05" }), "do=2026-12-05");

  // ono što se upiše u adresu čita se nazad kao isti filter
  for (const f of [danas, opseg, procitajFilter({ period: "7dana" }, DANAS), procitajFilter({ od: "2026-12-01" }, DANAS)]) {
    const q = Object.fromEntries(new URLSearchParams(upitFiltera(f)));
    assert.deepEqual(procitajFilter(q, DANAS), f);
  }
});

test("dan počinje u ponoć po beogradskom vremenu", () => {
  assert.equal(pocetakDanaBeograd("2026-12-09").toISOString(), "2026-12-08T23:00:00.000Z"); // zima, UTC+1
  assert.equal(pocetakDanaBeograd("2026-07-01").toISOString(), "2026-06-30T22:00:00.000Z"); // leto, UTC+2
  assert.equal(pocetakDanaBeograd("2027-01-01").toISOString(), "2026-12-31T23:00:00.000Z");
  assert.ok(Number.isNaN(pocetakDanaBeograd("2026-02-30").getTime()));
  assert.ok(Number.isNaN(pocetakDanaBeograd("juče").getTime()));
});

test("pomeranje sata: dan od 23 i dan od 25 sati", () => {
  // 29.3.2026. sat ide unapred (dan traje 23 h)
  assert.equal(pocetakDanaBeograd("2026-03-29").toISOString(), "2026-03-28T23:00:00.000Z");
  assert.equal(pocetakDanaBeograd("2026-03-30").toISOString(), "2026-03-29T22:00:00.000Z");
  // 25.10.2026. sat ide unazad (dan traje 25 h)
  assert.equal(pocetakDanaBeograd("2026-10-25").toISOString(), "2026-10-24T22:00:00.000Z");
  assert.equal(pocetakDanaBeograd("2026-10-26").toISOString(), "2026-10-25T23:00:00.000Z");
});

test("granice dana se slažu sa `danasBeograd`", () => {
  for (const iso of ["2026-12-09T22:59:59Z", "2026-12-09T23:00:00Z", "2026-07-01T21:59:59Z", "2026-07-01T22:00:00Z", "2026-03-29T00:30:00Z", "2026-10-25T00:30:00Z"]) {
    const t = new Date(iso);
    const dan = danasBeograd(t);
    assert.ok(pocetakDanaBeograd(dan).getTime() <= t.getTime(), `${iso} je posle početka dana ${dan}`);
    assert.ok(t.getTime() < pocetakDanaBeograd(dodajDane(dan, 1)).getTime(), `${iso} je pre kraja dana ${dan}`);
  }
});

test("granice za upit: UTC tekst, poslednji dan je ceo uključen", () => {
  assert.deepEqual(graniceFiltera(BEZ_FILTERA), { od: null, pre: null });
  assert.deepEqual(graniceFiltera(procitajFilter({ period: "danas" }, DANAS)), {
    od: "2026-12-08 23:00:00.000Z",
    pre: "2026-12-09 23:00:00.000Z",
  });
  assert.deepEqual(graniceFiltera(procitajFilter({ period: "7dana" }, DANAS)), {
    od: "2026-12-02 23:00:00.000Z",
    pre: "2026-12-09 23:00:00.000Z",
  });
  assert.deepEqual(graniceFiltera({ period: null, od: "2026-07-01", do: null }), { od: "2026-06-30 22:00:00.000Z", pre: null });
  assert.deepEqual(graniceFiltera({ period: null, od: null, do: "2026-07-01" }), { od: null, pre: "2026-07-01 22:00:00.000Z" });
  // filter sastavljen mimo `procitajFilter` sa neispravnim datumom ne pravi granicu
  assert.deepEqual(graniceFiltera({ period: null, od: "nije datum", do: "2026-13-01" }), { od: null, pre: null });
});

test("poruka od 23:30 uveče pripada tom danu, a ne sutrašnjem", () => {
  const g = graniceFiltera(procitajFilter({ period: "danas" }, DANAS));
  const uBazi = (iso: string) => new Date(iso).toISOString().replace("T", " ");
  const upada = (iso: string) => uBazi(iso) >= g.od! && uBazi(iso) < g.pre!;
  assert.equal(upada("2026-12-09T22:30:00Z"), true); // 23:30 u Beogradu, 9. dec
  assert.equal(upada("2026-12-08T23:15:00Z"), true); // 00:15 u Beogradu, 9. dec
  assert.equal(upada("2026-12-08T22:59:00Z"), false); // 23:59 u Beogradu, 8. dec
  assert.equal(upada("2026-12-09T23:00:00Z"), false); // ponoć, već 10. dec
});

test("tekstovi", () => {
  assert.equal(opisFiltera(BEZ_FILTERA), "");
  assert.equal(opisFiltera(procitajFilter({ period: "danas" }, DANAS)), "danas");
  assert.equal(opisFiltera(procitajFilter({ period: "juce" }, DANAS)), "juče");
  assert.equal(opisFiltera(procitajFilter({ period: "7dana" }, DANAS)), "u poslednjih 7 dana");
  assert.equal(opisFiltera({ period: null, od: "2026-12-01", do: "2026-12-05" }), "od 1.12.2026. do 5.12.2026.");
  assert.equal(opisFiltera({ period: null, od: "2026-12-01", do: "2026-12-01" }), "1.12.2026.");
  assert.equal(opisFiltera({ period: null, od: "2026-12-01", do: null }), "od 1.12.2026.");
  assert.equal(opisFiltera({ period: null, od: null, do: "2026-12-05" }), "do 5.12.2026.");

  assert.equal(oznakaOpsega(BEZ_FILTERA), "");
  assert.equal(oznakaOpsega(procitajFilter({ period: "danas" }, DANAS)), ""); // brzi izbor ima svoje dugme
  assert.equal(oznakaOpsega({ period: null, od: "2026-12-01", do: "2026-12-05" }), "1.12.2026. – 5.12.2026.");
  assert.equal(oznakaOpsega({ period: null, od: "2026-12-01", do: "2026-12-01" }), "1.12.2026.");
  assert.equal(oznakaOpsega({ period: null, od: "2026-12-01", do: null }), "od 1.12.2026.");

  assert.equal(recenicaBezRazgovora(procitajFilter({ period: "danas" }, DANAS)), "Nijedan kupac nije pisao danas.");
  assert.equal(recenicaBezRazgovora({ period: null, od: "2026-12-01", do: "2026-12-05" }), "Nijedan kupac nije pisao od 1.12.2026. do 5.12.2026.");

  assert.equal(brojRazgovora(1), "1 razgovor");
  assert.equal(brojRazgovora(3), "3 razgovora");
  assert.equal(brojRazgovora(11), "11 razgovora");
  assert.equal(brojRazgovora(21), "21 razgovor");
  assert.equal(brojRazgovora(60), "60 razgovora");
});
