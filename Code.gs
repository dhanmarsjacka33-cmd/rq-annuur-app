/* ==========================================================
   RQ AN-NUUR — BACKEND v5.4
   Fix: batch save, validasi duplikat absen
   ========================================================== */

function getSheetUrl() {
  const url = PropertiesService.getScriptProperties().getProperty('SHEET_URL');
  if (!url) throw new Error('SHEET_URL belum diset di Script Properties');
  return url;
}
const SHEET_URL = getSheetUrl();
const SESSION_TTL = 3600; // 1 jam

function createSession(username, role, namaTerkait) {
  const token = Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperty('sess_' + token, JSON.stringify({
    username: username, role: role, nama_terkait: namaTerkait || '', created: Date.now()
  }));
  return token;
}

function validateSession(token) {
  if (!token) return null;
  const key = 'sess_' + token;
  const raw = PropertiesService.getScriptProperties().getProperty(key);
  if (!raw) return null;
  let session;
  try { session = JSON.parse(raw); } catch (err) {
    PropertiesService.getScriptProperties().deleteProperty(key);
    return null;
  }
  if (!session.created || Date.now() - Number(session.created) > SESSION_TTL * 1000) {
    PropertiesService.getScriptProperties().deleteProperty(key);
    return null;
  }
  return session;
}

function destroySession(token) {
  if (token) PropertiesService.getScriptProperties().deleteProperty('sess_' + token);
}

function hashPasswordLegacy_(pwd) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(pwd))
    .map(function(b) { return ('0' + (b & 0xFF).toString(16)).slice(-2); })
    .join('');
}

function hashPassword(pwd, salt) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(salt || '') + ':' + String(pwd))
    .map(function(b) { return ('0' + (b & 0xFF).toString(16)).slice(-2); })
    .join('');
}

function checkAndInitSheets() {
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  let akun = ss.getSheetByName('Akun');
  if (!akun) {
    // Jangan membuat akun publik dengan password bawaan yang mudah ditebak.
    // Akun pertama dibuat manual melalui Apps Script setelah kredensial kuat dipilih.
    akun = ss.insertSheet('Akun');
    akun.appendRow(['Username','Password','Role','Nama_Terkait','Nomor_WA']);
  }
  initSheet(ss, 'Akun', ['Username','Password','Role','Nama_Terkait','Nomor_WA','Password_Salt']);
  initSheet(ss, 'Data', ['child_name','unit','kelas','guru','type','jilid_number','page_from','surah_number','ayat_count','fluency_stars','date','status','juz','tilawah_surah','tilawah_ayat','attendance_type','attendance_status','subject','points','points_note','points_rule_name','points_rule_active','latitude','longitude','status_geofence','record_id','student_id']);
  initSheet(ss, 'KeuanganSantri', ['record_id','date','unit','kelas','child_name','kategori','nominal','keterangan','iuran_range','input_by','student_id']);
  initSheet(ss, 'BukuKas', ['record_id','date','jenis','kategori','nominal','keterangan','input_by']);
  initSheet(ss, 'RekapGaji', ['record_id','date','guru','periode','hadir_sistem','rincian_gaji','total_gaji']);
  initSheet(ss, 'MasterKategori', ['record_id','jenis','kategori','aktif']);
  initSheet(ss, 'FotoSantri', ['record_id','child_name','drive_id','url','uploaded_at','student_id']);
  initSheet(ss, 'Pencapaian', ['record_id','child_name','tanggal','jenis','detail','drive_id','url','keterangan','student_id']);
  initSheet(ss, 'MasterSantri', ['student_id','child_name','normalized_name','unit','kelas','active','created_at','updated_at']);
  initSheet(ss, 'LogAktivitas', ['record_id','timestamp','user','aksi','sheet','detail']);
  initSheet(ss, 'AbsensiGuru', ['record_id','date','guru','sesi','posisi_1_peran','posisi_1_kelas','posisi_1_tarif','posisi_1_murid','posisi_2_peran','posisi_2_kelas','posisi_2_tarif','posisi_2_murid','posisi_3_peran','posisi_3_kelas','posisi_3_tarif','posisi_3_murid','posisi_4_peran','posisi_4_kelas','posisi_4_tarif','posisi_4_murid','pengganti_untuk','pengganti_peran','pengganti_kelas','pengganti_tarif','pengganti_2_untuk','pengganti_2_peran','pengganti_2_kelas','pengganti_2_tarif','total_fee','latitude','longitude','status_geofence','input_by','catatan']);
  initSheet(ss, 'AuditKeuangan', ['record_id','timestamp','user','aksi','sheet','record_id_target','data_lama','data_baru']);

  const mk = ss.getSheetByName('MasterKategori');
  if (mk && mk.getLastRow() <= 1) {
    const defaults = [
      ['Pemasukan','Infaq/Sedekah'],['Pemasukan','SPP/Iuran'],['Pemasukan','Daftar Ulang'],
      ['Pemasukan','Seragam'],['Pemasukan','Buku'],['Pemasukan','Donasi'],['Pemasukan','Lainnya'],
      ['Pengeluaran','Operasional'],['Pengeluaran','Gaji Guru'],['Pengeluaran','Transport Guru'],
      ['Pengeluaran','Inventaris'],['Pengeluaran','Konsumsi'],['Pengeluaran','Listrik/Air'],['Pengeluaran','Lainnya']
    ];
    defaults.forEach(function(pair, i) {
      mk.appendRow(['MK_' + Date.now() + '_' + i, pair[0], pair[1], true]);
    });
  }
}

function initSheet(ss, name, headers) {
  let s = ss.getSheetByName(name);
  if (!s) {
    s = ss.insertSheet(name);
    s.appendRow(headers);
  } else {
    const existing = s.getRange(1, 1, 1, Math.max(1, s.getLastColumn())).getValues()[0];
    const missing = headers.filter(function(h) { return !existing.includes(h); });
    if (missing.length > 0) {
      s.getRange(1, existing.length + 1, 1, missing.length).setValues([missing]);
    }
  }
}

function doGet(e) { return handleRequest(e); }
function doPost(e) {
  try {
    return handleRequest(e);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      error: 'BACKEND_ERROR',
      message: err.toString(),
      stack: err.stack
    })).setMimeType(ContentService.MimeType.JSON);
  }
}

// Menangani preflight request (CORS)
function doOptions(e) {
  return ContentService.createTextOutput('')
    .setMimeType(ContentService.MimeType.TEXT)
    .setHeader('Access-Control-Allow-Origin', '*')
    .setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
    .setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

// (Fungsi doOptions ganda telah dihapus)

function handleRequest(e) {
  try {
    let p = {};
    if (e && e.postData && e.postData.contents) p = JSON.parse(e.postData.contents);
    else if (e && e.parameter) p = e.parameter;

    const action = p.action;
    let result;

    const PUBLIC_ACTIONS = ['login', 'ping'];
    let sess = null;
    if (PUBLIC_ACTIONS.indexOf(action) === -1) {
      sess = validateSession(p.token);
      if (!sess) {
        return ContentService.createTextOutput(JSON.stringify({
          error: 'SESSION_INVALID', message: 'Sesi tidak valid atau kedaluwarsa. Silakan login ulang.'
        })).setMimeType(ContentService.MimeType.JSON);
      }
      // Identitas dan peran selalu berasal dari sesi server, bukan dari payload browser.
      p._session = sess;
      p.role = String(sess.role || '').toLowerCase();
      p.names = p.role === 'wali'
        ? String(sess.nama_terkait || '').split(',').map(function(n) { return normalizeStudentName_(n); }).filter(Boolean)
        : [];
      p.guru = p.role === 'guru' ? (sess.nama_terkait || sess.username || '') : (p.guru || '');
      if (!canPerformAction_(sess, action, p)) {
        return ContentService.createTextOutput(JSON.stringify({
          error: 'FORBIDDEN', message: 'Akun Anda tidak memiliki izin untuk tindakan ini.'
        })).setMimeType(ContentService.MimeType.JSON);
      }
      if (p.record && typeof p.record === 'object') {
        if (p.sheetName === 'KeuanganSantri' || p.sheetName === 'BukuKas') {
          p.record.input_by = sess.username;
          p.record.deleted_by = sess.username;
        }
        if (action === 'simpanAbsenGuru' || action === 'updateAbsenGuru') {
          const guruSession = normalizeStudentName_(sess.nama_terkait || sess.username);
          if (p.role === 'guru' && normalizeStudentName_(p.record.guru) !== guruSession) {
            return ContentService.createTextOutput(JSON.stringify({
              error: 'FORBIDDEN', message: 'Guru hanya dapat mencatat absensinya sendiri.'
            })).setMimeType(ContentService.MimeType.JSON);
          }
        }
      }
      if (action === 'saveBatch' && Array.isArray(p.records) &&
          (p.sheetName === 'KeuanganSantri' || p.sheetName === 'BukuKas')) {
        p.records.forEach(function(r) { r.input_by = sess.username; });
      }
      if (action === 'logAktivitas') p.user = sess.username;
    }

    switch (action) {
      case 'login': result = prosesLogin(p.username, p.password); break;
      case 'logout': destroySession(p.token); result = { sukses: true }; break;
      case 'getAllAppState': result = getAllAppState(p); break;
      case 'saveSheetData': result = saveSheetData(p.sheetName, p.record); break;
      case 'saveBatch': result = saveBatchData(p.sheetName, p.records); break;
      case 'updateSheetData': result = updateSheetData(p.sheetName, p.record); break;
      case 'deleteSheetData': result = deleteSheetData(p.sheetName, p.record); break;
      case 'uploadFoto': result = uploadFoto(p); break;
      case 'logAktivitas': result = logAktivitas(p); break;
      case 'simpanAbsenGuru': result = simpanAbsenGuru(p); break;
      case 'updateAbsenGuru': result = updateAbsenGuru(p); break;
      case 'getKalenderGuru': result = getKalenderGuru(p); break;
      case 'getRekapGaji': result = getRekapGaji(p); break;
      case 'getAuditKeuangan': result = getAuditKeuangan(p); break;
      case 'getAuditIntegritasKeuangan': result = getAuditIntegritasKeuangan(p); break;
      case 'ping': result = { ok: true, time: new Date().toISOString() }; break;
      default: result = { error: 'Unknown action: ' + action };
    }

    return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ error: err.toString(), stack: err.stack })).setMimeType(ContentService.MimeType.JSON);
  }
}

function normalizeStudentName_(value) {
  return String(value || '').normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^m\s+/, 'muhammad ');
}

function canEditSheet_(role, sheetName) {
  const name = String(sheetName || '');
  if (['Akun','AuditKeuangan','MasterSantri','RekapGaji','LogAktivitas'].indexOf(name) > -1) return false;
  if (role === 'admin') return true;
  if (role === 'bendahara') return ['Data','KeuanganSantri','BukuKas','MasterKategori','FotoSantri','Pencapaian','AbsensiGuru'].indexOf(name) > -1;
  if (role === 'guru') return ['Data','AbsensiGuru'].indexOf(name) > -1;
  return false;
}

function canPerformAction_(session, action, payload) {
  const role = String(session.role || '').toLowerCase();
  const financeRoles = ['admin','bendahara'];
  if (action === 'logout' || action === 'getAllAppState' || action === 'logAktivitas') return true;
  if (action === 'getAuditKeuangan' || action === 'getAuditIntegritasKeuangan' || action === 'getRekapGaji') return financeRoles.indexOf(role) > -1;
  if (action === 'getKalenderGuru') return ['admin','bendahara','guru'].indexOf(role) > -1;
  if (action === 'simpanAbsenGuru' || action === 'updateAbsenGuru') return ['admin','bendahara','guru'].indexOf(role) > -1;
  if (action === 'uploadFoto') return financeRoles.indexOf(role) > -1;
  if (action === 'saveSheetData' || action === 'updateSheetData' || action === 'deleteSheetData' || action === 'saveBatch') {
    return canEditSheet_(role, payload.sheetName);
  }
  return false;
}

function validateRecord(sheetName, record) {
  const errors = [];
  if (record.nominal !== undefined && record.nominal !== '') {
    const n = parseFloat(record.nominal);
    if (isNaN(n)) errors.push('Nominal harus angka');
    else if (n < 0) errors.push('Nominal tidak boleh negatif');
    else if (n > 1000000000) errors.push('Nominal tidak wajar (>1 miliar)');
  }
  if (record.date) {
    const d = new Date(record.date);
    const limit = new Date();
    limit.setDate(limit.getDate() + 1);
    if (d > limit) errors.push('Tanggal tidak boleh masa depan');
  }
  if (record.points !== undefined && record.points !== '') {
    const p = parseFloat(record.points);
    if (!isNaN(p) && (p < -1000 || p > 1000)) errors.push('Poin di luar range wajar');
  }
  return errors;
}

function writeAudit(user, aksi, sheetName, recordId, dataLama, dataBaru) {
  try {
    const ss = SpreadsheetApp.openByUrl(SHEET_URL);
    const sheet = ss.getSheetByName('AuditKeuangan');
    if (!sheet) return;
    const id = "AUD_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
    sheet.appendRow([id, new Date().toISOString(), user || 'system', aksi, sheetName, recordId, JSON.stringify(dataLama || {}), JSON.stringify(dataBaru || {})]);
  } catch (e) {}
}


function dateKeyForAudit_(value) {
  if (value instanceof Date) return Utilities.formatDate(value, 'Asia/Jakarta', 'yyyy-MM-dd');
  return String(value || '').slice(0, 10);
}

function getAuditIntegritasKeuangan() {
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const suspects = [];
  const financeSheet = ss.getSheetByName('KeuanganSantri');
  const financeRows = financeSheet ? financeSheet.getDataRange().getValues() : [];
  const fh = financeRows.length ? financeRows[0] : [];
  const fi = function(name) { return fh.indexOf(name); };
  const groups = {};
  const iuranRows = [];
  for (let i = 1; i < financeRows.length; i++) {
    const name = normalizeStudentName_(financeRows[i][fi('child_name')]);
    const category = String(financeRows[i][fi('kategori')] || '').trim().toLowerCase();
    const date = dateKeyForAudit_(financeRows[i][fi('date')]);
    const amount = Number(financeRows[i][fi('nominal')]) || 0;
    const period = String(financeRows[i][fi('iuran_range')] || '').trim().toLowerCase();
    if (!name || !category || !date || !amount) continue;
    const key = [name, category, date, amount, period].join('|');
    if (!groups[key]) groups[key] = [];
    groups[key].push({
      record_id: financeRows[i][fi('record_id')],
      child_name: financeRows[i][fi('child_name')],
      kategori: financeRows[i][fi('kategori')],
      date: date, nominal: amount, iuran_range: financeRows[i][fi('iuran_range')]
    });
    if (category === 'iuran bulanan') iuranRows.push(groups[key][groups[key].length - 1]);
  }
  Object.keys(groups).forEach(function(key) {
    if (groups[key].length > 1) suspects.push({
      type: 'DUGAAN_DUPLIKAT', sheet: 'KeuanganSantri', count: groups[key].length,
      child_name: groups[key][0].child_name,
      detail: groups[key][0].kategori + ' ' + groups[key][0].date + ' Rp ' + groups[key][0].nominal.toLocaleString('id-ID'),
      records: groups[key]
    });
  });

  // Periksa entri Buku Kas yang benar-benar identik; hasil tetap berupa dugaan.
  const kasSheet = ss.getSheetByName('BukuKas');
  if (kasSheet && kasSheet.getLastRow() > 1) {
    const kv = kasSheet.getDataRange().getValues(), kh = kv[0];
    const ki = function(name) { return kh.indexOf(name); };
    const kasGroups = {};
    for (let i = 1; i < kv.length; i++) {
      const date = dateKeyForAudit_(kv[i][ki('date')]);
      const jenis = String(kv[i][ki('jenis')] || '').trim().toLowerCase();
      const kategori = String(kv[i][ki('kategori')] || '').trim().toLowerCase();
      const nominal = Number(kv[i][ki('nominal')]) || 0;
      const keterangan = String(kv[i][ki('keterangan')] || '').trim().toLowerCase();
      if (!date || !jenis || !nominal || !keterangan) continue;
      const key = [date, jenis, kategori, nominal, keterangan].join('|');
      if (!kasGroups[key]) kasGroups[key] = [];
      kasGroups[key].push({ record_id: kv[i][ki('record_id')], date: date, jenis: jenis, kategori: kategori, nominal: nominal, keterangan: keterangan });
    }
    Object.keys(kasGroups).forEach(function(key) {
      if (kasGroups[key].length > 1) suspects.push({
        type: 'DUGAAN_DUPLIKAT', sheet: 'BukuKas', count: kasGroups[key].length,
        detail: kasGroups[key][0].kategori + ' ' + kasGroups[key][0].date + ' Rp ' + kasGroups[key][0].nominal.toLocaleString('id-ID'),
        records: kasGroups[key]
      });
    });
  }

  return {
    sukses: true, data: suspects, jumlah: suspects.length,
    catatan: 'Hasil hanya dugaan dari kesamaan data yang sangat spesifik. Tidak ada transaksi yang dihapus atau diubah. Tidak ditemukannya transaksi otomatis bukan bukti bahwa pembayaran belum dibukukan secara manual.'
  };
}

function getAuditKeuangan(payload) {
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('AuditKeuangan');
  if (!sheet) return { sukses: true, data: [] };
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return { sukses: true, data: [] };
  const h = data[0];
  const out = [];
  const limit = payload.limit || 100;
  for (let i = data.length - 1; i >= 1 && out.length < limit; i--) {
    const o = {};
    for (let j = 0; j < h.length; j++) o[h[j]] = data[i][j];
    o.__backendId = o.record_id;
    out.push(o);
  }
  return { sukses: true, data: out };
}

function prosesLogin(username, password) {
  checkAndInitSheets();
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const akunSheet = ss.getSheetByName('Akun');
  const data = akunSheet.getDataRange().getValues();
  const userInput = String(username || '').trim();
  const passInput = String(password || '');
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0] || '').trim() !== userInput) continue;
    const stored = String(data[i][1] || '');
    const saltIndex = akunSheet.getRange(1, 1, 1, akunSheet.getLastColumn()).getValues()[0].indexOf('Password_Salt');
    const salt = saltIndex === -1 ? '' : String(data[i][saltIndex] || '');
    const storedIsHash = /^[a-f0-9]{64}$/i.test(stored);
    const valid = storedIsHash
      ? (salt ? hashPassword(passInput, salt) === stored.toLowerCase() : hashPasswordLegacy_(passInput) === stored.toLowerCase())
      : stored === passInput;
    if (!valid) continue;
    // Upgrade password lama/unsalted menjadi SHA-256 dengan salt acak saat login berhasil.
    const newSalt = salt || Utilities.getUuid();
    if (!storedIsHash || !salt) {
      akunSheet.getRange(i + 1, 2).setValue(hashPassword(passInput, newSalt));
      if (saltIndex !== -1) akunSheet.getRange(i + 1, saltIndex + 1).setValue(newSalt);
    }
    const role = data[i][2] || '';
    const namaTerkait = data[i][3] || '';
    return {
      sukses: true, username: data[i][0], role: role, nama_terkait: namaTerkait,
      token: createSession(data[i][0], role, namaTerkait)
    };
  }
  return { sukses: false, pesan: "Username atau password salah!" };
}

function simpanAbsenGuru(payload) {
  checkAndInitSheets();
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('AbsensiGuru');
  const r = payload.record;
  const today = r.date.split('T')[0];

  const rows = sheet.getDataRange().getValues();
  const h = rows[0];
  const idxDate = h.indexOf('date');
  const idxGuru = h.indexOf('guru');
  const idxSesi = h.indexOf('sesi');
  const idxP1p = h.indexOf('posisi_1_peran');
  const idxP1k = h.indexOf('posisi_1_kelas');
  const idxP2p = h.indexOf('posisi_2_peran');
  const idxP2k = h.indexOf('posisi_2_kelas');
  const idxPg = h.indexOf('pengganti_peran');

  const normGuru = function(s) { return (s || '').toString().toLowerCase().trim(); };
  const normVal = function(s) { return (s || '').toString().toLowerCase().trim(); };

  // ===== VALIDASI 1: Guru sudah absen sesi ini hari ini (case-insensitive) =====
  if (!r.force_override) {
    for (let i = 1; i < rows.length; i++) {
      const rowDateStr = (rows[i][idxDate] instanceof Date)
        ? rows[i][idxDate].toISOString().split('T')[0]
        : rows[i][idxDate].toString().split('T')[0];
      if (rowDateStr !== today) continue;
      if (rows[i][idxSesi] !== r.sesi) continue;
      if (normGuru(rows[i][idxGuru]) === normGuru(r.guru)) {
        return {
          sukses: false,
          error: 'SUDAH_ABSEN',
          message: r.guru + ' sudah absen ' + r.sesi + ' hari ini (baris ' + (i + 1) + '). Yakin mau absen lagi?'
        };
      }
    }
  }

  // ===== VALIDASI 2: Posisi sudah dipegang guru lain di sesi yang sama (case-insensitive) =====
  if (!r.force_override) {
    const usedPositions = new Set();
    for (let i = 1; i < rows.length; i++) {
      const rowDateStr = (rows[i][idxDate] instanceof Date)
        ? rows[i][idxDate].toISOString().split('T')[0]
        : rows[i][idxDate].toString().split('T')[0];
      if (rowDateStr !== today) continue;
      if (rows[i][idxSesi] !== r.sesi) continue;
      if (rows[i][idxP1p]) usedPositions.add(normVal(rows[i][idxP1p]) + '|' + normVal(rows[i][idxP1k]));
      if (rows[i][idxP2p]) usedPositions.add(normVal(rows[i][idxP2p]) + '|' + normVal(rows[i][idxP2k]));
      if (rows[i][h.indexOf('posisi_3_peran')]) usedPositions.add(normVal(rows[i][h.indexOf('posisi_3_peran')]) + '|' + normVal(rows[i][h.indexOf('posisi_3_kelas')]));
      if (rows[i][h.indexOf('posisi_4_peran')]) usedPositions.add(normVal(rows[i][h.indexOf('posisi_4_peran')]) + '|' + normVal(rows[i][h.indexOf('posisi_4_kelas')]));
    }
    const conflicts = [];
    if (r.posisi_1_peran && usedPositions.has(normVal(r.posisi_1_peran) + '|' + normVal(r.posisi_1_kelas))) {
      conflicts.push(r.posisi_1_peran + ' ' + (r.posisi_1_kelas || ''));
    }
    if (r.posisi_2_peran && usedPositions.has(normVal(r.posisi_2_peran) + '|' + normVal(r.posisi_2_kelas))) {
      conflicts.push(r.posisi_2_peran + ' ' + (r.posisi_2_kelas || ''));
    }
    if (conflicts.length > 0) {
      return {
        sukses: false,
        error: 'DUPLIKAT',
        konflik: conflicts,
        message: 'Posisi sudah dipegang guru lain: ' + conflicts.join(', ')
      };
    }
  }

  const t1 = parseInt(r.posisi_1_tarif) || 0;
  const t2 = parseInt(r.posisi_2_tarif) || 0;
  const t3 = parseInt(r.posisi_3_tarif) || 0;
  const t4 = parseInt(r.posisi_4_tarif) || 0;
  const tPengganti = parseInt(r.pengganti_tarif) || 0;
  const tPengganti2 = parseInt(r.pengganti_2_tarif) || 0;
  r.total_fee = t1 + t2 + t3 + t4 + tPengganti + tPengganti2;

  const recordId = r.record_id || "AG_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
  r.record_id = recordId;
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const rowData = headers.map(function(h) { return r[h] !== undefined ? r[h] : ''; });
  sheet.appendRow(rowData);
  return { sukses: true, record_id: recordId, total_fee: r.total_fee };
}
function updateAbsenGuru(payload) {
  checkAndInitSheets();
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('AbsensiGuru');
  const r = payload.record;
  const targetId = r.record_id || r.__backendId;

  if (!targetId) {
    // Tidak ada record_id → append baru
    return simpanAbsenGuru({ record: r, force_override: true });
  }

  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idI = headers.indexOf('record_id');
  if (idI === -1) return { sukses: false, error: 'Kolom record_id tidak ditemukan' };

  const today = (r.date || '').split('T')[0];
  const normGuru = function(s) { return (s || '').toString().toLowerCase().trim(); };
  const normVal = function(s) { return (s || '').toString().toLowerCase().trim(); };
  const idxDate = headers.indexOf('date');
  const idxGuru = headers.indexOf('guru');
  const idxSesi = headers.indexOf('sesi');

  // Cari baris target
  let targetRow = -1;
  for (let i = 1; i < data.length; i++) {
    if (data[i][idI] === targetId) {
      targetRow = i + 1;
      break;
    }
  }

  if (targetRow === -1) {
    // Record tidak ditemukan → append baru
    return simpanAbsenGuru({ record: r, force_override: true });
  }

  // VALIDASI: cek duplikat terhadap baris LAIN (bukan baris yang diedit)
  for (let i = 1; i < data.length; i++) {
    if (i + 1 === targetRow) continue; // skip baris sendiri
    const rowDateStr = (data[i][idxDate] instanceof Date)
      ? data[i][idxDate].toISOString().split('T')[0]
      : data[i][idxDate].toString().split('T')[0];
    if (rowDateStr !== today) continue;
    if (data[i][idxSesi] !== r.sesi) continue;
    if (normGuru(data[i][idxGuru]) === normGuru(r.guru)) {
      return {
        sukses: false,
        error: 'DUPLIKAT_LAIN',
        message: 'Sudah ada absen ' + r.guru + ' di ' + r.sesi + ' tanggal ini (baris ' + (i + 1) + '). Hapus yang lama dulu.'
      };
    }
  }

  const t1 = parseInt(r.posisi_1_tarif) || 0;
  const t2 = parseInt(r.posisi_2_tarif) || 0;
  const t3 = parseInt(r.posisi_3_tarif) || 0;
  const t4 = parseInt(r.posisi_4_tarif) || 0;
  const tPengganti = parseInt(r.pengganti_tarif) || 0;
  const tPengganti2 = parseInt(r.pengganti_2_tarif) || 0;
  r.total_fee = t1 + t2 + t3 + t4 + tPengganti + tPengganti2;

  r.record_id = targetId;
  const rowData = headers.map(function(h) { return r[h] !== undefined ? r[h] : ''; });

  sheet.getRange(targetRow, 1, 1, rowData.length).setValues([rowData]);
  return { sukses: true, record_id: targetId, total_fee: r.total_fee };
}
function getKalenderGuru(payload) {
  checkAndInitSheets();
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('AbsensiGuru');
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) return { sukses: true, data: [] };
  const h = rows[0];
  const iD = h.indexOf('date'), iG = h.indexOf('guru'), iS = h.indexOf('sesi');
  const iP1 = h.indexOf('posisi_1_peran'), iK1 = h.indexOf('posisi_1_kelas'), iT1 = h.indexOf('posisi_1_tarif');
  const iP2 = h.indexOf('posisi_2_peran'), iK2 = h.indexOf('posisi_2_kelas'), iT2 = h.indexOf('posisi_2_tarif');
  const iPu = h.indexOf('pengganti_untuk'), iPp = h.indexOf('pengganti_peran'), iPk = h.indexOf('pengganti_kelas'), iPt = h.indexOf('pengganti_tarif');
  const iTot = h.indexOf('total_fee');
  const gF = payload.guru || '', mF = payload.month || '';
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const rd = rows[i][iD].toString();
    if (gF && rows[i][iG] !== gF) continue;
    if (mF && !rd.startsWith(mF)) continue;
    out.push({
      date: rd, guru: rows[i][iG], sesi: rows[i][iS],
      posisi_1: rows[i][iP1] ? { peran: rows[i][iP1], kelas: rows[i][iK1], tarif: rows[i][iT1] } : null,
      posisi_2: rows[i][iP2] ? { peran: rows[i][iP2], kelas: rows[i][iK2], tarif: rows[i][iT2] } : null,
      pengganti: rows[i][iPu] ? { untuk: rows[i][iPu], peran: rows[i][iPp], kelas: rows[i][iPk], tarif: rows[i][iPt] } : null,
      total_fee: parseInt(rows[i][iTot]) || 0
    });
  }
  return { sukses: true, data: out };
}

function getRekapGaji(payload) {
  checkAndInitSheets();
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('AbsensiGuru');
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) return { sukses: true, totalSesi: 0, totalFee: 0, perPosisi: {}, sesiDetail: [] };
  const h = rows[0];
  const iD = h.indexOf('date'), iG = h.indexOf('guru'), iS = h.indexOf('sesi');
  const iP1 = h.indexOf('posisi_1_peran'), iK1 = h.indexOf('posisi_1_kelas'), iT1 = h.indexOf('posisi_1_tarif');
  const iP2 = h.indexOf('posisi_2_peran'), iK2 = h.indexOf('posisi_2_kelas'), iT2 = h.indexOf('posisi_2_tarif');
  const iPu = h.indexOf('pengganti_untuk'), iPp = h.indexOf('pengganti_peran'), iPk = h.indexOf('pengganti_kelas'), iPt = h.indexOf('pengganti_tarif');
  const gF = payload.guru || '', sD = payload.startDate || '', eD = payload.endDate || '';
  const perPosisi = {};
  const sesiDetail = [];
  let totalSesi = 0, totalFee = 0;
  for (let i = 1; i < rows.length; i++) {
    const rd = rows[i][iD].toString().split('T')[0];
    if (gF && rows[i][iG] !== gF) continue;
    if (sD && rd < sD) continue;
    if (eD && rd > eD) continue;
    totalSesi++;
    const p1 = { peran: rows[i][iP1], kelas: rows[i][iK1], tarif: parseInt(rows[i][iT1]) || 0 };
    const p2 = { peran: rows[i][iP2], kelas: rows[i][iK2], tarif: parseInt(rows[i][iT2]) || 0 };
    
    const iP3 = h.indexOf('posisi_3_peran'), iK3 = h.indexOf('posisi_3_kelas'), iT3 = h.indexOf('posisi_3_tarif');
    const iP4 = h.indexOf('posisi_4_peran'), iK4 = h.indexOf('posisi_4_kelas'), iT4 = h.indexOf('posisi_4_tarif');
    
    const p3 = iP3 !== -1 && rows[i][iP3] ? { peran: rows[i][iP3], kelas: rows[i][iK3], tarif: parseInt(rows[i][iT3]) || 0 } : { peran: '', tarif: 0 };
    const p4 = iP4 !== -1 && rows[i][iP4] ? { peran: rows[i][iP4], kelas: rows[i][iK4], tarif: parseInt(rows[i][iT4]) || 0 } : { peran: '', tarif: 0 };

    const pg = { untuk: rows[i][iPu], peran: rows[i][iPp], kelas: rows[i][iPk], tarif: parseInt(rows[i][iPt]) || 0 };
    
    const iPu2 = h.indexOf('pengganti_2_untuk'), iPp2 = h.indexOf('pengganti_2_peran'), iPk2 = h.indexOf('pengganti_2_kelas'), iPt2 = h.indexOf('pengganti_2_tarif');
    const pg2 = (iPu2 !== -1 && rows[i][iPu2]) ? { untuk: rows[i][iPu2], peran: rows[i][iPp2], kelas: rows[i][iPk2], tarif: parseInt(rows[i][iPt2]) || 0 } : { untuk: '', peran: '', tarif: 0 };

    const rowFee = p1.tarif + p2.tarif + p3.tarif + p4.tarif + pg.tarif + pg2.tarif;
    totalFee += rowFee;
    const addP = function(peran, tarif) {
      if (!peran) return;
      if (!perPosisi[peran]) perPosisi[peran] = { peran: peran, count: 0, total: 0 };
      perPosisi[peran].count++;
      perPosisi[peran].total += tarif;
    };
    addP(p1.peran, p1.tarif);
    addP(p2.peran, p2.tarif);
    addP(p3.peran, p3.tarif);
    addP(p4.peran, p4.tarif);
    if (pg.peran) addP('Guru Pengganti (' + pg.peran + ')', pg.tarif);
    if (pg2.peran) addP('Guru Pengganti 2 (' + pg2.peran + ')', pg2.tarif);
    sesiDetail.push({
      date: rd, sesi: rows[i][iS],
      posisi_1: p1.peran ? p1 : null,
      posisi_2: p2.peran ? p2 : null,
      pengganti: pg.peran ? pg : null,
      pengganti_2: pg2.peran ? pg2 : null,
      total: rowFee
    });
  }
  return { sukses: true, totalSesi: totalSesi, totalFee: totalFee, perPosisi: perPosisi, sesiDetail: sesiDetail };
}

function getAllAppState(payload) {
  const fetchAll = payload.fetchAll || false;
  const role = (payload.role || '').toLowerCase();
  const names = payload.names || [];
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const limitDate = new Date();
  limitDate.setMonth(limitDate.getMonth() - 2);

  function fetchData(sheetName, isFiltered, filterCol, allowedVals, forceAll) {
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet) return [];
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return [];
    const h = data[0];
    const result = [];
    const idI = h.indexOf('record_id');
    const dI = h.indexOf('date');
    const fI = h.indexOf(filterCol);
    const tI = h.indexOf('type');
    for (let i = 1; i < data.length; i++) {
      const rawD = data[i][dI];
      const rowType = tI !== -1 ? data[i][tI] : '';
      const isMaster = rowType.toString().includes('Master') || rowType.toString().includes('Aturan Poin');
      const rowD = (rawD instanceof Date) ? rawD : new Date(rawD);
      if (!fetchAll && !forceAll && !isMaster && rawD && rowD < limitDate) continue;
      if (isFiltered && fI !== -1 && allowedVals.length > 0) {
        const cv = normalizeStudentName_(data[i][fI]);
        let match = false;
        for (let k = 0; k < allowedVals.length; k++) {
          if (normalizeStudentName_(allowedVals[k]) === cv) { match = true; break; }
        }
        if (!match) continue;
      }
      const obj = {};
      for (let j = 0; j < h.length; j++) {
        let v = data[i][j];
        if (v instanceof Date) v = v.toISOString();
        obj[h[j]] = v;
      }
      if (!obj.record_id) {
        obj.record_id = 'ID_' + new Date().getTime() + '_' + i + Math.floor(Math.random() * 1000);
        if (idI !== -1) sheet.getRange(i + 1, idI + 1).setValue(obj.record_id);
      }
      obj.__backendId = obj.record_id;
      result.push(obj);
    }
    return result;
  }

  function fetchSimple(sheetName) {
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet) return [];
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return [];
    const h = data[0];
    const out = [];
    for (let i = 1; i < data.length; i++) {
      const obj = {};
      for (let j = 0; j < h.length; j++) {
        let v = data[i][j];
        if (v instanceof Date) v = v.toISOString();
        obj[h[j]] = v;
      }
      obj.__backendId = obj.record_id;
      out.push(obj);
    }
    return out;
  }

  const res = {};
  res.data = fetchData('Data', false, null, null, false);
  res.masterKategori = fetchSimple('MasterKategori');
  res.fotoSantri = fetchSimple('FotoSantri');
  res.pencapaian = fetchSimple('Pencapaian');

  if (role === 'bendahara' || role === 'admin') {
    res.keuSantri = fetchData('KeuanganSantri', false, null, null, true);
    res.bukuKas = fetchData('BukuKas', false, null, null, true);
    res.absensiGuru = fetchSimple('AbsensiGuru');
    res.logAktivitas = fetchSimple('LogAktivitas').slice(-100);
    const akunSheet = ss.getSheetByName('Akun');
    const kontakWali = {};
    if (akunSheet) {
      const akunData = akunSheet.getDataRange().getValues();
      for (let i = 1; i < akunData.length; i++) {
        if (akunData[i][2].toString().toLowerCase() === 'wali') {
          const arrNames = akunData[i][3].toString().split(',');
          const noHp = akunData[i][4] ? akunData[i][4].toString().trim() : '';
          arrNames.forEach(function(n) {
            const cName = n.trim();
            if (cName) {
              let s = cName.replace(/\s+/g, ' ').toLowerCase();
              if (s.startsWith('m ')) s = 'muhammad ' + s.substring(2);
              else if (s.startsWith('m. ')) s = 'muhammad ' + s.substring(3);
              const normalized = s.split(' ').map(function(w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
              kontakWali[normalized] = noHp;
            }
          });
        }
      }
    }
    res.kontakWali = kontakWali;
  } else if (role === 'wali') {
    res.keuSantri = fetchData('KeuanganSantri', true, 'child_name', names, true);
    res.bukuKas = [];
    res.absensiGuru = [];
    res.kontakWali = {};
  } else if (role === 'guru') {
    res.keuSantri = [];
    res.bukuKas = [];
    const gName = (payload.guru || '').toString().toLowerCase().trim();
    res.absensiGuru = fetchSimple('AbsensiGuru').filter(function(a) {
      return (a.guru || '').toString().toLowerCase().trim() === gName;
    });
    res.kontakWali = {};
  } else {
    res.keuSantri = [];
    res.bukuKas = [];
    res.absensiGuru = [];
    res.kontakWali = {};
  }
  return res;
}

function saveSheetData(sheetName, record) {
  checkAndInitSheets();
  record = record || {};
  setStudentIdForRecord_(sheetName, record);
  const errors = validateRecord(sheetName, record);
  if (errors.length > 0) return { error: 'VALIDASI', messages: errors };

  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return false;

  if (sheetName === 'Data' && record.type === 'Absensi' && record.child_name && record.date) {
    const today = record.date.split('T')[0];
    const data = sheet.getDataRange().getValues();
    const headers = data[0];
    const iChild = headers.indexOf('child_name');
    const iDate = headers.indexOf('date');
    const iType = headers.indexOf('type');
    const iRecordId = headers.indexOf('record_id');
    const iAttendance = headers.indexOf('attendance_status');
    for (let i = 1; i < data.length; i++) {
      const rowType = (data[i][iType] || '').toString();
      if (rowType !== 'Absensi') continue;
      const rowChild = (data[i][iChild] || '').toString().trim();
      if (rowChild !== record.child_name.trim()) continue;
      const rowDate = data[i][iDate];
      const rowDateStr = (rowDate instanceof Date) ? rowDate.toISOString().split('T')[0] : rowDate.toString().split('T')[0];
      if (rowDateStr === today) {
        return {
          error: 'DUPLIKAT_ABSENSI',
          message: 'Absen ' + record.child_name + ' tanggal ' + today + ' sudah ada (status: ' + (data[i][iAttendance] || '-') + ').',
          existing_record_id: data[i][iRecordId]
        };
      }
    }
  }

  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  if (!record.record_id) record.record_id = 'ID_' + new Date().getTime() + '_' + Math.floor(Math.random() * 10000);
  sheet.appendRow(headers.map(function(h) { return record[h] !== undefined ? record[h] : ''; }));
  if (sheetName === 'KeuanganSantri' || sheetName === 'BukuKas') {
    writeAudit(record.input_by || 'system', 'CREATE', sheetName, record.record_id, null, record);
  }
  return record.record_id;
}

function saveBatchData(sheetName, records) {
  checkAndInitSheets();
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return { sukses: false, error: 'Sheet tidak ditemukan' };
  if (!records || records.length === 0) return { sukses: false, error: 'Tidak ada data' };

  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const rows = [];
  const results = [];

  let existingData = null;
  let iChild = -1, iDate = -1, iType = -1, iAttendance = -1;
  if (sheetName === 'Data') {
    existingData = sheet.getDataRange().getValues();
    iChild = headers.indexOf('child_name');
    iDate = headers.indexOf('date');
    iType = headers.indexOf('type');
    iAttendance = headers.indexOf('attendance_status');
  }

  records.forEach(function(record, idx) {
    const errors = validateRecord(sheetName, record);
    if (errors.length > 0) {
      results.push({ ok: false, error: 'VALIDASI', messages: errors, name: record.child_name, index: idx });
      return;
    }

    if (sheetName === 'Data' && record.type === 'Absensi' && record.child_name && record.date && existingData) {
      const today = record.date.split('T')[0];
      const childName = record.child_name.trim();
      let dup = false;
      for (let i = 1; i < existingData.length; i++) {
        const rt = (existingData[i][iType] || '').toString();
        if (rt !== 'Absensi') continue;
        const rc = (existingData[i][iChild] || '').toString().trim();
        if (rc !== childName) continue;
        const rd = existingData[i][iDate];
        const rdStr = (rd instanceof Date) ? rd.toISOString().split('T')[0] : rd.toString().split('T')[0];
        if (rdStr === today) { dup = true; break; }
      }
      if (dup) {
        results.push({ ok: false, error: 'DUPLIKAT_ABSENSI', name: record.child_name, index: idx });
        return;
      }
    }

    setStudentIdForRecord_(sheetName, record);
    if (!record.record_id) record.record_id = 'ID_' + Date.now() + '_' + idx + '_' + Math.floor(Math.random() * 10000);
    rows.push(headers.map(function(h) { return record[h] !== undefined ? record[h] : ''; }));
    results.push({ ok: true, record_id: record.record_id, name: record.child_name, index: idx });
  });

  if (rows.length > 0) {
    const startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 1, rows.length, headers.length).setValues(rows);
  }

  return { sukses: true, results: results, saved: rows.length };
}

function updateSheetData(sheetName, record) {
  const errors = validateRecord(sheetName, record);
  if (errors.length > 0) return { error: 'VALIDASI', messages: errors };
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return false;
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const targetId = record.record_id || record.__backendId;
  const idI = headers.indexOf('record_id');
  if (idI === -1) return false;
  const ids = sheet.getRange(2, idI + 1, Math.max(1, sheet.getLastRow() - 1), 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (ids[i][0] === targetId) {
      const oldRow = sheet.getRange(i + 2, 1, 1, headers.length).getValues()[0];
      const oldObj = {};
      headers.forEach(function(h, j) { oldObj[h] = oldRow[j]; });
      const studentIdIndex = headers.indexOf('student_id');
      if (studentIdIndex !== -1 && record.student_id === undefined) record.student_id = oldRow[studentIdIndex];
      setStudentIdForRecord_(sheetName, record);
      if (sheetName === 'KeuanganSantri' || sheetName === 'BukuKas') {
        writeAudit(record.input_by || 'unknown', 'UPDATE', sheetName, targetId, oldObj, record);
      }
      sheet.getRange(i + 2, 1, 1, headers.length).setValues([headers.map(function(h) { return record[h] !== undefined ? record[h] : ''; })]);
      return true;
    }
  }
  return false;
}

function deleteSheetData(sheetName, record) {
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return false;
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const targetId = record.record_id || record.__backendId;
  const idI = headers.indexOf('record_id');
  if (idI === -1) return false;
  const ids = sheet.getRange(2, idI + 1, Math.max(1, sheet.getLastRow() - 1), 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (ids[i][0] === targetId) {
      if (sheetName === 'KeuanganSantri' || sheetName === 'BukuKas') {
        const oldRow = sheet.getRange(i + 2, 1, 1, headers.length).getValues()[0];
        const oldObj = {};
        headers.forEach(function(h, j) { oldObj[h] = oldRow[j]; });
        writeAudit(record.deleted_by || 'unknown', 'DELETE', sheetName, targetId, oldObj, null);
      }
      sheet.deleteRow(i + 2);
      return true;
    }
  }
  return false;
}

function uploadFoto(payload) {
  try {
    const fileName = payload.fileName;
    const base64 = payload.base64;
    const folderName = payload.folderName;
    const childName = payload.childName;
    const caption = payload.caption;
    const jenis = payload.jenis;

    const rootName = 'RQ_AnNuur_Foto';
    let rf = DriveApp.getFoldersByName(rootName);
    let rootFolder = rf.hasNext() ? rf.next() : DriveApp.createFolder(rootName);
    let sf = rootFolder.getFoldersByName(folderName || 'Umum');
    let subFolder = sf.hasNext() ? sf.next() : rootFolder.createFolder(folderName || 'Umum');

    const blob = Utilities.newBlob(Utilities.base64Decode(base64), 'image/jpeg', fileName);
    const file = subFolder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

    const fileId = file.getId();
    const thumbUrl = 'https://drive.google.com/thumbnail?id=' + fileId + '&sz=w400';

    const ss = SpreadsheetApp.openByUrl(SHEET_URL);
    if (jenis === 'pencapaian') {
      const sheet = ss.getSheetByName('Pencapaian');
      const id = 'PC_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
      const studentId = resolveStudentId_(childName, '');
      sheet.appendRow([id, childName, new Date().toISOString(), 'foto', caption || '', fileId, thumbUrl, caption || '', studentId]);
      return { sukses: true, url: thumbUrl, driveId: fileId };
    } else {
      const sheet = ss.getSheetByName('FotoSantri');
      const id = 'FT_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
      const data = sheet.getDataRange().getValues();
      const h = data[0];
      const nIdx = h.indexOf('child_name');
      for (let i = data.length - 1; i >= 1; i--) {
        if (data[i][nIdx] === childName) sheet.deleteRow(i + 1);
      }
      const studentId = resolveStudentId_(childName, '');
      sheet.appendRow([id, childName, fileId, thumbUrl, new Date().toISOString(), studentId]);
      return { sukses: true, url: thumbUrl, driveId: fileId };
    }
  } catch (err) {
    return { sukses: false, error: err.toString() };
  }
}

function logAktivitas(payload) {
  try {
    const ss = SpreadsheetApp.openByUrl(SHEET_URL);
    const sheet = ss.getSheetByName('LogAktivitas');
    if (!sheet) return { ok: false };
    const id = 'LOG_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    sheet.appendRow([id, new Date().toISOString(), payload.user || '', payload.aksi || '', payload.sheet || '', payload.detail || '']);
    return { ok: true };
  } catch (err) {
    return { ok: false };
  }
}

/* ==========================================================
   IDENTITAS SANTRI PERMANEN
   Nama tetap dipakai untuk tampilan; student_id menjadi kunci teknis.
   Migrasi lama hanya menghubungkan nama + lembaga yang dapat dipetakan.
   ========================================================== */
function resolveStudentId_(childName, unit) {
  const nameKey = normalizeStudentName_(childName);
  if (!nameKey) return '';
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('MasterSantri');
  if (!sheet || sheet.getLastRow() <= 1) return '';
  const rows = sheet.getDataRange().getValues();
  const h = rows[0];
  const iId = h.indexOf('student_id');
  const iName = h.indexOf('normalized_name');
  const iUnit = h.indexOf('unit');
  const matches = [];
  for (let i = 1; i < rows.length; i++) {
    if (normalizeStudentName_(rows[i][iName]) !== nameKey) continue;
    if (unit && iUnit !== -1 && normalizeStudentName_(rows[i][iUnit]) !== normalizeStudentName_(unit)) continue;
    if (rows[i][iId]) matches.push(String(rows[i][iId]));
  }
  const unique = Array.from(new Set(matches));
  return unique.length === 1 ? unique[0] : '';
}

function setStudentIdForRecord_(sheetName, record) {
  if (!record || !record.child_name || record.student_id) return;
  const allowed = ['Data','KeuanganSantri','FotoSantri','Pencapaian'];
  if (allowed.indexOf(sheetName) === -1) return;
  let id = resolveStudentId_(record.child_name, record.unit || '');
  // Baris Data dengan type kosong adalah pendaftaran/master santri.
  // Pastikan nama + lembaga belum terdaftar sebelum membuat ID baru.
  if (!id && sheetName === 'Data' && !String(record.type || '').trim()) {
    const ss = SpreadsheetApp.openByUrl(SHEET_URL);
    const master = ss.getSheetByName('MasterSantri');
    if (master) {
      const all = master.getDataRange().getValues(), mh = all[0];
      const ni = mh.indexOf('normalized_name'), ui = mh.indexOf('unit');
      const matches = all.slice(1).filter(function(row) {
        return normalizeStudentName_(row[ni]) === normalizeStudentName_(record.child_name) &&
          normalizeStudentName_(row[ui]) === normalizeStudentName_(record.unit || '');
      });
      if (matches.length === 0) {
        const idCol = 'SAN_' + Utilities.getUuid().replace(/-/g, '').substring(0, 16).toUpperCase();
        master.appendRow([idCol, record.child_name, normalizeStudentName_(record.child_name), record.unit || '', record.kelas || '', true, new Date().toISOString(), new Date().toISOString()]);
        id = idCol;
      }
    }
  }
  record.student_id = id || '';
}

function previewMigrasiIDSantri() {
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const dataSheet = ss.getSheetByName('Data');
  if (!dataSheet) return { ok: false, message: 'Sheet Data tidak ditemukan' };
  const rows = dataSheet.getDataRange().getValues();
  const h = rows[0];
  const iName = h.indexOf('child_name'), iUnit = h.indexOf('unit'), iType = h.indexOf('type');
  const groups = {};
  for (let i = 1; i < rows.length; i++) {
    const name = normalizeStudentName_(rows[i][iName]);
    if (!name || String(rows[i][iType] || '').trim()) continue;
    const unit = normalizeStudentName_(rows[i][iUnit]);
    const key = name + '|' + unit;
    if (!groups[key]) groups[key] = { name: rows[i][iName], unit: rows[i][iUnit], rows: 0 };
    groups[key].rows++;
  }
  const counts = {};
  ['Data','KeuanganSantri','FotoSantri','Pencapaian'].forEach(function(sheetName) {
    const sh = ss.getSheetByName(sheetName);
    if (!sh || sh.getLastRow() <= 1) { counts[sheetName] = 0; return; }
    const vals = sh.getDataRange().getValues(), hh = vals[0], ni = hh.indexOf('child_name');
    counts[sheetName] = vals.slice(1).filter(function(row) { return !!normalizeStudentName_(row[ni]); }).length;
  });
  return {
    ok: true,
    jumlahIdentitasDitemukan: Object.keys(groups).length,
    estimasiDataSantri: counts,
    catatan: 'Pratinjau saja. Tidak ada data yang diubah. Baris yang tidak cocok dengan tepat satu nama + lembaga akan dibiarkan tanpa ID.'
  };
}

function migrasiIDSantri() {
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const master = ss.getSheetByName('MasterSantri');
  const dataSheet = ss.getSheetByName('Data');
  if (!master || !dataSheet) throw new Error('Jalankan checkAndInitSheets terlebih dahulu.');
  const masterValues = master.getDataRange().getValues();
  const mh = masterValues[0];
  const mId = mh.indexOf('student_id'), mName = mh.indexOf('normalized_name'), mUnit = mh.indexOf('unit');
  const idByKey = {};
  const addMaster = function(name, unit, kelas) {
    const nameKey = normalizeStudentName_(name), unitKey = normalizeStudentName_(unit);
    if (!nameKey) return '';
    const key = nameKey + '|' + unitKey;
    if (idByKey[key]) return idByKey[key];
    let existing = '';
    for (let i = 1; i < masterValues.length; i++) {
      if (normalizeStudentName_(masterValues[i][mName]) === nameKey &&
          normalizeStudentName_(masterValues[i][mUnit]) === unitKey && masterValues[i][mId]) {
        existing = String(masterValues[i][mId]); break;
      }
    }
    const id = existing || ('SAN_' + Utilities.getUuid().replace(/-/g, '').substring(0, 16).toUpperCase());
    if (!existing) {
      master.appendRow([id, name, nameKey, unit || '', kelas || '', true, new Date().toISOString(), new Date().toISOString()]);
      masterValues.push([id, name, nameKey, unit || '', kelas || '', true, new Date().toISOString(), new Date().toISOString()]);
    }
    idByKey[key] = id;
    return id;
  };
  const dataValues = dataSheet.getDataRange().getValues(), dh = dataValues[0];
  const dn = dh.indexOf('child_name'), du = dh.indexOf('unit'), dt = dh.indexOf('type'), di = dh.indexOf('student_id');
  for (let i = 1; i < dataValues.length; i++) {
    if (dn !== -1 && du !== -1 && dt !== -1 && !String(dataValues[i][dt] || '').trim() && dataValues[i][dn]) {
      addMaster(dataValues[i][dn], dataValues[i][du], dataValues[i][dh.indexOf('kelas')]);
    }
  }
  const idByName = {};
  Object.keys(idByKey).forEach(function(key) {
    const nameKey = key.split('|')[0];
    if (!idByName[nameKey]) idByName[nameKey] = [];
    idByName[nameKey].push(idByKey[key]);
  });
  let updated = {};
  ['Data','KeuanganSantri','FotoSantri','Pencapaian'].forEach(function(sheetName) {
    const sh = ss.getSheetByName(sheetName);
    if (!sh || sh.getLastRow() <= 1) { updated[sheetName] = 0; return; }
    const vals = sh.getDataRange().getValues(), hh = vals[0];
    const ni = hh.indexOf('child_name'), ui = hh.indexOf('unit'), si = hh.indexOf('student_id');
    if (ni === -1 || si === -1) { updated[sheetName] = 0; return; }
    let count = 0;
    for (let i = 1; i < vals.length; i++) {
      if (vals[i][si] || !vals[i][ni]) continue;
      const nameKey = normalizeStudentName_(vals[i][ni]);
      const unitKey = ui !== -1 ? normalizeStudentName_(vals[i][ui]) : '';
      let id = unitKey ? idByKey[nameKey + '|' + unitKey] : '';
      if (!id && idByName[nameKey] && idByName[nameKey].length === 1) id = idByName[nameKey][0];
      if (id) { sh.getRange(i + 1, si + 1).setValue(id); count++; }
    }
    updated[sheetName] = count;
  });
  return { ok: true, updated: updated, message: 'ID santri ditambahkan tanpa menghapus atau mengubah nama/nominal transaksi.' };
}

/* ==========================================================
   BACKUP OTOMATIS KE GOOGLE DRIVE
   Pasang trigger satu kali dari Apps Script setelah memberi izin.
   ========================================================== */
function buatBackupHarian() {
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const file = DriveApp.getFileById(ss.getId());
  const folderName = 'RQ_AnNuur_Backup';
  const folders = DriveApp.getFoldersByName(folderName);
  const folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(folderName);
  const stamp = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd_HH-mm-ss');
  const copy = file.makeCopy('Backup_RQ_AnNuur_' + stamp, folder);
  return { ok: true, fileId: copy.getId(), name: copy.getName() };
}

function pasangBackupOtomatis() {
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function(trigger) {
    if (trigger.getHandlerFunction() === 'buatBackupHarian') ScriptApp.deleteTrigger(trigger);
  });
  ScriptApp.newTrigger('buatBackupHarian').timeBased().everyDays(1).atHour(23).inTimezone('Asia/Jakarta').create();
  return 'Backup otomatis harian dipasang sekitar pukul 23.00 WIB. Beri izin Google Drive saat diminta.';
}

function gantiPasswordAkun(username, newPassword) {
  const user = String(username || '').trim();
  const pass = String(newPassword || '');
  if (!user || pass.length < 12) throw new Error('Username wajib diisi dan password minimal 12 karakter.');
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('Akun');
  if (!sheet) throw new Error('Sheet Akun tidak ditemukan.');
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const iUser = headers.indexOf('Username'), iPass = headers.indexOf('Password'), iSalt = headers.indexOf('Password_Salt');
  if (iUser === -1 || iPass === -1 || iSalt === -1) throw new Error('Kolom akun belum lengkap. Jalankan checkAndInitSheets.');
  const values = sheet.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][iUser] || '').trim() !== user) continue;
    const salt = Utilities.getUuid();
    sheet.getRange(i + 1, iPass + 1).setValue(hashPassword(pass, salt));
    sheet.getRange(i + 1, iSalt + 1).setValue(salt);
    return 'Password akun ' + user + ' berhasil diperbarui dalam bentuk hash bersalt.';
  }
  throw new Error('Username tidak ditemukan.');
}

function buatAkunAdminPertama() {
  // Ganti dua nilai berikut sebelum menjalankan fungsi ini pada instalasi baru.
  const username = 'admin';
  const password = 'GANTI_DENGAN_PASSWORD_KUAT_MINIMAL_12_KARAKTER';
  if (password.indexOf('GANTI_') === 0 || password.length < 12) throw new Error('Isi password admin kuat terlebih dahulu di fungsi ini.');
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('Akun');
  if (!sheet || sheet.getLastRow() > 1) throw new Error('Akun hanya dapat dibuat bila belum ada akun.');
  const salt = Utilities.getUuid();
  sheet.appendRow([username, hashPassword(password, salt), 'Admin', '', '', salt]);
  return 'Akun admin pertama dibuat.';
}


function cleanupDuplikatAbsenGuru() {
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('AbsensiGuru');
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return 'Tidak ada data';
  const headers = data[0];
  const iDate = headers.indexOf('date');
  const iGuru = headers.indexOf('guru');
  const iSesi = headers.indexOf('sesi');
  const iRecId = headers.indexOf('record_id');

  const seen = {};
  const rowsToDelete = [];

  for (let i = 1; i < data.length; i++) {
    const rawDate = data[i][iDate];
    const dateStr = (rawDate instanceof Date) ? rawDate.toISOString().split('T')[0] : rawDate.toString().split('T')[0];
    const guru = (data[i][iGuru] || '').toString().toLowerCase().trim();
    const sesi = (data[i][iSesi] || '').toString().trim();
    const key = dateStr + '|' + guru + '|' + sesi;
    if (seen[key]) {
      rowsToDelete.push(i + 1);
    } else {
      seen[key] = data[i][iRecId];
    }
  }

  rowsToDelete.sort(function(a, b) { return b - a; });
  rowsToDelete.forEach(function(rowNum) { sheet.deleteRow(rowNum); });
  return 'Dihapus ' + rowsToDelete.length + ' baris duplikat dari AbsensiGuru';
}