# Cara Menjalankan Bisnis Projek

Panduan untuk pemilik: jenis bisnisnya apa, apa yang harus diurus sebelum buka, siapa mengerjakan apa,
dan pekerjaan harian/mingguan/bulanan memakai menu yang sudah ada di aplikasi.

> Catatan hukum di dokumen ini adalah ringkasan untuk perencanaan, bukan nasihat hukum. Aturan transportasi
> online, pembayaran, dan pajak sering berubah. Cek ulang ke OSS, Kemenhub/Dishub, Komdigi, Bank Indonesia,
> dan konsultan pajak/hukum sebelum memutuskan.

---

## 1. Jenis bisnis

**Projek adalah platform aplikasi (marketplace dua sisi) yang mempertemukan penumpang/pembeli dengan driver mitra.**
Perusahaan **tidak** memiliki kendaraan dan **tidak** mempekerjakan driver sebagai karyawan. Driver adalah
**mitra** dengan perjanjian kemitraan; perusahaan mendapat bagian dari setiap transaksi.

| Hal | Pilihan untuk Projek |
|---|---|
| Model | Platform/aggregator berbasis kemitraan (seperti Gojek/Grab), skala lokal |
| Fokus awal | **Antar-jemput rutin** (anak sekolah, karyawan) + ojek harian di satu kota tier 2/3 |
| Pelanggan | Perorangan (B2C) dan instansi: sekolah, kantor, pabrik (B2B) |
| Sisi pasokan | Driver motor mitra; mitra pangkalan ojek & koperasi driver sebagai titik kumpul |
| Keunggulan | Driver tetap untuk antar-jemput, prabayar mingguan, keamanan (PIN, SOS, berbagi perjalanan), driver bisa pilih komisi 0% dengan iuran |

### Sumber pendapatan (semua sudah ada di aplikasi)

| Sumber | Cara kerja | Diatur di |
|---|---|---|
| Komisi ongkos | Default 20% dari ongkos, dipotong dari bagian driver | Root → Pengaturan |
| Biaya aplikasi | Default Rp2.000 per order, dibayar pelanggan | Root → Pengaturan |
| Iuran langganan driver | Driver bayar harian/mingguan, komisinya jadi 0% | Langganan → Langganan driver |
| Paket hemat pelanggan | Pelanggan bayar di muka untuk diskon perjalanan | Langganan → Paket hemat |
| Antar-jemput rutin | Prabayar mingguan; diskon default 15% ditanggung platform, ditukar kepastian order | Root → Pengaturan |
| Komisi merchant (makanan/belanja) | Disepakati per merchant (perlu dicatat manual, belum otomatis) | — |
| Produk digital (pulsa, tagihan) | Selisih harga dari mitra PPOB | — |
| Biaya tarik saldo | Opsional, default gratis | Root → Pengaturan |

### Contoh hitungan satu perjalanan ojek 5 km (tarif bawaan)

Ongkos = Rp5.000 + 5 × Rp2.500 = **Rp17.500**. Pelanggan bayar Rp17.500 + Rp2.000 biaya aplikasi = **Rp19.500**.

| | Komisi normal 20% | Driver berlangganan (0%) |
|---|---|---|
| Diterima driver | Rp14.000 | Rp17.500 |
| Diterima platform | Rp3.500 + Rp2.000 = **Rp5.500** | **Rp2.000** + iuran harian |

Dari pendapatan platform masih dikurangi biaya payment gateway, promo, subsidi antar-jemput, dan biaya CS.
Untuk perencanaan, hitung **laba bersih sekitar Rp2.000 per order**. Dengan biaya tetap Rp30 juta/bulan,
titik impas sekitar **15.000 order/bulan (± 500 order/hari)**.

---

## 2. Bentuk usaha & legalitas

Urutan yang disarankan (kerjakan paralel bila bisa):

1. **Badan usaha: PT** (bukan CV atau perorangan). Diperlukan untuk kontrak dengan payment gateway, sekolah/kantor,
   pendaftaran PSE, dan bila nanti cari investor. PT Perorangan boleh untuk mulai kecil, tapi PT biasa lebih
   aman untuk jangka panjang.
2. **NIB lewat OSS** (oss.go.id) dengan KBLI yang sesuai. Kandidat yang biasa dipakai:
   - 63122 – Portal web dan/atau platform digital dengan tujuan komersial (inti bisnis)
   - 62019 – Aktivitas pemrograman komputer lainnya
   - KBLI untuk kurir/pengiriman barang (ProjekSend) dan pembayaran bila diperlukan
   Pastikan kode final saat mengisi OSS, karena risikonya dan perizinannya berbeda per kode.
3. **Pendaftaran PSE Lingkup Privat** di Komdigi (wajib untuk aplikasi yang melayani publik).
4. **Transportasi:**
   - Ojek online (motor) diatur Kemenhub (keselamatan, tarif batas atas/bawah per zona, dan batas komisi aplikasi).
     **Pastikan tarif di Root → Pengaturan tidak di bawah tarif batas bawah zona kotamu, dan komisi tidak melebihi batas.**
   - **ProjekCar/ProjekBox (mobil penumpang)** masuk rezim angkutan sewa khusus yang jauh lebih berat
     (kendaraan atas nama badan hukum/koperasi, uji KIR, izin daerah). **Saran: matikan ProjekCar dulu**
     (Root → Pengaturan → Layanan) sampai izinnya beres; jalan dengan motor dulu.
   - Lapor/kenalan ke Dishub kota sebelum operasi; untuk antar-jemput sekolah, minta surat kerja sama sekolah.
5. **Dompet ProjekPay & pembayaran:**
   - Saldo pelanggan adalah **uang pelanggan**, bukan pendapatan. Simpan di rekening terpisah (rekening penampung)
     dan jangan dipakai operasional.
   - Penyelenggaraan uang elektronik/dompet diatur Bank Indonesia. Untuk tahap awal: pakai payment gateway
     berizin (Midtrans) untuk top up, batasi saldo hanya untuk belanja di Projek, dan **pertimbangkan mematikan
     fitur transfer antar-pengguna** sampai ada kepastian izin atau bermitra dengan penerbit e-money berizin.
6. **Produk digital** (pulsa, tagihan, tiket): wajib lewat mitra PPOB/agregator resmi. Selama belum ada mitra,
   matikan layanan ini di Root → Pengaturan.
7. **Perlindungan data (UU PDP):** buat Kebijakan Privasi dan Syarat & Ketentuan (halaman di aplikasi belum ada),
   tunjuk penanggung jawab data, batasi akses admin (setiap aksi admin tercatat di Root → Log aktivitas).
8. **Perjanjian kemitraan driver:** status mitra, bagi hasil/komisi, iuran langganan, kewajiban keselamatan,
   sanksi, dan penyelesaian sengketa. Dorong driver ikut BPJS Ketenagakerjaan (bukan penerima upah).
9. **Asuransi perjalanan:** kerja sama dengan asuransi berizin OJK untuk perlindungan penumpang & driver
   (bisa dibebankan sebagian di biaya aplikasi).
10. **Pajak:** NPWP badan; selama omzet ≤ Rp4,8 miliar/tahun biasanya bisa memakai PPh final UMKM; di atas itu
    wajib PKP dan PPN atas komisi/biaya layanan. Konsultasikan dengan konsultan pajak sejak awal.

---

## 3. Tim awal & akses di aplikasi

| Peran | Jumlah awal | Tugas | Akses aplikasi |
|---|---|---|---|
| Pemilik | 1 | Keputusan harga, kemitraan, keuangan | **Root** (semua menu + Tema, Pengaturan, Admin, Log) |
| Admin operasional & CS | 1–2 (shift) | Verifikasi driver, pantau order & insiden, balas keluhan | **Admin** |
| Keuangan | 1 (bisa paruh waktu) | Transfer pencairan driver, rekonsiliasi Midtrans & rekening | **Admin** (menu Pencairan) |
| Koordinator lapangan | 1 | Rekrut & latih driver, jalin pangkalan, sekolah, merchant | — (lapangan) |
| Teknis | 1 (bisa freelance) | Server, backup, pembaruan aplikasi | Akses server |

Buat akun admin di **Root → Admin & Root**. Hanya pemilik yang memegang root; jangan berbagi akun.

---

## 4. Checklist sebelum buka

- [ ] PT, NIB, NPWP, rekening bank perusahaan + rekening penampung saldo pelanggan
- [ ] PSE Komdigi terdaftar; S&K dan Kebijakan Privasi siap
- [ ] Akun Midtrans produksi (top up ProjekPay) aktif
- [ ] Akun pengirim WhatsApp/SMS (Fonnte) untuk OTP & SMS darurat
- [ ] Server + domain + HTTPS; backup database harian (lihat bagian 9)
- [ ] **Root → Tema & Brand:** nama, logo, warna
- [ ] **Root → Pengaturan:** tarif per layanan sesuai zona, komisi, biaya aplikasi, minimal & biaya tarik saldo,
      matikan layanan yang belum siap (Car/Box/digital)
- [ ] **Langganan:** buat paket driver (mis. Harian Motor Rp10.000/hari komisi 0%, Mingguan Rp60.000/7 hari),
      paket hemat pelanggan, atur diskon antar-jemput
- [ ] **Promo:** kode promo peluncuran dengan kuota & batas per pengguna
- [ ] **Merchant:** daftarkan 10–20 warung/resto populer beserta menu
- [ ] Minimal **30–50 driver aktif** sudah lolos verifikasi sebelum promosi ke pelanggan
- [ ] Uji coba tertutup 2 minggu dengan keluarga/teman/1 sekolah

---

## 5. Merekrut & mengelola driver

**Rekrut:** datangi pangkalan ojek, ajak ketua pangkalan jadi koordinator (beri bonus per driver aktif).
Tawarkan dua pilihan penghasilan yang mudah dipahami:
- **Komisi:** bayar 20% per order, tanpa iuran.
- **Langganan:** bayar iuran harian/mingguan, **komisi 0%** — menguntungkan untuk driver yang rajin.
  Di aplikasi driver ada kartu yang menunjukkan kapan iuran sudah "balik modal".

**Verifikasi (menu Driver):** driver mendaftar sendiri di `/driver`, mengunggah KTP, SIM, STNK, dan foto diri.
Admin mengecek dokumen, lalu menyetujui. Lakukan wawancara singkat & cek kendaraan (helm penumpang, jas hujan).

**Pelatihan 1 jam:** cara terima order, PIN penumpang, tombol SOS, aturan tunai vs ProjekPay
(antar-jemput sudah dibayar — jangan tagih tunai), cara tarik saldo, etika.

**Saldo & tunai:** pada order tunai, driver memegang uang; komisi & biaya aplikasi dipotong dari dompet driver.
Driver yang saldonya minus melewati batas (default −Rp50.000) tidak bisa online sampai top up.

**Pencairan:** driver mengajukan di menu Tarik; keuangan mentransfer manual lalu menandai **Sudah transfer**
di menu **Pencairan**. Tetapkan jadwal tetap (mis. setiap hari kerja pukul 10.00 dan 15.00) dan umumkan ke driver.
Tolak bila nama rekening tidak sesuai nama driver.

**Kualitas:** pantau rating; driver yang dilaporkan bisa dinonaktifkan dari menu Driver. Penumpang juga dinilai
driver, dan driver bisa memblokir penumpang bermasalah.

---

## 6. Mendapat pelanggan

1. **Sekolah & kantor (B2B, prioritas):** tawarkan antar-jemput rutin dengan driver tetap. Orang tua membuat
   jadwal di menu Langganan → Antar-jemput, bayar per minggu, dapat diskon, bisa melacak perjalanan anak
   (fitur berbagi perjalanan). Untuk kantor/pabrik, tawarkan tagihan bulanan lewat kerja sama.
2. **Paket hemat:** untuk pengguna harian (mis. 20 perjalanan ojek dengan diskon).
3. **Promo peluncuran** terbatas (kuota per pengguna), bukan bakar uang tanpa batas.
4. **Merchant lokal** sebagai saluran promosi: stiker/QR di warung, diskon ongkir untuk merchant baru.
5. **Komunitas:** grup WhatsApp RT/RW, sekolah, kampus; testimoni orang tua soal keamanan.

---

## 7. Operasional rutin (SOP)

**Setiap hari**
| Waktu | Kegiatan | Menu |
|---|---|---|
| Pagi | Cek order hari ini, driver online, keluhan semalam | Dashboard, Pesanan |
| Pagi | Cek jadwal antar-jemput hari ini & perjalanan gagal | Langganan → Antar-jemput rutin |
| Sepanjang hari | Tangani insiden/SOS segera (target respons < 5 menit) | Insiden |
| 10.00 & 15.00 | Proses pencairan driver | Pencairan |
| Sore | Verifikasi pendaftar driver baru | Driver |
| Malam | Catat keluhan & kompensasi yang diberikan | Insiden, Pesanan |

**Setiap minggu**
- Rekonsiliasi: total top up Midtrans vs saldo masuk; total pencairan vs mutasi rekening.
- Tinjau driver rating rendah dan pelanggan yang sering membatalkan.
- Evaluasi promo & paket: mana yang laku, mana yang rugi.
- Rapat singkat dengan koordinator pangkalan.

**Setiap bulan**
- Laporan laba rugi: pendapatan (komisi, biaya aplikasi, iuran, paket) − biaya (server, SMS, gateway, promo,
  subsidi antar-jemput, gaji). *Rekap otomatis belum ada di aplikasi; sementara ambil dari Dashboard & ekspor database.*
- Bayar pajak.
- Tinjau tarif & komisi terhadap aturan terbaru.
- Cek Root → Log aktivitas untuk perubahan yang tidak wajar.

---

## 8. Penanganan insiden & keluhan

1. **SOS / dugaan kecelakaan:** muncul di menu Insiden dengan suara/notifikasi. Hubungi penumpang & driver,
   lalu kontak darurat (SMS otomatis sudah terkirim). Bila perlu arahkan ke 112. Perjalanan bisa dibekukan.
2. **Barang tertinggal / keluhan sikap:** catat di insiden, hubungi kedua pihak, putuskan dalam 1×24 jam.
3. **Kompensasi:** beri saldo ProjekPay dari menu insiden (tercatat di log). Tetapkan batas kompensasi CS
   (mis. maksimal Rp50.000 tanpa persetujuan pemilik).
4. **Pelanggaran berat driver:** nonaktifkan akun, simpan bukti, laporkan ke pihak berwajib bila pidana.

---

## 9. Teknis yang harus dijaga pemilik

- **Backup database harian** ke lokasi lain (belum otomatis di aplikasi — wajib diatur di server).
- **Jangan menyalin isi `.env`** ke dokumen atau chat; simpan di pengelola sandi. Daftar variabel ada di `server/.env.example`.
- Akun demo (sandi diketahui umum) hanya untuk development; di produksi `SEED` harus mati (default sudah mati).
- Notifikasi push hanya jalan di HTTPS; di iPhone pengguna perlu "Tambah ke Layar Utama".
- Perbarui aplikasi lewat commit yang sudah dites; jangan ubah langsung di server.

---

## 10. Tahapan pertumbuhan

| Fase | Waktu | Target | Fokus |
|---|---|---|---|
| Uji coba | Bulan 0–1 | 30–50 driver, 1–2 sekolah | Perbaiki SOP, pastikan uang & pencairan benar |
| Peluncuran kota | Bulan 2–6 | 150–300 driver, 100–500 order/hari | Antar-jemput sekolah/kantor, merchant lokal, promo terukur |
| Impas | Bulan 6–12 | ± 500 order/hari | Kurangi subsidi, perbanyak langganan driver & paket |
| Ekspansi | Tahun 2 | Kota tetangga | Model kemitraan pangkalan/koperasi di kota baru, izin mobil bila siap |

---

## 11. Risiko utama & cara menekan

| Risiko | Cara menekan |
|---|---|
| Aturan tarif/komisi berubah | Tarif & komisi bisa diubah kapan saja di Root → Pengaturan tanpa ubah aplikasi |
| Masalah izin dompet/pembayaran | Top up lewat gateway berizin, saldo di rekening penampung, matikan transfer antar-pengguna |
| Driver kabur membawa tunai / saldo minus | Batas saldo minus, dorong pembayaran ProjekPay, verifikasi identitas |
| Pemain besar masuk kota | Bersaing di antar-jemput rutin & kedekatan lokal (driver tetap, pangkalan, sekolah) |
| Kecelakaan | Asuransi, pelatihan keselamatan, SOS, SOP insiden |
| Kebocoran data | Akses admin minimal, log aktivitas, HTTPS, backup terenkripsi |
| Bakar uang promo | Promo berkuota, evaluasi mingguan, utamakan paket prabayar |

---

## 12. Yang belum ada di aplikasi (perlu sebelum skala besar)

- Server/domain produksi dan backup otomatis
- Pengiriman OTP sungguhan (akun Fonnte) — sekarang hanya dicetak ke log
- Halaman Syarat & Ketentuan dan Kebijakan Privasi
- Laporan keuangan bulanan yang bisa diekspor
- Aplikasi merchant (merchant kelola menu & pesanan sendiri)
- Pencairan otomatis lewat API (Midtrans Iris/Xendit/Flip) — sekarang transfer manual
- Program referral
