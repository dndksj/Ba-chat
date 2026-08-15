// @ba-version utils.js@3
function escapeHtml(text) {
  const div = document.createElement("div");
  div.appendChild(document.createTextNode(text));
  return div.innerHTML.replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function jsStr(s) {
  return String(s ?? "").replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/"/g, "&quot;");
}

function safeUrl(u) {
  if (!u) return "";
  const s = String(u).trim();
  if (/^(https?:|data:image\/|\.|\/)/i.test(s)) return s;
  return "";
}

function getUserAvatar() {
  const data = localStorage.getItem("ba_user_avatar_data");
  if (data) return data;
  const url = localStorage.getItem("ba_user_avatar_url");
  if (url) return url;
  if (currentUser && currentUser.avatarURL) return currentUser.avatarURL;
  return DEFAULT_USER_AVATAR;
}

function computeAffinity() {
  const base = getConfig().chatAffinity ?? 50;
  const turns = currentChatMessages.filter(m => m.role === "user").length;
  return Math.min(100, base + turns * AFFINITY_STEP_PER_TURN);
}

function pad(n) { return String(n).padStart(2, "0"); }

function genUniqueId() {
  return "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function getConfig() {
  const raw = localStorage.getItem("ba_config");
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

function saveConfig(cfg) {
  localStorage.setItem("ba_config", JSON.stringify(cfg));
}

function getChatFilesIndex() {
  const raw = localStorage.getItem("ba_chats_index");
  if (!raw) return [];
  try { return JSON.parse(raw); } catch { return []; }
}

function saveChatFilesIndex(idx) {
  try { localStorage.setItem("ba_chats_index", JSON.stringify(idx)); } catch {}
}

function getChatFilesByChar(charId) {
  return getChatFilesIndex().filter(f => f.charId === charId).sort((a, b) => b.ts - a.ts);
}

function getChatFileData(id) {
  const raw = localStorage.getItem(`ba_chat_data_${id}`);
  if (!raw) return [];
  try { return JSON.parse(raw); } catch { return []; }
}

function saveChatFileData(id, messages) {
  try { localStorage.setItem(`ba_chat_data_${id}`, JSON.stringify(messages)); } catch {}
  syncChatToServer(id, messages);
}

function saveChatDraft(charId, messages) {
  try {
    const stableMessages = messages.map(m => {
      const saved = { ...m };
      delete saved.imageLoading;
      return saved;
    });
    localStorage.setItem(`ba_chat_draft_${charId}`, JSON.stringify(stableMessages));
  } catch {}
}

function loadChatDraft(charId) {
  const raw = localStorage.getItem(`ba_chat_draft_${charId}`);
  if (!raw) return [];
  try { return JSON.parse(raw); } catch { return []; }
}

function clearChatDraft(charId) {
  localStorage.removeItem(`ba_chat_draft_${charId}`);
}

async function syncChatToServer(id, messages) {
  if (!currentAccessToken) return;
  const idx = getChatFilesIndex();
  const meta = idx.find(f => f.id === id);
  if (!meta || !meta.cloud) return;
  try {
    const bodyStr = JSON.stringify({ id, charId: meta.charId, charName: meta.charName, name: meta.name, messages, msgCount: messages.length, ts: meta.ts, accessToken: currentAccessToken });
    const res = await fetch("/api/ba/chat/save", {
      method: "POST", headers: { "Content-Type": "application/json", ...(await replayHeaders(bodyStr)) },
      body: bodyStr
    });
    if (res.ok) {
      const idx2 = getChatFilesIndex();
      const m = idx2.find(f => f.id === id);
      if (m) { m.syncedTs = Date.now(); saveChatFilesIndex(idx2); }
    }
  } catch {}
}

async function syncChatsFromServer() {
  if (!currentAccessToken) return;
  try {
    const res = await fetch("/api/ba/chat/list", { headers: { Authorization: "Bearer " + currentAccessToken } });
    const serverList = await res.json();
    if (!Array.isArray(serverList)) return;
    const localIdx = getChatFilesIndex();
    const byId = new Map(localIdx.map(f => [f.id, f]));
    for (const f of serverList) {
      const ex = byId.get(f.id);
      if (ex) {
        if (!ex.cloud) { ex.cloud = true; ex.syncedTs = f.ts; }
        byId.set(f.id, ex);
      } else {
        byId.set(f.id, { id: f.id, charId: f.charId, charName: f.charName || "", name: f.name || "对话", ts: f.ts, msgCount: f.msgCount || 0, cloud: true, syncedTs: f.ts });
      }
    }
    saveChatFilesIndex([...byId.values()].sort((a, b) => b.ts - a.ts));
  } catch {}
}

async function migrateChatsToServer() {
  if (!currentAccessToken) return;
  const idx = getChatFilesIndex();
  for (const f of idx) {
    if (!f.cloud) continue;
    const msgs = getChatFileData(f.id);
    if (msgs.length === 0) continue;
    try {
      const bodyStr = JSON.stringify({ id: f.id, charId: f.charId, charName: f.charName, name: f.name, messages: msgs, msgCount: msgs.length, ts: f.ts, accessToken: currentAccessToken });
      const res = await fetch("/api/ba/chat/save", {
        method: "POST", headers: { "Content-Type": "application/json", ...(await replayHeaders(bodyStr)) },
        body: bodyStr
      });
      if (res.ok) f.syncedTs = Date.now();
    } catch {}
  }
  saveChatFilesIndex(idx);
}

function deleteChatFileData(id) {
  localStorage.removeItem(`ba_chat_data_${id}`);
  saveChatFilesIndex(getChatFilesIndex().filter(f => f.id !== id));
}

async function uploadChatToCloud(id) {
  if (!currentAccessToken) { toast("请先登录平台账号", "error"); return; }
  const idx = getChatFilesIndex();
  const f = idx.find(x => x.id === id);
  if (!f) return;
  const msgs = getChatFileData(f.id);
  if (msgs.length === 0) { toast("该对话没有内容可上传", "info"); return; }
  try {
    const bodyStr = JSON.stringify({ id: f.id, charId: f.charId, charName: f.charName || "", name: f.name, messages: msgs, msgCount: msgs.length, ts: f.ts, accessToken: currentAccessToken });
    const res = await fetch("/api/ba/chat/save", {
      method: "POST", headers: { "Content-Type": "application/json", ...(await replayHeaders(bodyStr)) },
      body: bodyStr
    });
    if (res.ok) {
      f.cloud = true; f.syncedTs = Date.now();
      saveChatFilesIndex(idx);
      renderChatFiles();
      toast("已上传到云端", "success");
    } else {
      toast("上传失败（" + res.status + "）", "error");
    }
  } catch { toast("上传失败", "error"); }
}

let cloudListCache = [];

async function refreshCloudTab() {
  const body = document.getElementById("cloudFilesBody");
  if (!body) return;
  if (!currentAccessToken) { body.innerHTML = `<div class="empty-files">请先登录平台账号</div>`; return; }
  try {
    const res = await fetch("/api/ba/chat/list", { headers: { Authorization: "Bearer " + currentAccessToken } });
    if (!res.ok) {
      body.innerHTML = `<div class="empty-files">加载失败（${res.status}）</div>`;
      return;
    }
    const list = await res.json();
    cloudListCache = Array.isArray(list) ? list : [];
  } catch {
    body.innerHTML = `<div class="empty-files">加载失败</div>`;
    return;
  }
  if (cloudListCache.length === 0) { body.innerHTML = `<div class="empty-files">暂无云端记录</div>`; return; }
  body.innerHTML = cloudListCache.map(f => {
    const c = CHARACTERS.find(x => x.id === f.charId);
    return `
      <div class="cloud-file">
        <img class="chat-file-icon" src="${escapeHtml(safeUrl(c?.image || ''))}" alt="" onerror="this.style.opacity=0.2" />
        <div class="chat-file-info">
          <div class="name">${escapeHtml(f.name || '对话')}</div>
          <div class="meta">${escapeHtml(f.charName || '未知')} · ${f.msgCount || 0} 条消息 · ${new Date(f.ts).toLocaleDateString()}</div>
        </div>
        <button class="file-action-btn" onclick="openCloudChat('${jsStr(f.id)}')">打开</button>
        <button class="file-action-btn danger" onclick="deleteCloudChat('${jsStr(f.id)}')">删除</button>
      </div>
    `;
  }).join("");
}

function openCloudChat(id) {
  const meta = cloudListCache.find(x => x.id === id);
  if (!meta) return;
  const idx = getChatFilesIndex();
  if (!idx.find(x => x.id === id)) {
    idx.push({ id, charId: meta.charId, charName: meta.charName || "", name: meta.name || "对话", ts: meta.ts || Date.now(), msgCount: meta.msgCount || 0, cloud: true, syncedTs: meta.ts || Date.now() });
    saveChatFilesIndex(idx);
  }
  const panel = document.getElementById("apiPanel");
  if (panel && panel.classList.contains("open")) panel.classList.remove("open");
  loadChatFile(id);
}

async function deleteCloudChat(id) {
  if (!confirm("确定从云端删除此对话记录？")) return;
  if (!currentAccessToken) return;
  try {
    const path = "/api/ba/chat/delete/" + id;
    await fetch(path, { method: "DELETE", headers: { Authorization: "Bearer " + currentAccessToken, ...(await replayHeaders(path)) } });
  } catch {}
  deleteChatFileData(id);
  refreshCloudTab();
}

function genUniqueName(baseName, charId, excludeId) {
  const files = getChatFilesByChar(charId).filter(f => f.id !== excludeId);
  const existNames = new Set(files.map(f => f.name));
  if (!existNames.has(baseName)) return baseName;
  let i = 1;
  while (existNames.has(`${baseName} (${i})`)) i++;
  return `${baseName} (${i})`;
}

function upsertChatFile(id, charId, charName, name, messages) {
  const idx = getChatFilesIndex();
  const existing = idx.find(f => f.id === id);
  const entry = { id, charId, charName, name, ts: Date.now(), msgCount: messages.length };
  if (existing) Object.assign(existing, entry);
  else idx.push(entry);
  saveChatFilesIndex(idx);
}

function toast(msg, type) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.className = "toast " + type + " show";
  clearTimeout(el._hide);
  el._hide = setTimeout(() => el.classList.remove("show"), 2500);
}

function initTheme() {
  const t = localStorage.getItem("ba_theme");
  if (t === "dark") document.documentElement.setAttribute("data-theme", "dark");
}

function toggleTheme() {
  const html = document.documentElement;
  const isDark = html.getAttribute("data-theme") === "dark";
  if (isDark) html.removeAttribute("data-theme");
  else html.setAttribute("data-theme", "dark");
  localStorage.setItem("ba_theme", isDark ? "" : "dark");
}

function getSchoolGroup(c) {
  const idx = c.school.indexOf(" · ");
  return idx === -1 ? c.school : c.school.slice(0, idx);
}

