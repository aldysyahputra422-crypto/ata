// @vitest-environment node
// FR-PRG-01: the demo seed's example progress is relative to the day it is opened. The demo Slot is a real poster
// with a fixed deadline, so the seed is checked well before, just before, on and after that deadline.
import { test, vi } from 'vitest';
import assert from 'node:assert/strict';
import { awalBersama, lengkapiPeta, ringkasSlot, daftarTugas, centangTugas, SLOT_AWAL } from '@/lib/prototype/shared/logic/bersama.js';
import { LOMBA } from '@/lib/prototype/lomba/data/lomba.js';
import { usulkanLangkah, tambahHari } from '@/lib/prototype/lomba/logic/peta.js';
import { hariIniKini } from '@/lib/prototype/shared/hari.js';

const cari = (id) => LOMBA.find((l) => l.id === id) || null;
const TENGGAT = cari(SLOT_AWAL[0]).tenggatIso;
const HARI = ['2026-11-01', tambahHari(TENGGAT, -3), tambahHari(TENGGAT, -2), tambahHari(TENGGAT, -1), TENGGAT,
  tambahHari(TENGGAT, 1), tambahHari(TENGGAT, 30), '2027-01-01', '2027-06-15', '2028-02-29'];

for (const hari of HARI) {
  test(`demo seed opened on ${hari}: approved, some steps done, exactly one late and open, tickable`, () => {
    const [y, m, d] = hari.split('-').map(Number);
    vi.setSystemTime(new Date(y, m - 1, d, 10));
    const hariIni = hariIniKini();
    assert.equal(hariIni, hari);
    const waktu = { hariIni, tambahHari };
    const b = lengkapiPeta(awalBersama(), cari, usulkanLangkah, waktu);
    const p = b.peta[SLOT_AWAL[0]];
    assert.equal(p.disetujui, true);
    const selesai = p.langkah.filter((s) => s.selesai);
    assert.ok(selesai.length >= 2 && selesai.length <= 3, 'two or three steps are done');
    assert.ok(selesai.every((s) => s.tanggal < hariIni), 'done steps are in the past');
    const telat = p.langkah.filter((s) => !s.selesai && s.tanggal < hariIni);
    assert.equal(telat.length, 1, 'one open step is late');
    assert.equal(telat[0].tanggal, tambahHari(hariIni, -1), 'late by one day');
    assert.ok(p.langkah.every((s, i, a) => i === 0 || s.tanggal >= a[i - 1].tanggal), 'dates stay in order');
    const tugas = daftarTugas(b, cari);
    assert.equal(tugas[0].selesai, false, 'an open task leads');
    const ring = ringkasSlot(b, cari, waktu)[0];
    assert.equal(ring.selesai, selesai.length);
    assert.equal(ring.tenggat, TENGGAT, 'the poster deadline is not moved');
    assert.equal(ring.hariLagi, Math.round((Date.parse(TENGGAT) - Date.parse(hari)) / 864e5));
    const r = centangTugas(b, tugas[0].id);
    assert.equal(r.selesai, true);
    assert.equal(ringkasSlot(r.b, cari, waktu)[0].selesai, selesai.length + 1);
  });
}
