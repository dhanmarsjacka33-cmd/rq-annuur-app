# 📖 Mutaba'ah RQ An-Nuur

Aplikasi web untuk pencatatan mutaba'ah santri, absensi guru, keuangan, dan penggajian RQ An-Nuur.

## Arsitektur

- **Frontend**: GitHub Pages (folder `docs/`)
- **Backend**: Google Apps Script (Web App JSON API)
- **Database**: Google Sheets

## Struktur file

| File | Fungsi |
|---|---|
| `docs/index.html` | Struktur halaman dan tampilan |
| `docs/app.js` | Logika aplikasi |
| `docs/api.js` | Komunikasi frontend dengan Apps Script |
| Google Apps Script | Backend dan validasi akses/data (dikelola di Apps Script) |

> Kode backend Apps Script tidak tersedia di repositori ini. Jangan menganggap perubahan frontend saja sudah mengamankan API.

## Deploy

### Backend Google Apps Script

1. Buka project Apps Script yang digunakan aplikasi.
2. Periksa perubahan pada `Code.gs`.
3. Jika perubahan backend sudah diuji dan disetujui, buat deployment versi baru melalui **Deploy → Manage deployments → Edit → New version → Deploy**.
4. Pastikan URL Web App yang aktif sesuai dengan nilai `GAS_URL` pada `docs/api.js`.

### Frontend GitHub Pages

1. Periksa perubahan pada folder `docs/`.
2. Gabungkan perubahan ke branch produksi hanya setelah pemeriksaan dan persetujuan.
3. Pastikan GitHub Pages menggunakan folder `docs/` dari branch yang benar.

## Akun dan keamanan

- Jangan menyimpan atau menerbitkan username/password bawaan, token, URL rahasia, atau kredensial di repositori publik.
- Ganti kredensial awal yang pernah digunakan dan pastikan setiap pengguna memiliki akun sendiri.
- Password harus diverifikasi di backend menggunakan hash yang kuat dengan salt; jangan menyimpan password dalam teks biasa.
- Hak akses harus diperiksa di setiap endpoint backend. Menyembunyikan menu di frontend bukan pengamanan.
- Jangan mengirim token atau data pribadi ke log publik.

## Catatan data

- Semua waktu aplikasi menggunakan WIB (UTC+7), kecuali bagian yang secara eksplisit menggunakan zona waktu lain.
- Data yang dimuat dapat dibatasi berdasarkan peran dan rentang waktu. Perubahan batas pemuatan harus mempertimbangkan kebutuhan laporan dan performa.
- Lakukan backup sebelum migrasi skema atau perubahan data massal.
- Uji perubahan pada salinan data sebelum diterapkan ke spreadsheet aktif.

## Alur kontribusi yang aman

1. Buat branch pengembangan dari `main`.
2. Kerjakan satu kelompok perubahan yang terukur.
3. Jalankan pemeriksaan sintaks dan pengujian regresi.
4. Buka Pull Request dengan daftar file dan risiko perubahan.
5. Merge dan deploy hanya setelah mendapat persetujuan pemilik aplikasi.
