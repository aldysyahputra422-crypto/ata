// Device-only profile of the signed-out Demo Workspace. Never sent to the server; the account profile is /api/v1/profile.
import { PROFIL } from "@/lib/prototype/tanya/data/profil.js";
import { JENJANG, MINAT, TARGET } from "@/lib/prototype/masuk/data/onboarding.js";
import { MINAT_MAKS } from "@/lib/prototype/masuk/logic/onboarding.js";

export type ProfilPerangkat = { nama: string; jenjang: string; sekolah: string; jurusan: string; minat: string[]; target: string[]; tujuan: string };

export const KUNCI_PROFIL = "ata.profil-perangkat";
export const PROFIL_CONTOH: ProfilPerangkat = {
  nama: PROFIL.nama, jenjang: "SMA/SMK", sekolah: PROFIL.sekolah, jurusan: "MIPA",
  minat: ["KTI", "Esai"], target: ["Juara", "Portofolio PTN"], tujuan: "Lolos final LKTI nasional tahun ini.",
};

const teks = (v: unknown, maks: number) => (typeof v === "string" ? v.slice(0, maks) : "");
const pilihan = (v: unknown, opsi: readonly string[], maks: number) =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && opsi.includes(x)))].slice(0, maks) : [];

/** The saved device profile, or the sample when none is saved or storage is unreadable. */
export function bacaProfilPerangkat(): { profil: ProfilPerangkat; contoh: boolean } {
  try {
    const b = JSON.parse(localStorage.getItem(KUNCI_PROFIL) ?? "null") as Record<string, unknown> | null;
    if (!b || typeof b !== "object") return { profil: PROFIL_CONTOH, contoh: true };
    return {
      contoh: false,
      profil: {
        nama: teks(b.nama, 30), jenjang: (JENJANG as string[]).includes(b.jenjang as string) ? (b.jenjang as string) : "",
        sekolah: teks(b.sekolah, 120), jurusan: teks(b.jurusan, 120),
        minat: pilihan(b.minat, MINAT as string[], MINAT_MAKS), target: pilihan(b.target, TARGET as string[], TARGET.length), tujuan: teks(b.tujuan, 300),
      },
    };
  } catch {
    return { profil: PROFIL_CONTOH, contoh: true };
  }
}

export function periksaProfilPerangkat(p: ProfilPerangkat): { bidang: string; pesan: string } | null {
  const n = p.nama.trim().length;
  if (n < 2 || n > 30) return { bidang: "nama", pesan: "Nama panggilan dua sampai tiga puluh huruf." };
  if (!p.jenjang) return { bidang: "jenjang", pesan: "Pilih jenjangmu dulu." };
  return null;
}

/** false when the browser refuses storage: the caller must not claim it was saved. */
export function simpanProfilPerangkat(p: ProfilPerangkat): boolean {
  try {
    localStorage.setItem(KUNCI_PROFIL, JSON.stringify({ ...p, nama: p.nama.trim(), sekolah: p.sekolah.trim(), jurusan: p.jurusan.trim(), tujuan: p.tujuan.trim() }));
    return true;
  } catch {
    return false;
  }
}

export function hapusProfilPerangkat() {
  try {
    localStorage.removeItem(KUNCI_PROFIL);
  } catch {
    /* nothing saved to drop */
  }
}

/** Greeting name on Hari Ini and Progres while signed out. */
export const namaPerangkat = () => {
  if (typeof window === "undefined") return PROFIL.nama;
  return bacaProfilPerangkat().profil.nama.trim() || PROFIL.nama;
};
