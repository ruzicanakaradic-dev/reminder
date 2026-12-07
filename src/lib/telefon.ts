// Normalizacija broja telefona — čist modul (bez baze), da ga koriste i
// data sloj i pravila asistenta (src/lib/asistent/validacija.ts).

// Dovodi broj telefona na +381 format, bez razmaka i drugih znakova
// (razmak može da pravi problem pri pozivanju).
// Ako je već upisan sa "+" (međunarodni) — čuva se pozivni, samo se očisti.
// Inače: "064 123 4567" → "+381641234567", "381..." → "+381...",
// "00381..." → "+381...", "641234567" → "+381641234567".
export function normalizePhone(raw: string | null | undefined): string | null {
  const v = (raw ?? "").trim();
  if (!v) return null;

  const digits = v.replace(/\D/g, "");
  if (!digits) return v; // nema cifara — vrati original

  // Već upisala + (npr. +381...) — poštuj pozivni, ukloni razmake i znakove.
  if (v.startsWith("+")) return "+" + digits;

  let d = digits;
  if (d.startsWith("00")) d = d.slice(2); // 00381 → 381
  if (d.startsWith("381")) return "+" + d;
  if (d.startsWith("0")) return "+381" + d.slice(1); // 064... → +38164...
  return "+381" + d; // 64... → +38164...
}
