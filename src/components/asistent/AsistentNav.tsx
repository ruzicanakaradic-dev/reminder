"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { MessageCircle } from "lucide-react";
import { stanjeAsistentaAction } from "@/app/asistent/actions";

// Ulaz u asistenta u navigaciji, sa brojem nacrta koji čekaju potvrdu.
// Vidi ga samo nalog koji ima asistenta; ostalima se navigacija ne menja.

type Stanje = { dostupan: boolean; naCekanju: number };
const NEMA: Stanje = { dostupan: false, naCekanju: 0 };
const Kontekst = createContext<Stanje>(NEMA);

// Ekran nacrta javlja da se broj promenio (potvrda, odbijanje).
export const ASISTENT_PROMENA = "asistent:promena";

// Renderuje se samo u prijavljenom delu aplikacije (AppChrome ga ne koristi na
// samostalnim rutama), a akcija ionako ne preusmerava: bez prijave vraća „nema“.
export function AsistentStanje({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [stanje, setStanje] = useState<Stanje>(NEMA);
  // Nalog bez asistenta se pita jednom; sa asistentom se broj osvežava pri
  // svakoj promeni ekrana (nacrt može da stigne u bilo kom trenutku).
  const bezAsistenta = useRef(false);

  useEffect(() => {
    if (bezAsistenta.current) return;
    let ziv = true;
    const ucitaj = () => {
      stanjeAsistentaAction()
        .then((s) => {
          if (!ziv) return;
          bezAsistenta.current = !s.dostupan;
          setStanje(s);
        })
        .catch(() => {});
    };
    ucitaj();
    window.addEventListener(ASISTENT_PROMENA, ucitaj);
    return () => {
      ziv = false;
      window.removeEventListener(ASISTENT_PROMENA, ucitaj);
    };
  }, [pathname]);

  return <Kontekst.Provider value={stanje}>{children}</Kontekst.Provider>;
}

function Bedz({ broj }: { broj: number }) {
  if (broj <= 0) return null;
  return (
    <span
      className="grid place-items-center rounded-full font-extrabold tabular-nums"
      style={{ minWidth: 20, height: 20, padding: "0 6px", fontSize: 11, background: "var(--brand)", color: "var(--brand-foreground)" }}
      aria-label={`${broj} čeka potvrdu`}
    >
      {broj > 99 ? "99+" : broj}
    </span>
  );
}

// Stavka u bočnoj navigaciji (desktop).
export function AsistentNavStavka() {
  const { dostupan, naCekanju } = useContext(Kontekst);
  const pathname = usePathname();
  if (!dostupan) return null;
  return (
    <Link href="/asistent" className={`navitem ${pathname.startsWith("/asistent") ? "active" : ""}`}>
      <MessageCircle size={20} />
      <span className="flex-1">Asistent</span>
      <Bedz broj={naCekanju} />
    </Link>
  );
}

// Dugme u gornjoj traci (telefon): donja navigacija je već puna, pa asistent
// stoji gore, uz podešavanja.
export function AsistentTopDugme() {
  const { dostupan, naCekanju } = useContext(Kontekst);
  if (!dostupan) return null;
  return (
    <Link href="/asistent" className="min-[861px]:hidden btn btn-secondary btn-icon relative" aria-label={naCekanju > 0 ? `Asistent, ${naCekanju} čeka potvrdu` : "Asistent"}>
      <MessageCircle size={18} />
      {naCekanju > 0 && (
        <span className="absolute -top-1.5 -right-1.5">
          <Bedz broj={naCekanju} />
        </span>
      )}
    </Link>
  );
}
