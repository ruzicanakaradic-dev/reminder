import "server-only";
import { ClientResponseError } from "pocketbase";
import { pbAdmin } from "@/lib/pb/server";
import {
  DOZVOLJENE_KOLEKCIJE,
  GreskaIzvora,
  ocistiSemu,
  poljeVlasnice,
  type IzvorPodataka,
  type Kolekcija,
  type Opseg,
} from "@/lib/mcp/pravila";

// Pristup bazi za MCP server samo za čitanje (src/app/api/mcp/route.ts).
// Superuser klijent (pbAdmin, env kredencijali) — PocketBase pravila tu NE štite,
// pa opseg (jedna korisnica ili sve) dodaje ovaj sloj u SVAKI upit, a filter je
// već proveren u pravila.ts (zagrade, zabranjena polja). Samo getList/getFirstListItem/
// collections.getOne — nijedan poziv koji piše.

type Rec = Record<string, unknown>;

export function napraviIzvor(opseg: Opseg): IzvorPodataka {
  async function sa<T>(posao: () => Promise<T>): Promise<T> {
    try {
      return await posao();
    } catch (e) {
      if (e instanceof ClientResponseError && e.status === 400) {
        throw new GreskaIzvora("PocketBase je odbio upit (proveri filter, sort i imena polja preko spisak_kolekcija).");
      }
      throw e;
    }
  }

  return {
    async sema() {
      const pb = await pbAdmin();
      return Promise.all(
        DOZVOLJENE_KOLEKCIJE.map(async (kolekcija) => {
          const c = (await pb.collections.getOne(kolekcija)) as unknown as { fields?: Rec[] };
          return { kolekcija, polja: ocistiSemu(kolekcija, (c.fields ?? []) as { name?: unknown; type?: unknown; hidden?: unknown }[]) };
        })
      );
    },

    async lista({ kolekcija, filter, sort, polja, strana, poStrani }) {
      const pb = await pbAdmin();
      const delovi: string[] = [];
      if (opseg.vrsta === "korisnica") delovi.push(`(${pb.filter(`${poljeVlasnice(kolekcija)} = {:uid}`, { uid: opseg.userId })})`);
      if (filter) delovi.push(`(${filter})`);
      const r = await sa(() =>
        pb.collection(kolekcija).getList(strana, poStrani, {
          ...(delovi.length ? { filter: delovi.join(" && ") } : {}),
          ...(sort ? { sort } : {}),
          ...(polja ? { fields: polja } : {}),
        })
      );
      return {
        strana: r.page,
        po_strani: r.perPage,
        ukupno: r.totalItems,
        ukupno_strana: r.totalPages,
        zapisi: r.items as unknown as Rec[],
      };
    },

    async zapis(kolekcija: Kolekcija, id: string, polja: string | null) {
      const pb = await pbAdmin();
      const uslov =
        opseg.vrsta === "korisnica"
          ? pb.filter(`id = {:id} && ${poljeVlasnice(kolekcija)} = {:uid}`, { id, uid: opseg.userId })
          : pb.filter("id = {:id}", { id });
      try {
        return (await sa(() =>
          pb.collection(kolekcija).getFirstListItem(uslov, polja ? { fields: polja } : {})
        )) as unknown as Rec;
      } catch (e) {
        if (e instanceof ClientResponseError && e.status === 404) return null;
        throw e;
      }
    },
  };
}
