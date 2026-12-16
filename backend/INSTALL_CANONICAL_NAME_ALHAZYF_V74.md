# Migrasi Nama Baku — Alhazyf Yusuf Firdaus (V74)

Nama yang disetujui:
- Nama lama/alias: **Al-Hazyf Yusuf Firdaus**
- Nama baku: **Alhazyf Yusuf Firdaus**
- Konteks yang telah dikonfirmasi: **TPQ B**

## Penerapan aman

1. Salin perubahan pada `backend/Code.gs` dan tambahkan isi `backend/CanonicalizeAlhazyfNameV74.gs` sebagai file script baru di project Apps Script yang sama.
2. Pastikan project menggunakan Script Property `SHEET_URL` yang sama dengan aplikasi.
3. Jalankan `previewCanonicalizeAlhazyfYusufFirdausV74`. Fungsi ini hanya membaca data. Periksa nilai `studentId`, `blockers`, `changes`, dan `skipped`.
4. Buat salinan cadangan spreadsheet produksi sebelum apply.
5. Jika `ok: true` dan daftar perubahan sesuai, jalankan:
   `applyCanonicalizeAlhazyfYusufFirdausV74('APPLY_CANONICAL_NAME_ALHAZYF_V74')`.

## Batas perubahan

- Kolom nama yang relevan saja: `Data.child_name`, `KeuanganSantri.child_name`, `MasterSantri.nama`, `FotoSantri.child_name`, `Pencapaian.child_name`, dan nama anak pada `Akun.Nama_Terkait` untuk akun Wali yang memiliki `student_id` terkait.
- Riwayat tanpa `student_id` hanya dinormalisasi jika konteksnya jelas `TPQ | B`. Media lama tanpa `student_id` dilaporkan sebagai `skipped`, tidak ditebak.
- Jika ditemukan lebih dari satu `student_id`, konteks selain TPQ B, atau ID yang juga dipakai nama lain, penerapan diblokir tanpa menulis apa pun.
- Tidak menggabungkan atau menghapus baris, tidak membuat ID baru, dan tidak mengubah `record_id`, tanggal, materi, nilai, poin, pembayaran, atau status.
- Migrasi ini bukan pengganti deployment backend. Setelah kode backend diperbarui, lakukan deployment versi baru sesuai prosedur aplikasi agar alias ejaan lama dan baru tetap menuju identitas yang sama.
