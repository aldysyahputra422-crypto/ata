"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import "@/styles/prototype/shared/states.css";
import "@/styles/prototype/sidang/sidang.css";
import "./sidang-apl.css";
import { Ikon } from "../../_layar/Ikon";
// prototype modules, copied verbatim (guide reading, panel choice, hearing, timer, judge faces, room)
import { bacaJuknis, pilihPanel } from "@/lib/prototype/sidang/logic/panel.js";
import { buatSesi, jawab, muatRiwayat, panggilan, predikat, ringkas, simpanRiwayat, RUBRIK } from "@/lib/prototype/sidang/sesi.js";
import { statusWaktu, BATAS_DETIK } from "@/lib/prototype/sidang/logic/waktu.js";
import { wajah } from "@/lib/prototype/sidang/ui/wajah.js";
import { RUANG, posisiDiKotak } from "@/lib/prototype/sidang/data/ruang.js";
import { evaluasiKarya, RUBRIK_KARYA, type Evaluasi, type Kelemahan } from "@/lib/sidang/evaluasi";
import { CONTOH_KARYA, JUKNIS_DEMO, LOMBA_DEMO } from "@/lib/sidang/contoh";

type Juknis = ReturnType<typeof bacaJuknis>;
type Panel = ReturnType<typeof pilihPanel>;
type Juri = Panel["juri"][number];
type TanyaJawab = { juriId: string; tanya: string; jawab: string | null; alasan: string; kriteria?: string; desakan?: boolean; detik?: number | null };
type Sesi = {
  id: string; lomba: string; panel: Panel; juknis: Juknis; giliran: number; tanyaJawab: TanyaJawab[]; status: string; mulai: number;
  karya: string; juknisTeks: string; contohId: string | null; dilewati?: boolean;
};
type Langkah = "mulai" | "siapkan" | "panel" | "sesi" | "hasil" | "riwayat";
type Draf = { langkah: Langkah; lomba: string; juknisTeks: string; karya: string; contohId: string | null; seed: number; sesi: Sesi | null };

// the prototype types `detik` from its `null` default; it takes seconds
const jawabSesi = jawab as unknown as (sesi: Sesi, teks: string, detik: number | null) => Sesi;
const KUNCI = "ata-demo-sidang";
const KUNCI_RIWAYAT = "ata-demo-riwayat-sidang";
const AWAL: Draf = { langkah: "mulai", lomba: "", juknisTeks: "", karya: "", contohId: null, seed: 1, sesi: null };
const MOOD: Record<string, string> = { aman: "tanya", menipis: "serius", habis: "marah" };
const TINGKAT: Record<Kelemahan["tingkat"], { label: string; kelas: string }> = {
  kritis: { label: "Kritis", kelas: "status--danger" },
  besar: { label: "Besar", kelas: "status--warn" },
  sedang: { label: "Sedang", kelas: "status--info" },
  kecil: { label: "Kecil", kelas: "status--info" },
};

const simpanan = () => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};
const bacaDraf = (): Draf => {
  try {
    const d = JSON.parse(localStorage.getItem(KUNCI) || "null") as Partial<Draf> | null;
    return d && typeof d === "object" ? { ...AWAL, ...d } : AWAL;
  } catch {
    return AWAL;
  }
};
const tulisDraf = (d: Draf) => {
  try {
    localStorage.setItem(KUNCI, JSON.stringify(d));
  } catch {
    /* storage blocked: the screen still works for this visit */
  }
};
const tanggal = (ms: number) => new Date(ms).toLocaleDateString("id-ID", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const namaDepan = (j: Juri) => j.nama.split(" ").find((w: string) => !/\.$/.test(w)) ?? j.nama;
const contohDari = (id: string | null, karya: string) => CONTOH_KARYA.find((c) => c.id === id && c.teks === karya) ?? null;

function Wajah({ juri, mood, kelas }: { juri: Juri; mood?: string | null; kelas: string }) {
  // static SVG built from the fictional judge's own data, never from user text
  const svg = useMemo(() => wajah(juri, mood ?? null), [juri, mood]);
  return <span className={`sj-face ${kelas}`} aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />;
}

const KURSI: Record<number, number[]> = { 3: [1, 2, 3], 4: [0, 1, 2, 3], 5: [0, 1, 2, 3, 4] };
const KOTAK = { desktop: 16 / 9, phone: 9 / 8 } as const;

/** Port of prototype sidang/ui/ruang.js: both room renders, CSS shows the one that fits. */
function Ruang({ juri, aktifId, mood }: { juri: Juri[]; aktifId: string | null; mood?: string }) {
  return (
    <>
      {(["desktop", "phone"] as const).map((k) => {
        const r = RUANG[k] as { gambar: string; ratio: number; kursi: { u: number; v: number }[]; posY?: number };
        const idx = KURSI[juri.length] ?? KURSI[5];
        const kursi = r.kursi.slice().sort((a, b) => a.u - b.u);
        return (
          <figure key={k} className={`sj-room sj-room--${k}`} style={{ backgroundImage: `url(/prototype/${r.gambar})`, ["--ratio" as string]: KOTAK[k], ["--posy" as string]: `${(r.posY ?? 0.5) * 100}%` }}>
            <ul className="sj-room__seats" aria-label="Panel juri">
              {juri.map((j, i) => {
                const p = posisiDiKotak(kursi[idx[i]], { imgRatio: r.ratio, boxRatio: KOTAK[k], posY: r.posY ?? 0.5 });
                const on = j.id === aktifId;
                return (
                  <li key={j.id} className={`sj-seat${on ? " is-on" : ""}`} style={{ left: `${p.left}%`, top: `${p.top}%`, ["--i" as string]: i }}>
                    <Wajah juri={j} mood={on ? (mood ?? "tanya") : null} kelas="" />
                    <span className="sj-seat__name">{namaDepan(j)}</span>
                  </li>
                );
              })}
            </ul>
          </figure>
        );
      })}
    </>
  );
}

// bacaJuknis falls back to default criteria when it reads none (e.g. decimal weights); only claim "from the guide" when they are in it
const dariJuknis = (juknis: Juknis, teks: string) =>
  /\d\s*%/.test(teks) && juknis.kriteria.every((k) => teks.toLowerCase().includes(k.nama.toLowerCase()));

function LabelSimulasi() {
  return (
    <div className="banner sj-jujur" role="note">
      <Ikon nama="alert" />
      <p>
        <b>Simulasi berbasis aturan, bukan AI.</b> Skor dihitung dari teks karyamu dengan rubrik tertulis di bawah. Hasilnya bukan nilai resmi
        penyelenggara atau juri sungguhan. Para juri adalah karakter fiktif.
      </p>
    </div>
  );
}

/**
 * Port of the prototype Sidang Juri (sidang.html + sidang/ui/*.js): same markup and classes. The prototype's
 * "connect your AI" gate and cost estimate are left out: this screen runs no AI provider. Questions come from the
 * fictional judges and the guide, the work is scored by src/lib/sidang/evaluasi.ts, and everything stays on this device.
 */
export function SidangJuri() {
  const [draf, setDraf] = useState<Draf | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [galat, setGalat] = useState<string | null>(null);
  const [riwayat, setRiwayat] = useState<Sesi[] | null>(null);
  const atas = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraf(bacaDraf());
    setRiwayat(muatRiwayat(simpanan()) as Sesi[]);
    // opened from a competition's detail (?lomba=<id>): go to the guide step for it. A draft for another competition
    // is not reused (its work and guide belong there); an unfinished hearing of it is kept in history first.
    const id = new URLSearchParams(window.location.search).get("lomba");
    if (!id) return;
    window.history.replaceState(null, "", window.location.pathname);
    void import("@/lib/prototype/lomba/state.js").then(({ cari }) => {
      const nama = (cari(id) as { nama?: string } | undefined)?.nama;
      if (!nama) return;
      setDraf((sebelum) => {
        const d = sebelum ?? AWAL;
        if (d.lomba !== nama && d.sesi && d.sesi.status !== "selesai") simpanRiwayat(d.sesi, simpanan());
        const baru: Draf = d.lomba === nama ? { ...d, langkah: "siapkan" } : { ...AWAL, seed: d.seed, lomba: nama, langkah: "siapkan" };
        tulisDraf(baru);
        return baru;
      });
      setRiwayat(muatRiwayat(simpanan()) as Sesi[]);
    });
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const ubah = (sebagian: Partial<Draf>) =>
    setDraf((d) => {
      const baru = { ...(d ?? AWAL), ...sebagian };
      tulisDraf(baru);
      return baru;
    });
  const ke = (langkah: Langkah) => {
    setGalat(null);
    ubah({ langkah });
    if (langkah === "riwayat") setRiwayat(muatRiwayat(simpanan()) as Sesi[]);
    requestAnimationFrame(() => {
      atas.current?.scrollIntoView({ block: "start" });
      atas.current?.querySelector<HTMLElement>("h1")?.focus();
    });
  };

  const juknis = useMemo(() => (draf ? bacaJuknis(draf.juknisTeks) : null), [draf]);
  const panel = useMemo(() => (draf && juknis ? pilihPanel(juknis, draf.seed) : null), [draf, juknis]);

  if (!draf || !juknis || !panel) {
    return (
      <div className="view" aria-busy="true">
        <div className="skeleton skeleton--card" />
        <div className="skeleton skeleton--card" />
      </div>
    );
  }

  const resetData = () => {
    try {
      localStorage.removeItem(KUNCI);
      localStorage.removeItem(KUNCI_RIWAYAT);
    } catch {
      /* nothing stored */
    }
    setDraf(AWAL);
    setRiwayat([]);
    setToast("Data Sidang Juri di perangkat ini dihapus");
  };

  const lanjutPanel = () => {
    if (draf.karya.trim().length < 1) {
      setGalat("Tempel teks karyamu dulu, atau pakai salah satu contoh karya DATA DEMO.");
      return;
    }
    ke("panel");
  };
  const mulaiSesi = (lewati: boolean) => {
    const dasar = buatSesi(panel, juknis, draf.lomba.trim() || "Lomba tanpa nama") as Sesi;
    const sesi: Sesi = { ...dasar, karya: draf.karya, juknisTeks: draf.juknisTeks, contohId: contohDari(draf.contohId, draf.karya)?.id ?? null };
    const akhir = lewati ? { ...sesi, status: "selesai", dilewati: true } : sesi;
    if (lewati) simpanRiwayat(akhir, simpanan());
    ubah({ sesi: akhir });
    ke(lewati ? "hasil" : "sesi");
  };

  return (
    <div ref={atas} className="sidang-apl">
      {draf.langkah === "mulai" && <Mulai ke={ke} reset={resetData} />}
      {draf.langkah === "siapkan" && <Siapkan draf={draf} ubah={ubah} galat={galat} ke={ke} lanjut={lanjutPanel} />}
      {draf.langkah === "panel" && (
        <PanelJuri draf={draf} juknis={juknis} panel={panel} ke={ke} acak={() => { ubah({ seed: draf.seed + 1 }); setToast("Panel baru dipilih"); }} mulai={mulaiSesi} />
      )}
      {draf.langkah === "sesi" && draf.sesi && draf.sesi.status !== "selesai" && (
        <Sidang
          key={`${draf.sesi.id}:${draf.sesi.giliran}`}
          sesi={draf.sesi}
          toast={setToast}
          kirim={(teks, detik) => {
            if (!draf.sesi) return;
            const baru = jawabSesi(draf.sesi, teks, detik);
            simpanRiwayat(baru, simpanan());
            ubah({ sesi: baru });
            if (baru.status === "selesai") ke("hasil");
          }}
          akhiri={() => {
            simpanRiwayat(draf.sesi, simpanan());
            setToast("Sidang disimpan sebagai belum selesai");
            ke("riwayat");
          }}
        />
      )}
      {draf.langkah === "hasil" && draf.sesi && draf.sesi.status === "selesai" && (
        <Hasil sesi={draf.sesi} ke={ke} ulang={() => {
          const s = draf.sesi;
          if (!s) return;
          // re-run the work of this result (maybe an older one from history) with a new panel, leaving the draft being edited alone
          const seed = draf.seed + 1;
          const baru = buatSesi(pilihPanel(s.juknis, seed), s.juknis, s.lomba) as Sesi;
          ubah({ seed, sesi: { ...baru, karya: s.karya, juknisTeks: s.juknisTeks, contohId: s.contohId ?? null } });
          setToast("Panel baru dipilih");
          ke("sesi");
        }} ubahKarya={() => {
          const s = draf.sesi;
          if (!s) return;
          // edit the work this result scored (maybe an older one from history), not whatever the form held before
          ubah({ lomba: s.lomba, juknisTeks: s.juknisTeks ?? "", karya: s.karya ?? "", contohId: s.contohId ?? null });
          ke("siapkan");
        }} />
      )}
      {((draf.langkah === "sesi" && (!draf.sesi || draf.sesi.status === "selesai")) || (draf.langkah === "hasil" && (!draf.sesi || draf.sesi.status !== "selesai"))) && (
        <section className="view">
          <div className="empty">
            <h1 tabIndex={-1}>Belum ada sidang yang berjalan</h1>
            <p>Siapkan juknis dan karyamu dulu.</p>
            <button type="button" className="btn btn--primary" onClick={() => ke("siapkan")}>
              <Ikon nama="gavel" />
              Mulai sidang baru
            </button>
          </div>
        </section>
      )}
      {draf.langkah === "riwayat" && (
        <Riwayat
          list={riwayat}
          ke={ke}
          reset={resetData}
          buka={(s) => {
            // the session carries its own work and guide; the draft being edited stays as it is
            ubah({ sesi: s });
            ke(s.status === "selesai" ? "hasil" : "sesi");
          }}
        />
      )}
      {toast ? <div className="toast" role="status">{toast}</div> : null}
    </div>
  );
}

function Mulai({ ke, reset }: { ke: (l: Langkah) => void; reset: () => void }) {
  return (
    <section className="view">
      <article className="sj-hero">
        {/* eslint-disable-next-line @next/next/no-img-element -- prototype markup, static SVG */}
        <img className="sj-hero__mascot" src="/prototype/assets/jempol.svg" alt="" />
        <div className="sj-hero__band">
          <p className="eyebrow">Latihan sidang</p>
          <h1 tabIndex={-1}>Sidang Juri</h1>
          <p>Hadapi 3 sampai 5 juri fiktif yang dipilih dari juknis lombamu, lalu lihat evaluasi karyamu per kriteria: bobot, skor, bukti dari teksmu, kelemahan, dan rekomendasi.</p>
        </div>
      </article>
      <LabelSimulasi />
      <div className="card">
        <span className="status status--info"><Ikon nama="shield" />Simulasi berbasis aturan · tanpa AI</span>
        <h2>Siap latihan?</h2>
        <ol className="sj-steps">
          <li><b>1</b><span>Tempel juknis dan teks karyamu, atau pakai contoh DATA DEMO.</span></li>
          <li><b>2</b><span>Lihat panel juri fiktif yang dipilih dari juknis, dan alasannya.</span></li>
          <li><b>3</b><span>Jawab pertanyaan juri dengan mengetik, atau lewati ke evaluasi karya.</span></li>
          <li><b>4</b><span>Baca skor per kriteria, bukti yang dikutip dari karyamu, kelemahan, dan rekomendasinya.</span></li>
        </ol>
        <button type="button" className="btn btn--primary btn--block" onClick={() => ke("siapkan")}>
          <Ikon nama="gavel" />
          Mulai sidang baru
        </button>
      </div>
      <button type="button" className="sj-link" onClick={() => ke("riwayat")}>
        <Ikon nama="history" />
        <span>Riwayat sidang</span>
        <Ikon nama="right" />
      </button>
      <div className="card sj-perangkat">
        <h2>Data di perangkat ini</h2>
        <p className="small muted">Juknis, karya, jawaban, dan riwayat Sidang Juri hanya disimpan di browser ini. Tidak ada yang dikirim ke server.</p>
        <button type="button" className="btn" onClick={reset}>
          <Ikon nama="replay" />
          Hapus data Sidang Juri
        </button>
      </div>
    </section>
  );
}

function Siapkan({ draf, ubah, galat, ke, lanjut }: { draf: Draf; ubah: (d: Partial<Draf>) => void; galat: string | null; ke: (l: Langkah) => void; lanjut: () => void }) {
  const contoh = contohDari(draf.contohId, draf.karya);
  const juknisDemo = draf.juknisTeks === JUKNIS_DEMO;
  return (
    <section className="view sj-setup">
      <button type="button" className="back" onClick={() => ke("mulai")}><Ikon nama="left" />Sidang Juri</button>
      <header>
        <p className="eyebrow">Langkah 1 dari 3</p>
        <h1 tabIndex={-1}>Juknis dan karyamu</h1>
        <p className="lede">Kriteria dan bobot dibaca dari juknis. Karyamu dinilai dari teks yang kamu tempel di sini.</p>
      </header>
      <div className="card">
        <div className="field">
          <label htmlFor="sj-lomba">Nama lomba</label>
          <input id="sj-lomba" className="input" value={draf.lomba} maxLength={120} onChange={(e) => ubah({ lomba: e.target.value })} placeholder="Mis. LKTI tingkat provinsi" />
        </div>
        <div className="field">
          <label htmlFor="sj-juknis">Juknis lomba {juknisDemo && <span className="label-demo">DATA DEMO</span>}</label>
          <textarea id="sj-juknis" className="input sj-teks" value={draf.juknisTeks} onChange={(e) => ubah({ juknisTeks: e.target.value })} placeholder="Tempel bagian juknis yang memuat kriteria penilaian, mis. Metodologi (35%)." />
          <p className="small muted">Tanpa kriteria berbobot di juknis, evaluasi memakai standar internal Ata (bukan rubrik resmi penyelenggara).</p>
        </div>
        <button type="button" className="btn" onClick={() => ubah({ juknisTeks: JUKNIS_DEMO, lomba: draf.lomba || LOMBA_DEMO })}>
          <Ikon nama="file" />
          Pakai juknis contoh (DATA DEMO)
        </button>
      </div>
      <div className="card">
        <div className="field">
          <label htmlFor="sj-karya">Teks karya {contoh && <span className="label-demo">DATA DEMO</span>}</label>
          <textarea id="sj-karya" className="input sj-teks sj-teks--karya" value={draf.karya} aria-invalid={galat ? true : undefined} aria-describedby={galat ? "sj-galat" : undefined} onChange={(e) => ubah({ karya: e.target.value })} placeholder="Tempel teks karyamu. Pisahkan paragraf dengan baris baru." />
          {galat && <p className="field__error" id="sj-galat" role="alert">{galat}</p>}
        </div>
        <p className="small muted">Contoh karya fiktif untuk dicoba, keduanya berlabel DATA DEMO:</p>
        <ul className="sj-contoh">
          {CONTOH_KARYA.map((c) => (
            <li key={c.id}>
              <button type="button" className="btn" aria-pressed={contoh?.id === c.id} onClick={() => ubah({ karya: c.teks, contohId: c.id, juknisTeks: draf.juknisTeks || JUKNIS_DEMO, lomba: draf.lomba || LOMBA_DEMO })}>
                <span className="label-demo">DATA DEMO</span>
                <span className="sj-contoh__isi"><strong>{c.judul}</strong><span className="small muted">{c.ringkas}</span></span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="btn-row">
        <button type="button" className="btn btn--primary" onClick={lanjut}><Ikon nama="right" />Lanjut ke panel juri</button>
      </div>
    </section>
  );
}

function Kriteria({ juknis }: { juknis: Juknis }) {
  return (
    <ul className="sj-criteria">
      {juknis.kriteria.map((k: { nama: string; bobot: number }) => (
        <li key={k.nama}>
          <span className="wrap-any">{k.nama}</span>
          <span className="sj-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, k.bobot)}%` }} /></span>
          <b className="num">{k.bobot}%</b>
        </li>
      ))}
    </ul>
  );
}

function PanelJuri({ draf, juknis, panel, ke, acak, mulai }: { draf: Draf; juknis: Juknis; panel: Panel; ke: (l: Langkah) => void; acak: () => void; mulai: (lewati: boolean) => void }) {
  const resmi = dariJuknis(juknis, draf.juknisTeks);
  return (
    <section className="view sj-panel-view">
      <button type="button" className="back" onClick={() => ke("siapkan")}><Ikon nama="left" />Juknis</button>
      <header>
        <p className="eyebrow">Langkah 2 dari 3 · <span className="wrap-any">{draf.lomba || "Lomba tanpa nama"}</span></p>
        <h1 tabIndex={-1}>Panel jurimu</h1>
        <p className="lede">{panel.juri.length} juri fiktif dipilih dari juknis. Mereka bertanya bergantian, dua pertanyaan masing-masing.</p>
      </header>
      <Ruang juri={panel.juri} aktifId={null} />
      <ul className="sj-judges">
        {panel.juri.map((x: Juri, i: number) => (
          <li className="sj-judge" key={x.id} style={{ ["--i" as string]: i }}>
            <Wajah juri={x} kelas="sj-face--card" />
            <div className="sj-judge__body">
              <strong className="wrap-any">{x.nama}</strong>
              <span className="small muted">{x.peran}</span>
              <span className={`gem g-${x.warna} sj-judge__trait`}>{x.kepribadian}</span>
            </div>
            <p className="small sj-judge__why"><Ikon nama="sparkle" /><span>{(panel.alasan as Record<string, string>)[x.id]}</span></p>
          </li>
        ))}
      </ul>
      <p className="small muted sj-fiktif">Semua juri adalah karakter fiktif. Nama dan peran mereka tidak mewakili orang sungguhan.</p>
      <div className="card">
        <h2>Kriteria {resmi ? "dari juknis" : "standar internal"}</h2>
        <Kriteria juknis={juknis} />
        {!resmi && <div className="banner"><Ikon nama="alert" /><span>Standar evaluasi internal Ata. Bukan rubrik resmi penyelenggara.</span></div>}
        {juknis.kategori === "umum" && <div className="banner"><Ikon nama="alert" /><span>Jenis lombanya belum dikenali, jadi panel ini memakai juri umum. Kamu tetap bisa berlatih.</span></div>}
      </div>
      <div className="btn-row">
        <button type="button" className="btn" onClick={acak}><Ikon nama="shuffle" />Acak panel lain</button>
        <button type="button" className="btn" onClick={() => mulai(true)}><Ikon nama="right" />Lewati, nilai karya saja</button>
        <button type="button" className="btn btn--primary" onClick={() => mulai(false)}><Ikon nama="gavel" />Mulai tanya-jawab</button>
      </div>
    </section>
  );
}

// Web Speech API (browser built-in, S56). Minimal local types: lib.dom has no SpeechRecognition constructor.
type Pengenal = {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void; stop: () => void;
};
type PembuatPengenal = new () => Pengenal;
const pembuatPengenal = (): PembuatPengenal | null => {
  const w = window as unknown as { SpeechRecognition?: PembuatPengenal; webkitSpeechRecognition?: PembuatPengenal };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};
const tanpaLangganan = () => () => {};
// the chosen answer mode outlives one question (Sidang is remounted per question)
let pakaiSuara = false;

function Sidang({ sesi, kirim, akhiri, toast }: { sesi: Sesi; kirim: (teks: string, detik: number) => void; akhiri: () => void; toast: (t: string) => void }) {
  const t = sesi.tanyaJawab[sesi.giliran];
  const j = sesi.panel.juri.find((x: Juri) => x.id === t.juriId) as Juri;
  const total = sesi.tanyaJawab.length;
  const [teks, setTeks] = useState("");
  const [galat, setGalat] = useState<string | null>(null);
  const [st, setSt] = useState(() => statusWaktu(0));
  const mulai = useRef(Date.now());
  // the voice button only exists where the browser can do it; false on the server and on first paint
  const adaSuara = useSyncExternalStore(tanpaLangganan, () => pembuatPengenal() !== null, () => false);
  const [suara, setSuara] = useState(pakaiSuara);
  const [rekam, setRekam] = useState(false);
  const [micGalat, setMicGalat] = useState<string | null>(null);
  const rec = useRef<Pengenal | null>(null);
  const mic = adaSuara && suara;
  const stopMic = () => {
    const r = rec.current;
    rec.current = null;
    if (r) try { r.stop(); } catch { /* already stopped */ }
    setRekam(false);
  };
  useEffect(() => () => {
    const r = rec.current;
    rec.current = null;
    if (r) try { r.stop(); } catch { /* already stopped */ }
  }, []);
  const gagalMic = (why: string) => {
    rec.current = null;
    setRekam(false);
    pakaiSuara = false;
    setSuara(false);
    setMicGalat(why);
  };
  const tekanMic = () => {
    // a user stop keeps the handlers: the browser still delivers the final result before onend
    if (rec.current) { try { rec.current.stop(); } catch { stopMic(); } return; }
    const SR = pembuatPengenal();
    if (!SR) return gagalMic("Browser ini tidak mendukung pengenalan suara.");
    let r: Pengenal;
    try { r = new SR(); } catch { return gagalMic("Mikrofon tidak tersedia."); }
    r.lang = "id-ID"; r.interimResults = true; r.continuous = true;
    const awal = teks ? teks + " " : "";
    r.onresult = (e) => {
      if (rec.current !== r) return;
      setTeks(awal + Array.from(e.results, (x) => x[0].transcript).join(" "));
      setGalat(null);
    };
    r.onerror = (e) => {
      if (rec.current !== r) return;
      if (e.error === "no-speech" || e.error === "aborted") return;
      gagalMic(e.error === "not-allowed" || e.error === "service-not-allowed" ? "Izin mikrofon ditolak." : "Mikrofon tidak tersedia.");
    };
    r.onend = () => { if (rec.current === r) { rec.current = null; setRekam(false); } };
    rec.current = r;
    setRekam(true);
    setMicGalat(null);
    try { r.start(); } catch { gagalMic("Mikrofon tidak tersedia."); }
  };
  useEffect(() => {
    let tingkat = "aman";
    const id = setInterval(() => {
      const s = statusWaktu((Date.now() - mulai.current) / 1000);
      setSt(s);
      if (s.tingkat !== tingkat) {
        tingkat = s.tingkat;
        if (tingkat === "habis") toast(`Waktu habis. ${panggilan(j)} masih menunggu jawabanmu.`);
      }
    }, 250);
    return () => clearInterval(id);
  }, [j, toast]);
  const mood = MOOD[st.tingkat];
  return (
    <section className="view sj-hearing">
      <div className="sj-hearing__top">
        <button type="button" className="back" onClick={() => { stopMic(); akhiri(); }}><Ikon nama="close" />Akhiri</button>
        <span className="pill num">Pertanyaan {sesi.giliran + 1} dari {total}</span>
        <span className="sj-timer" role="timer" aria-label="Sisa waktu menjawab" data-tingkat={st.tingkat}><Ikon nama="clock" /><b className="num">{st.label}</b></span>
      </div>
      <div className="sj-progress" aria-hidden="true"><i style={{ width: `${(sesi.giliran / total) * 100}%` }} /></div>
      <div className="sj-bench"><Ruang juri={sesi.panel.juri} aktifId={j.id} mood={mood} /></div>
      <article className="sj-ask glass" data-tingkat={st.tingkat}>
        <div className="sj-timebar" aria-hidden="true"><i style={{ width: `${(st.sisa / BATAS_DETIK) * 100}%` }} /></div>
        <div className="sj-ask__who">
          <Wajah juri={j} mood={mood} kelas="sj-face--lg" />
          <div><strong>{j.nama}</strong><span className="small muted">{j.peran} · karakter fiktif</span></div>
        </div>
        {t.desakan && <p className="sj-desak"><Ikon nama="alert" />Juri mendesak: jawabanmu tadi belum memuat bukti yang bisa diperiksa</p>}
        <h1 className="sj-ask__q" tabIndex={-1}>{t.tanya}</h1>
      </article>
      <div className="sj-answer card">
        <div aria-live="polite">
          {micGalat && <div className="banner banner--warn"><Ikon nama="mic-off" /><span>{micGalat} Jawab dengan mengetik.</span></div>}
        </div>
        {mic && (
          <div className={"sj-voice" + (rekam ? " is-live" : "")}>
            <button type="button" className="sj-mic" aria-pressed={rekam} onClick={tekanMic}><Ikon nama="mic" /><span className="sr-only">{rekam ? "Berhenti bicara" : "Mulai bicara"}</span></button>
            <div className="sj-wave" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /></div>
            <p className="small muted">Ketuk mikrofon, jawab dengan suara, ketuk lagi untuk berhenti. Transkrip bisa dirapikan dan dikirim setelah berhenti.</p>
            <p className="small muted">Suara diubah jadi teks oleh browsermu, bukan oleh Ata. Sebagian browser mengirim audionya ke layanan pembuat browser.</p>
          </div>
        )}
        <div className="field">
          <label htmlFor="sj-jawab">{mic ? "Transkrip jawabanmu" : "Jawabanmu"}</label>
          <textarea id="sj-jawab" className="input sj-answer__text" value={teks} readOnly={rekam} aria-invalid={galat ? true : undefined} aria-describedby={galat ? "sj-jawab-galat" : undefined} onChange={(e) => { setTeks(e.target.value); setGalat(null); }} placeholder={mic ? "Transkrip muncul di sini, bisa kamu rapikan." : "Ketik jawabanmu. Sertakan angka, sumbernya, alasan, dan keterbatasannya."} />
          {galat && <p className="field__error" id="sj-jawab-galat" role="alert">{galat}</p>}
        </div>
        <div className="btn-row">
          {adaSuara && (
            <button type="button" className="btn" onClick={() => { stopMic(); setMicGalat(null); pakaiSuara = !mic; setSuara(!mic); }}>
              <Ikon nama={mic ? "keyboard" : "mic"} />{mic ? "Ketik saja" : "Pakai suara"}
            </button>
          )}
          <button type="button" className="btn btn--primary" disabled={rekam} onClick={() => {
            if (!teks.trim()) return setGalat("Tulis jawabanmu dulu.");
            stopMic();
            kirim(teks.trim(), (Date.now() - mulai.current) / 1000);
          }}><Ikon nama="send" />Kirim jawaban</button>
        </div>
      </div>
    </section>
  );
}

function Hasil({ sesi, ke, ulang, ubahKarya }: { sesi: Sesi; ke: (l: Langkah) => void; ulang: () => void; ubahKarya: () => void }) {
  const ev: Evaluasi = useMemo(() => evaluasiKarya({ teks: sesi.karya ?? "", kriteria: sesi.juknis.kriteria, juknis: sesi.juknisTeks ?? "" }), [sesi]);
  const r = useMemo(() => (sesi.dilewati ? null : ringkas(sesi)), [sesi]);
  const demo = contohDari(sesi.contohId, sesi.karya ?? "");
  const resmi = dariJuknis(sesi.juknis, sesi.juknisTeks ?? "");
  const lolos = ev.total >= 70;
  return (
    <section className="view sj-hasil">
      <button type="button" className="back" onClick={() => ke("mulai")}><Ikon nama="left" />Sidang Juri</button>
      <article className="sj-result-hero">
        {/* eslint-disable-next-line @next/next/no-img-element -- prototype markup, static SVG */}
        <img src={lolos ? "/prototype/assets/jempol.svg" : "/prototype/assets/melambai.svg"} alt={lolos ? "Ata mengacungkan jempol" : "Ata siap membantu latihan lagi"} className="sj-result-hero__mascot" />
        <div>
          <p className="eyebrow">Evaluasi selesai · <span className="wrap-any">{sesi.lomba}</span></p>
          <h1 tabIndex={-1}>Skor karya <span className="num">{ev.total}</span> dari 100 · {ev.band.label}</h1>
          <span className="status status--info"><Ikon nama="alert" />Simulasi, bukan nilai resmi</span>
          {demo && <span className="label-demo">DATA DEMO</span>}
        </div>
      </article>
      <LabelSimulasi />
      {demo && <p className="small muted">Karya ini contoh fiktif DATA DEMO: &ldquo;{demo.judul}&rdquo;. Lomba, sekolah, dan angkanya dikarang untuk menunjukkan cara rubrik bekerja.</p>}

      <div className="card">
        <h2>Nilai per kriteria</h2>
        {!resmi && <div className="banner"><Ikon nama="alert" /><span>Standar evaluasi internal Ata. Bukan rubrik resmi penyelenggara.</span></div>}
        <ul className="sj-criteria">
          {ev.kriteria.map((k) => (
            <li key={k.nama}>
              <span className="wrap-any">{k.nama} <span className="muted small">(bobot {k.bobot}%)</span></span>
              <span className="sj-bar" aria-hidden="true"><i style={{ width: `${k.skor}%` }} /></span>
              <b className="num">{k.skor}</b>
            </li>
          ))}
        </ul>
        <p className="sj-predikat"><b>{ev.band.label}</b> <span className="num">· {ev.total} dari 100</span>{ev.total !== ev.skorKriteria && <span className="num"> · rata-rata berbobot {ev.skorKriteria}</span>}</p>
        {ev.batasTotal && <p className="banner banner--warn"><Ikon nama="alert" /><span>Batas skor akhir: {ev.batasTotal}.</span></p>}
        <p className="small muted">{ev.statistik.kata} kata · {ev.statistik.paragraf} paragraf · {ev.statistik.kalimat} kalimat dinilai. 90 ke atas sangat kuat, 80 kuat, 70 menjanjikan, 60 lemah, di bawah 60 belum siap.</p>
        <details className="sj-rubrik">
          <summary>Rubrik evaluasi karya (simulasi berbasis aturan)</summary>
          <ul>{RUBRIK_KARYA.map((x) => <li key={x}>{x}</li>)}</ul>
        </details>
      </div>

      <h2>Bukti dan kelemahan per kriteria</h2>
      {ev.kriteria.map((k, i) => (
        <details className="card sj-why sj-kriteria" key={k.nama} open={i === 0}>
          <summary>
            <span className="sj-why__name"><strong className="wrap-any">{k.nama}</strong><span className="small muted">Bobot {k.bobot}% · skor {k.skor} dari 100</span></span>
            <Ikon nama="right" className="sj-why__chev" />
          </summary>
          {k.batas && <p className="sj-desak"><Ikon nama="alert" />Batas: {k.batas}</p>}
          <h3 className="eyebrow">Bukti dari karyamu</h3>
          {k.bukti.length ? (
            <ul className="sj-bukti">
              {k.bukti.map((b) => (
                <li key={b.lokasi}><blockquote className="wrap-any">&ldquo;{b.teks}&rdquo;</blockquote><span className="small muted">{b.lokasi}</span></li>
              ))}
            </ul>
          ) : <p className="small muted">Tidak ada kalimat di karyamu yang bisa dikutip untuk kriteria ini.</p>}
          <h3 className="eyebrow">Kelemahan</h3>
          {k.kelemahan.length ? <DaftarKelemahan list={k.kelemahan} /> : <p className="small muted">Tidak ada kelemahan yang terdeteksi rubrik untuk kriteria ini.</p>}
        </details>
      ))}

      <div className="card sj-next">
        <div className="sj-next__head">
          {/* eslint-disable-next-line @next/next/no-img-element -- prototype markup, static SVG */}
          <img src="/prototype/assets/melambai.svg" alt="" />
          <h2>Rekomendasi perbaikan</h2>
        </div>
        {ev.rekomendasi.length ? <ol className="sj-rekomendasi">{ev.rekomendasi.map((x) => <li key={x}>{x}</li>)}</ol> : <p>Rubrik tidak menemukan kelemahan. Uji lagi dengan juknis lain atau minta guru membaca drafmu.</p>}
      </div>

      {r ? (
        <>
          <div className="card">
            <h2>Tanya-jawab dengan juri fiktif</h2>
            <p className="sj-predikat"><b>{r.predikat}</b> <span className="num">· {r.rata.toFixed(1)} dari 5</span>{r.didesak ? ` · juri mendesak ${r.didesak} kali` : ""}</p>
            <p>{r.catatan}</p>
            {r.rataDetik != null && (
              <p className="sj-time-sum"><Ikon nama="clock" /><span>Rata-rata <b className="num">{statusWaktu(0, r.rataDetik).label}</b> per jawaban{r.lewatWaktu ? <> · <b>{r.lewatWaktu}</b> jawaban lewat waktu</> : " · semua dalam waktu"}</span></p>
            )}
            <details className="sj-rubrik"><summary>Cara jawaban dinilai (skala 1 sampai 5)</summary><ul>{RUBRIK.map((x: string) => <li key={x}>{x}</li>)}</ul></details>
          </div>
          {sesi.panel.juri.map((j: Juri, i: number) => {
            const pj = r.perJuri.find((p: { id: string }) => p.id === j.id);
            const qs = sesi.tanyaJawab.filter((t) => t.juriId === j.id);
            const nilaiJuri = Object.values(pj?.skor ?? {}) as number[];
            const m = nilaiJuri.reduce((a, x) => a + x, 0) / Math.max(1, nilaiJuri.length);
            return (
              <details className="card sj-why" key={j.id} open={i === 0}>
                <summary>
                  <Wajah juri={j} mood={m >= 4 ? "senang" : m <= 2 ? "serius" : "netral"} kelas="sj-face--sm" />
                  <span className="sj-why__name"><strong className="wrap-any">{j.nama}</strong><span className="small muted">{j.peran} · fiktif</span></span>
                  <Ikon nama="right" className="sj-why__chev" />
                </summary>
                {qs.map((t, n) => (
                  <div className="sj-qa" key={n}>
                    <p className="sj-qa__q">{t.tanya}</p>
                    {t.detik != null && <span className={`pill num sj-qa__time${t.detik > BATAS_DETIK ? " is-over" : ""}`}>{statusWaktu(0, t.detik).label}{t.detik > BATAS_DETIK ? " · lewat waktu" : ""}</span>}
                    <p className="sj-qa__a wrap-any"><span className="eyebrow">Jawabanmu</span>{t.jawab}</p>
                    <p className="sj-qa__why"><Ikon nama="sparkle" /><span><b>Alasan {panggilan(j)}:</b> {t.alasan}</span></p>
                  </div>
                ))}
                <div className="sj-scores">
                  {Object.entries(pj?.skor ?? {}).map(([n, v]) => <span className="pill" key={n}>{n} <b className="num">{String(v)}/5</b></span>)}
                </div>
              </details>
            );
          })}
        </>
      ) : (
        <p className="small muted">Tanya-jawab dilewati. Evaluasi di atas hanya dari teks karyamu. Predikat jawaban baru muncul setelah kamu menjawab juri; mis. {predikat(3)} untuk rata-rata 3 dari 5.</p>
      )}

      <div className="btn-row">
        <button type="button" className="btn" onClick={ulang}><Ikon nama="shuffle" />Ulangi dengan panel lain</button>
        <button type="button" className="btn" onClick={ubahKarya}><Ikon nama="pen" />Ubah karya</button>
        <button type="button" className="btn btn--primary" onClick={() => ke("riwayat")}><Ikon nama="history" />Lihat riwayat</button>
      </div>
    </section>
  );
}

function DaftarKelemahan({ list }: { list: Kelemahan[] }) {
  return (
    <ul className="sj-lemah">
      {list.map((w, i) => (
        <li key={i} className="sj-lemah__butir">
          <div className="sj-lemah__head">
            <span className={`status ${TINGKAT[w.tingkat].kelas}`}><Ikon nama="alert" />{TINGKAT[w.tingkat].label}</span>
            <span className="small muted">{w.lokasi}</span>
          </div>
          <p><b>{w.masalah}</b></p>
          {w.bukti && <blockquote className="wrap-any">&ldquo;{w.bukti}&rdquo;</blockquote>}
          <dl className="sj-lemah__rinci">
            <dt>Dampak</dt><dd>{w.dampak}</dd>
            <dt>Perbaikan</dt><dd>{w.perbaikan}</dd>
            <dt>Standar minimum</dt><dd>{w.standarMinimum}</dd>
          </dl>
        </li>
      ))}
    </ul>
  );
}

function Riwayat({ list, ke, reset, buka }: { list: Sesi[] | null; ke: (l: Langkah) => void; reset: () => void; buka: (s: Sesi) => void }) {
  return (
    <section className="view">
      <button type="button" className="back" onClick={() => ke("mulai")}><Ikon nama="left" />Sidang Juri</button>
      <header><p className="eyebrow">Sidang Juri</p><h1 tabIndex={-1}>Riwayat sidang</h1></header>
      {list === null ? (
        <div className="loading"><div className="skeleton skeleton--card" /></div>
      ) : !list.length ? (
        <div className="empty">
          {/* eslint-disable-next-line @next/next/no-img-element -- prototype markup, static SVG */}
          <img src="/prototype/assets/tidur.svg" alt="Ata tidur" />
          <h2>Belum ada sidang</h2>
          <p>Latihan pertamamu akan muncul di sini, lengkap dengan evaluasi karyanya.</p>
          <button type="button" className="btn btn--primary" onClick={() => ke("siapkan")}><Ikon nama="gavel" />Mulai sidang</button>
        </div>
      ) : (
        <div className="sj-history">
          {list.map((s) => {
            const selesai = s.status === "selesai";
            const skor = selesai ? evaluasiKarya({ teks: s.karya ?? "", kriteria: s.juknis.kriteria, juknis: s.juknisTeks ?? "" }).total : null;
            return (
              <article className="card sj-hist" key={s.id}>
                <div className="sj-hist__head">
                  <strong className="wrap-any">{s.lomba || "Lomba tanpa nama"}</strong>
                  {selesai ? <span className="status status--ok"><Ikon nama="check" />Selesai</span> : <span className="status status--warn"><Ikon nama="clock" />Belum selesai</span>}
                  {s.contohId && contohDari(s.contohId, s.karya ?? "") && <span className="label-demo">DATA DEMO</span>}
                </div>
                <p className="small muted">
                  {tanggal(s.mulai)} · {s.panel.juri.length} juri · {s.dilewati ? "tanya-jawab dilewati" : `${s.tanyaJawab.filter((t) => t.jawab).length} dari ${s.tanyaJawab.length} pertanyaan dijawab`}
                  {skor != null && ` · skor karya ${skor}`}
                </p>
                <button type="button" className="btn" onClick={() => buka(s)}>{selesai ? <><Ikon nama="sparkle" />Lihat hasil</> : <><Ikon nama="play" />Lanjutkan</>}</button>
              </article>
            );
          })}
          <button type="button" className="btn" onClick={reset}><Ikon nama="replay" />Hapus data Sidang Juri</button>
        </div>
      )}
    </section>
  );
}
