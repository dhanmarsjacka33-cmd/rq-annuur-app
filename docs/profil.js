(function() {
  'use strict';

  const byId = function(id) { return document.getElementById(id); };
  const norm = function(value) { return window.RQUtils ? window.RQUtils.normalizeName(value) : String(value || '').trim(); };
  const role = function() { return String(activeUser.role || '').toLowerCase(); };
  const dateText = function(value) {
    if (!value) return '-';
    const date = new Date(value);
    return isNaN(date.getTime()) ? String(value) : date.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
  };
  const escape = function(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function(c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  const sameName = function(a, b) { return norm(a).toLowerCase() === norm(b).toLowerCase(); };

  function visibleStudentNames() {
    const names = new Map();
    (records || []).forEach(function(row) {
      if (row.child_name && String(row.child_name).trim()) names.set(norm(row.child_name), row.child_name);
    });
    (recordsKeu || []).forEach(function(row) {
      if (row.child_name && String(row.child_name).trim()) names.set(norm(row.child_name), row.child_name);
    });
    if (role() === 'wali') {
      const allowed = String(activeUser.nama_terkait || '').split(',').map(norm).filter(Boolean);
      return Array.from(names.values()).filter(function(name) {
        return allowed.some(function(n) { return sameName(name, n); });
      }).sort(function(a, b) { return a.localeCompare(b, 'id'); });
    }
    return Array.from(names.values()).sort(function(a, b) { return a.localeCompare(b, 'id'); });
  }

  function getStudentMaster(name) {
    return (records || []).find(function(row) {
      return row.child_name && sameName(row.child_name, name) && !String(row.type || '').trim();
    }) || null;
  }

  function belongsToStudent(row, name, studentId) {
    if (!row || !row.child_name) return false;
    if (studentId && row.student_id) return String(row.student_id) === String(studentId);
    return sameName(row.child_name, name);
  }

  function openProfile() {
    populateProfileNames();
    if (window.showScreen) window.showScreen('profil-santri-screen');
    const select = byId('profil-santri-select');
    if (select && select.value) renderProfile(select.value);
  }
  window.openSantriProfile = openProfile;

  function populateProfileNames(filter) {
    const select = byId('profil-santri-select');
    if (!select) return;
    const query = norm(filter || '').toLowerCase();
    const previous = select.value;
    const names = visibleStudentNames().filter(function(name) {
      return !query || norm(name).toLowerCase().indexOf(query) > -1;
    });
    select.innerHTML = '<option value="">Pilih santri...</option>' + names.map(function(name) {
      return '<option value="' + escape(name) + '">' + escape(name) + '</option>';
    }).join('');
    if (names.indexOf(previous) > -1) select.value = previous;
    if (!select.value && names.length === 1) select.value = names[0];
    if (select.value) renderProfile(select.value);
  }

  function statCard(label, value, icon) {
    return '<div class="rounded-xl border p-3" style="background:var(--card);border-color:var(--border)">' +
      '<div class="text-[10px] font-bold" style="color:var(--text-muted)">' + icon + ' ' + label + '</div>' +
      '<div class="text-xl font-extrabold mt-1">' + escape(value) + '</div></div>';
  }

  function renderProfile(name) {
    const target = byId('profil-santri-content');
    if (!target || !name) return;
    const master = getStudentMaster(name);
    const studentId = master && master.student_id ? String(master.student_id) : '';
    const studentRows = (records || []).filter(function(row) { return belongsToStudent(row, name, studentId); });
    const financeVisible = ['admin','bendahara','wali'].indexOf(role()) > -1;
    const financeRows = financeVisible ? (recordsKeu || []).filter(function(row) { return belongsToStudent(row, name, studentId); }) : [];
    const setoran = studentRows.filter(function(row) { return /setoran/i.test(String(row.type || '')); });
    const attendance = studentRows.filter(function(row) { return String(row.type || '').toLowerCase() === 'absensi'; });
    const poin = studentRows.filter(function(row) { return /poin/i.test(String(row.type || '')); })
      .reduce(function(total, row) { return total + (Number(row.points) || 0); }, 0);
    const tabungan = financeRows.reduce(function(total, row) {
      const category = String(row.kategori || '').trim();
      const amount = Number(row.nominal) || 0;
      if (category === 'Tabungan Masuk') return total + amount;
      if (category === 'Tarik Tabungan') return total - amount;
      return total;
    }, 0);
    const lastSetoran = setoran.map(function(row) { return new Date(row.date); })
      .filter(function(date) { return !isNaN(date.getTime()); })
      .sort(function(a, b) { return b - a; })[0] || null;
    const daysSince = lastSetoran ? Math.floor((Date.now() - lastSetoran.getTime()) / 86400000) : null;
    const photos = (recordsFoto || []).filter(function(row) { return belongsToStudent(row, name, studentId); });
    const achievements = (recordsPencapaian || []).filter(function(row) { return belongsToStudent(row, name, studentId); });
    const sortedRows = studentRows.slice().sort(function(a, b) {
      return new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime();
    }).slice(0, 8);
    const financeSorted = financeRows.slice().sort(function(a, b) {
      return new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime();
    }).slice(0, 5);
    const unit = (master && master.unit) || (studentRows.find(function(row) { return row.unit; }) || {}).unit || '-';
    const kelas = (master && master.kelas) || (studentRows.find(function(row) { return row.kelas; }) || {}).kelas || '-';
    const photo = photos.length ? photos[photos.length - 1].url : '';
    const fallbackInitial = escape(String(name).charAt(0).toUpperCase());
    const recentHtml = sortedRows.length ? sortedRows.map(function(row) {
      const detail = [row.subject, row.jilid_number ? 'Jilid ' + row.jilid_number : '', row.page_from ? 'Hal. ' + row.page_from : '', row.attendance_status || '', row.points_note || ''].filter(Boolean).join(' · ');
      return '<div class="rounded-lg border p-3" style="background:var(--card);border-color:var(--border)"><div class="flex justify-between gap-2"><b class="text-xs">' + escape(row.type || 'Aktivitas') + '</b><span class="text-[10px]" style="color:var(--text-muted)">' + dateText(row.date) + '</span></div><p class="text-[11px] mt-1">' + escape(detail || row.status || '-') + '</p></div>';
    }).join('') : '<p class="text-xs" style="color:var(--text-muted)">Belum ada aktivitas di rentang data yang dimuat.</p>';
    const financeHtml = financeVisible
      ? '<div class="rounded-2xl border p-4 space-y-2" style="background:var(--card);border-color:var(--border)"><h3 class="font-extrabold text-sm">💳 Ringkasan Keuangan</h3>' +
        '<div class="flex justify-between text-xs"><span>Saldo tabungan</span><b>Rp ' + tabungan.toLocaleString('id-ID') + '</b></div>' +
        (financeSorted.length ? financeSorted.map(function(row) {
          return '<div class="flex justify-between gap-2 border-t pt-2 text-[10px]" style="border-color:var(--border)"><span>' + escape(row.kategori || 'Transaksi') + ' · ' + dateText(row.date) + '</span><b>Rp ' + (Number(row.nominal) || 0).toLocaleString('id-ID') + '</b></div>';
        }).join('') : '<p class="text-[10px]" style="color:var(--text-muted)">Belum ada transaksi keuangan yang termuat.</p>') + '</div>'
      : '';
    const statusSetoran = daysSince === null
      ? '<span class="rounded-lg px-3 py-2 text-[10px] font-bold" style="background:#fff0f0;color:#b42318">Belum ada setoran pada data yang dimuat</span>'
      : daysSince >= 7
        ? '<span class="rounded-lg px-3 py-2 text-[10px] font-bold" style="background:#fff0f0;color:#b42318">Belum setor selama ' + daysSince + ' hari</span>'
        : '<span class="rounded-lg px-3 py-2 text-[10px] font-bold" style="background:#e7f7ef;color:#087a61">Setoran terakhir ' + dateText(lastSetoran) + '</span>';
    const hasLegacyRows = studentRows.some(function(row) { return !row.student_id; });
    const legacyNote = studentId && hasLegacyRows
      ? '<p class="text-[10px] mt-2" style="color:var(--text-muted)">Sebagian riwayat lama belum memiliki ID; riwayat itu ditampilkan berdasarkan kecocokan nama.</p>' : '';
    target.innerHTML =
      '<div class="rounded-2xl border p-4" style="background:var(--card);border-color:var(--border)">' +
        '<div class="flex items-center gap-3">' +
          (photo ? '<img src="' + escape(photo) + '" alt="Foto ' + escape(name) + '" class="w-16 h-16 rounded-2xl object-cover">' : '<div class="w-16 h-16 rounded-2xl flex items-center justify-center text-2xl font-extrabold" style="background:#e7f7ef;color:#087a61">' + fallbackInitial + '</div>') +
          '<div class="min-w-0 flex-1"><h2 class="font-extrabold text-base">' + escape(name) + '</h2><p class="text-xs mt-1" style="color:var(--text-muted)">' + escape(unit) + ' · Kelas ' + escape(kelas) + '</p><p class="text-[10px] mt-1" style="color:var(--text-muted)">ID Santri: ' + (studentId ? '<b>' + escape(studentId) + '</b>' : 'Belum dimigrasikan') + '</p></div>' +
        '</div><div class="mt-3">' + statusSetoran + '</div>' + legacyNote +
      '</div>' +
      '<div class="grid grid-cols-2 gap-2">' +
        statCard('Total Setoran', setoran.length, '📖') +
        statCard('Total Poin', poin.toLocaleString('id-ID'), '⭐') +
        statCard('Catatan Absensi', attendance.length, '✅') +
        (financeVisible ? statCard('Saldo Tabungan', 'Rp ' + tabungan.toLocaleString('id-ID'), '🪙') : statCard('Pencapaian', achievements.length, '🏅')) +
      '</div>' +
      (financeVisible ? financeHtml : '') +
      '<div class="rounded-2xl border p-4 space-y-2" style="background:var(--card);border-color:var(--border)"><h3 class="font-extrabold text-sm">📚 Riwayat Aktivitas</h3>' + recentHtml + '</div>' +
      '<div class="rounded-2xl border p-4" style="background:var(--card);border-color:var(--border)"><h3 class="font-extrabold text-sm mb-1">🏅 Pencapaian</h3><p class="text-xs">' + (achievements.length ? achievements.length + ' catatan pencapaian/foto tersedia.' : 'Belum ada catatan pencapaian.') + '</p></div>';
  }

  function initRecentStudentSearch() {
    const childSelect = byId('mutabaah-child-select');
    const searchInput = byId('mutabaah-child-search');
    const recentBox = byId('mutabaah-recent-students');
    if (!childSelect || !searchInput || !recentBox) return;
    const storageKey = function() { return 'rq_recent_students_' + String(activeUser.username || 'guest').replace(/[^a-z0-9_-]/gi, '_'); };
    function applyFilter() {
      const query = norm(searchInput.value).toLowerCase();
      Array.from(childSelect.options).forEach(function(option) {
        if (!option.value) { option.hidden = false; return; }
        option.hidden = !!query && norm(option.textContent).toLowerCase().indexOf(query) === -1;
      });
    }
    function renderRecent() {
      let list = [];
      try { list = JSON.parse(localStorage.getItem(storageKey()) || '[]'); } catch (err) {}
      recentBox.innerHTML = list.slice(0, 5).map(function(name) {
        return '<button type="button" data-recent-student="' + escape(name) + '" class="rounded-full border px-3 py-1 text-[10px] font-bold" style="background:var(--card);border-color:var(--border)">' + escape(name) + '</button>';
      }).join('');
    }
    searchInput.addEventListener('input', applyFilter);
    childSelect.addEventListener('change', function() {
      if (!childSelect.value) return;
      let list = [];
      try { list = JSON.parse(localStorage.getItem(storageKey()) || '[]'); } catch (err) {}
      list = [childSelect.value].concat(list.filter(function(item) { return !sameName(item, childSelect.value); })).slice(0, 5);
      localStorage.setItem(storageKey(), JSON.stringify(list));
      renderRecent();
    });
    recentBox.addEventListener('click', function(event) {
      const button = event.target.closest('[data-recent-student]');
      if (!button) return;
      const name = button.dataset.recentStudent;
      const option = Array.from(childSelect.options).find(function(item) { return sameName(item.value, name); });
      if (!option) {
        window.showToast('Santri tersebut tidak ada pada lembaga/kelas yang dipilih.', 'info');
        return;
      }
      searchInput.value = '';
      applyFilter();
      childSelect.value = option.value;
      childSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    if (typeof MutationObserver !== 'undefined') {
      const observer = new MutationObserver(function() { applyFilter(); });
      observer.observe(childSelect, { childList: true });
    }
    ['mutabaah-unit','mutabaah-kelas'].forEach(function(id) {
      const element = byId(id);
      if (element) element.addEventListener('change', function() { setTimeout(applyFilter, 150); });
    });
    renderRecent();
  }

  function initAuditIntegrity() {
    const button = byId('btn-audit-integritas');
    const list = byId('audit-integritas-list');
    if (!button || !list) return;
    button.addEventListener('click', async function() {
      button.disabled = true;
      button.textContent = 'Memeriksa...';
      list.innerHTML = '<p class="text-xs">Sedang memeriksa transaksi...</p>';
      try {
        const result = await window.gas.getAuditIntegritasKeuangan();
        if (!result || !result.sukses) throw new Error('Pemeriksaan tidak berhasil.');
        if (!result.data || !result.data.length) {
          list.innerHTML = '<div class="rounded-xl border p-3 text-xs" style="background:var(--card);border-color:var(--border)">Tidak ditemukan dugaan duplikat berdasarkan kriteria pemeriksaan ini. Ini bukan jaminan bahwa semua kesalahan sudah tidak ada.</div>';
        } else {
          list.innerHTML = result.data.map(function(item) {
            const recordsText = (item.records || []).map(function(row) {
              return '<div class="flex justify-between gap-2 text-[10px] border-t pt-1 mt-1" style="border-color:var(--border)"><span>' + escape(row.record_id || '-') + ' · ' + escape(row.date || '') + '</span><b>Rp ' + (Number(row.nominal) || 0).toLocaleString('id-ID') + '</b></div>';
            }).join('');
            return '<div class="rounded-xl border p-3" style="background:var(--card);border-color:var(--border)"><div class="flex justify-between gap-2"><b class="text-xs">⚠️ Dugaan duplikat · ' + escape(item.sheet) + '</b><span class="text-[10px]">' + Number(item.count || 0) + ' baris</span></div><p class="text-xs mt-1">' + escape(item.child_name || item.detail || '') + '</p><p class="text-[10px] mt-1" style="color:var(--text-muted)">' + escape(item.detail || '') + '</p>' + recordsText + '</div>';
          }).join('');
        }
        if (result.catatan) list.insertAdjacentHTML('beforeend', '<p class="text-[10px] mt-2" style="color:var(--text-muted)">' + escape(result.catatan) + '</p>');
      } catch (error) {
        list.innerHTML = '<p class="text-xs text-red-500">Pemeriksaan gagal: ' + escape(error.message) + '</p>';
      } finally {
        button.disabled = false;
        button.textContent = '🔎 Periksa Transaksi';
      }
    });
  }

  document.addEventListener('DOMContentLoaded', function() {
    const openBtn = byId('open-profil-santri');
    if (openBtn) openBtn.addEventListener('click', openProfile);
    const profileSelect = byId('profil-santri-select');
    const profileSearch = byId('profil-santri-search');
    if (profileSelect) profileSelect.addEventListener('change', function() { renderProfile(profileSelect.value); });
    if (profileSearch) profileSearch.addEventListener('input', function() { populateProfileNames(profileSearch.value); });
    initRecentStudentSearch();
    initAuditIntegrity();
  });
})();
