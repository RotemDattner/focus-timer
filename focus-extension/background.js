// State
let state = {
  active: false,
  whitelist: [],      // array of hostnames
  phase: 'work',      // 'work' | 'shortBreak' | 'longBreak'
  blockCount: 0,      // completed work blocks in current cycle (0-2)
  secondsLeft: 50 * 60,
  sessionStartTime: null,
  totalWorkSeconds: 0,
  blockedAttempts: 0,
  cleanSession: true, // no blocked attempts
};

const PHASES = {
  work:       { duration: 50 * 60, label: 'לימוד' },
  shortBreak: { duration: 10 * 60, label: 'הפסקה קצרה' },
  longBreak:  { duration: 60 * 60, label: 'הפסקה גדולה' },
};

const ENCOURAGEMENTS = [
  'כל הכבוד! בלוק נוסף הושלם! 🔥',
  'מדהים! אתה מתקדם יפה! 💪',
  'עבודה נהדרת! המוח שלך מתחזק! 🧠',
  'סיימת עוד בלוק! אתה מכונה! ⚡',
  'פנטסטי! הריכוז שלך מרשים! 🎯',
  'יאללה! עוד קצת ואתה שובר שיאים! 🏆',
];

// --- Timer logic via alarms ---

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'focusTick') tick();
});

function tick() {
  if (!state.active) return;
  state.secondsLeft--;

  if (state.phase === 'work') state.totalWorkSeconds++;

  if (state.secondsLeft <= 0) {
    advancePhase();
  } else {
    persistState();
    broadcastTimer();
  }
}

function advancePhase() {
  if (state.phase === 'work') {
    state.blockCount++;
    const msg = ENCOURAGEMENTS[Math.floor(Math.random() * ENCOURAGEMENTS.length)];
    broadcastEncouragement(msg);

    if (state.blockCount >= 3) {
      state.blockCount = 0;
      state.phase = 'longBreak';
    } else {
      state.phase = 'shortBreak';
    }
  } else {
    state.phase = 'work';
  }

  state.secondsLeft = PHASES[state.phase].duration;
  broadcastTimer();
}

function broadcastTimer() {
  const msg = {
    type: 'TIMER_UPDATE',
    phase: state.phase,
    phaseLabel: PHASES[state.phase].label,
    secondsLeft: state.secondsLeft,
    active: state.active,
  };
  chrome.tabs.query({}, (tabs) => {
    tabs.forEach((tab) => {
      if (tab.id && tab.url && !tab.url.startsWith('chrome')) {
        chrome.tabs.sendMessage(tab.id, msg).catch(() => {});
      }
    });
  });
}

function broadcastEncouragement(text) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs[0]) {
      chrome.tabs.sendMessage(tabs[0].id, { type: 'ENCOURAGEMENT', text }).catch(() => {});
    }
  });
}

// --- Session control ---

function startSession(whitelist) {
  state = {
    active: true,
    whitelist,
    phase: 'work',
    blockCount: 0,
    secondsLeft: PHASES.work.duration,
    sessionStartTime: Date.now(),
    totalWorkSeconds: 0,
    blockedAttempts: 0,
    cleanSession: true,
  };
  chrome.alarms.create('focusTick', { periodInMinutes: 1 / 60 });
  persistState();
  broadcastTimer();
}

function persistState() {
  chrome.storage.session.set({ focusState: state });
}

function stopSession() {
  state.active = false;
  chrome.alarms.clear('focusTick');
  persistState();

  const sessionData = buildSessionSummary();
  saveSessionStats(sessionData);
  broadcastStop();
  return sessionData;
}

function buildSessionSummary() {
  const durationMs = state.sessionStartTime ? Date.now() - state.sessionStartTime : 0;
  return {
    date: new Date().toLocaleDateString('he-IL'),
    timestamp: Date.now(),
    totalMinutes: Math.floor(durationMs / 60000),
    workMinutes: Math.floor(state.totalWorkSeconds / 60),
    blockedAttempts: state.blockedAttempts,
    clean: state.cleanSession,
  };
}

function broadcastStop() {
  chrome.tabs.query({}, (tabs) => {
    tabs.forEach((tab) => {
      if (tab.id && tab.url && !tab.url.startsWith('chrome')) {
        chrome.tabs.sendMessage(tab.id, { type: 'SESSION_STOPPED' }).catch(() => {});
      }
    });
  });
}

// --- Stats persistence ---

async function saveSessionStats(session) {
  const data = await chrome.storage.local.get(['sessions', 'stats']);
  const sessions = data.sessions || [];
  sessions.push(session);

  const stats = data.stats || {
    totalSessions: 0,
    totalWorkMinutes: 0,
    longestSession: 0,
    currentStreak: 0,
    lastSessionDate: null,
    achievements: [],
  };

  stats.totalSessions++;
  stats.totalWorkMinutes += session.workMinutes;
  const newRecord = session.workMinutes > stats.longestSession;
  if (newRecord) stats.longestSession = session.workMinutes;

  // Streak logic
  const today = new Date().toLocaleDateString('he-IL');
  if (stats.lastSessionDate) {
    const last = new Date(stats.lastSessionDate.split('.').reverse().join('-'));
    const diffDays = Math.round((Date.now() - last.getTime()) / 86400000);
    stats.currentStreak = diffDays <= 1 ? stats.currentStreak + 1 : 1;
  } else {
    stats.currentStreak = 1;
  }
  stats.lastSessionDate = today;

  // Achievements
  const earned = checkAchievements(stats, session, newRecord);
  earned.forEach((a) => {
    if (!stats.achievements.includes(a)) stats.achievements.push(a);
  });

  await chrome.storage.local.set({ sessions: sessions.slice(-200), stats });
  return { stats, newAchievements: earned };
}

function checkAchievements(stats, session, newRecord) {
  const earned = [];
  if (stats.totalSessions === 1) earned.push('first_session');
  if (stats.currentStreak >= 3) earned.push('streak_3');
  if (stats.currentStreak >= 7) earned.push('streak_7');
  if (session.workMinutes >= 180) earned.push('marathon');
  if (session.clean) earned.push('clean_session');
  if (newRecord && stats.totalSessions > 1) earned.push('personal_best');
  if (stats.totalWorkMinutes >= 6000) earned.push('hundred_hours');
  return earned;
}

// --- Blocking logic ---

chrome.webNavigation.onBeforeNavigate.addListener((details) => {
  if (!state.active || details.frameId !== 0) return;
  if (state.phase !== 'work') return; // allow everything during breaks

  const url = new URL(details.url);
  const host = url.hostname.replace(/^www\./, '');

  const allowed = state.whitelist.some((w) => {
    const wClean = w.replace(/^www\./, '');
    return host === wClean || host.endsWith('.' + wClean);
  });

  if (!allowed) {
    state.blockedAttempts++;
    state.cleanSession = false;
    const blockedUrl = chrome.runtime.getURL('blocked.html') +
      '?url=' + encodeURIComponent(details.url);
    chrome.tabs.update(details.tabId, { url: blockedUrl });
  }
});

// --- Message handler ---

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'START_SESSION') {
    startSession(msg.whitelist);
    sendResponse({ ok: true });
  } else if (msg.type === 'STOP_SESSION') {
    const summary = stopSession();
    sendResponse({ ok: true, summary });
  } else if (msg.type === 'GET_STATE') {
    sendResponse({ state });
  } else if (msg.type === 'GET_STATS') {
    chrome.storage.local.get(['stats', 'sessions'], (data) => {
      sendResponse(data);
    });
    return true; // async
  }
  return true;
});
