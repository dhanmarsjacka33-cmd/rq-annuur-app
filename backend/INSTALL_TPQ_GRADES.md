# Instalasi Modul Nilai Akademik TPQ

Modul Nilai Akademik hanya berlaku untuk lembaga TPQ. PAUDQU, TKQ, RTQ, Bimbel, dan lembaga lain tidak memakai konversi ini.

## File backend

Tambahkan file baru backend/TPQGrades.gs ke project Google Apps Script yang digunakan aplikasi. Salin seluruh isi file tersebut. Fungsi ini membuat sheet Nilai_TPQ otomatis saat nilai pertama kali disimpan.

## Tambahkan route pada Code.gs

Di fungsi secureHandleRequestV55(e, method), tambahkan dua case berikut di dalam switch(action), tepat sebelum default:

    case 'getTpqGrades':
      result = getTpqGradesV1(payload, session);
      break;

    case 'saveTpqGrades':
      result = saveTpqGradesV1(payload, session);
      break;

Jangan mengganti router lama. Tambahkan dua case tersebut saja.

## Frontend

Folder docs/ berisi perubahan GitHub Pages. File baru docs/tpq-grades.js dimuat setelah app.js; API helper, menu, tampilan input, dan tampilan rapor TPQ sudah dihubungkan. Service worker juga memasukkan docs/tpq-grades.js ke daftar aset cache; mekanisme network-first tetap dipertahankan.

## Deploy GAS

Setelah file backend dan dua route dipasang:
1. Simpan project Apps Script.
2. Pilih Deploy → Manage deployments → Edit.
3. Pilih New version, lalu Deploy.
4. Pastikan deployment memakai URL Web App yang sama dengan GAS_URL di docs/api.js.

## Aturan nilai dan perlindungan data

- A: 90 sampai 100.
- B: 70 sampai kurang dari 90.
- C: 50 sampai kurang dari 70.
- D: kurang dari 50.
- Input angka hanya menerima nilai 0–100. Nilai angka asli tetap disimpan; huruf dihitung otomatis oleh backend.
- Roster hanya memuat santri TPQ dengan student_id yang dapat diverifikasi di MasterSantri dan memiliki konteks TPQ/kelas yang sesuai.
- Nilai disimpan di sheet terpisah Nilai_TPQ dengan student_id, kelas, semester, dan tahun ajaran.
- Nilai kosong saat edit tidak menghapus atau mengubah nilai yang sudah tersimpan.
- Hak input dibatasi di backend untuk Guru dan Bendahara. Wali hanya dapat membaca nilai dengan student_id yang tertaut pada akunnya.
- Sheet Data, MasterSantri, KeuanganSantri, absensi, dan riwayat hafalan tidak ditulis atau dihapus oleh modul ini.
- Jika identitas santri tidak dapat diverifikasi, santri tidak ditampilkan di form; minta Bendahara memeriksa student_id terlebih dahulu.