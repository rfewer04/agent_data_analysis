/* ── State ── */
let currentSummary = null;
let currentFilename = null;
let conversationMessages = [];
let reportMarkdown = "";
let reportSaved = false;
let allHistoryReports = [];

/* ── Utilities ── */
function showToast(msg, duration = 3000) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.style.display = "block";
  setTimeout(() => { el.style.display = "none"; }, duration);
}

function setStateActive(id) {
  document.querySelectorAll(".state").forEach(s => s.classList.remove("active"));
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.remove("active"));
  document.getElementById(id).classList.add("active");
  const navMap = { "state-upload": "btn-new", "state-history": "btn-history" };
  if (navMap[id]) document.getElementById(navMap[id]).classList.add("active");
}

function showUpload() {
  setStateActive("state-upload");
  currentSummary = null;
  currentFilename = null;
  conversationMessages = [];
  reportMarkdown = "";
  reportSaved = false;
  document.getElementById("chat-messages").innerHTML = "";
  document.getElementById("chat-input").value = "";
  document.getElementById("upload-error").style.display = "none";
  document.getElementById("drop-zone").querySelector(".drop-title").textContent = "Upload a data file";
}

/* ── Reports sidebar (recent, from Supabase) ── */
async function loadReportsList() {
  const list = document.getElementById("reports-list");
  try {
    const res = await fetch("/reports");
    const data = await res.json();
    const reports = (data.reports || []).slice(0, 6); // show only 6 most recent in sidebar

    if (reports.length === 0) {
      list.innerHTML = '<div class="reports-empty">No reports yet.</div>';
      return;
    }

    list.innerHTML = reports.map(r => {
      const date = new Date(r.created_at).toLocaleDateString(undefined, {
        month: "short", day: "numeric"
      });
      return `
        <div class="report-item" onclick="openSavedReport('${r.id}')">
          <div class="report-item-name">${r.label || r.filename || "Report"}</div>
          <div class="report-item-meta">${date}</div>
        </div>`;
    }).join("");
  } catch (e) {
    list.innerHTML = '<div class="reports-empty">Could not load.</div>';
  }
}

async function openSavedReport(id) {
  try {
    const res = await fetch(`/reports/${id}`);
    const data = await res.json();
    if (!res.ok || !data.html_content) { showToast("Report not found."); return; }

    document.getElementById("report-content").innerHTML = data.html_content;
    document.getElementById("btn-save").disabled = true;
    document.getElementById("btn-save").textContent = "Save Report";
    setStateActive("state-report");
  } catch (e) {
    showToast("Failed to open report.");
  }
}

/* ── History Page ── */
async function showHistory() {
  setStateActive("state-history");
  document.getElementById("history-search").value = "";
  document.getElementById("history-from").value = "";
  document.getElementById("history-to").value = "";

  const grid = document.getElementById("history-grid");
  grid.innerHTML = '<div class="history-empty">Loading…</div>';

  try {
    const res = await fetch("/reports");
    const data = await res.json();
    allHistoryReports = data.reports || [];
    renderHistoryGrid(allHistoryReports);
  } catch (e) {
    grid.innerHTML = '<div class="history-empty">Could not load reports.</div>';
  }
}

function renderHistoryGrid(reports) {
  const grid = document.getElementById("history-grid");

  if (reports.length === 0) {
    grid.innerHTML = '<div class="history-empty">No reports match your filters.</div>';
    return;
  }

  grid.innerHTML = reports.map(r => {
    const date = new Date(r.created_at).toLocaleString(undefined, {
      month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit"
    });
    return `
      <div class="history-card" onclick="openSavedReport('${r.id}')">
        <div class="history-card-label">${r.label || "Untitled"}</div>
        <div class="history-card-filename">${r.filename || ""}</div>
        <div class="history-card-date">${date}</div>
        <div class="history-card-open">Open report →</div>
      </div>`;
  }).join("");
}

function filterHistory() {
  const search = document.getElementById("history-search").value.toLowerCase().trim();
  const from = document.getElementById("history-from").value;
  const to = document.getElementById("history-to").value;

  const filtered = allHistoryReports.filter(r => {
    const label = (r.label || r.filename || "").toLowerCase();
    if (search && !label.includes(search)) return false;

    const created = new Date(r.created_at);
    if (from && created < new Date(from)) return false;
    if (to && created > new Date(to + "T23:59:59")) return false;

    return true;
  });

  renderHistoryGrid(filtered);
}

function clearHistoryFilters() {
  document.getElementById("history-search").value = "";
  document.getElementById("history-from").value = "";
  document.getElementById("history-to").value = "";
  renderHistoryGrid(allHistoryReports);
}

/* ── File Upload ── */
function setupDropZone() {
  const zone = document.getElementById("drop-zone");
  const input = document.getElementById("file-input");

  zone.addEventListener("dragover", e => {
    e.preventDefault();
    zone.classList.add("drag-over");
  });
  zone.addEventListener("dragleave", () => zone.classList.remove("drag-over"));
  zone.addEventListener("drop", e => {
    e.preventDefault();
    zone.classList.remove("drag-over");
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  });

  input.addEventListener("change", () => {
    if (input.files[0]) handleFile(input.files[0]);
    input.value = "";
  });
}

async function handleFile(file) {
  const allowed = [".csv", ".xlsx", ".xls"];
  const ext = "." + file.name.split(".").pop().toLowerCase();
  if (!allowed.includes(ext)) {
    showError("Only CSV and Excel files are supported.");
    return;
  }

  showError("");
  const dropZone = document.getElementById("drop-zone");
  dropZone.querySelector(".drop-title").textContent = "Uploading…";

  const form = new FormData();
  form.append("file", file);

  try {
    const res = await fetch("/upload", { method: "POST", body: form });
    const data = await res.json();

    if (!res.ok) {
      showError(data.error || "Upload failed.");
      dropZone.querySelector(".drop-title").textContent = "Upload a data file";
      return;
    }

    currentSummary = data.summary;
    currentFilename = file.name;
    startChat();
  } catch (e) {
    showError("Network error. Is the server running?");
    dropZone.querySelector(".drop-title").textContent = "Upload a data file";
  }
}

function showError(msg) {
  const el = document.getElementById("upload-error");
  if (msg) { el.textContent = msg; el.style.display = "block"; }
  else { el.style.display = "none"; }
}

/* ── Chat ── */
function startChat() {
  setStateActive("state-chat");
  document.getElementById("file-badge").textContent = "📊 " + currentFilename;
  document.getElementById("chat-messages").innerHTML = "";
  conversationMessages = [];
  reportSaved = false;

  const userContent = `I've uploaded a file called "${currentFilename}". Here is a summary of the data:\n\n${JSON.stringify(currentSummary, null, 2)}`;
  conversationMessages.push({ role: "user", content: userContent });

  streamAssistantReply();
}

function appendMessage(role, content) {
  const container = document.getElementById("chat-messages");
  const el = document.createElement("div");
  el.className = `message ${role}`;

  const avatar = document.createElement("div");
  avatar.className = "msg-avatar";
  avatar.textContent = role === "assistant" ? "AI" : "You";

  const bubble = document.createElement("div");
  bubble.className = "msg-bubble";
  bubble.innerHTML = marked.parse(content);

  el.appendChild(avatar);
  el.appendChild(bubble);
  container.appendChild(el);
  container.scrollTop = container.scrollHeight;
  return bubble;
}

function createStreamingBubble() {
  const container = document.getElementById("chat-messages");
  const el = document.createElement("div");
  el.className = "message assistant";

  const avatar = document.createElement("div");
  avatar.className = "msg-avatar";
  avatar.textContent = "AI";

  const bubble = document.createElement("div");
  bubble.className = "msg-bubble typing-cursor";
  bubble.textContent = "";

  el.appendChild(avatar);
  el.appendChild(bubble);
  container.appendChild(el);
  container.scrollTop = container.scrollHeight;
  return bubble;
}

async function streamAssistantReply() {
  setInputEnabled(false);
  const bubble = createStreamingBubble();
  let accumulated = "";

  try {
    const res = await fetch("/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: conversationMessages, stream: true }),
    });

    if (!res.ok) {
      bubble.classList.remove("typing-cursor");
      bubble.textContent = "Error: Could not reach the AI. Check your API key.";
      setInputEnabled(true);
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop();

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const raw = line.slice(6).trim();
        if (raw === "[DONE]") break;
        try {
          const { text } = JSON.parse(raw);
          accumulated += text;
          bubble.classList.add("typing-cursor");
          bubble.innerHTML = marked.parse(accumulated);
          document.getElementById("chat-messages").scrollTop = document.getElementById("chat-messages").scrollHeight;
        } catch (_) {}
      }
    }

    bubble.classList.remove("typing-cursor");
    bubble.innerHTML = marked.parse(accumulated);
    conversationMessages.push({ role: "assistant", content: accumulated });

    if (isCompleteReport(accumulated)) {
      reportMarkdown = accumulated;
      showReport(accumulated);
    } else {
      setInputEnabled(true);
      focusInput();
    }
  } catch (e) {
    bubble.classList.remove("typing-cursor");
    bubble.textContent = "Network error. Is the server running?";
    setInputEnabled(true);
  }
}

function isCompleteReport(text) {
  return text.includes("## Top 3 Recommendations") || text.includes("## Top Three Recommendations");
}

function setInputEnabled(enabled) {
  document.getElementById("chat-input").disabled = !enabled;
  document.getElementById("btn-send").disabled = !enabled;
}

function focusInput() {
  document.getElementById("chat-input").focus();
}

async function sendMessage() {
  const input = document.getElementById("chat-input");
  const text = input.value.trim();
  if (!text) return;

  input.value = "";
  resizeTextarea(input);

  appendMessage("user", text);
  conversationMessages.push({ role: "user", content: text });

  await streamAssistantReply();
}

/* ── Report ── */
function showReport(markdown) {
  const content = document.getElementById("report-content");
  content.innerHTML = marked.parse(markdown);

  if (currentSummary) {
    renderCharts(currentSummary, content);
  }

  document.getElementById("btn-save").disabled = false;
  document.getElementById("btn-save").textContent = "Save Report";
  setStateActive("state-report");
}

function downloadPDF() {
  window.print();
}

async function saveReport() {
  if (reportSaved) { showToast("Already saved."); return; }

  const btn = document.getElementById("btn-save");
  btn.disabled = true;
  btn.textContent = "Saving…";

  const content = document.getElementById("report-content").innerHTML;

  try {
    const res = await fetch("/save-report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        html_content: content,
        source_filename: currentFilename || "report",
      }),
    });
    const data = await res.json();
    if (res.ok) {
      reportSaved = true;
      btn.textContent = "Saved";
      showToast("Report saved.");
      loadReportsList();
    } else {
      btn.disabled = false;
      btn.textContent = "Save Report";
      showToast("Save failed: " + (data.error || "unknown error"));
    }
  } catch (e) {
    btn.disabled = false;
    btn.textContent = "Save Report";
    showToast("Network error while saving.");
  }
}

/* ── Charts ── */
function renderCharts(summary, container) {
  const charts = buildChartSpecs(summary);
  if (charts.length === 0) return;

  const section = document.createElement("div");
  section.className = "charts-section";
  section.innerHTML = `
    <h2>Data Overview</h2>
    <div class="chart-grid">
      ${charts.map((_, i) => `
        <div class="chart-card">
          <div class="chart-card-title">${charts[i].title}</div>
          <canvas id="chart-${i}"></canvas>
        </div>`).join("")}
    </div>`;

  container.insertBefore(section, container.firstChild);

  charts.forEach((spec, i) => {
    const ctx = document.getElementById(`chart-${i}`).getContext("2d");
    new Chart(ctx, {
      type: spec.horizontal ? "bar" : "bar",
      data: {
        labels: spec.labels,
        datasets: [{
          data: spec.data,
          backgroundColor: spec.color + "cc",
          borderColor: spec.color,
          borderWidth: 1,
          borderRadius: 4,
        }]
      },
      options: {
        indexAxis: spec.horizontal ? "y" : "x",
        plugins: { legend: { display: false } },
        scales: {
          x: { beginAtZero: true, ticks: { font: { size: 11 } } },
          y: { ticks: { font: { size: 11 } } }
        },
        responsive: true,
        maintainAspectRatio: true,
      }
    });
  });
}

function buildChartSpecs(summary) {
  const specs = [];

  // 1. Top categorical column by value count (most informative)
  const catKeys = Object.keys(summary).filter(k => k.endsWith("_value_counts"));
  if (catKeys.length > 0) {
    // Pick the column with the most distinct values
    const bestKey = catKeys.reduce((a, b) =>
      Object.keys(summary[a]).length > Object.keys(summary[b]).length ? a : b
    );
    const colName = bestKey.replace("_value_counts", "");
    const entries = Object.entries(summary[bestKey]).slice(0, 10);
    if (entries.length > 1) {
      specs.push({
        title: colName + " — Top Values",
        labels: entries.map(([k]) => String(k).slice(0, 20)),
        data: entries.map(([, v]) => v),
        color: "#2d5a27",
        horizontal: true,
      });
    }

    // Second categorical column if exists and different from first
    const secondKey = catKeys.find(k => k !== bestKey);
    if (secondKey) {
      const col2 = secondKey.replace("_value_counts", "");
      const entries2 = Object.entries(summary[secondKey]).slice(0, 10);
      if (entries2.length > 1) {
        specs.push({
          title: col2 + " — Top Values",
          labels: entries2.map(([k]) => String(k).slice(0, 20)),
          data: entries2.map(([, v]) => v),
          color: "#5a8c27",
          horizontal: true,
        });
      }
    }
  }

  // 2. Missing values by column (only if any nulls exist)
  const nullEntries = Object.entries(summary.null_counts || {}).filter(([, v]) => v > 0);
  if (nullEntries.length > 0) {
    specs.push({
      title: "Missing Values by Column",
      labels: nullEntries.map(([k]) => k),
      data: nullEntries.map(([, v]) => v),
      color: "#c0392b",
      horizontal: false,
    });
  }

  // 3. Numeric column means (if multiple numeric columns)
  const numStats = summary.numeric_stats || {};
  const numCols = Object.keys(numStats);
  if (numCols.length >= 2) {
    const means = numCols.map(col => {
      const mean = numStats[col].mean;
      return typeof mean === "number" ? parseFloat(mean.toFixed(2)) : 0;
    });
    specs.push({
      title: "Average Value by Column",
      labels: numCols.map(c => c.slice(0, 16)),
      data: means,
      color: "#2980b9",
      horizontal: false,
    });
  }

  return specs.slice(0, 4);
}

/* ── Textarea auto-resize ── */
function resizeTextarea(el) {
  el.style.height = "auto";
  el.style.height = Math.min(el.scrollHeight, 120) + "px";
}

/* ── Init ── */
document.addEventListener("DOMContentLoaded", () => {
  setupDropZone();
  loadReportsList();

  const input = document.getElementById("chat-input");
  input.addEventListener("input", () => resizeTextarea(input));
  input.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });
});
