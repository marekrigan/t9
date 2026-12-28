const QUEUE_KEY = "t9_queue_v1";
const CFG_KEY = "t9_cfg_v1";

const $ = (id) => document.getElementById(id);

let currentTest = null;
let idx = 0;
let qStartMs = 0;
let testStartMs = 0;
let timerInterval = null;
let score = 0;

function norm(s) {
  return String(s ?? "")
    .trim()
    .toLowerCase()
    .replace(",", ".")
    .replace(/\s+/g, " ");
}

function getExpectedText(q) {
  if (q.type === "mcq") return q.answer;
  if (q.type === "wordset") return (q.requiredSet || []).join(", ");
  return (q.accepted || []).join(" / ");
}

function checkAnswer(q, rawVal) {
  if (q.type === "mcq") return rawVal === q.answer;
  if (q.type === "wordset") {
    const parts = norm(rawVal).split(/[,;\-\s]+/).filter(Boolean).sort();
    const target = (q.requiredSet || []).map(norm).sort();
    return parts.length === target.length && parts.every((v, i) => v === target[i]);
  }
  const nVal = norm(rawVal);
  if (q.type === "number" && typeof q.tol === "number") {
    const num = Number(nVal);
    if (!Number.isNaN(num)) {
      return (q.accepted || []).some((a) => Math.abs(num - Number(a)) <= q.tol);
    }
  }
  return (q.accepted || []).map(norm).includes(nVal);
}

function loadCfg() {
  try { return JSON.parse(localStorage.getItem(CFG_KEY) || "{}"); } catch { return {}; }
}
function saveCfg(cfg) {
  localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
}

function loadQueue() {
  try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]"); } catch { return []; }
}
function saveQueue(q) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
  $("syncStatus").textContent = `Fronta: ${q.length}`;
}

function getEndpointConfig() {
  const cfg = loadCfg();
  const url = $("webhookUrl").value.trim() || cfg.webhookUrl || "";
  const token = $("webhookToken").value.trim() || cfg.webhookToken || "";
  const student = $("studentName").value.trim() || cfg.studentName || "Syn";
  return { url, token, student };
}

async function sendRow(row, endpointUrl) {
  const queue = loadQueue();
  if (!endpointUrl) {
    queue.push(row);
    saveQueue(queue);
    return false;
  }
  try {
    await fetch(endpointUrl, {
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
  const { url } = getEndpointConfig();
  if (!url) return;
  const queue = loadQueue();
  if (!queue.length) return;
  const remaining = [];
  for (const row of queue) {
    const ok = await sendRow(row, url);
    if (!ok) remaining.push(row);
  }
  saveQueue(remaining);
}

function renderImage(q, passage) {
  const img = $("qImage");
  const note = $("qImageMissing");
  const src = q.image || passage?.image || "";

  img.onerror = null;
  if (!src) {
    img.removeAttribute("src");
    img.classList.add("hidden");
    note.classList.add("hidden");
    return;
  }

  img.alt = `Chýba obrázok: ${src}`;
  note.textContent = `Chýba súbor: ${src}`;
  note.classList.add("hidden");
  img.classList.remove("hidden");

  img.onerror = () => {
    img.onerror = null;
    note.classList.remove("hidden");
  };
  img.src = src;
}

function renderQuestion() {
  const q = currentTest.questions[idx];
  const passage = q.passageId ? currentTest.passages?.[q.passageId] : null;

  $("qProgress").textContent = `${currentTest.subject} ${currentTest.year} • Otázka ${idx + 1} / ${currentTest.questions.length}`;
  $("qText").textContent = q.text;
  $("feedback").className = "feedback hidden";
  $("btnSubmitAnswer").classList.remove("hidden");
  $("btnNext").classList.add("hidden");

  if (passage) {
    $("qContextTitle").textContent = passage.title || "Text / zadanie";
    $("qContext").textContent = passage.text || "";
    $("qContextBox").classList.remove("hidden");
    $("qContextBox").open = true;
  } else {
    $("qContextBox").classList.add("hidden");
    $("qContextBox").open = false;
  }

  renderImage(q, passage);

  const area = $("qInputArea");
  area.innerHTML = "";
  if (q.type === "mcq") {
    const box = document.createElement("div");
    box.className = "options";
    (q.options || []).forEach((opt) => {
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

  const expected = getExpectedText(q);
  const fb = $("feedback");
  fb.className = `feedback ${isCorrect ? "ok" : "bad"}`;
  fb.textContent = `${isCorrect ? "Správne" : "Nesprávne"} (${durationSec} s) • Kľúč: ${expected}`;
  fb.classList.remove("hidden");

  $("btnSubmitAnswer").classList.add("hidden");
  $("btnNext").classList.remove("hidden");

  const { url, token, student } = getEndpointConfig();
  const row = {
    timestamp: new Date().toISOString(),
    student,
    testId: currentTest.id,
    subject: currentTest.subject,
    questionId: q.id,
    userAnswer: userAns,
    expectedAnswer: expected,
    isCorrect: isCorrect ? 1 : 0,
    durationSec
  };
  if (token) row.token = token;

  await sendRow(row, url);
}

async function loadCatalog() {
  const res = await fetch("tests/index.json");
  const list = await res.json();
  const sel = $("testSelect");
  sel.innerHTML = "";
  list.forEach((item) => {
    const opt = document.createElement("option");
    opt.value = item.id;
    opt.textContent = item.title;
    sel.appendChild(opt);
  });
}

async function init() {
  const cfg = loadCfg();
  if (cfg.webhookUrl) $("webhookUrl").value = cfg.webhookUrl;
  if (cfg.webhookToken) $("webhookToken").value = cfg.webhookToken;
  if (cfg.studentName) $("studentName").value = cfg.studentName;
  $("setupHint").textContent = cfg.webhookUrl
    ? "URL je uložená lokálne v tomto prehliadači."
    : "Bez URL sa odpovede uložia do lokálnej fronty a odošlú neskôr.";
  saveQueue(loadQueue());

  try {
    await loadCatalog();
  } catch {
    $("setupHint").textContent = "Nepodarilo sa načítať tests/index.json.";
  }

  $("btnStart").addEventListener("click", async () => {
    const { url, token, student } = getEndpointConfig();
    saveCfg({ webhookUrl: url, webhookToken: token, studentName: student });

    const testId = $("testSelect").value;
    const res = await fetch(`tests/${encodeURIComponent(testId)}.json`);
    currentTest = await res.json();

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
