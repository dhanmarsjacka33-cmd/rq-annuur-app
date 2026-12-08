# Pemasangan Security Layer v5.5 (Google Apps Script)

File `SecurityLayerV55.gs` adalah lapisan tambahan untuk backend RQ An-Nuur v5.4 yang sebelumnya disimpan di project Apps Script.

## Langkah pemasangan

1. Buka project Apps Script RQ An-Nuur.
2. Tambahkan file script baru bernama `SecurityLayerV55.gs`.
3. Salin seluruh isi file `SecurityLayerV55.gs` dari folder `backend/` di repository.
4. Di file `Code.gs`, ganti hanya wrapper `doGet` dan `doPost` menjadi:

```javascript
function doGet(e) {
  return secureHandleRequestV55(e, 'GET');
}

function doPost(e) {
  return secureHandleRequestV55(e, 'POST');
}
```

5. Simpan project. Jangan hapus fungsi layanan lama seperti `getAllAppState`, `saveSheetData`, `saveBatchData`, `updateSheetData`, `deleteSheetData`, `uploadFoto`, `logAktivitas`, `simpanAbsenGuru`, `updateAbsenGuru`, `getKalenderGuru`, `getRekapGaji`, dan `getAuditKeuangan`.
6. Sebelum deploy, pastikan akun pada sheet `Akun` memiliki kolom `Username`, `Password`, `Role`, `Nama_Terkait`, dan `Nomor_WA`. Role yang didukung: `admin`, `bendahara`, `guru`, `wali`.

## Perubahan perilaku penting

- Password lama dalam bentuk teks biasa akan diubah menjadi PBKDF2-HMAC-SHA256 dengan 10.000 iterasi, salt unik, dan pepper di Script Properties pada login berhasil pertama kali. Format HMAC sementara `V55$...` juga dapat diverifikasi lalu dinaikkan ke PBKDF2.
- Token sesi lama tetap dapat dipakai sampai kedaluwarsa selama user masih ada di sheet `Akun`; sesi maksimum satu jam dihitung dari waktu dibuat.
- Peran dan nama terkait dibaca ulang dari sheet `Akun` pada setiap permintaan. Nilai `role`, `names`, dan `guru` dari browser tidak lagi dijadikan sumber kewenangan.
- Wali hanya menerima data santri yang namanya tercantum pada kolom `Nama_Terkait`, termasuk data keuangan, foto, dan pencapaian milik anak yang terhubung.
- Guru tidak dapat mengakses endpoint keuangan; daftar riwayat, foto, dan pencapaian juga dibatasi ke kelas yang ditugaskan. Penulisan setoran/poin/absensi murid diperiksa terhadap master santri dan kelas Guru di sheet `Data`.
- Guru tidak dapat memaksa melewati validasi duplikat absen dengan mengirim `force_override`; override hanya tersedia bagi peran admin/bendahara.
- Tarif absensi Guru dihitung ulang di backend: Wali PAUDQU Rp30.000; Pendamping PAUDQU, TKQ, TPQ, RTQ Rp20.000; Bimbel Rp10.000 per murid (maksimal 50 murid per posisi). Maksimal dua posisi utama per sesi.
- Posisi utama harus cocok dengan unit/kelas yang ditugaskan di master Data. Catatan pengganti wajib menunjuk akun Guru lain yang benar-benar ada di sheet `Akun`; Guru tidak dapat mencatat dirinya sendiri sebagai orang yang digantikan. Perbarui aturan backend dan frontend bersama-sama apabila tarif atau penugasan berubah.
- Hanya admin/bendahara yang dapat mengakses data keuangan, audit keuangan, upload foto, dan rekap gaji.
- Jika sheet `Akun` belum ada, file ini hanya membuat header kosong. Tidak ada username/password bawaan yang dibuat otomatis. Admin harus mengisi akun secara manual.

## Batasan dan kehati-hatian

- PR ini belum mengubah deployment Google Apps Script atau Google Sheets.
- Uji otomatis tidak dapat menggantikan pengujian login setiap role pada salinan/testing spreadsheet.
- Karena endpoint saat ini memakai `Nama_Terkait` dan master kelas pada sheet `Data`, pastikan nama Wali/Guru pada kolom tersebut konsisten dengan data master.
- Setelah dipasang di Apps Script, deploy sebagai versi baru hanya setelah pemilik aplikasi menyetujui jadwalnya.
