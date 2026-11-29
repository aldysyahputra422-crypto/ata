"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Ikon } from "../../_layar/Ikon";
import { PersetujuanWali } from "../../_layar/PersetujuanWali";
import { bacaAkun, bacaPersetujuan, bacaProfil, profilBasi, selesaikanOnboarding, simpanProfil, TANGGAL_LAHIR_MIN, tanggalLahirMaks, type Persetujuan } from "../../_layar/akun";
import { dariProfil, langkahAwal, periksa, SEMUA, ubahLangkah, type Jawaban } from "../../_layar/profil";
import { MINAT, TARGET } from "@/lib/prototype/masuk/data/onboarding.js";
import { kenalPersen, MINAT_MAKS } from "@/lib/prototype/masuk/logic/onboarding.js";

type Muatan =
  | { status: "memuat" }
  | { status: "galat"; pesan: string }
  | { status: "keluar" }
  | { status: "siap" };

/** Port of the prototype's masuk/ui/onboarding.js: same markup and classes; every answer is saved to the account. */
export function Kenalan() {
  const [muatan, setMuatan] = useState<Muatan>({ status: "memuat" });
  const [d, setD] = useState<Jawaban>({ nama: "", jenjang: "", tahunLahir: "", sekolah: "", minat: [], target: [], jam: "" });
  const [i, setI] = useState(0);
  const [selesai, setSelesai] = useState(false);
  // FR-AUTH-07: set while an account under 18 waits for its guardian; the server decides, this only shows it
  const [wali, setWali] = useState<Persetujuan | null>(null);
  // whether the consent step was reached from the last question: only then may it finish onboarding by itself
  const waliDariAkhir = useRef(false);
  // FR-AUTH-07: the profile version the answers on screen were read from; the server refuses a save made from an older one
  const versi = useRef<string | undefined>(undefined);
  const [galat, setGalat] = useState<string | null>(null);
  const [sibuk, setSibuk] = useState(false);
  // a second tap while a save is in flight must not send a second request
  const kunci = useRef(false);
  const judul = useRef<HTMLHeadingElement>(null);
  const jamTersimpan = useRef<number | null>(null);

  const muat = useCallback(async () => {
    setMuatan({ status: "memuat" });
    const akun = await bacaAkun();
    if (!akun.ok) return setMuatan({ status: "galat", pesan: akun.pesan });
    if (!akun.data.signed_in) return setMuatan({ status: "keluar" });
    const profil = await bacaProfil();
    if (!profil.ok) return setMuatan(profil.status === 401 ? { status: "keluar" } : { status: "galat", pesan: profil.pesan });
    const p = profil.data.profile;
    const awal = dariProfil(p);
    setD(awal);
    versi.current = p.updated_at;
    setSelesai(p.onboarding_done);
    jamTersimpan.current = p.weekly_hours;
    setI(p.onboarding_done ? 0 : langkahAwal(awal));
    waliDariAkhir.current = langkahAwal(awal) === SEMUA.length - 1;
    // a request already sent (or answered) brings the student straight back to the consent step
    const persetujuan = p.onboarding_done ? null : await bacaPersetujuan();
    const c = persetujuan?.ok ? persetujuan.data.consent : null;
    setWali(c?.required && c.status !== "none" && c.status !== "verified" ? c : null);
    setMuatan({ status: "siap" });
  }, []);
  useEffect(() => { void muat(); }, [muat]);

  const langkahKe = (n: number) => {
    setGalat(null);
    setI(n);
    requestAnimationFrame(() => judul.current?.focus());
  };

  if (muatan.status === "memuat") {
    return <div className="onboard"><p className="small muted" role="status">Memuat profilmu dari server…</p></div>;
  }
  if (muatan.status === "galat") {
    return (
      <div className="onboard">
        <div className="error" role="alert">
          <Ikon nama="alert" />
          <div><strong>Profil belum bisa dimuat.</strong><p>{muatan.pesan}</p></div>
        </div>
        <button type="button" className="btn" onClick={muat}>Coba lagi</button>
      </div>
    );
  }
  if (muatan.status === "keluar") {
    return (
      <div className="onboard">
        <h1>Masuk dulu untuk kenalan</h1>
        <p className="lede">Jawabanmu disimpan di akun, jadi kamu perlu masuk dengan Google lebih dulu.</p>
        <div className="btn-row">
          <Link className="btn btn--primary" href="/">Masuk</Link>
          <Link className="btn btn--ghost" href="/hari-ini">Pakai tanpa akun</Link>
        </div>
      </div>
    );
  }

  if (selesai) {
    return (
      <div className="onboard">
        <div className="onboard__selesai">
          {/* eslint-disable-next-line @next/next/no-img-element -- prototype markup, official mascot SVG */}
          <img src="/prototype/assets/jempol.svg" alt="Ata mengacungkan jempol" width={150} height={150} />
          <h1 ref={judul} tabIndex={-1}>Selesai, {d.nama}</h1>
          <p className="lede">Aku sudah kenal kamu {kenalPersen(d)}%. Profil tersimpan di akunmu dan bisa kamu ubah kapan saja di tab Profil.</p>
        </div>
        <div className="card">
          <h2>Kode Sobat Ambis</h2>
          <p className="small">Punya kode dari program Sobat Ambis? Tukarkan di halaman Paket. Boleh dilewati.</p>
          <Link className="btn" href="/paket">Buka Paket</Link>
        </div>
        <div className="btn-row">
          <Link className="btn btn--primary" id="mulai" href="/hari-ini">Mulai pakai Ata</Link>
          <button type="button" className="btn btn--ghost" id="ulangOnboard" onClick={() => { setSelesai(false); langkahKe(0); }}>Ubah jawaban</button>
        </div>
      </div>
    );
  }

  // Finishing changes the profile on the server, so the version an edit made right after it must carry is read
  // again, together with the answers that version holds: the profile may have been edited elsewhere meanwhile.
  const selesaikan = async () => {
    const r = await selesaikanOnboarding();
    if (r.ok) {
      const p = await bacaProfil();
      if (p.ok) {
        setD(dariProfil(p.data.profile));
        versi.current = p.data.profile.updated_at;
        jamTersimpan.current = p.data.profile.weekly_hours;
      }
    }
    return r;
  };
  const bukaWali = async (): Promise<string | null> => {
    const r = await bacaPersetujuan();
    if (!r.ok) return r.status === 401 ? (setMuatan({ status: "keluar" }), null) : r.pesan;
    if (!r.data.consent.required) {
      // the guardian confirmed a birth date that makes the account an adult (or the age is no longer known):
      // the answers on screen are stale, so they are read again before anything can be saved over the new date
      const profil = await bacaProfil();
      if (!profil.ok) return profil.status === 401 ? (setMuatan({ status: "keluar" }), null) : profil.pesan;
      const awal = dariProfil(profil.data.profile);
      setD(awal);
      versi.current = profil.data.profile.updated_at;
      jamTersimpan.current = profil.data.profile.weekly_hours;
      setWali(null);
      // only a student who had already reached the end is finished here; otherwise the questions go on
      const tutup = profil.data.profile.onboarding_done ? null : waliDariAkhir.current ? await selesaikan() : undefined;
      if (tutup === undefined || (tutup && !tutup.ok)) setI(langkahAwal(awal));
      else setSelesai(true);
      requestAnimationFrame(() => judul.current?.focus());
      return null;
    }
    setWali(r.data.consent);
    requestAnimationFrame(() => judul.current?.focus());
    return null;
  };

  if (wali) {
    const tutup = async () => {
      if (kunci.current) return;
      kunci.current = true;
      setSibuk(true);
      setGalat(null);
      const r = await selesaikan();
      kunci.current = false;
      setSibuk(false);
      if (!r.ok) return r.status === 403 ? void (await bukaWali()) : setGalat(r.pesan);
      setWali(null);
      setSelesai(true);
      requestAnimationFrame(() => judul.current?.focus());
    };
    return (
      <div className="onboard" id="langkahWali">
        <div className="onboard__atas">
          <span className="eyebrow">Langkah terakhir</span>
          <span className="pill">Ata kenal kamu {kenalPersen(d)}%</span>
        </div>
        <h1 ref={judul} tabIndex={-1}>Persetujuan orang tua/wali</h1>
        <p className="lede">Kamu belum 18 tahun, jadi Ata perlu persetujuan orang tua atau walimu sebelum kamu lanjut dan sebelum fitur AI boleh memakai datamu.</p>
        <PersetujuanWali p={wali} onUbah={async () => { await bukaWali(); }} onKeluar={() => setMuatan({ status: "keluar" })} />
        <span className="galat" role="alert" hidden={!galat}>{galat}</span>
        <div className="btn-row">
          <button type="button" className="btn btn--ghost" id="ubahJawaban" disabled={sibuk} onClick={() => { setWali(null); langkahKe(0); }}>Ubah jawaban</button>
          {wali.status === "verified" ? <button type="button" className="btn btn--primary" id="lanjut" disabled={sibuk} onClick={() => void tutup()}>{sibuk ? "Menyimpan…" : "Selesai"}</button> : null}
        </div>
      </div>
    );
  }

  const total = SEMUA.length;
  const l = SEMUA[i];
  const akhir = i === total - 1;

  const lanjut = async (lewati: boolean) => {
    if (kunci.current) return;
    if (!lewati) {
      const salah = periksa(l, d);
      if (salah) {
        setGalat(salah);
        document.getElementById("jawab")?.focus();
        return;
      }
    }
    kunci.current = true;
    setSibuk(true);
    setGalat(null);
    const simpan = lewati ? null : await simpanProfil(ubahLangkah(l.kunci, d, jamTersimpan.current), versi.current);
    if (simpan?.ok) {
      jamTersimpan.current = simpan.data.profile.weekly_hours;
      versi.current = simpan.data.profile.updated_at;
    }
    // the profile changed elsewhere (for instance the guardian confirmed a corrected birth date): the server kept
    // its copy, and the screen starts again from it instead of from the answers typed before
    if (simpan && !simpan.ok && profilBasi(simpan)) {
      kunci.current = false;
      setSibuk(false);
      await muat();
      return setGalat(simpan.pesan);
    }
    const tutup = simpan && !simpan.ok ? simpan : akhir ? await selesaikan() : null;
    // 403: the server wants verified guardian consent first (FR-AUTH-07). A birth date correction towards
    // adult is refused too: it is asked for in the guardian step, where the guardian confirms it by email.
    const keWali = tutup && !tutup.ok && (tutup.status === 403 || tutup.kode === "guardian_verification_required");
    if (keWali) waliDariAkhir.current = akhir;
    const pesanWali = keWali ? await bukaWali() : undefined;
    kunci.current = false;
    setSibuk(false);
    if (pesanWali !== undefined) return pesanWali ? setGalat(pesanWali) : undefined;
    if (tutup && !tutup.ok) return setGalat(tutup.pesan);
    if (akhir) {
      setSelesai(true);
      requestAnimationFrame(() => judul.current?.focus());
    } else langkahKe(i + 1);
  };

  const pilihChip = (o: string) => {
    const k = l.kunci as "minat" | "target";
    const kini = d[k];
    if (!kini.includes(o) && k === "minat" && kini.length >= MINAT_MAKS) return setGalat("Maksimal lima minat. Lepas satu dulu.");
    setGalat(null);
    setD({ ...d, [k]: kini.includes(o) ? kini.filter((x) => x !== o) : [...kini, o] });
  };

  const opsiChip = l.kunci === "minat" ? (MINAT as string[]) : l.kunci === "target" ? (TARGET as string[]) : l.opsi ?? [];
  const nilai = d[l.kunci as keyof Jawaban];

  return (
    <div className="onboard">
      <div className="onboard__atas">
        <span className="eyebrow">Langkah {i + 1} dari {total}</span>
        <span className="pill">Ata kenal kamu {kenalPersen(d)}%</span>
      </div>
      <div className="onboard__bar" role="img" aria-label={`Langkah ${i + 1} dari ${total}`}>
        <span style={{ width: `${Math.round(((i + 1) / total) * 100)}%` }} />
      </div>

      <h1 ref={judul} tabIndex={-1}>{l.judul}</h1>
      <p className="lede">{l.tanya}</p>

      <div className="field">
        {l.jenis === "teks" || l.jenis === "tahun" ? (
          <>
            <label className="sr-only" htmlFor="jawab">{l.judul}</label>
            <input
              className="input"
              id="jawab"
              key={l.id}
              {...(l.jenis === "tahun" ? { type: "date", min: TANGGAL_LAHIR_MIN, max: tanggalLahirMaks() } : { maxLength: l.kunci === "nama" ? 30 : 120 })}
              autoComplete={l.kunci === "nama" ? "nickname" : l.kunci === "sekolah" ? "organization" : l.jenis === "tahun" ? "bday" : "off"}
              value={String(nilai ?? "")}
              placeholder={l.contoh ?? ""}
              aria-describedby="galatLangkah"
              aria-invalid={galat ? true : undefined}
              onChange={(e) => setD({ ...d, [l.kunci]: e.target.value })}
              onKeyDown={(e) => { if (e.key === "Enter") void lanjut(false); }}
            />
          </>
        ) : l.jenis === "pilihan" ? (
          <div className="pilih" id="pilih" role="radiogroup" aria-label={l.judul}>
            {(l.opsi ?? []).map((o) => (
              <button key={o} type="button" role="radio" aria-checked={nilai === o} className="pilih__butir" onClick={() => { setGalat(null); setD({ ...d, [l.kunci]: o }); }}>{o}</button>
            ))}
          </div>
        ) : (
          <>
            <div className="pilih pilih--multi" id="pilih" role="group" aria-label={l.judul}>
              {opsiChip.map((o) => (
                <button key={o} type="button" className="pilih__butir" aria-pressed={(nilai as string[]).includes(o)} onClick={() => pilihChip(o)}>{o}</button>
              ))}
            </div>
            {l.kunci === "minat" ? <p className="small muted" id="hitungMinat">{d.minat.length} dari {MINAT_MAKS} dipilih.</p> : null}
          </>
        )}
        <span className="galat" id="galatLangkah" role="alert" hidden={!galat}>{galat}</span>
      </div>

      <p className="small muted">{l.wajib ? "Wajib diisi." : "Boleh dilewati."} Jawaban disimpan di akunmu saat kamu menekan Lanjut.</p>

      <div className="btn-row">
        <button type="button" className="btn" id="kembali" disabled={i === 0 || sibuk} onClick={() => langkahKe(i - 1)}>Kembali</button>
        {l.wajib ? null : <button type="button" className="btn btn--ghost" id="lewati" disabled={sibuk} onClick={() => void lanjut(true)}>Lewati</button>}
        <button type="button" className="btn btn--primary" id="lanjut" disabled={sibuk} onClick={() => void lanjut(false)}>
          {sibuk ? "Menyimpan…" : akhir ? "Selesai" : "Lanjut"}
        </button>
      </div>
    </div>
  );
}
