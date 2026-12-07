// Forma porudžbine (OrderForm) → OrderInput. Čist modul (bez baze i mreže):
// koriste ga `saveOrderAction` i potvrda nacrta asistenta, pa obe idu kroz
// ISTO čitanje i istu proveru obaveznih polja.

import { KorisnickaGreska } from "@/lib/greske";
import type { OrderInput, OrderItemInput, Status } from "@/lib/types";

function num(v: FormDataEntryValue | null): number | null {
  if (v == null) return null;
  const s = String(v).replace(",", ".").trim();
  if (s === "") return null;
  const n = Number(s);
  return isNaN(n) ? null : n;
}
function str(v: FormDataEntryValue | null): string {
  return v == null ? "" : String(v).trim();
}
function bool(v: FormDataEntryValue | null): boolean {
  const s = String(v ?? "").toLowerCase();
  return s === "1" || s === "true" || s === "on";
}

function parseItems(v: FormDataEntryValue | null): OrderItemInput[] {
  if (v == null) return [];
  try {
    const arr = JSON.parse(String(v));
    if (!Array.isArray(arr)) return [];
    return arr
      .map((i) => ({
        naziv: str(i?.naziv),
        tezina_kg: num(i?.tezina_kg != null ? String(i.tezina_kg) : null),
        cena_po_kg: num(i?.cena_po_kg != null ? String(i.cena_po_kg) : null),
        total: num(i?.total != null ? String(i.total) : null),
      }))
      .filter((i) => i.naziv);
  } catch {
    return [];
  }
}

// Čita samo polja forme porudžbine — sve drugo što bi zahtev nosio se zanemaruje.
// Baca KorisnickaGreska kad fali obavezno polje.
export function orderInputIzForme(formData: FormData): OrderInput {
  const items = parseItems(formData.get("items"));

  const input: OrderInput = {
    id: str(formData.get("id")) || undefined,
    kupac_ime: str(formData.get("kupac_ime")),
    kupac_telefon: str(formData.get("kupac_telefon")) || null,
    datum_porudzbine: str(formData.get("datum_porudzbine")),
    datum_isporuke: str(formData.get("datum_isporuke")),
    vreme_isporuke: str(formData.get("vreme_isporuke")) || null,
    proizvod: items.map((i) => i.naziv).join(", "),
    opis: str(formData.get("opis")) || null,
    napomena: str(formData.get("napomena")) || null,
    slika: str(formData.get("slika")) || null,
    adresa: str(formData.get("adresa")) || null,
    grad: str(formData.get("grad")) || null,
    dekoracija_cena: num(formData.get("dekoracija_cena")),
    licno_preuzimanje: bool(formData.get("licno_preuzimanje")),
    stari_put: bool(formData.get("stari_put")),
    transport_km: num(formData.get("transport_km")),
    transport_putarina: num(formData.get("transport_putarina")),
    transport_cena: num(formData.get("transport_cena")),
    status: (str(formData.get("status")) || "primljena") as Status,
    items,
  };

  if (!input.kupac_ime) throw new KorisnickaGreska("Ime kupca je obavezno.");
  if (items.length === 0) throw new KorisnickaGreska("Dodaj bar jedan proizvod (kolač).");
  if (!input.datum_isporuke) throw new KorisnickaGreska("Datum isporuke je obavezan.");
  return input;
}
