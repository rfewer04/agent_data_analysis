/* ── State ── */
let currentSummary = null;
let currentFilename = null;
let conversationMessages = [];
let reportMarkdown = "";
let reportSaved = false;

/* ── Utilities ── */
function showToast(msg, duration = 3000) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.style.display = "block";
  setTimeout(() => { el.style.display = "none"; }, duration);
}

function setStateActive(id) {
  document.querySelectorAll(".state").forEach(s => s.classList.remove("active"));
  document.getElementById(id).classList.add("active");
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
}

/* ── Reports sidebar (Supabase-backed API) ── */
async function loadReportsList() {
  const list = document.getElementById("reports-list");
  try {
    const res = await fetch("/reports");
    const data = await res.json();
    const reports = data.reports || [];

    if (reports.length === 0) {
      list.innerHTML = '<div class="reports-empty">No reports yet.</div>';
      return;
    }

    list.innerHTML = reports.map(r => {
      const date = new Date(r.created_at).toLocaleString(undefined, {
        month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit"
      });
      return `
        <div class="report-item" onclick="openSavedReport('${r.id}')">
          <div class="report-item-name">${r.label || r.filename || "Report"}</div>
          <div class="report-item-meta">${date}</div>
        </div>`;
    }).join("");
  } catch (e) {
    list.innerHTML = '<div class="reports-empty">Could not load reports.</div>';
  }
}

async function openSavedReport(id) {
  try {
    const res = await fetch(`/reports/${id}`);
    const data = await res.json();
    if (!res.ok || !data.html_content) { showToast("Report not found."); return; }

    document.getElementById("report-content").innerHTML = data.html_content;
    document.getElementById("btn-save").disabled = true;
    setStateActive("state-report");
  } catch (e) {
    showToast("Failed to open report.");
  }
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
  document.getElementById("btn-save").disabled = false;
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

function buildStandaloneHTML(bodyHtml) {
  const date = new Date().toLocaleString();
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Analysis Report — ${currentFilename || "report"}</title>
<style>
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:900px;margin:40px auto;padding:0 24px;color:#1a1a1a;line-height:1.6}
.meta{color:#666;font-size:.85rem;margin-bottom:2rem}
h1{font-size:1.8rem;border-bottom:2px solid #2d5a27;padding-bottom:8px}
h2{font-size:1.15rem;color:#2d5a27;margin-top:2rem;padding-bottom:5px;border-bottom:1px solid #e4e0db}
table{border-collapse:collapse;width:100%;margin:1rem 0;font-size:.875rem}
th{background:#2d5a27;color:white;padding:8px 12px;text-align:left}
td{padding:7px 12px;border-bottom:1px solid #e4e0db}
tr:nth-child(even) td{background:#faf8f5}
blockquote{border-left:3px solid #2d5a27;padding:6px 14px;margin:1rem 0;color:#6b6b6b;background:#eef4ed}
@media print{body{margin:0;padding:16px}table{page-break-inside:avoid}th{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style>
</head>
<body>
<div class="meta">Source: ${currentFilename || "unknown"} &nbsp;|&nbsp; Generated: ${date}</div>
${bodyHtml}
</body>
</html>`;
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
