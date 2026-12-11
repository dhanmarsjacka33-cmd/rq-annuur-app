const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const backend = fs.readFileSync(path.join(__dirname, '../backend/Code.gs'), 'utf8');

function section(source, start, end) {
  const i = source.indexOf(start);
  assert.notEqual(i, -1, 'Missing section: ' + start);
  const j = end ? source.indexOf(end, i + start.length) : source.length;
  assert.notEqual(j, -1, 'Missing end section: ' + end);
  return source.slice(i, j);
}

function normalizeName(value) {
  return String(value || '').normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}


test('alias santri yang dikonfirmasi digabungkan secara eksplisit tanpa fuzzy matching', () => {
  const code = section(backend, 'function identityNormalizeStudentKeyV56', 'function identityNormalizeTeacherKeyV56');
  const identity = new Function('securityNormalizeNameV55', code + '; return identityNormalizeStudentKeyV56;')(normalizeName);
  assert.equal(identity('AL-HAZYF YUSUF FIRDAUS'), identity('Alhazyf Yusuf Firdaus'));
  assert.equal(identity('MUHAMMAD ABIDZAR AL-GHIFARI'), identity('Muhammad Abidzar Alghifari'));
  assert.notEqual(identity('Adhinata Prasetya Azhari'), identity('Adhitama Prasetya Azhari'));
  assert.notEqual(identity('Muhammad Arkan Al-Buchory'), identity('Muhammad Arkan Albuchory'));
});

test('konfirmasi identitas lintas konteks mencakup semua keputusan eksplisit pengguna', () => {
  const registry = section(backend, 'function identityConfirmedContextsV58()', 'function auditInventarisIdentitasSantriV57(');
  const api = new Function(registry + '; return identityConfirmedContextsV58;')();
  const confirmed = api();
  assert.deepEqual(confirmed['abyan reyno safaraz'], ['paudqu|b', 'tkq|b']);
  assert.deepEqual(confirmed['adhinata prasetya azhari'], ['paudqu|b', 'tkq|b']);
  assert.deepEqual(confirmed['alesha mehrunisa wasifa'], ['paudqu|a', 'tkq|a']);
  assert.deepEqual(confirmed['al hazyf yusuf firdaus'], ['tpq|b']);
  assert.deepEqual(confirmed['muhammad abidzar al ghifari'], ['paudqu|a', 'tkq|a']);
});

test('pratinjau khusus Muhammad Arsha memeriksa semua sheet relevan dan tetap read-only', () => {
  const audit = section(backend, 'function auditPratinjauProfilMuhammadArshaV58(', 'function jalankanAuditPratinjauProfilMuhammadArshaV58Halaman1()');
  assert.ok(audit.includes("var targetName = 'Muhammad Arsha Alvarendra';"));
  assert.ok(audit.includes("{ unit: 'Bimbel', kelas: 'Calistung' }"));
  assert.ok(audit.includes("{ unit: 'TKQ', kelas: 'B' }"));
  assert.ok(audit.includes("var sheetNames = ['Data', 'KeuanganSantri', 'MasterSantri', 'FotoSantri', 'Pencapaian'];"));
  assert.ok(audit.includes('identityReadRowsV56(ss, name)'));
  assert.ok(audit.includes('barisMasterDataPerluDibuat'));
  assert.ok(audit.includes('contohStrukturMasterDataPerKonteks'));
  assert.ok(audit.includes('totalBarisDetail'));
  assert.ok(audit.includes('nextOffset'));
  assert.ok(audit.includes('READ_ONLY_SPECIAL_IDENTITY_PREVIEW_V58'));
  assert.equal(/appendRow|setValue|setValues|deleteRow|insertSheet|deleteSheet|clearContent|SpreadsheetApp\.flush/.test(audit), false);
});

test('skema identitas stabil tersedia untuk santri dan guru', () => {
  assert.match(backend, /initSheet\(ss, 'MasterSantri', \['student_id','nama','unit','kelas','status','contexts_json','created_at','updated_at'\]\)/);
  assert.match(backend, /initSheet\(ss, 'MasterGuru', \['guru_id','nama','nama_kunci','alias_json','status','created_at','updated_at'\]\)/);
  assert.match(backend, /'student_id','guru_id'\]\);/);
  assert.match(backend, /'guru_id','sesi'/);
  assert.match(backend, /'student_ids'\]\);/);
});

test('identitas Sifa Fauziah dengan gelar berbeda dipetakan ke satu kunci', () => {
  const code = section(backend, 'function identityNormalizeStudentKeyV56', 'function identityReadRowsV56');
  const identity = new Function('securityNormalizeNameV55', code + '; return identityNormalizeTeacherKeyV56;')(normalizeName);
  assert.equal(identity('Sifa Fauziah, S.Pd.'), 'sifa fauziah');
  assert.equal(identity('Sifa Fauziah, S.Ag.'), 'sifa fauziah');
  assert.equal(identity('Sifa Fauziah M.Pd'), 'sifa fauziah');
  assert.equal(identity('Sifa Fauziah, S.Pd., M.Pd.'), 'sifa fauziah');
  assert.equal(identity('Ustadzah Sifa Fauziah Dwi Dara, S.kim'), 'sifa fauziah');
  assert.equal(identity('Ustadzah Sifa Fauziah Dwi Dara, S.si'), 'sifa fauziah');
});

test('gelar guru lain tidak otomatis dihapus atau digabung', () => {
  const code = section(backend, 'function identityNormalizeStudentKeyV56', 'function identityReadRowsV56');
  const identity = new Function('securityNormalizeNameV55', code + '; return identityNormalizeTeacherKeyV56;')(normalizeName);
  assert.notEqual(identity('Dewi, S.Pd.'), identity('Dewi, S.Ag.'));
});

test('student_id stabil saat santri berpindah unit atau kelas', () => {
  const code = section(backend, 'function identityNormalizeStudentKeyV56', 'function identityReadRowsV56');
  const identity = new Function('securityNormalizeNameV55', code + '; return identityNormalizeStudentKeyV56;')(normalizeName);
  assert.equal(identity('Alya', 'TPQ', 'A'), identity('Alya', 'TPQ', 'B'));
  assert.equal(identity('Alya', 'TPQ', 'A'), identity('Alya', 'TKQ', 'A'));
});

test('pencocokan student_id memeriksa konteks unit dan kelas', () => {
  assert.match(backend, /function identityResolveStudentIdV56/);
  assert.match(backend, /allowedContexts\.indexOf\(context\) === -1/);
  assert.match(backend, /contexts_json/);
});

test('record santri di luar konteks master tidak diberi ID secara otomatis', () => {
  const normalize = section(backend, 'function identityNormalizeStudentKeyV56', 'function identityReadRowsV56');
  const resolver = section(backend, 'function identityResolveStudentIdV56', 'function identityAttachIdsV56');
  const api = new Function('securityNormalizeNameV55', normalize + resolver + '; return identityResolveStudentIdV56;')(normalizeName);
  const maps = {
    studentByKey: { alya: 'STU_1' },
    studentByName: { alya: 'STU_1' },
    studentContexts: { STU_1: ['tpq|a'] }
  };
  assert.equal(api('Alya', 'TPQ', 'A', maps), 'STU_1');
  assert.equal(api('Alya', 'TPQ', 'B', maps), '');
});

test('migrasi tidak otomatis menggabungkan nama santri yang ambigu', () => {
  const apply = section(backend, 'function applyIdentityMigrationV56', 'function checkAndInitSheets');
  assert.match(apply, /if \(item\.ambiguous\)/);
  assert.match(apply, /SETUJUI_MIGRASI_IDENTITAS_V56/);
  assert.match(apply, /AkunGuru = fillIdColumn\('Akun', 'guru_id', 'teacher', 'Nama_Terkait'\)/);
  assert.match(apply, /perlu verifikasi agar tidak salah menggabungkan orang/);
});

test('pemetaan ID menolak kunci yang memiliki konflik', () => {
  const attach = section(backend, 'function identityResolveStudentIdV56', '// Audit ini hanya membaca Spreadsheet');
  const normalize = section(backend, 'function identityNormalizeStudentKeyV56', 'function identityReadRowsV56');
  const api = new Function('securityNormalizeNameV55', normalize + attach + '; return identityAttachIdsV56;')(normalizeName);
  const result = api('Data', { child_name: 'Alya', unit: 'TPQ', kelas: 'A', guru: 'Sifa Fauziah, S.Pd.' }, {
    studentByKey: { alya: '__CONFLICT__' },
    studentByName: { alya: '__CONFLICT__' },
    guruByKey: { 'sifa fauziah': 'GRU_123' }
  });
  assert.equal(result.student_id, undefined);
  assert.equal(result.guru_id, 'GRU_123');
});

test('preview migrasi membedakan alasan benturan konteks dan baris master berulang', () => {
  const preview = section(backend, 'function previewIdentityMigrationV56()', 'function auditDetailBarisMasterSantriV56()');
  assert.match(preview, /MULTIPLE_UNIT_CLASS_CONTEXTS/);
  assert.match(preview, /MULTIPLE_MASTER_ROWS/);
  assert.match(preview, /mode: 'READ_ONLY_PREVIEW'/);
  assert.doesNotMatch(preview, /appendRow|setValue|setValues|deleteRow|insertSheet/);
});

test('audit rinci baris master santri tetap read-only', () => {
  const audit = section(backend, 'function auditDetailBarisMasterSantriV56()', 'function applyIdentityMigrationV56(confirmation)');
  assert.match(audit, /identityReadRowsV56\(ss, 'Data'\)/);
  assert.match(audit, /rincianBaris: rows/);
  assert.doesNotMatch(audit, /appendRow|setValue|setValues|deleteRow|insertSheet/);
});

test('audit lanjutan memisahkan master dari baris absensi dan tetap read-only', () => {
  const audit = section(backend, 'function auditLanjutanBarisMasterSantriV56(', 'function applyIdentityMigrationV56(confirmation)');
  assert.match(audit, /function isMasterStudentRow/);
  assert.match(audit, /attendance_type/);
  assert.match(audit, /attendance_status/);
  assert.match(audit, /totalIdentitasKandidat/);
  assert.match(audit, /totalBarisMasterDalamKandidat/);
  assert.match(audit, /konteksDenganBarisBerulang/);
  assert.match(audit, /nextOffset/);
  assert.match(audit, /Math\.min\(5/);
  assert.doesNotMatch(audit, /appendRow|setValue|setValues|deleteRow|insertSheet|deleteSheet/);
});

test('penyimpanan baru dapat menghubungkan record dengan ID master yang sudah ada', () => {
  assert.match(backend, /function identityBuildLookupMapsV56\(ss\)/);
  assert.match(backend, /function identityAttachIdsV56\(sheetName, record, maps\)/);
  assert.match(backend, /record = identityAttachIdsV56\(sheetName, record, identityBuildLookupMapsV56\(ss\)\)/);
  assert.match(backend, /record = identityAttachIdsV56\(sheetName, record, identityMaps\)/);
});


test('audit keterkaitan riwayat menerima record_id terpilih dan bersifat read-only', () => {
  const audit = section(backend, 'function auditKeterkaitanRiwayatSantriV56(targetRecordIds)', 'function applyIdentityMigrationV56(confirmation)');
  assert.match(audit, /READ_ONLY_RELATIONSHIP_AUDIT/);
  assert.match(audit, /identityReadRowsV56\(ss, 'Data'\)/);
  assert.match(audit, /identityReadRowsV56\(ss, 'KeuanganSantri'\)/);
  assert.match(audit, /identityReadRowsV56\(ss, 'FotoSantri'\)/);
  assert.match(audit, /identityReadRowsV56\(ss, 'Pencapaian'\)/);
  assert.match(audit, /referensiRecordId/);
  assert.match(audit, /studentIdsPadaBarisTarget/);
  assert.match(audit, /jenisRiwayat/);
  assert.match(audit, /konteksLainDenganNamaSama/);
  assert.doesNotMatch(audit, /appendRow|setValue|setValues|deleteRow|insertSheet|deleteSheet/);
});

test('audit keterkaitan membedakan riwayat nama-konteks dari tautan ID langsung', () => {
  const audit = section(backend, 'function auditKeterkaitanRiwayatSantriV56(targetRecordIds)', 'function applyIdentityMigrationV56(confirmation)');
  assert.match(audit, /record_id mengidentifikasi satu baris/);
  assert.match(audit, /directRecordIdReferences/);
  assert.match(audit, /directStudentIdReferences/);
  assert.match(audit, /nameKey\(row\.child_name\) === key/);
  assert.match(audit, /contextKey\(row\) === ctx/);
});


test('preview identitas tidak menganggap absensi bertipe kosong sebagai baris master', () => {
  const preview = section(backend, 'function previewIdentityMigrationV56()', 'function auditDetailBarisMasterSantriV56()');
  assert.match(preview, /attendance_type/);
  assert.match(preview, /attendance_status/);
  assert.match(preview, /var isStudentMaster/);
  assert.match(preview, /Data absensi/);
  assert.match(preview, /if \(isStudentMaster\) addStudent\(r, 'Data master'\)/);
});


test('audit visibilitas absensi Bendahara read-only meniru filter backend dan frontend', () => {
  const audit = section(backend, 'function auditKesiapanAbsensiBendaharaV56(', 'function applyIdentityMigrationV56(confirmation)');
  assert.match(audit, /READ_ONLY_ATTENDANCE_VISIBILITY_AUDIT/);
  assert.match(audit, /securityNormalizeNameV55/);
  assert.match(audit, /isFrontendMasterCandidate/);
  assert.match(audit, /isStrictMaster/);
  assert.match(audit, /backendWouldInclude/);
  assert.match(audit, /namaAkanMunculDiDaftarAbsenDenganFilterFrontendSaatIni/);
  assert.match(audit, /roleSimulasi: 'bendahara'/);
  assert.doesNotMatch(audit, /appendRow|setValue|setValues|deleteRow|insertSheet|deleteSheet/);
});


test('audit pemetaan manual Adiba hanya membaca dua konteks yang telah dikonfirmasi', () => {
  const audit = section(backend, 'function auditPemetaanManualAdibaV56()', 'function terapkanPemetaanManualAdibaV56(konfirmasi)');
  assert.match(audit, /Adiba Sabrina Ghania/);
  assert.match(audit, /unit: 'Bimbel', kelas: 'Calistung'/);
  assert.match(audit, /unit: 'TPQ', kelas: 'A'/);
  assert.match(audit, /READ_ONLY_MANUAL_IDENTITY_PREVIEW/);
  assert.match(audit, /DATA_DI_LUAR_KONTEKS_DISETUJUI/);
  assert.match(audit, /bisaDiterapkanDenganPersetujuanTerpisah/);
  assert.match(audit, /baseContext = contextKey\(row\)/);
  assert.match(audit, /KOLOM_WAJIB_TIDAK_DITEMUKAN/);
  assert.match(backend, /function jalankanAuditPemetaanManualAdibaV56\(\)/);
  assert.doesNotMatch(audit, /appendRow|setValue|setValues|deleteRow|insertSheet|deleteSheet/);
});

test('penerapan manual Adiba memerlukan token khusus dan tidak menghapus riwayat', () => {
  const apply = section(backend, 'function terapkanPemetaanManualAdibaV56(konfirmasi)', 'function checkAndInitSheets');
  assert.match(apply, /SETUJUI_PEMETAAN_ADIBA_SABRINA_GHANIA_V56/);
  assert.match(apply, /auditPemetaanManualAdibaV56\(\)/);
  assert.match(apply, /fillApprovedContextIds\('Data'\)/);
  assert.match(apply, /fillApprovedContextIds\('KeuanganSantri'\)/);
  assert.match(apply, /barisMasterDataTidakDihapus: true/);
  assert.match(apply, /keuanganDiLuarKonteksTidakDiubah: true/);
  assert.match(apply, /fotoPencapaianDanAkunTidakDiubah: true/);
  assert.doesNotMatch(apply, /deleteRow|deleteSheet|clearContent/);
});

test('student ID untuk identitas multi-konteks wajib memiliki unit dan kelas yang cocok', () => {
  const normalize = section(backend, 'function identityNormalizeStudentKeyV56', 'function identityReadRowsV56');
  const resolver = section(backend, 'function identityResolveStudentIdV56', 'function identityAttachIdsV56');
  const api = new Function('securityNormalizeNameV55', normalize + resolver + '; return identityResolveStudentIdV56;')(normalizeName);
  const maps = {
    studentByKey: { 'adiba sabrina ghania': 'STU_ADIBA' },
    studentByName: { 'adiba sabrina ghania': 'STU_ADIBA' },
    studentContexts: { STU_ADIBA: ['bimbel|calistung', 'tpq|a'] }
  };
  assert.equal(api('Adiba Sabrina Ghania', 'Bimbel', 'Calistung', maps), 'STU_ADIBA');
  assert.equal(api('Adiba Sabrina Ghania', 'TPQ', 'A', maps), 'STU_ADIBA');
  assert.equal(api('Adiba Sabrina Ghania', 'TPQ', 'B', maps), '');
  assert.equal(api('Adiba Sabrina Ghania', '', '', maps), '');
  assert.equal(api('Adiba Sabrina Ghania', 'Bimbel', '', maps), '');
});


test('audit pemetaan manual Septian membatasi dua konteks yang dikonfirmasi dan tidak mengubah transaksi', () => {
  const audit = section(backend, 'function auditPemetaanManualSeptianV56()', 'function terapkanPemetaanManualSeptianV56(konfirmasi)');
  assert.match(audit, /Septian Sugiharto/);
  assert.match(audit, /unit: 'TPQ', kelas: 'A'/);
  assert.match(audit, /unit: 'TKQ', kelas: 'B'/);
  assert.match(audit, /READ_ONLY_MANUAL_IDENTITY_PREVIEW/);
  assert.match(audit, /jumlahTransaksiKeuanganBernamaSamaTidakDitautkan/);
  assert.match(audit, /DATA_DI_LUAR_KONTEKS_DISETUJUI/);
  assert.match(audit, /KOLOM_WAJIB_TIDAK_DITEMUKAN/);
  assert.match(audit, /studentIdsKeuanganTidakDitautkan/);
  assert.match(backend, /function jalankanAuditPemetaanManualSeptianV56\(\)/);
  assert.doesNotMatch(audit, /appendRow|setValue|setValues|deleteRow|insertSheet|deleteSheet/);
});

test('penerapan manual Septian memerlukan token dan hanya mengisi student_id pada Data', () => {
  const apply = section(backend, 'function terapkanPemetaanManualSeptianV56(konfirmasi)', 'function checkAndInitSheets');
  assert.match(apply, /SETUJUI_PEMETAAN_SEPTIAN_SUGIHARTO_V56/);
  assert.match(apply, /auditPemetaanManualSeptianV56\(\)/);
  assert.match(apply, /setValues\(output\)/);
  assert.match(apply, /transaksiKeuanganTidakDiubah: true/);
  assert.match(apply, /barisMasterDataTidakDihapus: true/);
  assert.doesNotMatch(apply, /getSheetByName\('KeuanganSantri'\)|deleteRow|deleteSheet|clearContent/);
});

test('student ID Septian berlaku hanya untuk TPQ A dan TKQ B', () => {
  const normalize = section(backend, 'function identityNormalizeStudentKeyV56', 'function identityReadRowsV56');
  const resolver = section(backend, 'function identityResolveStudentIdV56', 'function identityAttachIdsV56');
  const api = new Function('securityNormalizeNameV55', normalize + resolver + '; return identityResolveStudentIdV56;')(normalizeName);
  const maps = {
    studentByKey: { 'septian sugiharto': 'STU_SEPTIAN' },
    studentByName: { 'septian sugiharto': 'STU_SEPTIAN' },
    studentContexts: { STU_SEPTIAN: ['tpq|a', 'tkq|b'] }
  };
  assert.equal(api('Septian Sugiharto', 'TPQ', 'A', maps), 'STU_SEPTIAN');
  assert.equal(api('Septian Sugiharto', 'TKQ', 'B', maps), 'STU_SEPTIAN');
  assert.equal(api('Septian Sugiharto', 'TKQ', 'A', maps), '');
  assert.equal(api('Septian Sugiharto', '', '', maps), '');
});


test('daftar konfirmasi konteks mencakup Adiba dan Septian yang sudah disetujui', () => {
  const registry = section(backend, 'function identityConfirmedContextsV58()', 'function auditInventarisIdentitasSantriV57(');
  const confirmed = new Function(registry + '; return identityConfirmedContextsV58;')()();
  assert.deepEqual(confirmed['adiba sabrina ghania'], ['bimbel|calistung', 'tpq|a']);
  assert.deepEqual(confirmed['septian sugiharto'], ['tpq|a', 'tkq|b']);
  assert.equal(confirmed['muhammad arsha alvarendra'], undefined);
});

test('fungsi pratinjau pembuatan ID V59 read-only dan hanya menulis identitas saat apply', () => {
  const preview = section(backend, 'function previewPembuatanIdSantriV59(', 'function jalankanPratinjauPembuatanIdSantriV59()');
  const apply = section(backend, 'function terapkanPembuatanIdSantriV59(', null);
  assert.match(preview, /READ_ONLY_STUDENT_ID_CREATION_PREVIEW_V59/);
  assert.match(preview, /identityBuildPembuatanIdSantriPlanV59/);
  assert.doesNotMatch(preview, /appendRow|setValue|setValues|deleteRow|insertSheet|deleteSheet|clearContent/);
  assert.match(apply, /SETUJUI_PEMBUATAN_ID_SANTRI_V59/);
  assert.ok(apply.includes("LockService.getScriptLock"));
  assert.ok(apply.includes("fillApprovedRows('Data'"));
  assert.ok(apply.includes("fillApprovedRows('KeuanganSantri'"));
  assert.ok(!apply.includes("fillApprovedRows('FotoSantri'") && !apply.includes("fillApprovedRows('Pencapaian'") && !apply.includes("fillApprovedRows('Akun'"));
  assert.doesNotMatch(apply, /deleteRow|deleteSheet|clearContent|insertSheet/);
});

test('pembuatan ID V59 melewati baris anomali Arsha yang telah ditandai', () => {
  const anomalies = section(backend, 'function identityKnownAnomalyRowsV59()', 'function identityBuildPembuatanIdSantriPlanV59(');
  assert.match(anomalies, /ID_1789707087164_407/);
  assert.match(anomalies, /ID_1789707269617_8678/);
  assert.match(anomalies, /ID_1790568880920_2365/);
  assert.match(anomalies, /ID_1790568936145_4397/);
  assert.match(anomalies, /ID_IUR_033/);
  assert.match(anomalies, /ID_1787457310880_125920/);
  assert.match(anomalies, /ID_IUR_046/);
  assert.match(anomalies, /ID_1787457310969_138108/);
  assert.match(anomalies, /ID_IUR_047/);
  assert.match(anomalies, /ID_1787457310973_139994/);
});

test('pembuatan ID V59 tidak menggabungkan lintas konteks tanpa konfirmasi dan menolak konflik', () => {
  const plan = section(backend, 'function identityBuildPembuatanIdSantriPlanV59(', 'function previewPembuatanIdSantriV59(');
  assert.match(plan, /MULTI_KONTEKS_BELUM_DISETUJUI/);
  assert.match(plan, /LEBIH_DARI_SATU_STUDENT_ID/);
  assert.match(plan, /STUDENT_ID_DIPAKAI_NAMA_LAIN/);
  assert.match(plan, /BARIS_MASTER_DATA_BERULANG_DALAM_KONTEKS/);
  assert.match(plan, /RECORD_ID_BERULANG/);
  assert.match(plan, /KONTEKS_DI_LUAR_PERSETUJUAN/);
  assert.match(plan, /TIDAK_ADA_RIWAYAT_DATA_SANTRI/);
});


test('rencana ID V59 memproses konteks tunggal dan konteks lintas lembaga yang dikonfirmasi saja', () => {
  const headersData = ['record_id', 'date', 'unit', 'kelas', 'child_name', 'type', 'attendance_type', 'attendance_status', 'student_id'];
  const data = [headersData,
    ['M-A', '2026-01-01', 'TPQ', 'A', 'Alya Putri', '', '', '', ''],
    ['H-A', '2026-01-02', 'TPQ', 'A', 'Alya Putri', 'Setoran Jilid', '', '', ''],
    ['H-R', '2026-01-02', 'TPQ', 'C', 'Raka', 'Setoran Jilid', '', '', ''],
    ['A-1', '2026-01-02', 'PAUDQU', 'A', 'Alesha Mehrunisa Wasifa', 'Setoran', '', '', ''],
    ['A-2', '2026-01-03', 'TKQ', 'A', 'Alesha Mehrunisa Wasifa', 'Setoran', '', '', ''],
    ['AR-B', '2026-01-02', 'Bimbel', 'Calistung', 'Muhammad Arsha Alvarendra', 'Setoran', '', '', ''],
    ['AR-T', '2026-01-03', 'TKQ', 'B', 'Muhammad Arsha Alvarendra', 'Setoran', '', '', ''],
    ['ID_1789707087164_407', '2026-01-03', 'Bimbel', 'Calistung', 'Muhammad Arsha Alvarendra', 'Absensi', 'murid', 'Alpha', ''],
    ['B-1', '2026-01-02', 'TPQ', 'A', 'Bima', 'Setoran', '', '', ''],
    ['B-2', '2026-01-03', 'TKQ', 'B', 'Bima', 'Setoran', '', '', ''],
    ['C-1', '2026-01-01', 'TPQ', 'A', 'Citra', '', '', '', ''],
    ['C-2', '2026-01-02', 'TPQ', 'A', 'Citra', '', '', '', ''],
    ['D-1', '2026-01-02', 'TPQ', 'C', 'Dani', 'Setoran', '', '', 'STU_SHARED'],
    ['E-1', '2026-01-02', 'TPQ', 'D', 'Eko', 'Setoran', '', '', 'STU_SHARED']
  ];
  const finance = [
    ['record_id', 'date', 'unit', 'kelas', 'child_name', 'student_id'],
    ['K-A', '2026-01-02', 'TPQ', 'A', 'Alya Putri', ''],
    ['ID_IUR_033', '2026-01-02', 'Bimbel', 'Calistung', 'Muhammad Arsha Alvarendra', '']
  ];
  const master = [['student_id', 'nama', 'unit', 'kelas', 'status', 'contexts_json', 'created_at', 'updated_at']];
  const media = [['record_id', 'child_name', 'student_id']];
  function makeSheet(rows) {
    return { getDataRange() { return { getValues() { return rows.map(row => row.slice()); } }; } };
  }
  const ss = {
    getSheetByName(name) {
      const rows = {
        Data: data,
        KeuanganSantri: finance,
        MasterSantri: master,
        FotoSantri: media,
        Pencapaian: media
      }[name];
      return rows ? makeSheet(rows) : null;
    }
  };
  const planCode = section(backend, 'function identityKnownAnomalyRowsV59()', 'function previewPembuatanIdSantriV59(');
  const key = value => normalizeName(value);
  const confirmed = {
    'alesha mehrunisa wasifa': ['paudqu|a', 'tkq|a']
  };
  const buildPlan = new Function(
    'identityNormalizeStudentKeyV56',
    'identityConfirmedContextsV58',
    planCode + '; return identityBuildPembuatanIdSantriPlanV59;'
  )(key, () => confirmed);
  const plan = buildPlan(ss);
  assert.equal(plan.ok, true);
  assert.equal(plan.counts.jumlahAnakSiapDiberiId, 3);
  assert.deepEqual(plan.eligible.map(item => item.key).sort(), [
    'alesha mehrunisa wasifa', 'alya putri', 'raka'
  ]);
  assert.equal(plan.eligible.find(item => item.key === 'raka').masterAction, 'BUAT_MASTER_SANTRI');
  assert.ok(plan.skippedGroups.some(item => item.nama === 'Muhammad Arsha Alvarendra' && item.alasan === 'MULTI_KONTEKS_BELUM_DISETUJUI'));
  assert.ok(plan.skippedGroups.some(item => item.nama === 'Citra' && item.alasan === 'BARIS_MASTER_DATA_BERULANG_DALAM_KONTEKS'));
  assert.ok(plan.skippedGroups.some(item => item.nama === 'Dani' && item.alasan === 'STUDENT_ID_DIPAKAI_NAMA_LAIN'));
  assert.ok(plan.skippedGroups.some(item => item.nama === 'Eko' && item.alasan === 'STUDENT_ID_DIPAKAI_NAMA_LAIN'));
  assert.ok(plan.skippedRecords.some(item => item.record_id === 'ID_1789707087164_407'));
  assert.ok(plan.skippedRecords.some(item => item.record_id === 'ID_IUR_033'));
  assert.equal(data[1][8], '');
  assert.equal(master.length, 1);
});


test('dua baris master Arthiara yang telah dikonfirmasi dapat memakai satu student_id tanpa melonggarkan kelompok lain', () => {
  const dataHeaders = ['record_id', 'date', 'unit', 'kelas', 'child_name', 'type', 'attendance_type', 'attendance_status', 'student_id'];
  const data = [dataHeaders,
    ['ID_1791364705442_4552', '2026-11-01', 'TPQ', 'C', 'Arthiara Nadeera Aura Rizky', '', '', '', ''],
    ['ID_1796724384770_4328', '2026-11-01', 'TPQ', 'C', 'Arthiara Nadeera Aura Rizky', '', '', '', ''],
    ['ATT-ARTHIARA-1', '2026-11-02', 'TPQ', 'C', 'Arthiara Nadeera Aura Rizky', 'Absensi', 'murid', 'Hadir', ''],
    ['NADIA-M1', '2026-11-01', 'TPQ', 'C', 'Nadia Putri', '', '', '', ''],
    ['NADIA-M2', '2026-11-01', 'TPQ', 'C', 'Nadia Putri', '', '', '', '']
  ];
  const finance = [['record_id', 'child_name', 'unit', 'kelas', 'student_id']];
  const master = [['student_id', 'nama', 'unit', 'kelas', 'status', 'contexts_json', 'created_at', 'updated_at']];
  const media = [['record_id', 'child_name', 'student_id']];
  function makeSheet(rows) {
    return { getDataRange() { return { getValues() { return rows.map(row => row.slice()); } }; } };
  }
  const ss = {
    getSheetByName(name) {
      const rows = { Data: data, KeuanganSantri: finance, MasterSantri: master, FotoSantri: media, Pencapaian: media }[name];
      return rows ? makeSheet(rows) : null;
    }
  };
  const planCode = section(backend, 'function identityKnownAnomalyRowsV59()', 'function previewPembuatanIdSantriV59(');
  const buildPlan = new Function(
    'identityNormalizeStudentKeyV56',
    'identityConfirmedContextsV58',
    planCode + '; return identityBuildPembuatanIdSantriPlanV59;'
  )(normalizeName, () => ({}));

  const plan = buildPlan(ss);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.eligible.map(item => item.key), ['arthiara nadeera aura rizky']);
  const arthiara = plan.eligible[0];
  assert.equal(arthiara.masterAction, 'BUAT_MASTER_SANTRI');
  assert.deepEqual(arthiara.dataRowNumbers, [2, 3, 4]);
  assert.equal(arthiara.dataRowsToUpdate, 3);
  assert.equal(arthiara.financeRowsToUpdate, 0);
  assert.ok(plan.skippedGroups.some(item =>
    item.nama === 'Nadia Putri' &&
    item.alasan === 'BARIS_MASTER_DATA_BERULANG_DALAM_KONTEKS'
  ));
  assert.equal(data.slice(1).every(row => row[8] === ''), true);
  assert.equal(master.length, 1);

  // Bila salah satu record_id berubah, pengecualian khusus otomatis tertutup.
  const changedData = data.map(row => row.slice());
  changedData[1][0] = 'RECORD_ID_BERUBAH';
  const changedSs = {
    getSheetByName(name) {
      const rows = { Data: changedData, KeuanganSantri: finance, MasterSantri: master, FotoSantri: media, Pencapaian: media }[name];
      return rows ? makeSheet(rows) : null;
    }
  };
  const changedPlan = buildPlan(changedSs);
  assert.ok(changedPlan.skippedGroups.some(item =>
    item.nama === 'Arthiara Nadeera Aura Rizky' &&
    item.alasan === 'BARIS_MASTER_DATA_BERULANG_DALAM_KONTEKS'
  ));
});
