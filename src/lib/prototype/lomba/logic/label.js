/* Label yang jujur untuk data lomba yang bisa "tidak diketahui" (lomba nyata hanya memuat yang tertulis di poster). Murni. */

/* biaya: angka rupiah, 0 = gratis, null/undefined = belum tertulis */
export function labelBiaya(biaya) {
  if (biaya === 0) return 'Gratis';
  if (Number.isFinite(biaya) && biaya > 0) return 'Rp' + biaya.toLocaleString('id-ID');
  return 'Cek juknis';
}

/* hariLagi: hari menuju tenggat; null = belum tertulis; negatif = sudah tutup */
export function labelSisa(hariLagi) {
  if (hariLagi === null || hariLagi === undefined || !Number.isFinite(hariLagi)) return 'Cek tgl';
  if (hariLagi < 0) return 'Ditutup';
  if (hariLagi === 0) return 'Hari ini';
  return 'H-' + hariLagi;
}

/* jenjang peserta; [] = belum tertulis */
export const labelTingkat = (tingkat) => (Array.isArray(tingkat) && tingkat.length ? tingkat.join(', ') : 'Jenjang: cek juknis');

export const masihBuka = (l) => !l || l.hariLagi === null || l.hariLagi === undefined || l.hariLagi >= 0;

/* Where a card's data comes from, for the card badge and the Detail banner. Real catalogue entries carry
   verifikasi.status: 'penyelenggara' (organizer page), 'listing' (third-party listing) or 'belum' (poster only). */
const BADGE_VERIFIKASI = { penyelenggara: 'AKTUAL · TERVERIFIKASI', listing: 'AKTUAL · DARI LISTING', belum: 'POSTER · BELUM DICEK' };
export function labelAsal(l) {
  if (!l) return 'DATA DEMO';
  if (l.simulasiLama) return 'DATA CONTOH';
  if (l.unggahan) return 'ISIAN MANUAL';
  if (l.nyata) return BADGE_VERIFIKASI[l.verifikasi?.status] ?? BADGE_VERIFIKASI.belum;
  return 'DATA DEMO';
}

/* Only an http(s) source URL is ever rendered as a link. */
export function urlSumber(url) {
  try { const u = new URL(url); return u.protocol === 'https:' || u.protocol === 'http:' ? u : null; } catch { return null; }
}
