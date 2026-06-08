// Overlay element
let overlay = null;
let encouragementEl = null;

function createOverlay() {
  if (overlay) return;
  overlay = document.createElement('div');
  overlay.id = '__focus_timer_overlay__';
  overlay.innerHTML = `
    <div class="ft-phase">לימוד</div>
    <div class="ft-time">50:00</div>
  `;
  document.body.appendChild(overlay);
}

function removeOverlay() {
  if (overlay) { overlay.remove(); overlay = null; }
}

function updateOverlay(phase, phaseLabel, secondsLeft) {
  if (!overlay) createOverlay();
  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const secs = String(secondsLeft % 60).padStart(2, '0');
  overlay.querySelector('.ft-phase').textContent = phaseLabel;
  overlay.querySelector('.ft-time').textContent = `${mins}:${secs}`;
  overlay.dataset.phase = phase;
}

function showEncouragement(text) {
  if (encouragementEl) encouragementEl.remove();
  encouragementEl = document.createElement('div');
  encouragementEl.id = '__focus_encouragement__';
  encouragementEl.textContent = text;
  document.body.appendChild(encouragementEl);
  setTimeout(() => {
    if (encouragementEl) { encouragementEl.remove(); encouragementEl = null; }
  }, 4000);
}

// Listen for messages from background
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'TIMER_UPDATE') {
    if (msg.active) {
      updateOverlay(msg.phase, msg.phaseLabel, msg.secondsLeft);
    }
  } else if (msg.type === 'ENCOURAGEMENT') {
    showEncouragement(msg.text);
  } else if (msg.type === 'SESSION_STOPPED') {
    removeOverlay();
  }
});

// On load, check if session is active
chrome.runtime.sendMessage({ type: 'GET_STATE' }, (res) => {
  if (res && res.state && res.state.active) {
    updateOverlay(res.state.phase, getPhaseLabel(res.state.phase), res.state.secondsLeft);
  }
});

function getPhaseLabel(phase) {
  return { work: 'לימוד', shortBreak: 'הפסקה קצרה', longBreak: 'הפסקה גדולה' }[phase] || '';
}
