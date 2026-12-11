// Unit testovi MCP servera samo za čitanje (`npm test`): token, opseg, provera
// filtera/sorta/polja, čišćenje zapisa i JSON-RPC protokol sa lažnim izvorom. Bez baze i mreže.
import test from "node:test";
import assert from "node:assert/strict";
import {
  ALATI,
  GreskaUlaza,
  obradiPoruku,
  obradiTelo,
  ocistiSemu,
  ocistiZapis,
  opsegIzEnv,
  proveriFilter,
  proveriPolja,
  proveriSort,
  proveriStranu,
  tokenIzZaglavlja,
  tokenVazi,
  type IzvorPodataka,
  type UpitListe,
} from "@/lib/mcp/pravila";

const TAJNA = "a".repeat(40);
const zaglavlja = (h: Record<string, string>) => new Headers(h);

test("token: Bearer ili x-api-key, isti kao tajna", () => {
  assert.equal(tokenIzZaglavlja(zaglavlja({ authorization: `Bearer ${TAJNA}` })), TAJNA);
  assert.equal(tokenIzZaglavlja(zaglavlja({ "x-api-key": TAJNA })), TAJNA);
  assert.equal(tokenIzZaglavlja(zaglavlja({ authorization: `Basic ${TAJNA}` })), null);
  assert.equal(tokenVazi(TAJNA, TAJNA), true);
  assert.equal(tokenVazi("pogresan", TAJNA), false);
  assert.equal(tokenVazi(null, TAJNA), false);
});

test("token: bez tajne ili sa kratkom tajnom ruta je zatvorena", () => {
  assert.equal(tokenVazi("x", undefined), false);
  assert.equal(tokenVazi("", ""), false);
  assert.equal(tokenVazi("kratko", "kratko"), false);
});

test("opseg: jedna korisnica, sve uz izričito 1, inače zatvoreno", () => {
  assert.deepEqual(opsegIzEnv({ READONLY_MCP_USER_ID: "abc123" }), { vrsta: "korisnica", userId: "abc123" });
  assert.deepEqual(opsegIzEnv({ READONLY_MCP_SVE_KORISNICE: "1" }), { vrsta: "sve" });
  assert.equal(opsegIzEnv({}), null);
  assert.equal(opsegIzEnv({ READONLY_MCP_SVE_KORISNICE: "true" }), null);
  assert.equal(opsegIzEnv({ READONLY_MCP_USER_ID: "x' || 1=1" }), null);
  // jedna korisnica ima prednost
  assert.deepEqual(opsegIzEnv({ READONLY_MCP_USER_ID: "abc", READONLY_MCP_SVE_KORISNICE: "1" }), { vrsta: "korisnica", userId: "abc" });
});

test("filter: običan prolazi", () => {
  assert.equal(proveriFilter(' status != "isporuceno" && datum_isporuke >= "2026-12-01" '), 'status != "isporuceno" && datum_isporuke >= "2026-12-01"');
  assert.equal(proveriFilter("(grad = 'Inđija' || grad = 'Novi Sad') && total > 0"), "(grad = 'Inđija' || grad = 'Novi Sad') && total > 0");
  assert.equal(proveriFilter('kupac_ime ~ "(Pera)"'), 'kupac_ime ~ "(Pera)"');
  assert.equal(proveriFilter(undefined), null);
  assert.equal(proveriFilter("  "), null);
});

test("filter: ne sme da izađe iz svoje zagrade", () => {
  assert.throws(() => proveriFilter("1=1) || (1=1"), GreskaUlaza);
  assert.throws(() => proveriFilter("(a = 1"), GreskaUlaza);
  assert.throws(() => proveriFilter('a = "nezatvoreno'), GreskaUlaza);
  assert.throws(() => proveriFilter('a = "x\\") || (1=1'), GreskaUlaza);
});

test("filter: tajna polja i druge kolekcije su zabranjeni", () => {
  for (const f of [
    "user.password != ''",
    "user.email ~ 'gmail'",
    "user.tokenKey != ''",
    "@collection.ig_veze.access_token != ''",
    "ig_veze_via_user.access_token != ''",
    "push_subscriptions_via_user.endpoint != ''",
    "@request.auth.id != ''",
  ]) {
    assert.throws(() => proveriFilter(f), GreskaUlaza, f);
  }
  assert.throws(() => proveriFilter(42), GreskaUlaza);
  assert.throws(() => proveriFilter("a".repeat(1001)), GreskaUlaza);
});

test("sort: imena polja, bez izraza i tajni", () => {
  assert.equal(proveriSort("-datum_isporuke, redni_broj"), "-datum_isporuke,redni_broj");
  assert.equal(proveriSort(undefined), null);
  assert.throws(() => proveriSort("@random"), GreskaUlaza);
  assert.throws(() => proveriSort("user.password"), GreskaUlaza);
  assert.throws(() => proveriSort("a; drop"), GreskaUlaza);
});

test("polja: users samo dozvoljena, ostalo po imenu", () => {
  assert.equal(proveriPolja("users", undefined), "id,ime_biznisa,plan,trial_do,blokiran,created,updated");
  assert.equal(proveriPolja("users", ["id", "email", "plan"]), "id,plan");
  assert.throws(() => proveriPolja("users", ["email"]), GreskaUlaza);
  assert.equal(proveriPolja("orders", undefined), null);
  assert.equal(proveriPolja("orders", ["id", "total", "id"]), "id,total");
  assert.throws(() => proveriPolja("orders", ["expand.user.email"]), GreskaUlaza);
  assert.throws(() => proveriPolja("orders", ["*"]), GreskaUlaza);
});

test("strana: granice", () => {
  assert.deepEqual(proveriStranu(undefined, undefined), { strana: 1, poStrani: 50 });
  assert.deepEqual(proveriStranu(3, 200), { strana: 3, poStrani: 200 });
  assert.throws(() => proveriStranu(0, 10), GreskaUlaza);
  assert.throws(() => proveriStranu(1, 201), GreskaUlaza);
  assert.throws(() => proveriStranu(1.5, 10), GreskaUlaza);
});

test("čišćenje: tajna polja nikad ne izlaze", () => {
  const korisnica = { id: "u1", email: "x@y.z", password: "h", tokenKey: "t", plan: "paid", ime_biznisa: "RDK", verified: true };
  assert.deepEqual(ocistiZapis("users", korisnica), { id: "u1", plan: "paid", ime_biznisa: "RDK" });
  assert.deepEqual(ocistiZapis("orders", { id: "o1", total: 5, expand: { user: { email: "x" } } }), { id: "o1", total: 5 });
  assert.deepEqual(
    ocistiSemu("users", [{ name: "id", type: "text" }, { name: "email", type: "email" }, { name: "password", type: "password", hidden: true }, { name: "plan", type: "select" }]),
    [{ ime: "id", tip: "text" }, { ime: "plan", tip: "select" }]
  );
});

// ── Protokol ──

function lazniIzvor() {
  const upiti: UpitListe[] = [];
  const izvor: IzvorPodataka = {
    async sema() {
      return [{ kolekcija: "orders", polja: [{ ime: "id", tip: "text" }] }];
    },
    async lista(upit) {
      upiti.push(upit);
      return { strana: upit.strana, po_strani: upit.poStrani, ukupno: 1, ukupno_strana: 1, zapisi: [{ id: "o1", total: 100, expand: { x: 1 } }] };
    },
    async zapis(_k, id) {
      return id === "postoji" ? { id, email: "tajno@x.y", ime: "Pera" } : null;
    },
  };
  return { izvor, upiti };
}

test("initialize: vraća traženu podržanu verziju i alate", async () => {
  const { izvor } = lazniIzvor();
  const o = (await obradiPoruku({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, izvor)) as {
    result: { protocolVersion: string; capabilities: { tools: unknown } };
  };
  assert.equal(o.result.protocolVersion, "2025-06-18");
  assert.ok(o.result.capabilities.tools);
  const n = (await obradiPoruku({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } }, izvor)) as {
    result: { protocolVersion: string };
  };
  assert.equal(n.result.protocolVersion, "2025-06-18");
});

test("obaveštenja i nepoznate metode", async () => {
  const { izvor } = lazniIzvor();
  assert.equal(await obradiPoruku({ jsonrpc: "2.0", method: "notifications/initialized" }, izvor), null);
  assert.equal(await obradiTelo({ jsonrpc: "2.0", method: "notifications/initialized" }, izvor), null);
  const o = (await obradiPoruku({ jsonrpc: "2.0", id: "a", method: "resources/list" }, izvor)) as { error: { code: number } };
  assert.equal(o.error.code, -32601);
  const p = (await obradiPoruku({ jsonrpc: "2.0", id: 3, method: "ping" }, izvor)) as { result: unknown };
  assert.deepEqual(p.result, {});
});

test("tools/list: samo alati za čitanje", async () => {
  const { izvor } = lazniIzvor();
  const o = (await obradiPoruku({ jsonrpc: "2.0", id: 1, method: "tools/list" }, izvor)) as { result: { tools: typeof ALATI } };
  assert.deepEqual(o.result.tools.map((t) => t.name), ["spisak_kolekcija", "lista_zapisa", "jedan_zapis"]);
  for (const t of o.result.tools) assert.equal(t.annotations.readOnlyHint, true);
});

test("tools/call lista_zapisa: provereni ulaz ide izvoru, izlaz očišćen", async () => {
  const { izvor, upiti } = lazniIzvor();
  const o = (await obradiPoruku(
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "lista_zapisa", arguments: { kolekcija: "orders", filter: 'status = "primljena"', sort: "-created", po_strani: 10 } } },
    izvor
  )) as { result: { content: { text: string }[]; isError?: boolean } };
  assert.equal(o.result.isError, undefined);
  assert.deepEqual(upiti[0], { kolekcija: "orders", filter: 'status = "primljena"', sort: "-created", polja: null, strana: 1, poStrani: 10 });
  const podaci = JSON.parse(o.result.content[0].text);
  assert.deepEqual(podaci.zapisi, [{ id: "o1", total: 100 }]);
});

test("tools/call: nedozvoljena kolekcija i loš filter su greška alata, izvor se ne zove", async () => {
  const { izvor, upiti } = lazniIzvor();
  for (const args of [
    { kolekcija: "ig_veze" },
    { kolekcija: "push_subscriptions" },
    { kolekcija: "_superusers" },
    { kolekcija: "orders", filter: "1=1) || (1=1" },
  ]) {
    const o = (await obradiPoruku({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "lista_zapisa", arguments: args } }, izvor)) as {
      result: { isError?: boolean };
    };
    assert.equal(o.result.isError, true, JSON.stringify(args));
  }
  assert.equal(upiti.length, 0);
});

test("tools/call jedan_zapis: očišćen, nepostojeći je greška alata", async () => {
  const { izvor } = lazniIzvor();
  const o = (await obradiPoruku({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "jedan_zapis", arguments: { kolekcija: "customers", id: "postoji" } } }, izvor)) as {
    result: { content: { text: string }[] };
  };
  assert.deepEqual(JSON.parse(o.result.content[0].text), { id: "postoji", ime: "Pera" });
  const n = (await obradiPoruku({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "jedan_zapis", arguments: { kolekcija: "customers", id: "nema" } } }, izvor)) as {
    result: { isError?: boolean };
  };
  assert.equal(n.result.isError, true);
});

test("tools/call: pad izvora ne otkriva detalje", async () => {
  const izvor: IzvorPodataka = {
    async sema() {
      throw new Error("tajna-adresa.railway.app odbio");
    },
    async lista() {
      throw new Error("x");
    },
    async zapis() {
      throw new Error("x");
    },
  };
  const o = (await obradiPoruku({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "spisak_kolekcija" } }, izvor)) as {
    result: { isError: boolean; content: { text: string }[] };
  };
  assert.equal(o.result.isError, true);
  assert.ok(!o.result.content[0].text.includes("railway"));
});

test("niz poruka: odgovori samo na zahteve", async () => {
  const { izvor } = lazniIzvor();
  const o = (await obradiTelo(
    [
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 9, method: "ping" },
    ],
    izvor
  )) as { id: number }[];
  assert.deepEqual(o.map((x) => x.id), [9]);
});
