"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Toast } from "../../_layar/Lapisan";
import { JENJANG, MINAT, TARGET } from "@/lib/prototype/masuk/data/onboarding.js";
import { MINAT_MAKS } from "@/lib/prototype/masuk/logic/onboarding.js";
import {
  bacaProfilPerangkat, hapusProfilPerangkat, periksaProfilPerangkat, simpanProfilPerangkat, type ProfilPerangkat as Data,
} from "./perangkat";

/** Signed-out Profil in the Demo Workspace: an editable profile kept on this device only, plus what needs an account. */
export function ProfilPerangkat() {
  const [f, setF] = useState<Data | null>(null);
  const [contoh, setContoh] = useState(true);
  const [galat, setGalat] = useState<{ bidang: string; pesan: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const tutupToast = useCallback(() => setToast(null), []);
  const muat = () => {
    const b = bacaProfilPerangkat();
    setF(b.profil);
    setContoh(b.contoh);
    setGalat(null);
  };
  useEffect(muat, []);
  if (!f) return <div className="setelan"><p className="small muted" role="status">Memuat profil di perangkat ini…</p></div>;

  const isi = <K extends keyof Data>(k: K, v: Data[K]) => { setGalat(null); setF({ ...f, [k]: v }); };
  const chip = (k: "minat" | "target", o: string) => {
    const kini = f[k];
    if (!kini.includes(o) && k === "minat" && kini.length >= MINAT_MAKS) return setGalat({ bidang: "minat", pesan: "Maksimal lima minat. Lepas satu dulu." });
    isi(k, kini.includes(o) ? kini.filter((x) => x !== o) : [...kini, o]);
  };
  const simpan = () => {
    const keliru = periksaProfilPerangkat(f);
    if (keliru) {
      setGalat(keliru);
      document.getElementById("d-" + keliru.bidang)?.focus();
      return;
    }
    if (!simpanProfilPerangkat(f)) return setToast("Browser ini menolak penyimpanan lokal. Profil tidak tersimpan.");
    setContoh(false);
    setToast("Profil tersimpan di perangkat ini. Tidak ada yang dikirim ke server.");
  };
  const reset = () => {
    hapusProfilPerangkat();
    muat();
    setToast("Profil dikembalikan ke contoh.");
  };

  return (
    <>
      <div className="setelan">
        <section className="card" aria-labelledby="judulPerangkat">
          <div className="card__kepala">
            <h2 id="judulPerangkat">Profil di perangkat ini</h2>
            {contoh ? <span className="label-demo">DATA DEMO</span> : <span className="pill">Tersimpan lokal</span>}
          </div>
          <p className="small">Kamu memakai Demo Workspace tanpa akun. Profil ini hanya tersimpan di browser ini, tidak dikirim ke server, dan dipakai untuk sapaan di Hari Ini dan Progres.</p>
        </section>

        <form className="card" aria-labelledby="judulProfilD" noValidate onSubmit={(e) => { e.preventDefault(); simpan(); }}>
          <h2 id="judulProfilD">Profil akademik</h2>
          <div className="profil__dua">
            <div className="field">
              <label htmlFor="d-nama">Nama panggilan</label>
              <input className="input" id="d-nama" maxLength={30} autoComplete="nickname" value={f.nama} aria-invalid={galat?.bidang === "nama" || undefined} onChange={(e) => isi("nama", e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="d-sekolah">Sekolah atau kampus</label>
              <input className="input" id="d-sekolah" maxLength={120} autoComplete="organization" value={f.sekolah} onChange={(e) => isi("sekolah", e.target.value)} />
            </div>
          </div>
          <div className="field">
            <span id="labelJenjangD">Jenjang</span>
            <div className="pilih" role="radiogroup" aria-labelledby="labelJenjangD">
              {(JENJANG as string[]).map((o, n) => (
                <button key={o} type="button" role="radio" id={n === 0 ? "d-jenjang" : undefined} aria-checked={f.jenjang === o} className="pilih__butir" onClick={() => isi("jenjang", o)}>{o}</button>
              ))}
            </div>
          </div>
          <div className="field">
            <label htmlFor="d-jurusan">Jurusan atau peminatan</label>
            <input className="input" id="d-jurusan" maxLength={120} value={f.jurusan} onChange={(e) => isi("jurusan", e.target.value)} />
          </div>
          <div className="field">
            <span id="labelMinatD">Minat lomba</span>
            <div className="pilih pilih--multi" role="group" aria-labelledby="labelMinatD">
              {(MINAT as string[]).map((o, n) => (
                <button key={o} type="button" id={n === 0 ? "d-minat" : undefined} className="pilih__butir" aria-pressed={f.minat.includes(o)} onClick={() => chip("minat", o)}>{o}</button>
              ))}
            </div>
            <span className="hint">{f.minat.length} dari {MINAT_MAKS} dipilih.</span>
          </div>
          <div className="field">
            <span id="labelTargetD">Target utama</span>
            <div className="pilih pilih--multi" role="group" aria-labelledby="labelTargetD">
              {(TARGET as string[]).map((o) => (
                <button key={o} type="button" className="pilih__butir" aria-pressed={f.target.includes(o)} onClick={() => chip("target", o)}>{o}</button>
              ))}
            </div>
          </div>
          <div className="field">
            <label htmlFor="d-tujuan">Tujuan</label>
            <textarea className="input" id="d-tujuan" maxLength={300} value={f.tujuan} onChange={(e) => isi("tujuan", e.target.value)} />
          </div>
          <p className="small profil__status" role="alert">{galat?.pesan ?? ""}</p>
          <div className="btn-row">
            <button type="submit" className="btn btn--primary btn--kecil" id="simpanPerangkat">Simpan di perangkat ini</button>
            <button type="button" className="btn btn--kecil btn--ghost" id="resetPerangkat" onClick={reset}>Kembalikan ke contoh</button>
          </div>
        </form>

        <section className="card" aria-labelledby="judulJejak">
          <h2 id="judulJejak">Jejak lombamu di demo</h2>
          <p className="small muted">Progres, Slot, dan riwayat Sidang Juri di demo juga hanya tersimpan di perangkat ini.</p>
          <div className="btn-row">
            <Link className="btn btn--kecil" href="/progres">Buka Progres</Link>
            <Link className="btn btn--kecil" href="/lomba">Slot lomba</Link>
            <Link className="btn btn--kecil" href="/sidang">Riwayat Sidang Juri</Link>
          </div>
        </section>

        <section className="card" aria-labelledby="judulButuhAkun">
          <h2 id="judulButuhAkun">Butuh akun, belum aktif di demo</h2>
          <ul className="small">
            <li>Profil, progres, dan Slot tersimpan di server dan ikut pindah perangkat.</li>
            <li>Izin data per kategori untuk fitur AI, dan persetujuan orang tua/wali untuk pengguna di bawah 18 tahun.</li>
            <li>Unduh data akun dan hapus akun.</li>
          </ul>
          <div className="btn-row"><Link className="btn btn--kecil btn--ghost" href="/paket">Lihat paket</Link></div>
        </section>
      </div>
      <Toast teks={toast} onSelesai={tutupToast} />
    </>
  );
}
