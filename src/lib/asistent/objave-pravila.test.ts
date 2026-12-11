// Unit testovi (`npm test`): koji proizvod iz kataloga je na deljenoj objavi,
// vezivanje objave za proizvod i šta model o tome dobija. Bez baze i bez mreže.
import test from "node:test";
import assert from "node:assert/strict";
import { idObjave, ocistiObjave, oznakaPriloga } from "@/lib/asistent/prilozi";
import { objaveZaEkran, poveziObjavuUKatalogu, proizvodNaObjavi, zadrziVezeObjava } from "@/lib/asistent/objave-pravila";
import { ocistiKatalog, procitajKatalog } from "@/lib/asistent/validacija";
import { porukeZaModel } from "@/lib/asistent/prompt";
import type { KatalogStavka, Prilog } from "@/lib/asistent/tipovi";

const ID_MIKS = "18118012259036666";
const ID_DOBOS = "18101469140572765";
const cdn = (id: string, potpis = "abc") => `https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=${id}&signature=${potpis}`;
const objava = (id: string, naslov?: string, potpis?: string): Prilog => ({ vrsta: "objava", url: cdn(id, potpis), ...(naslov ? { naslov } : {}) });

const st = (kategorija: string, naziv: string, izmene: Partial<KatalogStavka> = {}): KatalogStavka => ({
  kategorija,
  naziv,
  cena_po_kg: 2500,
  min_kolicina: 2,
  jedinica: "kg",
  aktivan: true,
  ...izmene,
});

const KATALOG: KatalogStavka[] = [
  st("Sitni kolači", "Miks sitnih kolača", { objave: [ID_MIKS] }),
  st("Premium torte", "Doboš torta", { cena_po_kg: 2800 }),
  st("Premium torte", "Pistać Malina", { cena_po_kg: 2800 }),
  st("Raw torte", "Pistać Malina", { cena_po_kg: 3500 }),
  st("Kolači", "Žito"),
  st("Sitni kolači", "Classic Box", { aktivan: false, objave: ["123456789"] }),
];

const OPIS_MIKSA = "Kolači koji se pamte 🤍 Pečeni lešnik, pistaći, američki badem, liofilizirana malina i prava čokolada.";

test("objave: ID objave iz adrese (isti za svakog kupca, potpis se menja)", () => {
  assert.equal(idObjave(objava(ID_MIKS, undefined, "x1")), ID_MIKS);
  assert.equal(idObjave(objava(ID_MIKS, undefined, "y2")), ID_MIKS);
  assert.equal(idObjave({ vrsta: "reel", url: cdn("17999999999999999") }), "17999999999999999");
  // samo objava i reel, samo Metina adresa, samo broj
  assert.equal(idObjave({ vrsta: "video", url: cdn(ID_MIKS) }), null);
  assert.equal(idObjave({ vrsta: "objava", url: `https://primer.com/?asset_id=${ID_MIKS}` }), null);
  assert.equal(idObjave({ vrsta: "objava", url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=abc" }), null);
  assert.equal(idObjave({ vrsta: "objava", url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?signature=abc" }), null);
});

test("objave: čišćenje spiska ID-jeva", () => {
  assert.deepEqual(ocistiObjave([ID_MIKS, ID_MIKS, "abc", 123, "12", ID_DOBOS]), [ID_MIKS, ID_DOBOS]);
  assert.deepEqual(ocistiObjave("nije niz"), []);
  assert.equal(ocistiObjave(Array.from({ length: 50 }, (_, i) => String(1000000 + i))).length, 30);
});

test("objave: katalog čuva veze kroz čitanje i formu, bez polja kad ih nema", () => {
  const red = { kategorija: "Sitni kolači", naziv: "Miks sitnih kolača", cena_po_kg: "2500", min_kolicina: "2", jedinica: "kg", aktivan: true };
  assert.deepEqual(ocistiKatalog([{ ...red, objave: [ID_MIKS, "loše"] }])[0].objave, [ID_MIKS]);
  assert.equal("objave" in ocistiKatalog([{ ...red, objave: [] }])[0], false);
  assert.equal("objave" in ocistiKatalog([red])[0], false);
  assert.deepEqual(procitajKatalog([{ ...red, objave: [ID_MIKS] }])[0].objave, [ID_MIKS]);
});

test("objave: oznaka vlasnice ima prednost i važi za svakog kupca", () => {
  assert.deepEqual(proizvodNaObjavi(objava(ID_MIKS, OPIS_MIKSA, "drugi-kupac"), KATALOG), {
    naziv: "Miks sitnih kolača",
    kategorija: "Sitni kolači",
    izvor: "oznaka",
  });
  // ni naslov reela ne menja vezu
  assert.equal(proizvodNaObjavi({ vrsta: "reel", url: cdn(ID_MIKS), naslov: "Doboš torta" }, KATALOG)?.naziv, "Miks sitnih kolača");
  // sakriven proizvod ne važi, pa ni njegova veza
  assert.equal(proizvodNaObjavi(objava("123456789"), KATALOG), null);
});

test("objave: opis koji pominje tačno jedan proizvod je samo nagoveštaj", () => {
  assert.deepEqual(proizvodNaObjavi(objava(ID_DOBOS, "Dobos torta — strpljenje u slojevima."), KATALOG), {
    naziv: "Doboš torta",
    kategorija: "Premium torte",
    izvor: "opis",
  });
  // isti naziv u dve kategorije: naziv da, kategoriju bira razgovor
  assert.deepEqual(proizvodNaObjavi(objava("17000000000000001", "Nova Pistać malina je tu"), KATALOG), { naziv: "Pistać Malina", izvor: "opis" });
  // dva različita proizvoda u opisu: ne nagađa se
  assert.equal(proizvodNaObjavi(objava("17000000000000002", "Doboš torta i Pistać Malina"), KATALOG), null);
  // kratak naziv („Žito“) se ne traži u opisu
  assert.equal(proizvodNaObjavi(objava("17000000000000003", "Žito za slavu"), KATALOG), null);
  // deo reči nije naziv
  assert.equal(proizvodNaObjavi(objava("17000000000000004", "Doboš tortama"), KATALOG), null);
  // opis bez naziva (objava miksa pre nego što je vezana)
  assert.equal(proizvodNaObjavi(objava("17000000000000005", OPIS_MIKSA), KATALOG), null);
  assert.equal(proizvodNaObjavi({ vrsta: "video", url: cdn(ID_DOBOS), naslov: "Doboš torta" }, KATALOG), null);
});

test("objave: oznaka za model kaže koji je proizvod", () => {
  const p = objava(ID_MIKS, "Kolači koji se pamte");
  assert.equal(
    oznakaPriloga(p, true, proizvodNaObjavi(p, KATALOG)),
    "[Kupac je podelio objavu sa Instagrama, opis: „Kolači koji se pamte“; na ovoj objavi je proizvod iz kataloga „Miks sitnih kolača“ (Sitni kolači), tako ju je označila vlasnica] (slika je priložena)"
  );
  const d = objava(ID_DOBOS, "Doboš torta");
  assert.equal(
    oznakaPriloga(d, false, proizvodNaObjavi(d, KATALOG)),
    "[Kupac je podelio objavu sa Instagrama, opis: „Doboš torta“; opis objave pominje proizvod iz kataloga „Doboš torta“ (Premium torte)]"
  );
  // bez kataloga: kao ranije
  assert.equal(oznakaPriloga(p), "[Kupac je podelio objavu sa Instagrama, opis: „Kolači koji se pamte“]");
});

test("objave: porukeZaModel dodaje proizvod u oznaku deljene objave", () => {
  const poruke: Parameters<typeof porukeZaModel>[0] = [
    { smer: "kupac", tekst: "", prilozi: [], drugi_prilozi: [objava(ID_MIKS, "Kolači koji se pamte")] },
    { smer: "kupac", tekst: "Može li još informacija o ovome?", prilozi: [] },
  ];
  const zaModel = porukeZaModel(poruke, new Map(), KATALOG);
  assert.equal(zaModel?.length, 1);
  const tekst = String(zaModel?.[0].content);
  assert.match(tekst, /proizvod iz kataloga „Miks sitnih kolača“ \(Sitni kolači\), tako ju je označila vlasnica/);
  assert.match(tekst, /Može li još informacija o ovome\?$/);
  assert.doesNotMatch(String(porukeZaModel(poruke)?.[0].content), /iz kataloga/);
});

test("objave: vezivanje objave za proizvod u redovima iz baze", () => {
  const redovi: unknown[] = [
    { kategorija: "Sitni kolači", naziv: "Miks sitnih kolača", cena_po_kg: 2500, min_kolicina: 2, jedinica: "kg", aktivan: true },
    { kategorija: "Premium torte", naziv: "Doboš torta", cena_po_kg: 2800, min_kolicina: 2, jedinica: "kg", aktivan: true, objave: [ID_MIKS] },
    { naziv: "", cena_po_kg: 0 }, // neispravan red ostaje netaknut
    "nije red",
  ];
  const posle = poveziObjavuUKatalogu(redovi, ID_MIKS, { kategorija: "Sitni kolači", naziv: " Miks sitnih kolača " });
  assert.ok(Array.isArray(posle));
  assert.deepEqual((posle[0] as KatalogStavka).objave, [ID_MIKS]);
  assert.equal("objave" in (posle[1] as object), false); // jedna objava, jedan proizvod
  assert.deepEqual(posle[2], { naziv: "", cena_po_kg: 0 });
  assert.equal(posle[3], "nije red");
  assert.equal((posle[1] as KatalogStavka).cena_po_kg, 2800); // ostala polja se ne diraju

  const skinuto = poveziObjavuUKatalogu(posle, ID_MIKS, null);
  assert.ok(Array.isArray(skinuto));
  assert.equal("objave" in (skinuto[0] as object), false);

  assert.equal(typeof poveziObjavuUKatalogu(redovi, ID_MIKS, { kategorija: "Torte", naziv: "Nepostojeća" }), "string");
  assert.equal(typeof poveziObjavuUKatalogu(redovi, "abc", null), "string");
  // isti naziv u dve kategorije: vezuje se samo na izabranu
  const dve = poveziObjavuUKatalogu(KATALOG, ID_DOBOS, { kategorija: "Raw torte", naziv: "Pistać Malina" }) as KatalogStavka[];
  assert.equal(dve.find((k) => k.kategorija === "Premium torte" && k.naziv === "Pistać Malina")?.objave, undefined);
  assert.deepEqual(dve.find((k) => k.kategorija === "Raw torte")?.objave, [ID_DOBOS]);
  // sakriven proizvod ne može da dobije objavu
  assert.equal(typeof poveziObjavuUKatalogu(KATALOG, ID_DOBOS, { kategorija: "Sitni kolači", naziv: "Classic Box" }), "string");
});

test("objave: forma Podešavanja ne vraća stare veze preko novih", () => {
  const uBazi = [st("Sitni kolači", "Miks sitnih kolača", { objave: [ID_MIKS, ID_DOBOS] }), st("Premium torte", "Doboš torta")];
  const izForme = [
    st("Sitni kolači", "Miks sitnih kolača", { cena_po_kg: 2600 }), // forma otvorena pre vezivanja
    st("Premium torte", "Doboš torta", { objave: [ID_DOBOS] }), // stara veza iz forme
    st("Premium torte", "Doboš torta XL", { objave: ["17000000000000009"] }), // preimenovan: nosi svoje
  ];
  const cuva = zadrziVezeObjava(izForme, uBazi);
  assert.deepEqual(cuva[0].objave, [ID_MIKS, ID_DOBOS]);
  assert.equal(cuva[0].cena_po_kg, 2600);
  assert.equal("objave" in cuva[1], false);
  assert.deepEqual(cuva[2].objave, ["17000000000000009"]);
});

test("objave: podaci za ekran razgovora", () => {
  const ekran = objaveZaEkran(KATALOG, [objava(ID_MIKS), objava(ID_DOBOS, "Doboš torta"), objava("17000000000000001", "Pistać Malina"), { vrsta: "video", url: cdn("1700000000000") }]);
  assert.ok(ekran);
  assert.equal(ekran.proizvodi.length, 5); // samo aktivni
  assert.deepEqual(ekran.veze, { [ID_MIKS]: { kategorija: "Sitni kolači", naziv: "Miks sitnih kolača" } });
  // predlog samo kad je kategorija jasna
  assert.deepEqual(ekran.predlozi, { [ID_DOBOS]: { kategorija: "Premium torte", naziv: "Doboš torta" } });
  assert.equal(objaveZaEkran([st("A", "B", { aktivan: false })], []), null);
});
