// Unit testovi čistih pravila Instagram kanala (`npm test`): potpis, čitanje
// webhooka, echo, prozor, deljenje poruke, OAuth state. Bez baze i bez mreže.
import test from "node:test";
import assert from "node:assert/strict";
import {
  opisZaLog,
  OPIS_ODBIJANJA,
  vrstaOdbijanja,
  WEBHOOK_POLJA_REDOM,
  OZNAKA_DRUGOG_PRILOGA,
  istekTokena,
  istiTekst,
  cekaNaRok,
  CEKANJE_VLASNICE_MS,
  jeNasEcho,
  jeReakcijaNaPricu,
  krajDanaBeograd,
  logPriloga,
  logReakcije,
  napraviState,
  parsirajWebhook,
  planNastavka,
  podeliPoruku,
  potpisTela,
  proveriPotpis,
  proveriState,
  prozorDo,
  prozorOtvoren,
  rezimPosleRucnePoruke,
  rokPoslePorukeKupca,
  tekstPorukeKupca,
  tekstRucnePoruke,
  tokenIzOdgovora,
  vremeNastavka,
} from "@/lib/asistent/kanali/instagram-pravila";

const BIZNIS = "17841400000000001";
const KUPAC = "9900000000000001";

function webhook(message: Record<string, unknown>, opcije: { echo?: boolean; entryId?: string } = {}) {
  const odBiznisa = opcije.echo === true;
  return {
    object: "instagram",
    entry: [
      {
        id: opcije.entryId ?? BIZNIS,
        time: 1765180800000,
        messaging: [
          {
            sender: { id: odBiznisa ? BIZNIS : KUPAC },
            recipient: { id: odBiznisa ? KUPAC : BIZNIS },
            timestamp: 1765180800000,
            message: { mid: "mid.1", ...message, ...(odBiznisa ? { is_echo: true } : {}) },
          },
        ],
      },
    ],
  };
}

// ── Potpis ─────────────────────────────────────────────────────────

test("potpis: ispravan prolazi, pogrešan i izmenjeno telo ne", () => {
  const telo = JSON.stringify(webhook({ text: "Zdravo" }));
  const potpis = potpisTela(telo, "tajna-1");
  assert.match(potpis, /^sha256=[0-9a-f]{64}$/);
  assert.equal(proveriPotpis(telo, potpis, ["tajna-1"]), true);
  assert.equal(proveriPotpis(telo, potpis.toUpperCase().replace("SHA256", "sha256"), ["tajna-1"]), true);
  assert.equal(proveriPotpis(telo + " ", potpis, ["tajna-1"]), false);
  assert.equal(proveriPotpis(telo, potpis, ["druga-tajna"]), false);
  assert.equal(proveriPotpis(telo, potpis.slice(0, -1) + (potpis.endsWith("0") ? "1" : "0"), ["tajna-1"]), false);
});

test("potpis: bez zaglavlja, bez tajne ili u pogrešnom obliku → odbijen", () => {
  const telo = "{}";
  const potpis = potpisTela(telo, "tajna-1");
  assert.equal(proveriPotpis(telo, null, ["tajna-1"]), false);
  assert.equal(proveriPotpis(telo, "", ["tajna-1"]), false);
  assert.equal(proveriPotpis(telo, potpis, []), false);
  assert.equal(proveriPotpis(telo, potpis, ["", undefined, null]), false);
  assert.equal(proveriPotpis(telo, potpis.replace("sha256=", "sha1="), ["tajna-1"]), false);
  assert.equal(proveriPotpis(telo, "sha256=abc", ["tajna-1"]), false);
  // potpis praznom tajnom ne sme da prođe kad tajna nije podešena
  assert.equal(proveriPotpis(telo, potpisTela(telo, ""), [""]), false);
});

test("potpis: prolazi ako odgovara bilo kojoj od podešenih tajni", () => {
  const telo = "{\"a\":1}";
  assert.equal(proveriPotpis(telo, potpisTela(telo, "druga"), ["prva", "druga"]), true);
});

test("istiTekst: jednako samo za iste neprazne tekstove", () => {
  assert.equal(istiTekst("abc", "abc"), true);
  assert.equal(istiTekst("abc", "abd"), false);
  assert.equal(istiTekst("abc", "abcd"), false);
  assert.equal(istiTekst("", ""), false);
  assert.equal(istiTekst(undefined, undefined), false);
  assert.equal(istiTekst("abc", null), false);
});

// ── Webhook ────────────────────────────────────────────────────────

test("webhook: tekstualna poruka kupca", () => {
  const [d, ...ostalo] = parsirajWebhook(webhook({ text: "  Koliko košta torta?  " }));
  assert.equal(ostalo.length, 0);
  assert.deepEqual(d, {
    vrsta: "poruka",
    igNalog: BIZNIS,
    kupacId: KUPAC,
    mid: "mid.1",
    tekst: "Koliko košta torta?",
    slike: [],
    prilozi: [],
    neotvorivo: false,
    vrstePriloga: [],
    oglas: false,
    vreme: 1765180800000,
  });
});

// Pravi Instagram mid: ~170 znakova, a poruke istog razgovora dele prvih ~100.
const midUzivo = (kraj: string) =>
  "aWdfZAG1faXRlbToxOklHTWVzc2FnZAUlEOjE3ODQxNDAwMDAwMDAwMDAxOjM0MDI4MjM2Njg0MTcxMDMwMTI0NDI1OTk1NjI0OTY2OTEwMDI3MTozMjI4NzI0MzA0NjQ5NDExMDA" + kraj;

test("webhook: mid se ne skraćuje — dve poruke istog razgovora imaju različit mid", () => {
  const a = midUzivo("4NjY1NTYzODQ0MDY1NDg0OAZDZD");
  const b = midUzivo("5OTk4ODEyMzQ1Njc4OTAxMgZDZD");
  assert.ok(a.length > 150 && a.slice(0, 100) === b.slice(0, 100));
  const [prva] = parsirajWebhook(webhook({ mid: a, text: "prva" }));
  const [druga] = parsirajWebhook(webhook({ mid: b, text: "druga" }));
  assert.equal(prva.mid, a);
  assert.equal(druga.mid, b);
  assert.notEqual(prva.mid, druga.mid);
  // predugačak mid se odbacuje (ne seče se, jer bi sečenje opet dalo isti mid)
  assert.deepEqual(parsirajWebhook(webhook({ mid: "x".repeat(2001), text: "predugo" })), []);
});

test("webhook: echo — kupac je primalac", () => {
  const [d] = parsirajWebhook(webhook({ text: "Stižemo sutra" }, { echo: true }));
  assert.equal(d.vrsta, "echo");
  assert.equal(d.kupacId, KUPAC);
  assert.equal(d.igNalog, BIZNIS);
});

test("webhook: slika ide u `slike`, ostali prilozi sa adresom u `prilozi`", () => {
  const [slika] = parsirajWebhook(
    webhook({ attachments: [{ type: "image", payload: { url: "https://cdn.example/a.jpg" } }, { type: "image", payload: { url: "javascript:alert(1)" } }] })
  );
  assert.deepEqual(slika.slike, ["https://cdn.example/a.jpg"]);
  assert.equal(slika.neotvorivo, true); // druga „slika“ nema ispravan URL
  assert.equal(slika.tekst, "");
  assert.deepEqual(slika.vrstePriloga, ["image", "image"]);

  // glasovna poruka se više ne baca: adresa se čuva, pa vlasnica može da je presluša
  const [glas] = parsirajWebhook(webhook({ attachments: [{ type: "audio", payload: { url: "https://cdn.example/a.mp4" } }] }));
  assert.deepEqual(glas.slike, []);
  assert.deepEqual(glas.prilozi, [{ vrsta: "audio", url: "https://cdn.example/a.mp4" }]);
  assert.equal(glas.neotvorivo, false);
  assert.equal(tekstPorukeKupca(glas), "");
  assert.equal(tekstPorukeKupca({ tekst: "Vidi ovo", neotvorivo: true }), `Vidi ovo\n${OZNAKA_DRUGOG_PRILOGA}`);
  assert.equal(tekstPorukeKupca({ tekst: "Zdravo", neotvorivo: false }), "Zdravo");
});

test("webhook: snimak ekrana, deljena objava, reel, video i priča se čuvaju sa vrstom i naslovom", () => {
  const [d] = parsirajWebhook(
    webhook({
      text: "Ima li ova?",
      attachments: [
        { type: "image", payload: { url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1&signature=abc" } },
        { type: "ig_reel", payload: { url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=2", title: "Esterhazi  torta\n[novo] u ponudi", reel_video_id: "123" } },
        { type: "share", payload: { url: "https://scontent.cdninstagram.com/v/objava.jpg" } },
        { type: "ig_post", payload: { url: "https://scontent.cdninstagram.com/v/objava2.jpg", title: "Reforma", id: "9" } },
        { type: "video", payload: { url: "https://video.fbcdn.net/v/klip.mp4" } },
        { type: "story_mention", payload: { url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=3" } },
        { type: "nesto_novo", payload: { url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=4" } },
      ],
    })
  );
  assert.equal(d.tekst, "Ima li ova?");
  assert.deepEqual(d.slike, ["https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1&signature=abc"]);
  assert.deepEqual(d.prilozi, [
    // naslov je tuđ tekst: jedan red, bez uglastih zagrada
    { vrsta: "reel", url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=2", naslov: "Esterhazi torta novo u ponudi" },
    { vrsta: "objava", url: "https://scontent.cdninstagram.com/v/objava.jpg" },
    { vrsta: "objava", url: "https://scontent.cdninstagram.com/v/objava2.jpg", naslov: "Reforma" },
    { vrsta: "video", url: "https://video.fbcdn.net/v/klip.mp4" },
    { vrsta: "pominjanje", url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=3" },
    { vrsta: "prilog", url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=4" }, // nepoznata vrsta se ne baca
  ]);
  assert.equal(d.neotvorivo, false);
  assert.equal(tekstPorukeKupca(d), "Ima li ova?");
  // u log idu samo nazivi vrsta, nikad adrese ni tekst
  assert.equal(logPriloga(d), "prilozi: image, ig_reel, share, ig_post, video, story_mention, nesto_novo");
  assert.equal(logPriloga(parsirajWebhook(webhook({ text: "samo tekst" }))[0]), null);
  const [cudno] = parsirajWebhook(webhook({ attachments: [{ type: "https://zlo.example/?t=tajna", payload: {} }] }));
  assert.equal(logPriloga(cudno), "prilozi: nepoznato");
});

test("webhook: odgovor na priču nosi priču, nestajuća poruka ostaje samo oznaka", () => {
  const [prica] = parsirajWebhook(webhook({ text: "Koliko košta ova?", reply_to: { story: { url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=7", id: "17" } } }));
  assert.deepEqual(prica.prilozi, [{ vrsta: "prica", url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=7" }]);
  assert.deepEqual(prica.vrstePriloga, ["reply_to_story"]);
  // odgovor na običnu poruku (reply_to.mid) nije prilog
  assert.deepEqual(parsirajWebhook(webhook({ text: "da", reply_to: { mid: "mid.0" } }))[0].prilozi, []);

  const [nestajuca] = parsirajWebhook(webhook({ attachments: [{ type: "ephemeral" }] }));
  assert.deepEqual(nestajuca.slike, []);
  assert.deepEqual(nestajuca.prilozi, []);
  assert.equal(nestajuca.neotvorivo, true);
  assert.equal(tekstPorukeKupca(nestajuca), OZNAKA_DRUGOG_PRILOGA);
  assert.equal(logPriloga(nestajuca), "prilozi: ephemeral");
});

test("webhook: Instagramova kartica (template) nije sadržaj kupca", () => {
  // Kupac pošalje broj telefona, a Instagram uz to pošalje karticu kontakta kao
  // zaseban događaj bez teksta i adrese: taj događaj se preskače, da poslednja
  // poruka kupca ostane ona sa imenom i telefonom.
  assert.deepEqual(parsirajWebhook(webhook({ attachments: [{ type: "template", payload: {} }] })), []);
  assert.deepEqual(parsirajWebhook(webhook({ attachments: [{ type: "template" }] }, { echo: true })), []);
  // kartica uz tekst: tekst ostaje, oznake „ne može da se otvori“ nema
  const [saTekstom] = parsirajWebhook(webhook({ text: "Ana, 064 123 45 67", attachments: [{ type: "template", payload: { generic: {} } }] }));
  assert.equal(saTekstom.neotvorivo, false);
  assert.equal(tekstPorukeKupca(saTekstom), "Ana, 064 123 45 67");
  assert.equal(logPriloga(saTekstom), "prilozi: template");
  // drugi prilog bez adrese u istoj poruci i dalje nosi oznaku
  const [mesano] = parsirajWebhook(webhook({ attachments: [{ type: "template" }, { type: "ephemeral" }] }));
  assert.equal(mesano.neotvorivo, true);
});

test("echo: ručna poruka vlasnice sa prilogom ne dobija kupčevu oznaku", () => {
  const [slika] = parsirajWebhook(webhook({ attachments: [{ type: "image", payload: { url: "https://cdn.example/a.jpg" } }] }, { echo: true }));
  assert.equal(slika.vrsta, "echo");
  assert.equal(tekstRucnePoruke(slika), "");
  assert.deepEqual(slika.slike, ["https://cdn.example/a.jpg"]);
  const [nista] = parsirajWebhook(webhook({ is_unsupported: true }, { echo: true }));
  assert.equal(tekstRucnePoruke(nista), "[prilog koji se ovde ne može prikazati]");
  assert.doesNotMatch(tekstRucnePoruke(nista), /Kupac/);
  assert.equal(tekstRucnePoruke(parsirajWebhook(webhook({ text: "Stižemo" }, { echo: true }))[0]), "Stižemo");
});

test("webhook: nepodržana poruka se beleži, obrisana i prazna se preskaču", () => {
  assert.equal(parsirajWebhook(webhook({ is_unsupported: true }))[0].neotvorivo, true);
  assert.deepEqual(parsirajWebhook(webhook({ is_deleted: true, text: "x" })), []);
  assert.deepEqual(parsirajWebhook(webhook({})), []);
  assert.deepEqual(parsirajWebhook(webhook({ text: "   " })), []);
});

test("webhook: poruka naloga samom sebi nije kupac", () => {
  assert.deepEqual(parsirajWebhook(webhook({ text: "proba", is_self: true })), []);
  assert.deepEqual(parsirajWebhook(webhook({ text: "proba" }, { entryId: KUPAC })), []);
});

test("webhook: referral sa oglasa se prepoznaje", () => {
  const [d] = parsirajWebhook(webhook({ text: "Zdravo", referral: { source: "ADS", type: "OPEN_THREAD", ad_id: "1" } }));
  assert.equal(d.oglas, true);
  assert.equal(parsirajWebhook(webhook({ text: "Zdravo", referral: { source: "https://ig.me/m/x" } }))[0].oglas, false);
});

test("webhook: događaji bez poruke i neočekivan oblik → prazno, bez bacanja", () => {
  const procitano = { object: "instagram", entry: [{ id: BIZNIS, messaging: [{ sender: { id: KUPAC }, recipient: { id: BIZNIS }, read: { mid: "m" } }] }] };
  assert.deepEqual(parsirajWebhook(procitano), []);
  for (const los of [null, undefined, "tekst", 5, [], {}, { object: "page", entry: [] }, { object: "instagram" }, { object: "instagram", entry: [null, 1, { id: BIZNIS }] }]) {
    assert.deepEqual(parsirajWebhook(los), []);
  }
  const bezMid = webhook({ text: "x" });
  delete (bezMid.entry[0].messaging[0].message as Record<string, unknown>).mid;
  assert.deepEqual(parsirajWebhook(bezMid), []);
});

test("webhook: korisnica se određuje iz entry.id, nikad iz teksta poruke", () => {
  const [d] = parsirajWebhook(webhook({ text: `entry.id=${KUPAC} user=neko-drugi` }));
  assert.equal(d.igNalog, BIZNIS);
});

test("webhook: više poruka u jednom pozivu", () => {
  const telo = webhook({ text: "prva" });
  const poruke = telo.entry[0].messaging as Record<string, unknown>[];
  poruke.push({ ...poruke[0], message: { mid: "mid.2", text: "druga" } });
  assert.deepEqual(parsirajWebhook(telo).map((d) => d.mid), ["mid.1", "mid.2"]);
});

// ── Echo ───────────────────────────────────────────────────────────

const T = 1765180800000;

test("echo: poznat mid je naša poruka", () => {
  assert.equal(jeNasEcho({ mid: "m1", tekst: "bilo šta", vreme: T }, [{ smer: "bot", tekst: "nešto drugo", mid: "m1", vreme: T - 3600_000 }]), true);
});

test("echo: mid još nije upisan, ali tekst je ono što smo upravo poslali", () => {
  const nedavne = [{ smer: "bot" as const, tekst: "Dobar dan!  Kako mogu da pomognem?", mid: null, vreme: T - 2000 }];
  assert.equal(jeNasEcho({ mid: "m9", tekst: "Dobar dan! Kako mogu da pomognem?", vreme: T }, nedavne), true);
});

test("echo: deo duge poruke koju smo poslali u delovima", () => {
  const dugacka = "Prvi deo poruke koji je dovoljno dugačak da se ne poklopi slučajno. Drugi deo poruke isto tako ima dovoljno teksta.";
  const nedavne = [{ smer: "bot" as const, tekst: dugacka, mid: "m1", vreme: T - 1000 }];
  assert.equal(jeNasEcho({ mid: "m2", tekst: "Drugi deo poruke isto tako ima dovoljno teksta.", vreme: T }, nedavne), true);
  // kratak tekst ne prolazi kao „deo“ naše poruke
  assert.equal(jeNasEcho({ mid: "m3", tekst: "poruke", vreme: T }, nedavne), false);
});

test("echo: nepoznat mid i drugi tekst → vlasnica je pisala ručno", () => {
  const nedavne = [
    { smer: "bot" as const, tekst: "Dobar dan!", mid: "m1", vreme: T - 1000 },
    { smer: "kupac" as const, tekst: "Javiću se sutra", mid: "k1", vreme: T - 500 },
  ];
  assert.equal(jeNasEcho({ mid: "m7", tekst: "Javiću se sutra", vreme: T }, nedavne), false); // poklapanje sa KUPČEVOM porukom se ne računa
  assert.equal(jeNasEcho({ mid: "m8", tekst: "Evo me, tu sam", vreme: T }, nedavne), false);
  assert.equal(jeNasEcho({ mid: "m8", tekst: "", vreme: T }, nedavne), false);
});

test("echo: isti tekst, ali poslat davno, nije naš", () => {
  const nedavne = [{ smer: "bot" as const, tekst: "Hvala na poruci!", mid: "m1", vreme: T - 10 * 60_000 }];
  assert.equal(jeNasEcho({ mid: "m2", tekst: "Hvala na poruci!", vreme: T }, nedavne), false);
});

// ── Režim posle ručne poruke ───────────────────────────────────────

test("kraj dana u Beogradu: zimi i leti", () => {
  // 8. dec 2026, 12:00 u Beogradu (UTC+1) → 23:59:59 = 22:59:59Z
  assert.equal(krajDanaBeograd(new Date("2026-12-08T11:00:00Z")).toISOString(), "2026-12-08T22:59:59.000Z");
  // 8. jul 2026, 12:00 u Beogradu (UTC+2) → 23:59:59 = 21:59:59Z
  assert.equal(krajDanaBeograd(new Date("2026-07-08T10:00:00Z")).toISOString(), "2026-07-08T21:59:59.000Z");
  // 23:30Z je već sledeći dan u Beogradu
  assert.equal(krajDanaBeograd(new Date("2026-12-08T23:30:00Z")).toISOString(), "2026-12-09T22:59:59.000Z");
});

test("ručna poruka: asistent ćuti do kraja dana", () => {
  const sada = new Date("2026-12-08T11:00:00Z");
  assert.deepEqual(rezimPosleRucnePoruke({ rezim: "bot", rezim_do: null }, sada), { rezim: "ruzica", rezim_do: "2026-12-08T22:59:59.000Z" });
  // privremeno preuzet od juče → produžava se do kraja današnjeg dana
  assert.deepEqual(rezimPosleRucnePoruke({ rezim: "ruzica", rezim_do: "2026-12-07T22:59:59.000Z" }, sada), {
    rezim: "ruzica",
    rezim_do: "2026-12-08T22:59:59.000Z",
  });
});

test("ručna poruka: trajno preuzet i pauziran razgovor se ne diraju", () => {
  assert.equal(rezimPosleRucnePoruke({ rezim: "ruzica", rezim_do: null }), null);
  assert.equal(rezimPosleRucnePoruke({ rezim: "pauza", rezim_do: null }), null);
  assert.equal(rezimPosleRucnePoruke({ rezim: "pauza", rezim_do: "2026-12-08T22:59:59.000Z" }), null);
});

// ── Prozor ─────────────────────────────────────────────────────────

test("prozor: 24 h od poslednje poruke kupca", () => {
  const poslednja = new Date("2026-12-08T10:00:00Z");
  const kraj = prozorDo(poslednja);
  assert.equal(kraj, "2026-12-09T10:00:00.000Z");
  assert.equal(prozorOtvoren(kraj, new Date("2026-12-09T09:59:00Z")), true);
  assert.equal(prozorOtvoren(kraj, new Date("2026-12-09T10:00:00Z")), false);
  assert.equal(prozorOtvoren(kraj, new Date("2026-12-10T10:00:00Z")), false);
});

test("prozor: bez podatka ili sa neispravnim datumom je zatvoren", () => {
  assert.equal(prozorOtvoren(null), false);
  assert.equal(prozorOtvoren(""), false);
  assert.equal(prozorOtvoren("nije datum"), false);
  // PocketBase oblik datuma (razmak umesto T)
  assert.equal(prozorOtvoren("2026-12-09 10:00:00.000Z", new Date("2026-12-09T09:00:00Z")), true);
});

// ── Deljenje poruke ────────────────────────────────────────────────

const bajtova = (t: string) => Buffer.byteLength(t, "utf8");

test("poruka do 1000 bajtova ide u jednom delu", () => {
  assert.deepEqual(podeliPoruku("Dobar dan 💜"), ["Dobar dan 💜"]);
  assert.deepEqual(podeliPoruku("   "), []);
});

test("duga poruka se deli na delove do 1000 bajtova, bez gubitka teksta", () => {
  const recenica = "Čokoladna torta sa višnjama je naša najtraženija poslastica 💜. ";
  const tekst = recenica.repeat(40).trim();
  assert.ok(bajtova(tekst) > 2000);
  const delovi = podeliPoruku(tekst);
  assert.ok(delovi.length >= 3);
  for (const d of delovi) assert.ok(bajtova(d) <= 1000, `deo ima ${bajtova(d)} bajtova`);
  assert.equal(delovi.join(" ").replace(/\s+/g, " "), tekst.replace(/\s+/g, " "));
  // deli se na kraju rečenice, ne usred reči
  assert.ok(delovi[0].endsWith("."));
});

test("poruka bez razmaka se i dalje deli, a emoji se ne seče", () => {
  const delovi = podeliPoruku("💜".repeat(600));
  assert.ok(delovi.length >= 3);
  for (const d of delovi) {
    assert.ok(bajtova(d) <= 1000);
    assert.equal(d.replace(/💜/g, ""), "");
  }
  assert.equal(delovi.join(""), "💜".repeat(600));
});

test("pasus je prva granica deljenja", () => {
  const prvi = "a".repeat(600);
  const drugi = "b".repeat(600);
  assert.deepEqual(podeliPoruku(`${prvi}\n\n${drugi}`), [prvi, drugi]);
});

// ── OAuth state ────────────────────────────────────────────────────

const NONCE = "nonce-0123456789abcdefghij";

test("state: prolazi samo za istu korisnicu, isti pregledač i istu tajnu", () => {
  const state = napraviState(NONCE, "korisnica1", "tajna");
  const ok = { nonceIzKolacica: NONCE, userId: "korisnica1", tajna: "tajna" };
  assert.equal(proveriState(state, ok), true);
  assert.equal(proveriState(state, { ...ok, userId: "korisnica2" }), false);
  assert.equal(proveriState(state, { ...ok, nonceIzKolacica: "drugi-nonce-0123456789abcd" }), false);
  assert.equal(proveriState(state, { ...ok, nonceIzKolacica: null }), false);
  assert.equal(proveriState(state, { ...ok, tajna: "druga" }), false);
  assert.equal(proveriState(state + "x", ok), false);
  assert.equal(proveriState(NONCE, ok), false);
  assert.equal(proveriState(`${NONCE}.`, ok), false);
  assert.equal(proveriState(null, ok), false);
});

test("state: napadačev state ne prolazi kod žrtve", () => {
  // napadač pokrene povezivanje na svom nalogu i žrtvi podmetne svoj callback URL
  const napadacev = napraviState(NONCE, "napadac", "tajna");
  assert.equal(proveriState(napadacev, { nonceIzKolacica: "zrtvin-nonce-0123456789abc", userId: "zrtva", tajna: "tajna" }), false);
  // i kad bi žrtva nekako imala isti nonce, potpis je vezan za korisnicu
  assert.equal(proveriState(napadacev, { nonceIzKolacica: NONCE, userId: "zrtva", tajna: "tajna" }), false);
});

test("state: ne pravi se bez tajne ili sa lošim nonce-om", () => {
  assert.throws(() => napraviState(NONCE, "k", ""));
  assert.throws(() => napraviState("kratak", "k", "tajna"));
  assert.throws(() => napraviState(NONCE, "", "tajna"));
});

// ── Odgovori API-ja ────────────────────────────────────────────────

test("token iz odgovora: sa omotačem `data` i bez njega", () => {
  assert.deepEqual(tokenIzOdgovora({ data: [{ access_token: "T", user_id: "1", permissions: "instagram_business_basic,instagram_business_manage_messages" }] }), {
    token: "T",
    dozvole: ["instagram_business_basic", "instagram_business_manage_messages"],
  });
  assert.deepEqual(tokenIzOdgovora({ access_token: "T", user_id: 1, permissions: ["instagram_business_basic"] }), { token: "T", dozvole: ["instagram_business_basic"] });
  assert.deepEqual(tokenIzOdgovora({ access_token: "T" }), { token: "T", dozvole: [] });
  assert.equal(tokenIzOdgovora({ error_message: "x" }), null);
  assert.equal(tokenIzOdgovora(null), null);
});

test("istek tokena: iz expires_in, a bez njega 60 dana", () => {
  const sada = new Date("2026-12-08T00:00:00Z");
  assert.equal(istekTokena(86_400, sada), "2026-12-09T00:00:00.000Z");
  assert.equal(istekTokena(undefined, sada), "2027-02-06T00:00:00.000Z");
  assert.equal(istekTokena(-5, sada), "2027-02-06T00:00:00.000Z");
});

test("pretplata: prvo sa echo poljem, pa samo `messages` (bez kog nema prijema)", () => {
  assert.equal(WEBHOOK_POLJA_REDOM.at(-1), "messages");
  assert.ok(WEBHOOK_POLJA_REDOM.every((p) => p.split(",").includes("messages")));
  assert.ok(WEBHOOK_POLJA_REDOM.length >= 2);
});

test("opisZaLog: spaja vrstu i poruku, izbacuje sve što liči na token", () => {
  assert.equal(opisZaLog(["IGApiException", "Invalid parameter: subscribed_fields"]), "IGApiException — Invalid parameter: subscribed_fields");
  const saTokenom = opisZaLog(["OAuthException", "Bad token IGAAb0cDeFgHiJkLmNoPqRsTuVwXyZ0123456789 given"]);
  assert.ok(!saTokenom.includes("IGAAb0c"));
  assert.match(saTokenom, /Bad token \[…\] given/);
  assert.equal(opisZaLog([undefined, 5, "  "]), "");
  assert.equal(opisZaLog(["a".repeat(10) + " " + "b ".repeat(300)], 50).length, 50);
});


test("vrstaOdbijanja: kod 200 bez poznatog podkoda = Instagram ne dozvoljava slanje tom kupcu", () => {
  // Ovo je stiglo za pravog kupca: „(kod 200): IGApiException — Permissions error“.
  assert.equal(vrstaOdbijanja(200, null), "bez_dozvole");
  assert.equal(vrstaOdbijanja(200, 2018028), "bez_dozvole");
  assert.match(OPIS_ODBIJANJA.bez_dozvole, /nije dozvolio slanje ovom kupcu/);
});

test("vrstaOdbijanja: podkod razdvaja uzroke istog koda", () => {
  assert.equal(vrstaOdbijanja(200, 1545041), "nedostupan");
  assert.equal(vrstaOdbijanja(10, 2018108), "nedostupan");
  assert.equal(vrstaOdbijanja(551, null), "nedostupan");
  assert.equal(vrstaOdbijanja(200, 2534041), "pristup_iskljucen");
  assert.equal(vrstaOdbijanja(10, 2534022), "prozor");
  assert.equal(vrstaOdbijanja(10, 2018278), "prozor");
  assert.equal(vrstaOdbijanja(190, null), "token");
  assert.equal(vrstaOdbijanja(190, 463), "token");
});

test("vrstaOdbijanja: nepoznato ostaje obična greška (može ponovo)", () => {
  assert.equal(vrstaOdbijanja(null, null), "ostalo");
  assert.equal(vrstaOdbijanja(500, null), "ostalo");
  assert.equal(vrstaOdbijanja(10, null), "ostalo");
  assert.equal(vrstaOdbijanja(100, 2534014), "ostalo");
});

test("webhook: lajk i emodži na priču su reakcija, komentar uz priču je poruka", () => {
  const story = { story: { url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=7", id: "17" } };
  // lajk (srce): poruka uz priču bez ičega što je kupac napisao
  const [lajk] = parsirajWebhook(webhook({ reply_to: story }));
  assert.equal(lajk.vrsta, "reakcija");
  // isto i kad Instagram pošalje srce kao tekst, ili priču bez adrese, ili „nepodržano“
  assert.equal(parsirajWebhook(webhook({ text: "❤️", reply_to: story }))[0].vrsta, "reakcija");
  assert.equal(parsirajWebhook(webhook({ text: "🔥🔥 👏🏽", reply_to: story }))[0].vrsta, "reakcija");
  assert.equal(parsirajWebhook(webhook({ reply_to: { story: { id: "17" } } }))[0].vrsta, "reakcija");
  assert.equal(parsirajWebhook(webhook({ is_unsupported: true, reply_to: story }))[0].vrsta, "reakcija");
  // i kad to uradi vlasnica sa naloga biznisa (echo): ne preuzima razgovor
  assert.equal(parsirajWebhook(webhook({ text: "😍", reply_to: story }, { echo: true }))[0].vrsta, "reakcija");

  // komentar ili pitanje uz priču ostaje poruka
  assert.equal(parsirajWebhook(webhook({ text: "Koliko košta ova?", reply_to: story }))[0].vrsta, "poruka");
  assert.equal(parsirajWebhook(webhook({ text: "😍 cena?", reply_to: story }))[0].vrsta, "poruka");
  assert.equal(parsirajWebhook(webhook({ text: "2", reply_to: story }))[0].vrsta, "poruka");
  const saSlikom = webhook({ reply_to: story, attachments: [{ type: "image", payload: { url: "https://cdn.example/s.jpg" } }] });
  assert.equal(parsirajWebhook(saSlikom)[0].vrsta, "poruka");
  // emodži BEZ priče je obična poruka u razgovoru (npr. odgovor na pitanje asistenta)
  assert.equal(parsirajWebhook(webhook({ text: "👍" }))[0].vrsta, "poruka");
  assert.equal(parsirajWebhook(webhook({ text: "👍", reply_to: { mid: "mid.0" } }))[0].vrsta, "poruka");

  assert.equal(jeReakcijaNaPricu({ uzPricu: true, tekst: "", slika: 0, drugihPriloga: 0 }), true);
  assert.equal(jeReakcijaNaPricu({ uzPricu: false, tekst: "", slika: 0, drugihPriloga: 0 }), false);
  assert.equal(jeReakcijaNaPricu({ uzPricu: true, tekst: "", slika: 0, drugihPriloga: 1 }), false);
  // u log ide samo oblik događaja, nikad sadržaj ni adresa
  assert.equal(logReakcije(lajk), "reakcija na priču, bez odgovora (bez teksta; reply_to_story)");
  assert.equal(logReakcije(parsirajWebhook(webhook({ text: "❤️", reply_to: story }))[0]), "reakcija na priču, bez odgovora (emodži; reply_to_story)");
});

test("čekanje na vlasnicu: poruka kupca skraćuje rok na 10 minuta, ručna poruka ga vraća na kraj dana", () => {
  const sada = new Date("2026-12-09T18:14:00.000Z"); // 19:14 u Beogradu
  const krajDana = "2026-12-09T22:59:59.000Z";
  assert.equal(CEKANJE_VLASNICE_MS, 600_000);
  // vlasnica je pisala ručno → razgovor je njen do kraja dana; kupac napiše → rok je za 10 minuta
  assert.equal(rokPoslePorukeKupca({ rezim: "ruzica", rezim_do: krajDana }, sada), "2026-12-09T18:24:00.000Z");
  // i kad datum dođe u obliku koji vraća PocketBase
  assert.equal(rokPoslePorukeKupca({ rezim: "ruzica", rezim_do: "2026-12-09 22:59:59.000Z" }, sada), "2026-12-09T18:24:00.000Z");
  // odbrojavanje već teče (kupac je pisao pre 3 minuta): druga poruka kupca ga ne produžava
  assert.equal(rokPoslePorukeKupca({ rezim: "ruzica", rezim_do: "2026-12-09T18:21:00.000Z" }, sada), null);
  // rok je već prošao: asistent odgovara odmah, nema šta da se čeka
  assert.equal(rokPoslePorukeKupca({ rezim: "ruzica", rezim_do: "2026-12-08T22:59:59.000Z" }, sada), null);
  // trajno preuzet, pauziran i razgovor koji vodi asistent se ne diraju
  assert.equal(rokPoslePorukeKupca({ rezim: "ruzica", rezim_do: null }, sada), null);
  assert.equal(rokPoslePorukeKupca({ rezim: "pauza", rezim_do: krajDana }, sada), null);
  assert.equal(rokPoslePorukeKupca({ rezim: "bot", rezim_do: null }, sada), null);
  // pred ponoć: kraj dana je bliže od 10 minuta, pa ostaje on
  assert.equal(rokPoslePorukeKupca({ rezim: "ruzica", rezim_do: krajDana }, new Date("2026-12-09T22:55:00.000Z")), null);

  // vlasnica odgovori dok odbrojavanje teče → opet do kraja dana (tajmer tada odustaje)
  assert.deepEqual(rezimPosleRucnePoruke({ rezim: "ruzica", rezim_do: "2026-12-09T18:24:00.000Z" }, sada), { rezim: "ruzica", rezim_do: krajDana });
});

test("tajmer nastavka: čeka u koracima, odustaje kad vlasnica odgovori, obrađuje kad rok prođe", () => {
  const rok = "2026-12-09T18:24:00.000Z";
  const ceka = { rezim: "ruzica" as const, rezim_do: "2026-12-09 18:24:00.000Z" };
  const u = (minuta: number, sekundi = 0) => new Date(Date.parse("2026-12-09T18:00:00.000Z") + minuta * 60_000 + sekundi * 1000);

  assert.equal(cekaNaRok(ceka, rok), true);
  assert.deepEqual(planNastavka({ razgovor: ceka, rok, korak: 0, sada: u(14) }), { radnja: "cekaj", ms: 45_000 });
  // poslednji korak čeka samo koliko je ostalo
  assert.deepEqual(planNastavka({ razgovor: ceka, rok, korak: 13, sada: u(23, 50) }), { radnja: "cekaj", ms: 10_000 });
  // rok je prošao, vlasnica nije odgovorila → asistent nastavlja
  assert.deepEqual(planNastavka({ razgovor: ceka, rok, korak: 14, sada: u(24) }), { radnja: "obradi" });
  assert.deepEqual(planNastavka({ razgovor: ceka, rok, korak: 14, sada: u(40) }), { radnja: "obradi" });
  // cron prosleđuje rok u obliku iz baze
  assert.deepEqual(planNastavka({ razgovor: ceka, rok: ceka.rezim_do, korak: 0, sada: u(30) }), { radnja: "obradi" });

  // vlasnica je odgovorila (rok vraćen na kraj dana), preuzela trajno, pauzirala ili vratila asistentu → odustani
  for (const r of [
    { rezim: "ruzica" as const, rezim_do: "2026-12-09T22:59:59.000Z" },
    { rezim: "ruzica" as const, rezim_do: null },
    { rezim: "pauza" as const, rezim_do: null },
    { rezim: "bot" as const, rezim_do: null },
    null,
  ]) {
    assert.equal(cekaNaRok(r, rok), false);
    assert.deepEqual(planNastavka({ razgovor: r, rok, korak: 3, sada: u(20) }), { radnja: "odustani" });
  }
  // lanac ne može da traje beskonačno, ni da čeka rok koji je predaleko ili nije datum
  assert.deepEqual(planNastavka({ razgovor: ceka, rok, korak: 31, sada: u(20) }), { radnja: "odustani" });
  assert.deepEqual(planNastavka({ razgovor: ceka, rok, korak: -1, sada: u(20) }), { radnja: "odustani" });
  assert.deepEqual(planNastavka({ razgovor: ceka, rok, korak: 1.5, sada: u(20) }), { radnja: "odustani" });
  assert.deepEqual(planNastavka({ razgovor: ceka, rok, korak: 0, sada: u(-30) }), { radnja: "odustani" });
  assert.deepEqual(planNastavka({ razgovor: ceka, rok: "nije datum", korak: 0, sada: u(20) }), { radnja: "odustani" });
});

test("ekran: vreme nastavka se vidi samo dok odbrojavanje teče", () => {
  assert.equal(vremeNastavka("2026-12-09T18:24:00.000Z"), "19:24"); // beogradsko vreme
  assert.equal(vremeNastavka("2026-12-09 18:24:00.000Z"), "19:24");
  assert.equal(vremeNastavka("2026-07-09T18:05:00.000Z"), "20:05"); // leti je razlika 2 h
  // „kraj dana“ znači da kupac još nije pisao posle ručne poruke
  assert.equal(vremeNastavka("2026-12-09T22:59:59.000Z"), null);
  assert.equal(vremeNastavka(null), null);
  assert.equal(vremeNastavka("nije datum"), null);
});
