const ACHIEVEMENTS_META = [
  { id: 'first_session',  icon: '🏅', name: 'סשן ראשון',       desc: 'השלמת את הסשן הראשון שלך' },
  { id: 'clean_session',  icon: '🧠', name: 'ריכוז מושלם',     desc: 'סשן שלם ללא ניסיון גישה לאתר חסום' },
  { id: 'marathon',       icon: '⏱️', name: 'מרתון',           desc: 'סשן אחד של 3+ שעות' },
  { id: 'personal_best',  icon: '💎', name: 'שיא אישי',        desc: 'שברת את שיא הסשן הארוך ביותר' },
  { id: 'streak_3',       icon: '🔥', name: 'רצף 3 ימים',      desc: 'למדת 3 ימים ברצף' },
  { id: 'streak_7',       icon: '🌟', name: 'שבוע מלא',        desc: 'למדת 7 ימים ברצף' },
  { id: 'hundred_hours',  icon: '📚', name: '100 שעות',        desc: 'הגעת ל-100 שעות לימוד מצטברות' },
];

let selectedTabIds = new Set();
let allTabs = [];
let timerInterval = null;

// ── Init ──────────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('statsBtn').addEventListener('click', showStats);
  document.getElementById('selectAllBtn').addEventListener('click', selectAll);
  document.getElementById('clearAllBtn').addEventListener('click', clearAll);
  document.getElementById('startBtn').addEventListener('click', startSession);
  document.getElementById('stopBtn').addEventListener('click', stopSession);
  document.getElementById('backBtn').addEventListener('click', showSetup);

  // Read state from storage first (reliable even if service worker is sleeping)
  chrome.storage.session.get('focusState', (data) => {
    const saved = data.focusState;
    if (saved?.active) {
      showActive(saved);
      startPolling();
    } else {
      showSetup();
      loadTabs();
    }
  });
});

// ── Views ─────────────────────────────────────────────────────────────────────

function showSetup() {
  document.getElementById('setupView').style.display = 'block';
  document.getElementById('activeView').style.display = 'none';
  document.getElementById('statsView').style.display = 'none';
  stopPolling();
}

function showActive(state) {
  document.getElementById('setupView').style.display = 'none';
  document.getElementById('activeView').style.display = 'block';
  document.getElementById('statsView').style.display = 'none';
  renderActive(state);
}

function showStats() {
  document.getElementById('setupView').style.display = 'none';
  document.getElementById('activeView').style.display = 'none';
  document.getElementById('statsView').style.display = 'block';
  loadStats();
}

// ── Tab loading ───────────────────────────────────────────────────────────────

function loadTabs() {
  chrome.tabs.query({ currentWindow: true }, (tabs) => {
    allTabs = tabs.filter(t => t.url && !t.url.startsWith('chrome') && !t.url.startsWith('chrome-extension'));
    selectedTabIds = new Set(allTabs.map(t => t.id)); // select all by default
    renderTabs();
  });
}

function renderTabs() {
  const list = document.getElementById('tabsList');
  if (allTabs.length === 0) {
    list.innerHTML = '<div style="opacity:0.4;font-size:13px;padding:8px;">אין כרטיסיות פתוחות</div>';
    return;
  }
  list.innerHTML = '';
  allTabs.forEach(tab => {
    const selected = selectedTabIds.has(tab.id);
    const div = document.createElement('div');
    div.className = 'tab-item' + (selected ? ' selected' : '');
    div.dataset.tabId = tab.id;

    const favicon = tab.favIconUrl
      ? `<img class="tab-favicon" src="${tab.favIconUrl}" onerror="this.style.display='none'">`
      : `<div class="tab-favicon"></div>`;

    div.innerHTML = `
      ${favicon}
      <div class="tab-title">${escHtml(tab.title || tab.url)}</div>
      <div class="tab-check">${selected ? '✓' : ''}</div>
    `;
    div.addEventListener('click', () => toggleTab(tab.id, div));
    list.appendChild(div);
  });
}

function toggleTab(tabId, el) {
  if (selectedTabIds.has(tabId)) {
    selectedTabIds.delete(tabId);
    el.classList.remove('selected');
    el.querySelector('.tab-check').textContent = '';
  } else {
    selectedTabIds.add(tabId);
    el.classList.add('selected');
    el.querySelector('.tab-check').textContent = '✓';
  }
}

function selectAll() {
  selectedTabIds = new Set(allTabs.map(t => t.id));
  renderTabs();
}

function clearAll() {
  selectedTabIds.clear();
  renderTabs();
}

// ── Session control ───────────────────────────────────────────────────────────

function startSession() {
  const whitelist = allTabs
    .filter(t => selectedTabIds.has(t.id))
    .map(t => { try { return new URL(t.url).hostname; } catch { return null; } })
    .filter(Boolean);

  // Always allow the extension's own blocked page
  whitelist.push('chrome-extension');

  chrome.runtime.sendMessage({ type: 'START_SESSION', whitelist }, () => {
    chrome.runtime.sendMessage({ type: 'GET_STATE' }, (res) => {
      showActive(res.state);
      startPolling();
    });
  });
}

function stopSession() {
  chrome.runtime.sendMessage({ type: 'STOP_SESSION' }, (res) => {
    stopPolling();
    if (res?.summary) showSessionSummary(res.summary);
    else showSetup();
  });
}

// ── Active view rendering ─────────────────────────────────────────────────────

function renderActive(state) {
  const mins = String(Math.floor(state.secondsLeft / 60)).padStart(2, '0');
  const secs = String(state.secondsLeft % 60).padStart(2, '0');
  const labels = { work: 'לימוד 📖', shortBreak: 'הפסקה קצרה ☕', longBreak: 'הפסקה גדולה 🌿' };
  document.getElementById('activePhase').textContent = labels[state.phase] || '';
  document.getElementById('activeTime').textContent = `${mins}:${secs}`;
  document.getElementById('statWork').textContent = Math.floor(state.totalWorkSeconds / 60);
  document.getElementById('statBlocked').textContent = state.blockedAttempts;

  // Cycle dots: 3 work blocks per cycle
  const dots = document.getElementById('cycleDots').children;
  for (let i = 0; i < 3; i++) {
    dots[i].className = 'cycle-dot';
    if (i < state.blockCount) dots[i].classList.add('done');
    else if (i === state.blockCount && state.phase === 'work') dots[i].classList.add('current');
  }
}

function startPolling() {
  stopPolling();
  timerInterval = setInterval(() => {
    chrome.storage.session.get('focusState', (data) => {
      const s = data.focusState;
      if (s?.active) renderActive(s);
      else { stopPolling(); showSetup(); loadTabs(); }
    });
  }, 500);
}

function stopPolling() {
  if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
}

// ── Session summary ───────────────────────────────────────────────────────────

function showSessionSummary(summary) {
  // Show stats view with a quick summary banner
  showStats();
  // Could add a toast — for now just navigate to stats
}

// ── Stats view ────────────────────────────────────────────────────────────────

function loadStats() {
  chrome.runtime.sendMessage({ type: 'GET_STATS' }, (data) => {
    const stats = data?.stats || {};
    const grid = document.getElementById('statsGrid');
    grid.innerHTML = `
      <div class="stat-box"><div class="val">${stats.totalSessions || 0}</div><div class="lbl">סשנים</div></div>
      <div class="stat-box"><div class="val">${Math.floor((stats.totalWorkMinutes || 0) / 60)}h ${(stats.totalWorkMinutes || 0) % 60}m</div><div class="lbl">סה"כ לימוד</div></div>
      <div class="stat-box"><div class="val">${stats.longestSession || 0}m</div><div class="lbl">סשן ארוך ביותר</div></div>
      <div class="stat-box"><div class="val">${stats.currentStreak || 0} 🔥</div><div class="lbl">רצף ימים</div></div>
    `;

    const earned = new Set(stats.achievements || []);
    const list = document.getElementById('achievementsList');
    list.innerHTML = '';
    ACHIEVEMENTS_META.forEach(a => {
      const unlocked = earned.has(a.id);
      const div = document.createElement('div');
      div.className = 'achievement' + (unlocked ? '' : ' locked');
      div.innerHTML = `
        <div class="ach-icon">${unlocked ? a.icon : '🔒'}</div>
        <div>
          <div class="ach-name">${a.name}</div>
          <div class="ach-desc">${a.desc}</div>
        </div>
      `;
      list.appendChild(div);
    });
  });
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function escHtml(str) {
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
