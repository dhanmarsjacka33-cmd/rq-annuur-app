# Student ID Migration v5.5 — Pratinjau dan Penerapan Terpisah

Tujuan tahap ini adalah menambahkan identitas santri permanen tanpa mengandalkan nama sebagai kunci utama untuk transaksi berikutnya.

## Skema saat ini
Master santri saat ini berada di sheet `Data` sebagai baris dengan kolom `type` kosong dan `child_name` terisi. Nama santri juga digunakan di `KeuanganSantri`, `FotoSantri`, dan `Pencapaian`.

## Langkah aman

1. Tambahkan file `StudentIdMigrationV55.gs` ke project Apps Script. File ini memakai `SHEET_URL` dari backend saat ini.
2. Jalankan fungsi `previewStudentIdMigrationV55` terlebih dahulu.
3. Baca hasil `safeStudents`, `needsManualReview`, dan `unmatched`. Fungsi preview hanya membaca sheet. Tidak membuat kolom, tidak mengubah data, dan tidak membuat ID.
4. Buat backup data sebelum migrasi sungguhan.
5. Hanya setelah daftar pratinjau disepakati, penerapan dapat dilakukan dengan menjalankan `applyStudentIdMigrationV55('APPLY-STUDENT-ID-MIGRATION-V55')`.
6. Fungsi penerapan menambahkan kolom `student_id` bila belum ada dan menulis ID hanya untuk nama yang memiliki tepat satu baris master serta tidak memiliki konflik ID.
7. Kelompok nama yang muncul lebih dari satu kali di master, memiliki ID berbeda, atau belum ada di master dilewati. Jangan gabungkan otomatis; tentukan dulu identitas yang benar.

## Batas penting

- Fungsi penerapan sengaja dipisah dari preview dan memerlukan frasa persetujuan khusus. Jangan menjalankannya sebelum backup dan pemeriksaan manual.
- Pemetaan awal masih menggunakan nama yang dinormalisasi sebagai cara menghubungkan catatan lama. Karena itu, nama ganda atau penulisan yang tidak konsisten dimasukkan ke daftar tinjauan.
- Tahap ini belum mengubah formulir frontend agar membaca/menulis `student_id`. Itu tahap lanjutan setelah data ID terverifikasi.
- Jangan deploy ke produksi hanya untuk menjalankan preview. Tambahkan file ke project testing terlebih dahulu atau gunakan salinan project.
