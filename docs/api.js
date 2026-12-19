/* ==========================================================
   API LAYER v5.4 — dengan saveBatch
   ========================================================== */
const GAS_URL = 'https://script.google.com/macros/s/AKfycbwfoH9YKufkEz_mbJnI6H-0TTiBCyZS2Ube34UxR_ROHWqyjyXPDKUd6E-Lus-yEzie/exec';

// Muat pustaka tambahan hanya ketika fiturnya benar-benar digunakan.
// Promise disimpan agar beberapa menu yang meminta pustaka sama tidak mengunduhnya berulang.
const mutabaahExternalScriptLoads = new Map();

window.loadExternalScriptOnce = function(url) {
  const source = String(url || '').trim();
  if (!source) return Promise.reject(new Error('Alamat pustaka kosong.'));
  if (mutabaahExternalScriptLoads.has(source)) return mutabaahExternalScriptLoads.get(source);

  const promise = new Promise(function(resolve, reject) {
    const script = document.createElement('script');
    script.src = source;
    script.async = true;
    script.onload = function() { resolve(script); };
    script.onerror = function() {
      script.remove();
      reject(new Error('Pustaka tambahan gagal dimuat.'));
    };
    document.head.appendChild(script);
  }).catch(function(error) {
    mutabaahExternalScriptLoads.delete(source);
    throw error;
  });

  mutabaahExternalScriptLoads.set(source, promise);
  return promise;
};

window.ensureChartLibrary = function() {
  if (typeof window.Chart === 'function') return Promise.resolve(window.Chart);
  return window.loadExternalScriptOnce('https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js')
    .then(function() { return window.Chart; });
};

window.ensureConfettiLibrary = function() {
  if (typeof window.confetti === 'function') return Promise.resolve(window.confetti);
  return window.loadExternalScriptOnce('https://cdn.jsdelivr.net/npm/canvas-confetti@1.9.0/dist/confetti.browser.min.js')
    .then(function() { return window.confetti; });
};

window.ensurePdfLibrary = function() {
  if (typeof window.html2pdf === 'function') return Promise.resolve(window.html2pdf);
  return window.loadExternalScriptOnce('https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js')
    .then(function() { return window.html2pdf; });
};

function getToken() {
  try {
    const s = JSON.parse(localStorage.getItem('mutabaah_session') || 'null');
    return s && s.token ? s.token : '';
  } catch (e) { return ''; }
}

async function gasCall(action, payload) {
  payload = payload || {};
  const body = Object.assign({ action: action, token: getToken() }, payload);
  const res = await fetch(GAS_URL, {
    method: 'POST',
    mode: 'cors',               // <-- Tambahan pengaman
    credentials: 'omit',        // <-- Tambahan pengaman (jangan kirim cookie)
    headers: { 
      'Content-Type': 'text/plain;charset=utf-8',
      'Origin': 'https://dhanmarsjacka33-cmd.github.io'
    },
    body: JSON.stringify(body),
    redirect: 'follow'
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const json = await res.json();
  if (json && json.error === 'SESSION_INVALID') {
    localStorage.removeItem('mutabaah_session');
    if (window.showToast) window.showToast('Sesi habis, silakan login ulang.', 'error');
    setTimeout(function() { location.reload(); }, 1500);
    throw new Error('SESSION_INVALID');
  }
  return json;
}

window.gas = {
  login: function(u, p) { return gasCall('login', { username: u, password: p }); },
  logout: function() { return gasCall('logout', {}); },
  getAllAppState: function(p) { return gasCall('getAllAppState', p); },
  saveSheetData: function(s, r) { return gasCall('saveSheetData', { sheetName: s, record: r }); },
  saveBatch: function(s, r) { return gasCall('saveBatch', { sheetName: s, records: r }); },
  updateSheetData: function(s, r) { return gasCall('updateSheetData', { sheetName: s, record: r }); },
  deleteSheetData: function(s, r) { return gasCall('deleteSheetData', { sheetName: s, record: r }); },
  uploadFoto: function(p) { return gasCall('uploadFoto', p); },
  logAktivitas: function(p) { return gasCall('logAktivitas', p); },
  simpanAbsenGuru: function(p) { return gasCall('simpanAbsenGuru', p); },
  updateAbsenGuru: function(p) { return gasCall('updateAbsenGuru', p); },
  getKalenderGuru: function(p) { return gasCall('getKalenderGuru', p); },
  getRekapGaji: function(p) { return gasCall('getRekapGaji', p); },
  getAuditKeuangan: function(p) { return gasCall('getAuditKeuangan', p); },
  getTpqGrades: function(p) { return gasCall('getTpqGrades', p); },
  saveTpqGrades: function(p) { return gasCall('saveTpqGrades', p); }
};

window.showLoading = function(text, percent) {
  const el = document.getElementById('loading-overlay');
  const txt = document.getElementById('loading-text');
  const bar = document.getElementById('loading-bar');
  const pct = document.getElementById('loading-percent');
  if (el) {
    el.classList.remove('is-hidden');
    if (txt) txt.textContent = text || 'Memuat...';
  }
  if (typeof percent === 'number') {
    if (bar) bar.style.width = percent + '%';
    if (pct) pct.textContent = percent + '%';
  } else {
    if (bar) bar.style.width = '30%';
    if (pct) pct.textContent = '';
  }
};

window.updateLoading = function(percent, text) {
  const bar = document.getElementById('loading-bar');
  const pct = document.getElementById('loading-percent');
  const txt = document.getElementById('loading-text');
  if (bar) bar.style.width = percent + '%';
  if (pct) pct.textContent = percent + '%';
  if (txt && text) txt.textContent = text;
};

window.hideLoading = function() {
  const el = document.getElementById('loading-overlay');
  if (el) el.classList.add('is-hidden');
  const bar = document.getElementById('loading-bar');
  if (bar) bar.style.width = '0%';
};

window.showToast = function(msg, type, dur) {
  type = type || 'success';
  dur = dur || 2500;
  const c = document.getElementById('toast-container');
  if (!c) return;
  const icons = { success: '✅', error: '⚠️', info: 'ℹ️' };
  const el = document.createElement('div');
  el.className = 'toast-item ' + type;
  el.innerHTML = '<span style="font-size:1.2rem">' + (icons[type] || '💬') + '</span><span>' + msg + '</span>';
  c.appendChild(el);
  setTimeout(function() {
    el.classList.add('hide');
    setTimeout(function() { el.remove(); }, 300);
  }, dur);
};

window.fireConfetti = function(big) {
  if (typeof window.confetti !== 'function') {
    window.ensureConfettiLibrary().then(function() {
      window.fireConfetti(big);
    }).catch(function() {
      // Efek visual opsional tidak boleh mengganggu proses utama aplikasi.
    });
    return;
  }

  const playConfetti = window.confetti;
  const colors = ['#FFD166', '#06d6a0', '#06AED5', '#FF6B6B', '#A8E06E', '#B794F6'];
  playConfetti({ particleCount: big ? 120 : 60, spread: big ? 100 : 70, origin: { y: 0.7 }, colors: colors });
  if (big) {
    setTimeout(function() {
      playConfetti({ particleCount: 60, angle: 60, spread: 55, origin: { x: 0, y: 0.8 }, colors: colors });
    }, 200);
    setTimeout(function() {
      playConfetti({ particleCount: 60, angle: 120, spread: 55, origin: { x: 1, y: 0.8 }, colors: colors });
    }, 200);
  }
};

window.SOUND_ENABLED = localStorage.getItem('sound_enabled') !== 'false';

window.playSound = function(type) {
  type = type || 'success';
  if (!window.SOUND_ENABLED) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const notes = type === 'success' ? [523.25, 659.25, 783.99] : type === 'error' ? [392.00, 329.63] : [523.25, 659.25];
    notes.forEach(function(f, i) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g);
      g.connect(ctx.destination);
      o.frequency.value = f;
      o.type = 'sine';
      const t = ctx.currentTime + i * 0.09;
      g.gain.setValueAtTime(0.12, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      o.start(t);
      o.stop(t + 0.35);
    });
  } catch (e) {}
};

window.vibrate = function(p) {
  if (navigator.vibrate) navigator.vibrate(p || [30, 20, 30]);
};

window.celebrate = function(msg, opts) {
  opts = opts || {};
  const c = opts.confetti !== false;
  const s = opts.sound !== false;
  const v = opts.vibrate !== false;
  const big = opts.big === true;
  if (msg) window.showToast(msg, 'success');
  if (c) window.fireConfetti(big);
  if (s) window.playSound('success');
  if (v) window.vibrate();
};