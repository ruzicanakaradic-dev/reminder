"use client";

import { useState, useTransition } from "react";
import { Check, Loader2, Tag } from "lucide-react";
import { poveziObjavuAction } from "@/app/asistent/actions";
import { razumljivaPoruka } from "@/lib/greske";
import type { KljucProizvoda } from "@/lib/asistent/objave-pravila";

// Ispod objave koju je kupac podelio: koji proizvod iz kataloga je na njoj.
// Vlasnica to bira jednom; od tada asistent tu objavu prepoznaje sam, kod
// svakog kupca koji je podeli (veza ide po ID-ju objave, `objave-pravila.ts`).

const kljuc = (p: KljucProizvoda) => `${p.kategorija}|${p.naziv}`;

export function ObjavaProizvod({
  objavaId,
  proizvodi,
  vezan,
  predlog,
  promenjeno,
}: {
  objavaId: string;
  proizvodi: KljucProizvoda[]; // aktivni proizvodi iz kataloga
  vezan: KljucProizvoda | null; // ono što je vlasnica već izabrala
  predlog: KljucProizvoda | null; // naziv iz opisa objave, ako ga ima
  promenjeno: (objavaId: string, proizvod: KljucProizvoda | null) => void;
}) {
  const [menja, setMenja] = useState(false);
  const [izbor, setIzbor] = useState(() => {
    const p = vezan ?? predlog;
    return p && proizvodi.some((x) => kljuc(x) === kljuc(p)) ? kljuc(p) : "";
  });
  const [greska, setGreska] = useState<string | null>(null);
  const [radi, start] = useTransition();

  function sacuvaj(p: KljucProizvoda | null) {
    setGreska(null);
    start(async () => {
      try {
        const res = await poveziObjavuAction(objavaId, p);
        if (!res.ok) return setGreska(res.greska);
        promenjeno(objavaId, res.data);
        setMenja(false);
      } catch (e) {
        setGreska(razumljivaPoruka(e));
      }
    });
  }

  if (proizvodi.length === 0) return null;

  if (vezan && !menja) {
    return (
      <div className="max-w-[85%] mt-1 text-[11px] text-muted flex flex-wrap items-center gap-1">
        <Tag size={12} className="shrink-0" />
        <span>
          Na objavi: <span className="font-bold" style={{ color: "var(--ink)" }}>{vezan.naziv}</span>. Asistent je prepoznaje sam.
        </span>
        <button type="button" onClick={() => setMenja(true)} className="underline">
          Promeni
        </button>
      </div>
    );
  }

  const izabran = proizvodi.find((p) => kljuc(p) === izbor) ?? null;
  return (
    <div className="max-w-[85%] mt-1 flex flex-col gap-1">
      <label htmlFor={`objava-${objavaId}`} className="text-[11px] font-bold flex items-center gap-1">
        <Tag size={12} className="shrink-0" /> Koji proizvod je na ovoj objavi?
      </label>
      <div className="flex flex-wrap items-center gap-1.5">
        <select id={`objava-${objavaId}`} value={izbor} onChange={(e) => setIzbor(e.target.value)} className="input text-sm py-1" disabled={radi}>
          <option value="">Izaberi proizvod</option>
          {proizvodi.map((p) => (
            <option key={kljuc(p)} value={kljuc(p)}>
              {p.naziv} ({p.kategorija})
            </option>
          ))}
        </select>
        <button type="button" onClick={() => izabran && sacuvaj(izabran)} disabled={!izabran || radi} className="btn btn-secondary text-xs">
          {radi ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Sačuvaj
        </button>
        {vezan && (
          <button type="button" onClick={() => sacuvaj(null)} disabled={radi} className="text-xs underline text-muted">
            Ukloni vezu
          </button>
        )}
      </div>
      <span className="text-[11px] text-muted">
        {!vezan && predlog && izbor === kljuc(predlog) ? "Predlog iz opisa objave. " : ""}Asistent će ovu objavu prepoznati kod svakog kupca koji je podeli.
      </span>
      {greska && <span className="text-[11px]" style={{ color: "var(--brand)" }}>{greska}</span>}
    </div>
  );
}
