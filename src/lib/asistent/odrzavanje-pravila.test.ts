// Unit testovi pravila pozadinskog posla asistenta (`npm test`): obnova
// tokena, follow-up, istek nacrta, podsetnik. Bez baze i bez mreže.
import test from "node:test";
import assert from "node:assert/strict";
import {
  granicaBrisanjaPoruka,
  nacrtIstekao,
  odlukaOFollowUpu,
  stanjeTokena,
  tekstFollowUpa,
  trebaPodsetnik,
  uDnevnomTerminu,
} from "@/lib/asistent/odrzavanje-pravila";

const SADA = new Date("2026-12-08T11:00:00Z"); // 12:00 u Beogradu
const pre = (sati: number) => new Date(SADA.getTime() - sati * 3600_000).toISOString();
const za = (sati: number) => new Date(SADA.getTime() + sati * 3600_000).toISOString();

// ── Token ──────────────────────────────────────────────────────────

test("token: obnavlja se kad ističe za manje od 10 dana", () => {
  assert.equal(stanjeTokena(za(24 * 30), SADA), "vazi");
  assert.equal(stanjeTokena(za(24 * 11), SADA), "vazi");
  assert.equal(stanjeTokena(za(24 * 9), SADA), "obnovi");
  assert.equal(stanjeTokena(za(1), SADA), "obnovi");
});

test("token: istekao se ne obnavlja; nepoznat rok se pokušava", () => {
  assert.equal(stanjeTokena(pre(1), SADA), "istekao");
  assert.equal(stanjeTokena(null, SADA), "obnovi");
  assert.equal(stanjeTokena("", SADA), "obnovi");
  // PocketBase oblik datuma
  assert.equal(stanjeTokena("2027-03-01 00:00:00.000Z", SADA), "vazi");
});

// ── Follow-up ──────────────────────────────────────────────────────

type Ulaz = Parameters<typeof odlukaOFollowUpu>[0];

const razgovor = (izmene: Partial<Ulaz["razgovor"]> = {}): Ulaz["razgovor"] => ({
  kanal: "instagram",
  rezim: "bot",
  follow_up_poslat: false,
  prikupljeno: { stavke: [{ naziv: "Reforma", kolicina: 2, jedinica: "kg" }] },
  poslednja_kupac: pre(5),
  prozor_do: za(19),
  ...izmene,
});

const odluka = (r: Partial<Ulaz["razgovor"]> = {}, ostalo: Partial<Omit<Ulaz, "razgovor">> = {}) =>
  odlukaOFollowUpu({ razgovor: razgovor(r), podesavanja: { ukljucen: true }, imaNacrt: false, sada: SADA, ...ostalo });

test("follow-up: kupac stao na pola pre 5 h → šalje se", () => {
  assert.deepEqual(odluka(), { posalji: true });
});

test("follow-up: nikad drugi put", () => {
  assert.deepEqual(odluka({ follow_up_poslat: true }), { posalji: false, razlog: "vec_poslat" });
});

test("follow-up: samo u režimu bot, samo na Instagramu, samo kad je asistent uključen", () => {
  assert.deepEqual(odluka({ rezim: "ruzica" }), { posalji: false, razlog: "rezim" });
  assert.deepEqual(odluka({ rezim: "pauza" }), { posalji: false, razlog: "rezim" });
  assert.deepEqual(odluka({ kanal: "web_test" }), { posalji: false, razlog: "kanal" });
  assert.deepEqual(odluka({}, { podesavanja: { ukljucen: false } }), { posalji: false, razlog: "iskljucen" });
});

test("follow-up: bez stavke ili sa nacrtom koji čeka nema šta da se podseća", () => {
  assert.deepEqual(odluka({ prikupljeno: { stavke: [] } }), { posalji: false, razlog: "nema_stavke" });
  assert.deepEqual(odluka({}, { imaNacrt: true }), { posalji: false, razlog: "ima_nacrt" });
});

test("follow-up: tek posle 3 h, najkasnije do 20 h", () => {
  assert.deepEqual(odluka({ poslednja_kupac: pre(2.9) }), { posalji: false, razlog: "prerano" });
  assert.deepEqual(odluka({ poslednja_kupac: pre(3) }), { posalji: true });
  assert.deepEqual(odluka({ poslednja_kupac: pre(20) }), { posalji: true });
  assert.deepEqual(odluka({ poslednja_kupac: pre(20.1) }), { posalji: false, razlog: "prekasno" });
  assert.deepEqual(odluka({ poslednja_kupac: null }), { posalji: false, razlog: "prerano" });
});

test("follow-up: zatvoren prozor → ništa se ne šalje", () => {
  assert.deepEqual(odluka({ prozor_do: pre(1) }), { posalji: false, razlog: "prozor" });
  assert.deepEqual(odluka({ prozor_do: null }), { posalji: false, razlog: "prozor" });
});

test("follow-up: ne ide noću", () => {
  const nocu = new Date("2026-12-08T01:00:00Z"); // 02:00 u Beogradu
  const r = razgovor({ poslednja_kupac: new Date(nocu.getTime() - 5 * 3600_000).toISOString(), prozor_do: new Date(nocu.getTime() + 19 * 3600_000).toISOString() });
  assert.deepEqual(odlukaOFollowUpu({ razgovor: r, podesavanja: { ukljucen: true }, imaNacrt: false, sada: nocu }), { posalji: false, razlog: "noc" });
  assert.equal(uDnevnomTerminu(new Date("2026-12-08T08:00:00Z")), true); // 09:00
  assert.equal(uDnevnomTerminu(new Date("2026-12-08T07:59:00Z")), false); // 08:59
  assert.equal(uDnevnomTerminu(new Date("2026-12-08T19:59:00Z")), true); // 20:59
  assert.equal(uDnevnomTerminu(new Date("2026-12-08T20:00:00Z")), false); // 21:00
});

test("follow-up: tekst pominje datum samo ako je ispravan i nije prošao", () => {
  assert.equal(tekstFollowUpa({ datum_isporuke: "2026-12-24" }, "2026-12-08"), "Ako Vam i dalje treba porudžbina za 24.12.2026., tu smo da je završimo 💜");
  const bez = "Ako Vam i dalje treba porudžbina, tu smo da je završimo 💜";
  assert.equal(tekstFollowUpa({}, "2026-12-08"), bez);
  assert.equal(tekstFollowUpa({ datum_isporuke: "2026-12-01" }, "2026-12-08"), bez);
  assert.equal(tekstFollowUpa({ datum_isporuke: "sutra" }, "2026-12-08"), bez);
});

// ── Nacrti ─────────────────────────────────────────────────────────

test("nacrt ističe kad datum isporuke prođe (ne na sam dan)", () => {
  assert.equal(nacrtIstekao({ datum_isporuke: "2026-12-07" }, "2026-12-08"), true);
  assert.equal(nacrtIstekao({ datum_isporuke: "2026-12-08" }, "2026-12-08"), false);
  assert.equal(nacrtIstekao({ datum_isporuke: "2026-12-09" }, "2026-12-08"), false);
  assert.equal(nacrtIstekao(null, "2026-12-08"), false);
  assert.equal(nacrtIstekao({ datum_isporuke: "" }, "2026-12-08"), false);
});

test("podsetnik: jednom, za pravi nacrt koji čeka duže od 24 h", () => {
  const n = { created_at: pre(25), podsetnik_poslat: false, test: false };
  assert.equal(trebaPodsetnik(n, SADA), true);
  assert.equal(trebaPodsetnik({ ...n, created_at: pre(23) }, SADA), false);
  assert.equal(trebaPodsetnik({ ...n, podsetnik_poslat: true }, SADA), false);
  assert.equal(trebaPodsetnik({ ...n, test: true }, SADA), false);
  assert.equal(trebaPodsetnik({ ...n, created_at: "" }, SADA), false);
});

test("podsetnik: bez polja u bazi (šema nije uvezena) se ne šalje", () => {
  assert.equal(trebaPodsetnik({ created_at: pre(48), podsetnik_poslat: undefined, test: false }, SADA), false);
});

test("brisanje poruka: granica je 180 dana unazad, u obliku koji PocketBase poredi", () => {
  assert.equal(granicaBrisanjaPoruka(new Date("2026-12-08T11:00:00.000Z")), "2026-06-11 11:00:00.000Z");
});
