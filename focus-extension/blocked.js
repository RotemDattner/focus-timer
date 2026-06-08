const MAX_ATTEMPTS = 3;
const COOLDOWN_SECONDS = 120;

let correctAnswer = 0;
let attempts = 0;
let onCooldown = false;

function generateQuestion() {
  const type = Math.floor(Math.random() * 4);
  let q, a;
  if (type === 0) {
    const x = rand(12, 99), y = rand(12, 99);
    q = `${x} × ${y}`; a = x * y;
  } else if (type === 1) {
    const base = rand(2, 12), exp = rand(2, 4);
    q = `${base}²`.replace('²', exp === 2 ? '²' : exp === 3 ? '³' : '⁴');
    a = Math.pow(base, exp);
    q = `${base}^${exp}`;
  } else if (type === 2) {
    const x = rand(100, 999), y = rand(10, 99);
    q = `${x} ÷ ${y} (שארית)`; a = x % y;
  } else {
    const x = rand(50, 200), y = rand(10, 50), z = rand(2, 9);
    q = `(${x} − ${y}) × ${z}`; a = (x - y) * z;
  }
  return { q, a };
}

function rand(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function init() {
  const params = new URLSearchParams(window.location.search);
  const url = params.get('url') || '';
  document.getElementById('siteUrl').textContent = url ? new URL(url).hostname : '';

  const { q, a } = generateQuestion();
  correctAnswer = a;
  document.getElementById('questionText').textContent = q + ' = ?';
  updateAttemptsLabel();

  document.getElementById('submitBtn').addEventListener('click', checkAnswer);
  document.getElementById('backLink').addEventListener('click', goBack);
  document.getElementById('answerInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') checkAnswer();
  });

  // Check for active cooldown in storage
  chrome.storage.session.get('blockedCooldownUntil', (data) => {
    if (data.blockedCooldownUntil && Date.now() < data.blockedCooldownUntil) {
      startCooldownUI(Math.ceil((data.blockedCooldownUntil - Date.now()) / 1000));
    }
  });
}

function checkAnswer() {
  if (onCooldown) return;
  const val = parseInt(document.getElementById('answerInput').value, 10);
  const fb = document.getElementById('feedback');

  if (isNaN(val)) {
    fb.textContent = 'הכנס מספר תקין';
    fb.className = 'feedback';
    return;
  }

  if (val === correctAnswer) {
    fb.textContent = '✓ נכון! גישה מותרת לדקה אחת...';
    fb.className = 'feedback ok';
    document.getElementById('submitBtn').disabled = true;
    document.getElementById('answerInput').disabled = true;

    const params = new URLSearchParams(window.location.search);
    const dest = params.get('url');

    // Grant temporary access via session storage
    chrome.storage.session.get('tempAllowList', (data) => {
      const list = data.tempAllowList || [];
      try {
        const host = new URL(dest).hostname;
        list.push({ host, expiry: Date.now() + 60000 });
        chrome.storage.session.set({ tempAllowList: list }, () => {
          setTimeout(() => { window.location.href = dest; }, 800);
        });
      } catch { window.history.back(); }
    });
  } else {
    attempts++;
    updateAttemptsLabel();
    if (attempts >= MAX_ATTEMPTS) {
      const until = Date.now() + COOLDOWN_SECONDS * 1000;
      chrome.storage.session.set({ blockedCooldownUntil: until });
      startCooldownUI(COOLDOWN_SECONDS);
    } else {
      fb.textContent = `לא נכון. נסה שוב (${MAX_ATTEMPTS - attempts} נסיונות נותרו)`;
      fb.className = 'feedback';
      document.getElementById('answerInput').value = '';
      document.getElementById('answerInput').focus();
    }
  }
}

function startCooldownUI(seconds) {
  onCooldown = true;
  document.getElementById('submitBtn').disabled = true;
  document.getElementById('answerInput').disabled = true;
  document.getElementById('feedback').textContent = '';
  const cd = document.getElementById('cooldown');
  cd.style.display = 'block';

  let remaining = seconds;
  cd.textContent = `נסה שוב בעוד ${remaining} שניות`;
  const interval = setInterval(() => {
    remaining--;
    if (remaining <= 0) {
      clearInterval(interval);
      onCooldown = false;
      attempts = 0;
      const { q, a } = generateQuestion();
      correctAnswer = a;
      document.getElementById('questionText').textContent = q + ' = ?';
      document.getElementById('submitBtn').disabled = false;
      document.getElementById('answerInput').disabled = false;
      document.getElementById('answerInput').value = '';
      cd.style.display = 'none';
      updateAttemptsLabel();
    } else {
      cd.textContent = `נסה שוב בעוד ${remaining} שניות`;
    }
  }, 1000);
}

function updateAttemptsLabel() {
  const el = document.getElementById('attemptsLabel');
  if (attempts > 0) {
    el.textContent = `נסיון ${attempts} מתוך ${MAX_ATTEMPTS}`;
  } else {
    el.textContent = '';
  }
}

function goBack() {
  window.history.back();
}

init();
