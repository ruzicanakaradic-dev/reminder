// Testovi preuzimanja slika za model (`npm test`). Mreža je lažna: `fetch` se
// zamenjuje, pa se proverava samo naše ponašanje (koje adrese se otvaraju,
// preusmerenja, veličina, vrsta fajla, isključivanje).
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { preuzmiSlikeZaModel, slikeZaModelUkljucene } from "@/lib/asistent/slike";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
const u = (n: number) => `https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=${n}`;

const praviFetch = globalThis.fetch;
const praviLog = console.info;
let pozivi: string[] = [];

function lazniFetch(odgovori: Record<string, () => Response>) {
  pozivi = [];
  console.info = () => undefined;
  globalThis.fetch = (async (ulaz: string | URL | Request, opcije?: RequestInit) => {
    const adresa = String(ulaz);
    pozivi.push(adresa);
    assert.equal(opcije?.redirect, "manual"); // preusmerenja proveravamo sami
    const odgovor = odgovori[adresa];
    if (!odgovor) throw new Error("nema mreže");
    return odgovor();
  }) as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = praviFetch;
  console.info = praviLog;
  delete process.env.ASISTENT_SLIKE;
});

test("preuzimanje: slika stiže kao base64 sa vrstom iz bajtova, ne iz zaglavlja", async () => {
  lazniFetch({ [u(1)]: () => new Response(JPEG, { headers: { "content-type": "application/octet-stream" } }) });
  const slike = await preuzmiSlikeZaModel([u(1)]);
  assert.deepEqual([...slike.entries()], [[u(1), { media_type: "image/jpeg", data: Buffer.from(JPEG).toString("base64") }]]);
});

test("preuzimanje: adresa van Metinih domena se ne otvara, ni posle preusmerenja", async () => {
  lazniFetch({
    [u(1)]: () => new Response(null, { status: 302, headers: { location: "https://zlo.example/a.jpg" } }),
    [u(2)]: () => new Response(null, { status: 302, headers: { location: "https://scontent.cdninstagram.com/v/a.jpg" } }),
    "https://scontent.cdninstagram.com/v/a.jpg": () => new Response(JPEG),
    "https://zlo.example/a.jpg": () => new Response(JPEG),
  });
  const slike = await preuzmiSlikeZaModel(["https://zlo.example/b.jpg", "http://169.254.169.254/", u(1), u(2)]);
  assert.deepEqual([...slike.keys()], [u(2)]); // ključ je adresa iz poruke, ne krajnja
  assert.deepEqual(pozivi.sort(), [u(1), u(2), "https://scontent.cdninstagram.com/v/a.jpg"].sort());
});

test("preuzimanje: video, HTML, prevelik fajl, greška i pad mreže ne daju sliku i ne bacaju", async () => {
  const veliko = new Uint8Array(3_600_000);
  veliko.set(JPEG);
  lazniFetch({
    [u(1)]: () => new Response(new TextEncoder().encode("\u0000\u0000\u0000 ftypisom mp4 video")),
    [u(2)]: () => new Response("<!DOCTYPE html><html>prijavi se</html>"),
    [u(3)]: () => new Response(veliko),
    [u(4)]: () => new Response(JPEG, { headers: { "content-length": "99999999" } }),
    [u(5)]: () => new Response("istekla adresa", { status: 403 }),
    [u(7)]: () => new Response(JPEG),
  });
  const slike = await preuzmiSlikeZaModel([u(1), u(2), u(3), u(4), u(5), u(6), u(7)]);
  assert.deepEqual([...slike.keys()], [u(7)]);
});

test("preuzimanje: ASISTENT_SLIKE=0 isključuje slike bez ijednog zahteva", async () => {
  lazniFetch({ [u(1)]: () => new Response(JPEG) });
  assert.equal(slikeZaModelUkljucene(), true);
  process.env.ASISTENT_SLIKE = "0";
  assert.equal(slikeZaModelUkljucene(), false);
  assert.equal((await preuzmiSlikeZaModel([u(1)])).size, 0);
  assert.deepEqual(pozivi, []);
  assert.equal((await preuzmiSlikeZaModel([])).size, 0);
});
