const QUEUE_KEY = "t9_queue_v1";
const CFG_KEY = "t9_cfg_v1";

const $ = (id) => document.getElementById(id);
let currentTest = null;
let idx = 0;
let qStartMs = 0;
let testStartMs = 0;
let timerInterval = null;
let score = 0;
let lastCorrect = null;

function norm(s) {
  return String(s ?? "")
    .trim()
    .toLowerCase()
    .replace(",", ".")
    .replace(/\s+/g, " ");
}

function checkAnswer(q, rawVal) {
  if (q.type === "mcq") return rawVal === q.answer;
  if (q.type === "wordset") {
    const parts = norm(rawVal).split(/[,;\-\s]+/).filter(Boolean).sort();
    const target = [...q.requiredSet].map(norm).sort();
    return parts.length === 3 && parts.every((v, i) => v === target[i]);
  }
  const nVal = norm(rawVal);
  if (q.type === "number" && q.tol) {
    const num = Number(nVal);
    if (!Number.isNaN(num)) {
      return q.accepted.some((a) => Math.abs(num - Number(a)) <= q.tol);
    }
  }
  return q.accepted.map(norm).includes(nVal);
}

function loadQueue() {
  try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]"); } catch { return []; }
}
function saveQueue(q) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
  $("syncStatus").textContent = `Fronta: ${q.length}`;
}

async function sendRow(row) {
  const url = $("webhookUrl").value.trim();
  const queue = loadQueue();
  if (!url) {
    queue.push(row);
    saveQueue(queue);
    return false;
  }
  try {
    // Apps Script Web App často vyžaduje no-cors pri priamom fetch z prehliadača
    await fetch(url, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(row)
    });
    return true;
  } catch {
    queue.push(row);
    saveQueue(queue);
    return false;
  }
}

async function flushQueue() {
  const queue = loadQueue();
  if (!queue.length) return;
  const remaining = [];
  for (const row of queue) {
    const ok = await sendRow(row);
    if (!ok) remaining.push(row);
  }
  saveQueue(remaining);
}

function renderQuestion() {
  const q = currentTest.questions[idx];
  $("qProgress").textContent = `${currentTest.subject} • Otázka ${idx + 1} / ${currentTest.questions.length}`;
  $("qText").textContent = q.text;
  $("feedback").className = "feedback hidden";
  $("btnSubmitAnswer").classList.remove("hidden");
  $("btnNext").classList.add("hidden");

  if (q.context) {
    $("qContextTitle").textContent = q.contextTitle || "Text / zadanie";
    $("qContext").textContent = q.context;
    $("qContextBox").classList.remove("hidden");
    $("qContextBox").open = true;
  } else {
    $("qContextBox").classList.add("hidden");
    $("qContextBox").open = false;
  }

  if (q.image) {
    $("qImage").src = q.image;
    $("qImage").classList.remove("hidden");
  } else {
    $("qImage").classList.add("hidden");
  }

  const area = $("qInputArea");
  area.innerHTML = "";
  if (q.type === "mcq") {
    const box = document.createElement("div");
    box.className = "options";
    q.options.forEach((opt) => {
      const lbl = document.createElement("label");
      lbl.className = "opt";
      lbl.innerHTML = `<input type="radio" name="mcq" value="${opt.key}" /> <span><strong>${opt.key}.</strong> ${opt.label}</span>`;
      box.appendChild(lbl);
    });
    area.appendChild(box);
  } else {
    const inp = document.createElement("input");
    inp.id = "ansInput";
    inp.type = "text";
    inp.inputMode = q.type === "number" ? "decimal" : "text";
    inp.placeholder = q.type === "wordset" ? "napr. pohoda, radosť, úsmev" : "Zadajte odpoveď";
    area.appendChild(inp);
  }

  qStartMs = performance.now();
  clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    $("qTimer").textContent = `${((performance.now() - qStartMs) / 1000).toFixed(1)} s`;
  }, 100);
}

async function submitAnswer() {
  const q = currentTest.questions[idx];
  let userAns = "";
  if (q.type === "mcq") {
    const checked = document.querySelector('input[name="mcq"]:checked');
    userAns = checked ? checked.value : "";
  } else {
    userAns = $("ansInput").value;
  }

  const durationSec = Number(((performance.now() - qStartMs) / 1000).toFixed(2));
  clearInterval(timerInterval);

  const isCorrect = checkAnswer(q, userAns);
  if (isCorrect) score += 1;
  lastCorrect = isCorrect;

  const expected = q.answer || (q.requiredSet ? q.requiredSet.join(", ") : q.accepted.join(" / "));
  const fb = $("feedback");
  fb.className = `feedback ${isCorrect ? "ok" : "bad"}`;
  fb.textContent = `${isCorrect ? "Správne" : "Nesprávne"} (${durationSec} s) • Kľúč: ${expected}`;
  fb.classList.remove("hidden");

  $("btnSubmitAnswer").classList.add("hidden");
  $("btnNext").classList.remove("hidden");

  await sendRow({
    timestamp: new Date().toISOString(),
    student: $("studentName").value.trim(),
    testId: currentTest.id,
    subject: currentTest.subject,
    questionId: q.id,
    userAnswer: userAns,
    expectedAnswer: expected,
    isCorrect: isCorrect ? 1 : 0,
    durationSec
  });
}

function init() {
  const cfg = JSON.parse(localStorage.getItem(CFG_KEY) || "{}");
  if (cfg.webhookUrl) $("webhookUrl").value = cfg.webhookUrl;
  if (cfg.studentName) $("studentName").value = cfg.studentName;
  saveQueue(loadQueue());

  TESTS.forEach((t, i) => {
    const opt = document.createElement("option");
    opt.value = i;
    opt.textContent = t.title;
    $("testSelect").appendChild(opt);
  });

  $("btnStart").addEventListener("click", () => {
    localStorage.setItem(CFG_KEY, JSON.stringify({
      webhookUrl: $("webhookUrl").value.trim(),
      studentName: $("studentName").value.trim()
    }));
    currentTest = TESTS[Number($("testSelect").value)];
    idx = 0;
    score = 0;
    testStartMs = performance.now();
    $("setupCard").classList.add("hidden");
    $("summaryCard").classList.add("hidden");
    $("quizCard").classList.remove("hidden");
    renderQuestion();
  });

  $("btnSubmitAnswer").addEventListener("click", submitAnswer);
  $("btnNext").addEventListener("click", () => {
    idx += 1;
    if (idx < currentTest.questions.length) {
      renderQuestion();
    } else {
      const totalSec = ((performance.now() - testStartMs) / 1000).toFixed(1);
      $("quizCard").classList.add("hidden");
      $("summaryCard").classList.remove("hidden");
      $("summaryText").textContent = `Skóre: ${score} / ${currentTest.questions.length} • Celkový čas: ${totalSec} s`;
    }
  });

  $("btnBack").addEventListener("click", () => {
    $("summaryCard").classList.add("hidden");
    $("setupCard").classList.remove("hidden");
  });

  $("btnFlush").addEventListener("click", flushQueue);
  window.addEventListener("online", flushQueue);

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}

init();
