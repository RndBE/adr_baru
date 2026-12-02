import type { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { gagal } from "@/lib/api-kejadian";

/** Level akun yang boleh mengganti peta Visualisasi 3D (Master Data → Peta 3D). */
export const LEVEL_ADMIN = "admin";

export async function levelAkun(): Promise<string | null> {
  const sesi = await auth();
  return (sesi?.user as { role?: string } | undefined)?.role ?? null;
}

/** Null bila akun ini admin; balasan 403 bila bukan. */
export async function tolakBukanAdmin(pesan = "Hanya akun admin yang boleh melakukan ini"): Promise<NextResponse | null> {
  return (await levelAkun()) === LEVEL_ADMIN ? null : gagal(403, pesan);
}
