import { redirect } from "next/navigation";
import { pocketbaseConfigured } from "@/lib/pb/server";
import { imaAsistenta } from "@/lib/asistent/podesavanja";
import { SetupNotice } from "@/components/SetupNotice";
import { TestChat } from "@/components/asistent/TestChat";

export const dynamic = "force-dynamic";

// Proba asistenta: pišeš kao kupac, asistent odgovara isto kao na Instagramu.
export default async function AsistentTestPage() {
  if (!pocketbaseConfigured()) return <SetupNotice />;
  // imaAsistenta() traži prijavu (pbUser) i vraća false kad nalog nema asistenta.
  if (!(await imaAsistenta())) redirect("/asistent");
  return <TestChat />;
}
