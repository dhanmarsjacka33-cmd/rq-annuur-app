# Pemasangan Code.gs terintegrasi v5.5 — RQ An-Nuur

File `backend/Code.gs` adalah **satu file lengkap**: backend v5.4 yang Anda berikan, perbaikan pencocokan nama santri, dan Security Layer v5.5 sudah digabung.

## Cara memasang
1. Buka project Google Apps Script produksi RQ An-Nuur.
2. Buka file `Code.gs` yang lama.
3. Salin seluruh isi file `backend/Code.gs` dari repository ini, lalu ganti seluruh isi file Code.gs lama dengan isi file baru tersebut.
4. **Jangan** menambahkan `SecurityLayerV55.gs` secara terpisah. Modul itu sudah ada di dalam Code.gs terintegrasi ini.
5. Pastikan Script Properties `SHEET_URL` tetap berisi URL spreadsheet produksi yang benar.
6. Pastikan sheet `Akun` berisi akun pengguna sebenarnya, dengan header `Username`, `Password`, `Role`, `Nama_Terkait`, dan `Nomor_WA`.
7. Simpan. Setelah pemeriksaan Anda, buka **Deploy → Manage deployments → Edit → New version → Deploy**.

## Perubahan yang perlu diketahui
- Semua fungsi layanan backend lama tetap disertakan; pintu masuk web `doGet` dan `doPost` diarahkan ke dispatcher keamanan v5.5.
- Akun contoh bawaan (guru/wali/bendahara dengan password contoh) tidak lagi dibuat otomatis. Jika sheet Akun belum ada, backend hanya membuat header kosong.
- Saat login pertama berhasil, password teks lama akan diubah menjadi hash PBKDF2-HMAC-SHA256 dengan salt unik; pepper disimpan di Script Properties. Ini adalah perubahan yang memang diharapkan.
- Sesi maksimum satu jam; role dan nama terkait dibaca ulang dari sheet Akun pada setiap permintaan.
- Role yang diterima hanya `Wali`, `Guru`, dan `Bendahara`. Hak Admin melekat pada akun `Bendahara`; nilai role `admin` terpisah tidak diterima.
- Endpoint `ping` mengembalikan `backendVersion: 5.5-secure`.

**Penting:** file ini baru disediakan di GitHub. Saya tidak melakukan deploy ke Apps Script atau mengubah data spreadsheet produksi. Jangan hapus file Code.gs lama dari proyek sampai file baru ini ditempel, disimpan, dan dipastikan tersimpan dengan benar.
