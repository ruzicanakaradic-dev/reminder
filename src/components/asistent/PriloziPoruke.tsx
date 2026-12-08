"use client";

import { useState } from "react";
import { NAZIV_PRILOGA, znakPriloga } from "@/lib/asistent/prilozi";
import type { Prilog } from "@/lib/asistent/tipovi";

// Prilozi jedne poruke u prepisci: slike kao sličice, video i reel kao
// plejer, glasovna poruka kao audio, deljena objava i priča kao slika ili
// video (šta god da je), i uvek link „otvori“. Sadržaj stoji na Instagramu i
// ne čuva se kod nas, pa posle nekog vremena adresa prestane da radi — tada
// ostaje link i napomena da se prilog pogleda u Instagramu.

const jeVeza = (u: string) => /^https:\/\//i.test(u);

type Prikaz = "slika" | "video" | "audio" | "link";

function pocetniPrikaz(vrsta: Prilog["vrsta"] | "slika"): Prikaz {
  if (vrsta === "video" || vrsta === "reel") return "video";
  if (vrsta === "audio") return "audio";
  if (vrsta === "prilog") return "link";
  return "slika"; // slika, deljena objava, priča: prvo probaj kao sliku
}

function JedanPrilog({ url, vrsta, naslov, redniBroj }: { url: string; vrsta: Prilog["vrsta"] | "slika"; naslov?: string; redniBroj?: number }) {
  const [prikaz, setPrikaz] = useState<Prikaz>(pocetniPrikaz(vrsta));
  const [nedostupno, setNedostupno] = useState(false);
  const naziv = vrsta === "slika" ? `Slika${redniBroj ? ` ${redniBroj}` : ""}` : NAZIV_PRILOGA[vrsta];
  const znak = vrsta === "slika" ? "📷" : znakPriloga(vrsta);

  if (!jeVeza(url)) return <div className="text-xs opacity-80">{znak} {naziv.toLowerCase()}</div>;

  // Slika koja ne može da se učita: deljena objava ili priča može biti video;
  // obična slika, ili video koji ne radi, više nije dostupna.
  const nijeUspelo = () => {
    if (prikaz === "slika" && vrsta !== "slika") setPrikaz("video");
    else {
      setPrikaz("link");
      setNedostupno(true);
    }
  };

  return (
    <div className="flex flex-col gap-1">
      {prikaz === "slika" && (
        <a href={url} target="_blank" rel="noopener noreferrer" className="self-start">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt={`${naziv} od kupca`}
            referrerPolicy="no-referrer"
            loading="lazy"
            onError={nijeUspelo}
            className="max-h-56 max-w-full rounded-[10px] border border-[var(--divider)] object-contain"
          />
        </a>
      )}
      {prikaz === "video" && (
        <video src={url} controls playsInline preload="metadata" onError={nijeUspelo} className="max-h-72 max-w-full rounded-[10px] border border-[var(--divider)]" />
      )}
      {prikaz === "audio" && <audio src={url} controls preload="metadata" onError={nijeUspelo} className="max-w-full" />}
      <div className="text-xs">
        <span className="font-bold">
          {znak} {naziv}
        </span>
        {naslov ? <span className="opacity-80"> · {naslov}</span> : null}
        {" · "}
        <a href={url} target="_blank" rel="noopener noreferrer" className="underline">
          otvori
        </a>
        {nedostupno ? <span className="opacity-70"> · ovde ne može da se prikaže; ako ni link ne radi, pogledaj u Instagramu</span> : null}
      </div>
    </div>
  );
}

export function PriloziPoruke({ slike, prilozi, imaTekst }: { slike: string[]; prilozi: Prilog[]; imaTekst: boolean }) {
  if (slike.length === 0 && prilozi.length === 0) return null;
  return (
    <div className={`flex flex-col gap-2 whitespace-normal ${imaTekst ? "mb-1.5" : ""}`}>
      {slike.map((u, i) => (
        <JedanPrilog key={`s${i}`} url={u} vrsta="slika" redniBroj={slike.length > 1 ? i + 1 : undefined} />
      ))}
      {prilozi.map((p, i) => (
        <JedanPrilog key={`p${i}`} url={p.url} vrsta={p.vrsta} naslov={p.naslov} />
      ))}
    </div>
  );
}
