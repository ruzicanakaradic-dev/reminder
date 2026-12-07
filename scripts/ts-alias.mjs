// Učitavač za pokretanje TypeScript fajlova projekta direktno u Node-u (24+),
// bez dodatnih paketa: testovi (`npm test`) i skripte (`npm run asistent:eval`).
//
// Node sam uklanja tipove iz .ts fajlova; ovde se rešava samo ono što Next
// inače radi umesto nas:
//   • `@/...`        → src/... (alias iz tsconfig.json)
//   • `server-only`  → prazan modul (van Next-a nema klijentskog koda od kog štiti)
//   • `next/headers` i slični uvozi bez ekstenzije → next/headers.js
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return { url: "data:text/javascript,", shortCircuit: true };
    }
    if (specifier.startsWith("@/")) {
      const base = path.join(SRC, specifier.slice(2));
      for (const kandidat of [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
        if (existsSync(kandidat)) return { url: pathToFileURL(kandidat).href, shortCircuit: true };
      }
    }
    if (/^next\/[\w-]+$/.test(specifier)) {
      return nextResolve(`${specifier}.js`, context);
    }
    return nextResolve(specifier, context);
  },
});
