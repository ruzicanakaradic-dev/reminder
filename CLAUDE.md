# Ružini domaći kolači — Dnevnik porudžbina

PWA (Next.js 16 App Router, React 19, Tailwind v4) + **PocketBase** (Railway). UI je na **srpskom (latinica)**.
Aplikacija za vođenje porudžbina domaćih kolača: porudžbine, kupci, kalendar, statistika, podsetnici.
**Više korisnica (multi-tenant):** svaka poslastičarka ima svoj nalog i vidi samo svoje podatke.

## Ključno
- **Sav pristup bazi ide kroz server** (`src/lib/data.ts`). Upiti idu sa tokenom PRIJAVLJENE korisnice
  (`pbUser()` u `src/lib/pb/server.ts`), pa izolaciju podataka garantuju PocketBase API pravila
  (`user = @request.auth.id`) — ne kod aplikacije.
- **Superuser klijent** (`pbAdmin()`) samo za pozadinske poslove preko svih korisnica: cron podsetnici i
  slanje push-a vlasnici porudžbine. Gde god se `userId` koristi sa superuser klijentom, token mora biti
  proveren kod PocketBase-a (`pbUserVerified()`), jer PocketBase lažan token tiho tretira kao gosta.
- **Prijava**: email + lozinka iz PocketBase kolekcije `users` → `/api/prijava` → httpOnly kolačić sa PB tokenom.
  `src/middleware.ts` proverava/osvežava token kod PocketBase-a najviše jednom u 10 min (`rdk_checked`).
- **Nalozi**: samo superuser pravi i briše naloge (PocketBase admin → `users` → New record).
  Javna registracija je isključena (Create/Delete rule = Superusers only).
- **Podsetnici**: in-app alarm (`ReminderWatcher` → `/api/reminders`) i web push
  (`/api/cron/reminders`, Vercel Cron + GitHub Actions, `CRON_SECRET`). Push ide samo na uređaje vlasnice porudžbine.
- **Slika primera** na porudžbini je PocketBase fajl (polje `slika`); forma i dalje šalje data URL.
- PocketBase ne čuva NULL (prazan tekst = "", prazan broj = 0); `toOrder()`/`toCustomer()` u `data.ts`
  vraćaju null gde "prazno" znači "nije uneto". Datumi su tekst `YYYY-MM-DD` (kao ranije), bez UTC pomeranja.

## Env (`.env.local` / Vercel)
- `POCKETBASE_URL` — adresa PocketBase servera
- `POCKETBASE_ADMIN_EMAIL`, `POCKETBASE_ADMIN_PASSWORD` — superuser (za cron i push)
- `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET`
- Bez `POCKETBASE_URL`, data stranice prikazuju `SetupNotice` umesto pada.
- `READONLY_MCP_TOKEN` (bar 32 znaka) + `READONLY_MCP_USER_ID` ili `READONLY_MCP_SVE_KORISNICE=1` — MCP server samo za čitanje (vidi dole).

## Šema baze
- `pocketbase/pb_schema.json` — uvoz: PocketBase admin → Settings → Import collections, **Merge uključen**
  (bez Merge-a briše `users` i `_superusers`!). Pre potvrde pročitaj „Detected changes“: sme da
  stoji samo ono što si menjao. Pravila koriste `@request.auth.blokiran`, pa na praznoj bazi prvo
  ide `setup_saas_polja.py`.
- Generiše se iz `pocketbase/build_schema.py` (`python3 pocketbase/build_schema.py`) — menjaj skriptu, ne JSON.
- **ID-jevi polja su zaključani** (`ID_POLJA` u `build_schema.py`, isti kao na produkciji, usklađeno
  7. dec 2026). PocketBase pri uvozu prepoznaje polje po ID-ju, ne po imenu: pogrešan ID = pomešane
  ili obrisane kolone. Novo polje dobija stabilan ID sam; kod PREIMENOVANJA upiši novo ime sa starim
  ID-jem u `ID_POLJA`.
- Samo izmena pravila: `pocketbase/postavi_pravila.py` (pregled, pa `--primeni`) — bez uvoza i bez diranja polja.
- Pravila: blokiran nalog (`users.blokiran`) nema pristup ni direktno preko PocketBase API-ja (`ACTIVE`).
- Kolekcije: `customers`, `orders`, `order_items`, `push_subscriptions`, `app_settings` (jedan red po korisnici).
  Svaka ima obavezno `user` (relacija na `users`, cascade delete). Redni brojevi su po korisnici.
- `supabase/` — stara šema (istorija + izvor za prenos Ružičinih podataka).

## Transport po korisnici (app_settings)
Polazište, gorivo (tip + cena), potrošnja i prag besplatne dostave su podesivi
po korisnici u `app_settings`, UI na stranici Podešavanja (`TransportSettings`).
- `getSettings()`/`updateSettings()` u `data.ts` čitaju/čuvaju sva polja.
- Gorivo je neutralno: `gorivo_cena_rsd` + `tip_goriva` (dizel/benzin). Ranije
  `dizel_cena_rsd` — migracija `pocketbase/migrate_gorivo.py` (pokrenuti jednom).
- Prag: `besplatnaDostavaPoPravilu(total, prag)` čita `besplatna_dostava_od`.
- Polazište: `/api/geokod` geokodira adresu → lat/lon; `/api/rastojanje` računa
  km (OSRM) od polazišta korisnice.
- **Auto-putarina** (`src/lib/putarina.ts`): ugrađena tabela naplatnih stanica
  (K1 cene, zvanični cenovnik Puteva Srbije, važi od 1.7.2026) za E-75, E-70,
  E-80, E-763. Van pokrivenih magistrala → 0 + `proveri` flag.
- **Ružica netaknuta**: ugrađena tabela rastojanja (`RASTOJANJA`, `POLAZISTE`,
  Inđija) i dalje važi SAMO kad je polazište Inđija (`jePolazisteIndjija`).
  Druge korisnice uvek idu na auto-km + auto-putarinu.

## Admin konzola (SaaS upravljanje korisnicama)
- `/admin` — pregled korisnica (plan, trial, status, broj porudžbina),
  kreiranje naloga, blok/odblok, free↔paid. `/admin/prijava` — superuser login.
- Auth: PocketBase **superuser** (`_superusers`), zaseban kolačić `rdk_admin`
  (`ADMIN_COOKIE`), server gate `pbAdminSession()` u `pb/server.ts`. Odvojeno od
  korisničkog `rdk_session`. `/admin` je izuzet iz korisničkog middleware-a.
- Data sloj: `src/lib/admin.ts` (preko superuser sesije), akcije u
  `src/app/admin/actions.ts`, UI `src/components/AdminKonzola.tsx`.
- `users` SaaS polja (`plan` free/paid, `trial_do`, `blokiran`, `ime_biznisa`)
  dodaju se skriptom `pocketbase/setup_saas_polja.py` (NE kroz pb_schema.json —
  `users` je sistemska auth kolekcija). Postojeći nalozi → `paid` (Ružica ostaje
  aktivna). Nove korisnice (faza 4) → `free` + `trial_do`.
- Trial enforcement: `pbUser()` proverava status; blokiran/istekao trial →
  redirect na `/nalog-neaktivan`. paid (Ružica) prolazi bez provere.

## Registracija (self-signup + 5 dana trial)
- `/registracija` — javni ekran (Trust identitet, isti čist stil kao `/prijava`):
  naziv biznisa + email + lozinka. Izuzet iz middleware-a.
- `/api/registracija` → `registrujNalog()` u `src/lib/signup.ts`: pravi nalog
  preko **env superusera** (`pbAdmin()`), jer je `users` Create = samo superuser
  (javno direktno kreiranje ostaje isključeno). Nova korisnica → `plan=free`,
  `trial_do` = danas + `TRIAL_DANA` (5), `blokiran=false`, `ime_biznisa`.
- Posle kreiranja ruta radi **auto-login** (isti kolačić kao `/api/prijava`), pa
  korisnica odmah ulazi u aplikaciju.
- Trial baner: `TrialBanner` (vrh `main` u `AppChrome`) čita `getTrialStatusAction()`
  (preostali dani); paid nalog ga ne vidi.
- `AppChrome` renderuje **gole** samostalne rute (prijava, registracija,
  proba-shadcn, nalog-neaktivan, `/admin/*`) — tamo se NE sme zvati
  `getBrendAction`/`getTrialStatusAction` (koriste `pbUser()` koji redirektuje).

## Komande
- `npm run dev` · `npm run build`

## Statusi porudžbine
`primljena` → `u_radu` → `zavrseno` → `isporuceno` (tip `Status` u `src/lib/types.ts`).

## AI asistent (u izradi — `docs/asistent-spec.md`)
Asistent odgovara kupcima u Instagram DM-u i pravi NACRT porudžbine; potvrđuje samo vlasnica.
Radi se po fazama F1–F5 iz spec-a. Urađeno: **F1 (šema + podešavanja)**, **F2 (mozak + test chat + eval)**,
**F3 (nacrti i potvrda)**, **F4 (Instagram)**. Ostaje F5 (puštanje: Live mode, App Review).
Odstupanja od spec-a su u dodacima na kraju spec-a („odluke iz F1/F2/F3/F4“) — pročitaj ih pre sledeće faze.
Podešavanje Meta aplikacije: `docs/asistent-meta-podesavanje.md`.
- Kolekcije: `asistent_podesavanja` (jedan red po korisnici), `ig_veze` (samo superuser),
  `razgovori`, `poruke`, `nacrti_porudzbina`. Na produkciju su uvezene 7. dec 2026.
- **Dozvola:** red u `asistent_podesavanja` pravi samo superuser (seed/admin). Ko ima red, sme da
  troši model; ostali vide obaveštenje na `/asistent`, a `/api/asistent/test` im vraća 403.
- `src/lib/asistent/`:
  - `tipovi.ts` (tipovi + podrazumevane vrednosti), `validacija.ts` (ČISTA pravila porudžbine:
    katalog, minimumi, datumi, gradovi, cena, budžet, `odlukaOObradi` — bez baze i mreže),
  - `podesavanja.ts` (čitanje/čuvanje sa tokenom korisnice, `pbUser()`),
  - `db.ts` (pozadinski upiti preko `pbAdmin()` — SVAKI kroz `zaKorisnicu()`, tj. `user = {:uid}`),
  - `alati.ts` (4 alata za model: `proveri_datum`, `sacuvaj_podatke`, `posalji_na_potvrdu`,
    `predaj_vlasnici`), `prompt.ts` (3 bloka: pravila / biznis / danas; prva dva keširana),
  - `mozak.ts` (`obradiRazgovor`: debounce 2,5 s, brava, petlja alata, rok 20 s, fallback, trošak; u log piše
    `[asistent] trajanje: …` — gde odlazi vreme do odgovora),
  - `trosak.ts` (`CENOVNIK` sa datumom provere — ažurirati kad se cene promene),
  - `nacrt-pravila.ts` (ČISTA pravila ekrana nacrta: šta od forme ulazi u porudžbinu, šabloni poruka,
    razlozi odbijanja, predlog datuma), `nacrti.ts` (lista, potvrda, odbijanje, preuzimanje — sa tokenom
    korisnice, `pbUser()`), `obavestenja.ts` (push vlasnici),
  - `prilozi.ts` (ČISTO: vrste priloga, čuvanje u `poruke.prilozi`, oznake za model, koje slike smeju da se
    preuzmu) i `slike.ts` (mreža: preuzimanje kupčevih slika za model — samo Metini domeni, rok, veličina),
  - `izvlacenje-pravila.ts` (ČISTO: prepiska kao tekst za model, uputstvo i šema alata `upisi_porudzbinu`, spajanje
    pročitanog sa ranije zapisanim) i `izvlacenje.ts` (mreža: jedan poziv modela pre ručnog pravljenja nacrta),
  - `kanali/web.ts` (test chat),
  - `kanali/instagram-pravila.ts` (ČISTO: potpis webhooka, čitanje webhook poruke, echo, prozor 24 h, deljenje
    poruke na 1000 bajtova, OAuth `state`), `kanali/instagram.ts` (mreža: OAuth, Send API, veza, obnova tokena —
    token nikad u log/odgovor), `kanali/instagram-prijem.ts` (webhook događaj → poruka → `obradiRazgovor`),
    `kanali/instagram-nastavak.ts` (tajmer: asistent nastavlja kad vlasnica ne odgovori u roku),
  - `razgovori.ts` (tab Razgovori: lista, prepiska, režim, ručni odgovor, „Napravi nacrt“ iz prikupljenog —
    čitanje sa `pbUser()`),
  - `odrzavanje-pravila.ts` (ČISTO: token, follow-up, istek nacrta, podsetnik) i `odrzavanje.ts` (cron posao).
- **Prilozi** (spec, dodatak „prilozi u porukama“): `poruke.prilozi` je JSON niz — slika je tekst (adresa), drugi
  prilog (video, glas, deljena objava, reel, priča) je objekat `{ vrsta, url, naslov? }`; `Poruka.prilozi` = slike,
  `Poruka.drugi_prilozi` = ostalo. Sadržaj se NE čuva kod nas (samo adresa, koja ističe). Model dobija najviše 4
  najnovije kupčeve slike kao `image` blokove; reel/video/glas dobija kao oznaku. Ekran: `PriloziPoruke`.
- **Deljena objava → proizvod** (spec, dodatak „deljene objave“): adresa deljene objave/reela nosi `asset_id`, isti za
  svakog kupca (`idObjave`). Vlasnica na ekranu razgovora jednom izabere koji je proizvod na objavi (`ObjavaProizvod`,
  `poveziObjavuAction`); veza se čuva u stavci kataloga kao `objave: string[]` (bez promene šeme). Model u oznaci priloga
  dobija proizvod (`proizvodNaObjavi`, `objave-pravila.ts`); bez veze, naziv iz opisa objave je samo nagoveštaj.
  Čuvanje forme „Podešavanja“ zadržava veze iz baze (`zadrziVezeObjava`).
- **Reakcija na priču:** lajk (srce) ili emodži na priču stiže kao poruka uz `reply_to.story`, bez ijedne reči. To nije upit:
  `jeReakcijaNaPricu` je označava (`vrsta = "reakcija"`), a `primiDogadjaje` je preskače (bez razgovora, upisa i modela; važi i za echo).
  Komentar ili pitanje uz priču ima reči i ostaje poruka.
- **Kartica telefona:** Instagram od broja telefona u poruci pravi karticu i šalje je kao zaseban događaj (prilog
  `template`, bez adrese). To NIJE sadržaj kupca: parser je preskače, inače bi asistent predao razgovor umesto da pošalje nacrt.
- **Nacrt iz razgovora:** kad asistent nije poslao nacrt (predao razgovor, stao na pola, ili je vlasnica dogovor završila
  ručno), `RazgovorEkran` nudi „Napravi nacrt“. Pre toga model jednom pročita CELU prepisku, i poruke vlasnice
  (`procitajPrepisku` u `izvlacenje.ts`; čista pravila u `izvlacenje-pravila.ts`), pročitano prolazi `proveriPrikupljeno` i
  čuva se u `razgovori.prikupljeno`, pa `nacrtIzRazgovora` (`nacrt-pravila.ts`) pravi nacrt (sme da bude nepotpun; šta fali
  piše u `za_odluku`). Troši isti budžet; ako čitanje ne uspe, nacrt nastaje od ranije zapisanog, uz napomenu. Kupcu se ništa
  ne šalje, a potvrda i dalje ide samo na ekranu nacrta. Nacrt koji već čeka dopunjava se istim čitanjem: „Dopuni iz
  prepiske“ na `NacrtEkran` (`dopuniNacrtIzPrepiske` u `nacrti.ts`; ako čitanje ne uspe, nacrt se ne dira). Važi i za
  razgovore započete ranije: čita se ono što je već u `poruke`.
- **Ime kupca:** model oslovljava u vokativu („Hvala vam, Pero“), a u `sacuvaj_podatke` ime ostaje kako ga je kupac napisao.
  Server imena ne menja po padežima, pa podrazumevani šabloni poruka počinju sa „Poštovani, …“ (bez `{ime}` u obraćanju).
- **Mesto preuzimanja:** `licno_preuzimanje_adresa` je ono što kupac dobija kad izabere lično preuzimanje (alat vraća `mesto_preuzimanja`);
  asistent to prenosi doslovno i ne dodaje ulicu ni broj. Za Ružicu je to samo mesto: kućna adresa (polazište iz `app_settings`) NE SME u ovo polje.
- Doba dana za pozdrav računa server (`dobaDana`, `POZDRAVI` u `validacija.ts`) i upisuje ga u deo DANAS; model ga ne pogađa.
- Server je autoritet: model ne računa cene i ne vidi bazu; slobodan tekst kupca ne ulazi u
  sistemski prompt. Statični prompt ne pominje ni biznis ni ime vlasnice (ime ide kroz `dodatna_pravila`).
- Brojač troška (`potroseno_usd`, `potroseno_mesec`) piše samo server: PB pravila odbijaju
  create/update sa korisničkim tokenom ako zahtev sadrži ta polja. Test chat troši isti budžet.
- Nacrti iz test chata imaju `podaci.test = true`: ne zauzimaju kapacitet i NE SMEJU postati
  porudžbina (`potvrdiNacrt` to odbija, ekran nema dugme). `posalji_na_potvrdu` šalje push vlasnici
  (ne za test nacrt).
- **Potvrda nacrta** ide kroz postojeći `saveOrder()` sa tokenom vlasnice. U porudžbinu ulazi ono što
  je ona poslala sa forme, kroz `unosZaPotvrdu()`: samo poznata polja porudžbine, bez `id`-ja, pa
  `za_odluku`/`prilozi`/`test` ne mogu da uđu. Razgovor i poruke korisnica samo čita; beleške i režim
  razgovora upisuje `db.ts` sa `userId` iz `pbUserVerified()`.
- **Neposlat odgovor:** kad Instagram odbije slanje, `posalji` vraća `{ neposlato }` (ne baca). Odgovor asistenta ostaje u
  prepisci kao `bot` poruka sa oznakom u `greska` (`oznakaNeposlate`/`razlogNeposlate`, `tipovi.ts`), razgovor ide vlasnici
  (`rezim = ruzica`) uz belešku i push, a model tu poruku ne dobija u istoriji. `vrstaOdbijanja` (`instagram-pravila.ts`)
  čita kod i podkod greške; razlog `odbijeno` = ponovni pokušaj ne pomaže, odgovara se iz Instagrama.
- **Poruke kupcu** (potvrda/odbijanje) šalje `posleOdluke()` u `nacrti.ts`: na Instagramu stvarno, ako je
  prozor od 24 h otvoren; inače ekran kaže zašto nije poslato i nudi tekst za kopiranje (`Isporuka`).
  Neuspelo slanje nikad ne obara potvrdu. U test chatu se poruka vlasnice upisuje u prepisku.
- **Instagram (F4):** webhook `/api/asistent/instagram/webhook` (GET verify token; POST potpis sirovog tela →
  200 odmah → obrada u `after()`), OAuth `/api/asistent/instagram/connect` → `/callback` (samo `pbUserVerified()`,
  `state` vezan za korisnicu + httpOnly kolačić). Korisnica se nalazi SAMO preko `ig_veze` po `entry.id`
  (`vezaPoIgNalogu()` — jedan od dva upita koji namerno ne idu kroz `zaKorisnicu()`; drugi je
  `korisniceSaAsistentom()` za cron). Echo sa tuđim `mid` = vlasnica piše ručno → `rezim = ruzica` (privremeno, vidi „Pauza posle ručnog odgovora“).
- **Pauza posle ručnog odgovora:** ručna poruka vlasnice (Instagram ili aplikacija) → `rezim = ruzica`, `rezim_do` = kraj dana.
  Sledeća poruka kupca skraćuje `rezim_do` na +10 min (`rokPoslePorukeKupca`, `CEKANJE_VLASNICE_MS`); ako vlasnica ne odgovori,
  asistent nastavlja, a njen odgovor vraća rok na kraj dana. Rok dočekuje lanac poziva `/api/asistent/nastavak`
  (`kanali/instagram-nastavak.ts`, samo `CRON_SECRET`, koraci do 45 s); rezerva je korak „nastavak“ u cronu. Trajno preuzet,
  pauziran i razgovor koji je asistent predao se ne nastavljaju sami. Pre slanja `mozak.ts` ponovo čita razgovor
  (`odgovorJeSuvisan`): ako se vlasnica javila dok je model pisao, odgovor se ne šalje.
- **Cron asistenta:** `/api/cron/asistent` (samo `Authorization: Bearer CRON_SECRET`; bez tajne zatvoren), zove ga
  GitHub Actions na 30 min: obnova IG tokena (< 10 dana), jedan follow-up po razgovoru (09–21 h), podsetnik za
  nacrt > 24 h (`nacrti_porudzbina.podsetnik_poslat`), istek nacrta, brisanje poruka starijih od 180 dana.
- Ekrani: `/asistent` (tabovi „Na čekanju“, „Razgovori“ i „Podešavanja“ sa karticom `InstagramVeza`),
  `/asistent/nacrt/[id]` (`NacrtEkran`: prepiska + `OrderForm` + Potvrdi/Odbij/Preuzmi),
  `/asistent/razgovor/[id]` (`RazgovorEkran`: prepiska, Preuzmi/Vrati/Pauziraj, ručni odgovor, „Napravi nacrt“),
  `/asistent/test` (proba, `TestChat`), API `/api/asistent/test` (`pbUserVerified()` + provera reda).
- **Filter po datumu (tab „Razgovori“):** po danu kad je kupac poslednji put pisao (`razgovori.poslednja_kupac`); izbor je u adresi
  (`period=danas|juce|7dana`, ili `od`/`do`) i ide u upit sa tokenom korisnice (`listaRazgovora(filter)`), ne filtrira se na ekranu.
  ČISTA pravila (čitanje parametara, granice beogradskog dana u UTC, tekstovi): `filter-razgovora.ts`; ekran: `FilterPoDatumu`.
  Lista vraća najviše 60 razgovora, pa je filter i put do starijih. Kartica nosi filter u adresu prepiske (povratak na isti izbor).
- Ulaz: stavka „Asistent“ sa bedžom u bočnoj navigaciji, na telefonu dugme u gornjoj traci
  (`AsistentNav`), i kartica na `/podesavanja` — sve samo za korisnicu sa redom.
- **„Danas“**: sekcija „Iz poruka: čeka tebe“ na samom vrhu (`AsistentNaDanas`) — SAMO ono što čeka vlasnicu:
  (1) razgovori koje joj je asistent PREDAO, a ona ih još nije prihvatila, odgovorila ni odbila (`PredatRazgovorKartica`,
  oznaka „Čeka tebe“), (2) nacrti koji čekaju potvrdu (sa `za_odluku`). Potvrđen nacrt je obična porudžbina (`saveOrder`)
  i stoji među ostalima („Za danas“, „Naredne“), kao ručno uneta; posebno se ne izdvaja (Igor, 11. dec 2026).
  `pregledAsistenta()` nikad ne baca, pa početna radi i bez asistenta. Test nacrti se vide sa oznakom TEST, ali se ne broje.
- **Predat razgovor čeka vlasnicu** (ČISTO: `predaja-pravila.ts`, `cekaVlasnicu`): režim `ruzica`, u prepisci je beleška o
  predaji (`Asistent je predao razgovor: …` ili neuspela predaja iz `mozak.ts`), a posle poslednje predaje nema potvrde,
  odbijenog nacrta ni „Odbij“, i vlasnica nije odgovorila (ili je kupac pisao posle njenog odgovora). Razgovor čiji nacrt
  čeka potvrdu stoji kao nacrt. Čitanje: `predatiCekaju()` u `razgovori.ts` (token korisnice). „Odbij“ na `RazgovorEkran`
  (`odbijRazgovor`) samo upisuje belešku `BELESKA_ODBIJENO`; kupcu se ništa ne šalje. Ako se tekst beleške o predaji
  promeni u `alati.ts`/`mozak.ts`, mora se promeniti i `razlogPredaje`.
- Env: `ANTHROPIC_API_KEY` (obavezan za model; čita se samo on), `ASISTENT_MODEL`
  (podrazumevano `claude-haiku-5-5`), opciono `ASISTENT_EFFORT`, opciono `ASISTENT_SLIKE=0` (model ne dobija slike). Instagram: `META_IG_APP_ID`,
  `META_IG_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `ASISTENT_PUBLIC_URL` (redirect URI i webhook URL;
  povezivanje radi samo na tom domenu), opciono `META_APP_SECRET` (druga tajna za potpis webhooka).
- `npm test` — unit testovi (`node --test`, fajlovi `*.test.ts`). `npm run asistent:eval` — 22 scenarija
  kroz pravi model (troši kredit; traži `ASISTENT_EVAL_EMAIL`), piše `docs/asistent-eval-izvestaj.md`;
  `-- --spisak` samo osvežava `docs/asistent-scenariji.md`.
- Ružicin katalog i pravila: `pocketbase/seed_asistent_ruzica.py` (`--pregled` = bez pisanja).
  Dopuna iz stvarnih porudžbina i prepiske (proizvodi kojih nema u cenovniku, mesta dostave Novi Sad–Beograd,
  pravila o miksu, količini i dostavi; monoporcije na komad): `pocketbase/dopuna_kataloga_ruzica.py`
  (bez `--primeni` samo pregled; dodaje samo ono čega nema, cene i minimume postojećih redova ne dira).
  Sitni kolači su JEDAN proizvod, „Miks sitnih kolača“; redovi pakovanja iz cenovnika (Classic Box, Celebration Box,
  Party Pack) su isključeni, jer bi „sitni kolači“ inače bili nejasan proizvod i asistent bi pitao kupca koji.
- Čišćenje probnih razgovora: `pocketbase/obrisi_razgovore.py --zadrzi "Ime Prezime"` (može više puta; bez `--primeni` samo pregled).
  Briše razgovore naloga sa porukama i nacrtima, osim navedenih; porudžbine i kupce ne dira. Imena kupaca se ne upisuju u skriptu.
- **Jedinice u katalogu:** `kg`, `box` (kutija) i `kom` (komad); `cena_po_kg` je cena jedne jedinice. Oznake su u
  `OZNAKA_JEDINICE`/`NAZIV_JEDINICE` (`tipovi.ts`). Kutija i komad u nacrt ulaze kao „naziv × N“ sa ukupnom cenom.
- **Van kataloga:** za ODREĐEN proizvod kog nema u katalogu ni u dodatnim pravilima model ne nudi drugi, nego predaje
  razgovor vlasnici. Šta ulazi u neki proizvod (npr. vrste u miksu) piše se u „dodatna pravila“.
  Zvanične cene su u Google tabeli koju čita javna porudžbenica (`rdk-porudzbenica`), ne u `rdk_proizvodi.xlsx`.
- **Najmanja količina:** `min_kolicina` iz kataloga važi kad se poručuje SAMO taj proizvod. U porudžbini sa više proizvoda
  na kilogram dovoljno je da cela porudžbina ima bar toliko kg (1 kg minjona + 1 kg sitnih kolača uz minimum 2 kg prolazi);
  komad i kutija ostaju po proizvodu. Računa `proveriPrikupljeno`, model manju količinu ne odbija sam.
- **Određeni dani dostave:** `asistent_podesavanja.termini_isporuke` (json niz `{ datum, vazi_od, vazi_do, mesta[] }`, `TerminIsporuke`);
  ekran Podešavanja → „Određeni dani dostave“. Za DOSTAVU u mesto iz termina, kad je traženi datum u periodu, dozvoljen je samo taj dan
  (`daniDostave`/`razlogTermina` u `validacija.ts`; drugi datum je `fali`, nacrt ne može na potvrdu). Lično preuzimanje, mesta van
  termina i datumi van perioda idu po redovnim pravilima. Model termine vidi u delu o isporuci (`blokBiznisa(…, danas)`), a
  `proveri_datum` prima i `grad` (razlog `termin`). Redovan rok i kapacitet važe i za određeni dan.
- **Zahtev za vlasnicu:** datum pre redovnog roka (`min_dana_unapred`), mesto dostave van spiska i velika porudžbina
  (ukupno preko `PRAG_VELIKE_PORUDZBINE_KG` = 5 kg) se NE odbijaju i NE predaju: nacrt ide vlasnici sa
  `podaci.za_odluku` (šta odstupa), a model kupcu ništa ne obećava. Odmah se predaju venčanje, krštenje i firma.
- **Pre predaje** model čuva ono što je kupac rekao (`sacuvaj_podatke`, pa `predaj_vlasnici`). Proizvod koji server ne
  prepozna u katalogu ostaje u `prikupljeno.nepoznate_stavke` (samo za vlasnicu i ručni nacrt; ne ulazi u cenu).
  Tvrdo se odbija: neispravan/prošao datum, pun dan, dostava kad je spisak mesta prazan. Ekran nacrta
  prikazuje `za_odluku` na vrhu i iznad dugmeta Potvrdi; u porudžbinu ne ulazi.

## MCP server samo za čitanje (`/api/mcp`)
Claude (konektor) čita PocketBase bazu bez prijave korisnice. NEMA upisa.
- Protokol: MCP „Streamable HTTP“ bez sesija i bez SSE — POST JSON-RPC, odgovor JSON (GET/DELETE → 405).
  Ručno napisan (bez MCP SDK paketa): `src/lib/mcp/pravila.ts` (ČISTO: token, opseg, provera ulaza, protokol, alati),
  `src/lib/mcp/izvor.ts` (upiti preko `pbAdmin()`), ruta `src/app/api/mcp/route.ts`. Testovi: `pravila.test.ts`.
- Zaštita: `Authorization: Bearer <READONLY_MCP_TOKEN>` ili `x-api-key`. Bez tokena (ili kraćeg od 32 znaka) zatvoreno.
- Opseg: `READONLY_MCP_USER_ID` = samo podaci te korisnice (svaki upit dobija `user = {:uid}`);
  `READONLY_MCP_SVE_KORISNICE=1` = sve korisnice. Bez jednog od dva ruta vraća 503.
- Alati: `spisak_kolekcija`, `lista_zapisa` (filter/sort/polja/strane, najviše 200 po strani), `jedan_zapis`.
- Vide se samo kolekcije iz `DOZVOLJENE_KOLEKCIJE`; NIKAD `_superusers`, `ig_veze`, `push_subscriptions`.
  Iz `users` samo `POLJA_KORISNICE` (bez emaila, lozinke, tokena). Nova kolekcija se ne vidi dok se ne doda u spisak.
- Filter se spaja kao `(opseg) && (filter)`, pa mora imati uravnotežene zagrade van navodnika; `@collection`, `@request`,
  `_via_` ka nedozvoljenim kolekcijama i tajna polja su odbijeni (`ZABRANJENE_RECI`). Bez `expand`.
