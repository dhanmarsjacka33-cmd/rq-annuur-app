(function () {
  'use strict';

  var subjects = [
    { key: 'aqidah', group: 'Materi Dasar', label: 'Aqidah' },
    { key: 'fiqih', group: 'Materi Dasar', label: 'Fiqih' },
    { key: 'siroh', group: 'Materi Dasar', label: 'Siroh' },
    { key: 'doa_adab_harian', group: 'Materi Dasar', label: 'Doa & Adab Harian' },
    { key: 'bahasa_arab', group: 'Materi Dasar', label: 'Bahasa Arab' },
    { key: 'tahsinul_kitabah', group: 'Materi Dasar', label: 'Tahsinul Kitabah' },
    { key: 'tahsinul_quran', group: 'Materi Dasar', label: "Tahsinul Qur'an" },
    { key: 'tahsinul_ibadah', group: 'Materi Dasar', label: 'Tahsinul Ibadah' },
    { key: 'hafalan_doa_harian', group: 'Hafalan', label: 'Doa Harian' },
    { key: 'hafalan_al_quran', group: 'Hafalan', label: "Al-Qur'an" },
    { key: 'hafalan_hadits', group: 'Hafalan', label: 'Hadits' }
  ];

  function toLetter(value) {
    if (value === '' || value === null || value === undefined) return '';
    if (typeof value === 'string' && value.trim() === '') return '';
    var score = Number(value);
    if (!Number.isFinite(score) || score < 0 || score > 100) return '';
    return score >= 90 ? 'A' : score >= 70 ? 'B' : score >= 50 ? 'C' : 'D';
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { subjects: subjects.slice(), toLetter: toLetter };
  }
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  window.TpqGradeTools = { subjects: subjects.slice(), toLetter: toLetter };

  function byId(id) { return document.getElementById(id); }
  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function showStatus(id, message, isError) {
    var node = byId(id);
    if (!node) return;
    node.textContent = message || '';
    node.style.color = isError ? '#b42318' : 'var(--text-muted)';
  }
  function notify(message, type) {
    if (window.showToast) window.showToast(message, type || 'success');
    else window.alert(message);
  }
  function periodFrom(prefix) {
    return {
      kelas: byId(prefix + '-kelas').value,
      semester: byId(prefix + '-semester').value,
      tahun_ajaran: byId(prefix + '-year').value.trim()
    };
  }
  function defaultAcademicYear() {
    var now = new Date();
    var year = now.getFullYear();
    var start = now.getMonth() >= 6 ? year : year - 1;
    return start + '/' + (start + 1);
  }
  function validPeriod(period) {
    return /^[A-C]$/.test(period.kelas) &&
      /^[12]$/.test(period.semester) &&
      /^\d{4}\/\d{4}$/.test(period.tahun_ajaran);
  }
  function apiError(result) {
    return result && (result.message || result.pesan || result.error) || 'Permintaan tidak berhasil.';
  }

  var modalData = null;
  var selectedReportStudent = null;
  var inputBusy = false;
  var reportClassOriginalHtml = null;

  function modalSetOpen(open) {
    var modal = byId('modal-nilai-tpq');
    if (!modal) return;
    if (open) {
      modal.classList.remove('is-hidden');
      modal.style.display = 'flex';
    } else {
      modal.classList.add('is-hidden');
      modal.style.display = 'none';
    }
  }

  function renderInputSubjects(student) {
    var container = byId('tpq-grade-inputs');
    if (!container) return;
    if (!student) {
      container.innerHTML = '<p class="text-xs text-center py-4" style="color:var(--text-muted)">Pilih santri untuk mengisi nilai.</p>';
      return;
    }
    var saved = student.nilai || {};
    var html = '';
    ['Materi Dasar', 'Hafalan'].forEach(function (group) {
      html += '<section class="rounded-xl border p-3" style="border-color:var(--border)">';
      html += '<h4 class="font-extrabold text-xs mb-2">' + escapeHtml(group.toUpperCase()) + '</h4>';
      subjects.filter(function (subject) { return subject.group === group; }).forEach(function (subject) {
        var row = saved[subject.key] || {};
        var score = row.nilai_angka === null || row.nilai_angka === undefined ? '' : row.nilai_angka;
        var letter = toLetter(score);
        html += '<div class="tpq-grade-subject">';
        html += '<label for="tpq-score-' + subject.key + '">' + escapeHtml(subject.label) + '</label>';
        html += '<div class="tpq-grade-score-wrap">';
        html += '<input class="tpq-grade-score" id="tpq-score-' + subject.key + '" data-subject="' + subject.key + '" type="number" inputmode="decimal" min="0" max="100" step="any" placeholder="0–100" value="' + escapeHtml(score) + '">';
        html += '<span class="tpq-grade-letter" id="tpq-letter-' + subject.key + '">' + (letter || '—') + '</span>';
        html += '</div></div>';
      });
      html += '</section>';
    });
    container.innerHTML = html;
    container.querySelectorAll('.tpq-grade-score').forEach(function (input) {
      input.addEventListener('input', function () {
        var letterNode = byId('tpq-letter-' + input.dataset.subject);
        if (letterNode) letterNode.textContent = toLetter(input.value) || '—';
        input.setCustomValidity(input.value === '' || toLetter(input.value) ? '' : 'Masukkan angka 0 sampai 100.');
      });
    });
  }

  async function loadInputRoster(keepStudentId) {
    var status = 'tpq-grade-status';
    var select = byId('tpq-grade-student');
    var saveButton = byId('tpq-grade-save');
    if (!select || !window.gas || !window.gas.getTpqGrades) return;
    var period = periodFrom('tpq-grade');
    if (!validPeriod(period)) {
      showStatus(status, 'Periksa kelas, semester, dan tahun ajaran (contoh 2026/2027).', true);
      select.innerHTML = '<option value="">Periode belum valid</option>';
      renderInputSubjects(null);
      return;
    }
    if (saveButton) saveButton.disabled = true;
    renderInputSubjects(null);
    showStatus(status, 'Memuat daftar santri TPQ…');
    select.innerHTML = '<option value="">Memuat…</option>';
    try {
      var result = await window.gas.getTpqGrades(period);
      if (!result || !result.success) throw new Error(apiError(result));
      modalData = result;
      var previous = keepStudentId || select.value;
      select.innerHTML = '<option value="">Pilih santri…</option>' + result.students.map(function (student) {
        return '<option value="' + escapeHtml(student.student_id) + '">' + escapeHtml(student.nama) + '</option>';
      }).join('');
      if (previous && result.students.some(function (student) { return student.student_id === previous; })) {
        select.value = previous;
      } else if (result.students.length === 1) {
        select.value = result.students[0].student_id;
      }
      var warnings = [];
      if (result.excludedWithoutStudentId) warnings.push(result.excludedWithoutStudentId + ' santri tanpa student_id');
      if (result.excludedUnverifiedIdentity) warnings.push(result.excludedUnverifiedIdentity + ' identitas belum terverifikasi');
      showStatus(status, result.students.length + ' santri terverifikasi.' +
        (warnings.length ? ' Tidak ditampilkan: ' + warnings.join(', ') + '. Minta Bendahara memeriksa identitas.' : ''));
      renderInputSubjects(result.students.find(function (student) { return student.student_id === select.value; }) || null);
    } catch (error) {
      modalData = null;
      select.innerHTML = '<option value="">Daftar santri gagal dimuat</option>';
      renderInputSubjects(null);
      showStatus(status, error.message || 'Gagal memuat daftar santri.', true);
    } finally {
      if (saveButton) saveButton.disabled = false;
    }
  }

  async function saveInputGrades() {
    if (inputBusy) return;
    var period = periodFrom('tpq-grade');
    var studentId = byId('tpq-grade-student').value;
    if (!validPeriod(period)) return showStatus('tpq-grade-status', 'Periksa kelas, semester, dan tahun ajaran.', true);
    if (!studentId) return showStatus('tpq-grade-status', 'Pilih santri terlebih dahulu.', true);
    var scores = {};
    var invalid = null;
    byId('tpq-grade-inputs').querySelectorAll('.tpq-grade-score').forEach(function (input) {
      if (input.value === '') return;
      var letter = toLetter(input.value);
      if (!letter) invalid = input;
      else scores[input.dataset.subject] = Number(input.value);
    });
    if (invalid) {
      invalid.focus();
      return showStatus('tpq-grade-status', 'Semua nilai harus berupa angka 0–100.', true);
    }
    if (!Object.keys(scores).length) {
      return showStatus('tpq-grade-status', 'Isi minimal satu nilai. Kolom kosong tidak mengubah nilai yang sudah tersimpan.', true);
    }
    var button = byId('tpq-grade-save');
    inputBusy = true;
    if (button) { button.disabled = true; button.textContent = 'Menyimpan…'; }
    showStatus('tpq-grade-status', 'Menyimpan nilai…');
    try {
      var result = await window.gas.saveTpqGrades(Object.assign({}, period, {
        student_id: studentId,
        scores: scores
      }));
      if (!result || !result.success) throw new Error(apiError(result));
      var conversionSummary = (result.konversi || []).map(function (item) {
        return item.mapel + ': ' + item.nilai_angka + ' → ' + item.nilai_huruf;
      }).join(' · ');
      showStatus('tpq-grade-status', result.message + ' ' + conversionSummary);
      notify(result.message + ' (' + result.saved + ' mata pelajaran)', 'success');
      await loadInputRoster(studentId);
    } catch (error) {
      showStatus('tpq-grade-status', error.message || 'Nilai gagal disimpan.', true);
      notify(error.message || 'Nilai gagal disimpan.', 'error');
    } finally {
      inputBusy = false;
      if (button) { button.disabled = false; button.textContent = '💾 Simpan Nilai Santri'; }
    }
  }

  function bindInputModal() {
    var openButton = byId('open-nilai-tpq');
    if (openButton) openButton.addEventListener('click', function () {
      byId('tpq-grade-year').value = byId('tpq-grade-year').value || defaultAcademicYear();
      modalSetOpen(true);
      loadInputRoster('');
    });
    var closeButton = byId('tpq-grade-close');
    if (closeButton) closeButton.addEventListener('click', function () { modalSetOpen(false); });
    var modal = byId('modal-nilai-tpq');
    if (modal) modal.addEventListener('click', function (event) {
      if (event.target === modal) modalSetOpen(false);
    });
    ['tpq-grade-kelas', 'tpq-grade-semester', 'tpq-grade-year'].forEach(function (id) {
      var node = byId(id);
      if (node) node.addEventListener('change', function () { loadInputRoster(''); });
    });
    var studentSelect = byId('tpq-grade-student');
    if (studentSelect) studentSelect.addEventListener('change', function () {
      var student = modalData && modalData.students.find(function (item) { return item.student_id === studentSelect.value; });
      renderInputSubjects(student || null);
    });
    var saveButton = byId('tpq-grade-save');
    if (saveButton) saveButton.addEventListener('click', saveInputGrades);
  }

  function reportPeriod() {
    return {
      kelas: byId('report-kelas').value,
      semester: byId('report-tpq-semester').value,
      tahun_ajaran: byId('report-tpq-year').value.trim()
    };
  }

  async function loadReportRoster() {
    var childSelect = byId('report-child');
    var period = reportPeriod();
    selectedReportStudent = null;
    byId('report-output').classList.add('is-hidden');
    byId('raport-mutabaah-output').classList.remove('is-hidden');
    byId('raport-tpq-output').classList.add('is-hidden');
    if (!childSelect || !window.gas || !window.gas.getTpqGrades) return;
    if (!validPeriod(period)) {
      childSelect.innerHTML = '<option value="">Periode belum valid</option>';
      return;
    }
    childSelect.innerHTML = '<option value="">Memuat santri…</option>';
    try {
      var result = await window.gas.getTpqGrades(period);
      if (!result || !result.success) throw new Error(apiError(result));
      childSelect.innerHTML = '<option value="">Pilih santri…</option>' + result.students.map(function (student) {
        return '<option value="' + escapeHtml(student.student_id) + '">' + escapeHtml(student.nama) + '</option>';
      }).join('');
      if (!result.students.length) {
        childSelect.innerHTML = '<option value="">Tidak ada santri terverifikasi di kelas ini</option>';
      }
    } catch (error) {
      childSelect.innerHTML = '<option value="">Daftar santri tidak tersedia</option>';
      showStatus('tpq-grade-status', error.message, true);
    }
  }

  function setReportMode() {
    var isTpq = byId('report-unit').value === 'TPQ';
    var periodFields = byId('report-tpq-period-fields');
    var dateRange = byId('report-date-range');
    var classSelect = byId('report-kelas');
    if (periodFields) periodFields.classList.toggle('is-hidden', !isTpq);
    if (dateRange) dateRange.classList.toggle('is-hidden', isTpq);
    if (isTpq) {
      byId('report-output').classList.add('is-hidden');
      byId('raport-mutabaah-output').classList.remove('is-hidden');
      byId('raport-tpq-output').classList.add('is-hidden');
      selectedReportStudent = null;
    } else {
      byId('raport-mutabaah-output').classList.remove('is-hidden');
      byId('raport-tpq-output').classList.add('is-hidden');
      selectedReportStudent = null;
    }
    if (!classSelect) return;
    if (isTpq) {
      if (reportClassOriginalHtml === null) reportClassOriginalHtml = classSelect.innerHTML;
      classSelect.innerHTML = '<option value="A">A</option><option value="B">B</option><option value="C">C</option>';
      if (!['A', 'B', 'C'].includes(classSelect.value)) classSelect.value = 'A';
      if (!byId('report-tpq-year').value) byId('report-tpq-year').value = defaultAcademicYear();
      loadReportRoster();
    } else if (reportClassOriginalHtml !== null) {
      classSelect.innerHTML = reportClassOriginalHtml;
      reportClassOriginalHtml = null;
    }
    if (!isTpq && typeof window.updateReportChildList === 'function') {
      window.updateReportChildList();
    }
  }

  function renderTpcRows(targetId, group, grades) {
    var target = byId(targetId);
    if (!target) return;
    target.innerHTML = subjects.filter(function (subject) { return subject.group === group; }).map(function (subject) {
      var grade = grades[subject.key];
      var letter = grade && grade.nilai_huruf ? grade.nilai_huruf : '—';
      return '<tr><td>' + escapeHtml(subject.label) + '</td><td>' + escapeHtml(letter) + '</td></tr>';
    }).join('');
  }

  async function generateTpqReport() {
    var studentId = byId('report-child').value;
    var period = reportPeriod();
    if (!validPeriod(period)) return notify('Periksa kelas, semester, dan tahun ajaran.', 'error');
    if (!studentId) return notify('Pilih santri TPQ terlebih dahulu.', 'error');
    notify('Memuat rapor TPQ…', 'info');
    try {
      var result = await window.gas.getTpqGrades(Object.assign({}, period, { student_id: studentId }));
      if (!result || !result.success) throw new Error(apiError(result));
      var student = result.students && result.students[0];
      if (!student) throw new Error('Santri tidak ditemukan pada periode ini.');
      selectedReportStudent = student;
      byId('report-output').classList.remove('is-hidden');
      byId('raport-mutabaah-output').classList.add('is-hidden');
      byId('raport-tpq-output').classList.remove('is-hidden');
      byId('tpq-raport-name').textContent = student.nama;
      byId('tpq-raport-class').textContent = 'TPQ ' + period.kelas;
      byId('tpq-raport-semester').textContent = period.semester === '1' ? '1 (SATU)' : '2 (DUA)';
      byId('tpq-raport-year').textContent = period.tahun_ajaran;
      renderTpcRows('tpq-raport-basic-body', 'Materi Dasar', student.nilai || {});
      renderTpcRows('tpq-raport-hafalan-body', 'Hafalan', student.nilai || {});
      notify('Rapor TPQ berhasil ditampilkan.', 'success');
    } catch (error) {
      notify(error.message || 'Rapor TPQ gagal dimuat.', 'error');
    }
  }

  function installReportHandlers() {
    var unit = byId('report-unit');
    var classSelect = byId('report-kelas');
    var semester = byId('report-tpq-semester');
    var year = byId('report-tpq-year');
    if (unit) unit.addEventListener('change', setReportMode);
    if (classSelect) classSelect.addEventListener('change', function () {
      if (unit.value === 'TPQ') loadReportRoster();
    });
    if (semester) semester.addEventListener('change', loadReportRoster);
    if (year) year.addEventListener('change', loadReportRoster);

    var reportChild = byId('report-child');
    if (reportChild) reportChild.addEventListener('change', function () {
      if (unit.value !== 'TPQ') return;
      selectedReportStudent = null;
      byId('report-output').classList.add('is-hidden');
      byId('raport-tpq-output').classList.add('is-hidden');
      byId('raport-mutabaah-output').classList.remove('is-hidden');
    });

    var generateButton = byId('generate-report-btn');
    if (generateButton) generateButton.addEventListener('click', function (event) {
      if (unit.value !== 'TPQ') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      generateTpqReport();
    }, true);

    var downloadButton = byId('btn-download-raport');
    if (downloadButton) downloadButton.addEventListener('click', function (event) {
      if (unit.value !== 'TPQ') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!selectedReportStudent) return notify('Tampilkan rapor TPQ terlebih dahulu.', 'error');
      var button = downloadButton;
      var original = button.innerHTML;
      button.disabled = true;
      button.textContent = 'Memproses PDF…';
      var opt = {
        margin: 0.35,
        filename: 'Raport_TPQ_' + selectedReportStudent.nama.replace(/\s+/g, '_') + '.pdf',
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true },
        jsPDF: { unit: 'in', format: 'a4', orientation: 'portrait' }
      };
      window.ensurePdfLibrary().then(function () {
        return window.html2pdf().set(opt).from(byId('raport-cetak')).save();
      }).catch(function (error) {
        notify('Gagal mengunduh PDF: ' + error.message, 'error');
      }).finally(function () {
        button.disabled = false;
        button.innerHTML = original;
      });
    }, true);
  }

  document.addEventListener('DOMContentLoaded', function () {
    bindInputModal();
    installReportHandlers();
    setReportMode();
  });
})();