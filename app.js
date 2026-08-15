const ORIGINAL_CHARACTERS_COUNT = CHARACTERS.length;

const THIRD_PARTY_PRESETS = {
  openai:      { name: "OpenAI",     model: "gpt-4o-mini", baseUrl: "https://api.openai.com/v1/chat/completions" },
  anthropic:   { name: "Anthropic",  model: "claude-3-5-haiku-latest", baseUrl: "https://api.anthropic.com/v1/messages" },
  claude:      { name: "Claude",     model: "claude-3-5-haiku-latest", baseUrl: "https://api.anthropic.com/v1/messages" },
  google:      { name: "Google",     model: "gemini-2.0-flash", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions" },
  moonshot:    { name: "Moonshot",   model: "moonshot-v1-8k", baseUrl: "https://api.moonshot.cn/v1/chat/completions" },
  deepseek:    { name: "DeepSeek",   model: "deepseek-chat", baseUrl: "https://api.deepseek.com/v1/chat/completions" },
  qwen:        { name: "通义千问",   model: "qwen-plus", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions" },
  baidu:       { name: "百度文心",   model: "ERNIE-4.0", baseUrl: "https://aip.baidubce.com/rpc/2.0/ai_custom/v1/wenxinworkshop/chat/completions_pro" },
  qianfan:     { name: "千帆",       model: "ernie-4.0-turbo-128k", baseUrl: "https://qianfan.baidubce.com/v2/chat/completions" },
  volcengine:  { name: "火山引擎",   model: "", baseUrl: "https://ark.cn-beijing.volces.com/api/v3/chat/completions" },
  lingyi:      { name: "零一万物",   model: "yi-lightning", baseUrl: "https://api.lingyiwanwu.com/v1/chat/completions" },
  siliconflow: { name: "硅基流动",   model: "deepseek-ai/DeepSeek-V2.5", baseUrl: "https://api.siliconflow.cn/v1/chat/completions" },
};

let currentCharId = null;
let currentChatId = null;
let currentChatMessages = [];
let isGenerating = false;
let currentAbortController = null;
let pendingBranch = null;
let saveAsMode = "new";
let editingChatId = null;
let apiStatus = { state: "untested", latency: 0, ts: 0, msg: "" };
let pendingRetry = null;

const DEEIX_API = "/api/v1";
let BA_PROJECT_ID = null;

let currentAccessToken = "";
let currentUser = null;
let baConvId = null;
let deeixConvId = null;
let deeixModels = [];
const freeRateLimit = { timestamps: [], window: 30000, max: 5 };

async function refreshToken() {
  try {
    const res = await fetch(DEEIX_API + "/auth/refresh", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" }
    });
    if (!res.ok) {
      console.log("[deeix] refresh failed:", res.status);
      currentAccessToken = ""; return false;
    }
    const d = await res.json();
    if (d.data?.accessToken) {
      currentAccessToken = d.data.accessToken;
      console.log("[deeix] refresh OK, token set");
      return true;
    }
    console.log("[deeix] refresh: no accessToken in response");
    currentAccessToken = "";
    return false;
  } catch (e) {
    console.log("[deeix] refresh exception:", e);
    currentAccessToken = "";
    return false;
  }
}

async function fetchUser() {
  if (!currentAccessToken) { console.log("[deeix] fetchUser: no token"); return null; }
  try {
    const res = await fetch(DEEIX_API + "/me", {
      headers: { Authorization: "Bearer " + currentAccessToken }
    });
    if (!res.ok) {
      console.log("[deeix] fetchUser failed:", res.status);
      currentAccessToken = ""; return null;
    }
    const d = await res.json();
    const user = d.data?.user || null;
    console.log("[deeix] fetchUser:", user ? "ok (" + (user.username || user.displayName) + ")" : "null");
    return user;
  } catch (e) { console.log("[deeix] fetchUser exception:", e); return null; }
}

async function fetchBalance() {
  if (!currentAccessToken) return null;
  try {
    const res = await fetch(DEEIX_API + "/billing/overview", {
      headers: { Authorization: "Bearer " + currentAccessToken }
    });
    if (!res.ok) return null;
    const d = await res.json();
    return d.data?.overview || null;
  } catch { return null; }
}

async function initAuth() {
  baConvId = localStorage.getItem("ba_conv_id");
  if (!baConvId) { baConvId = crypto.randomUUID(); localStorage.setItem("ba_conv_id", baConvId); }
  deeixConvId = null;
  const refreshed = await refreshToken();
  if (refreshed) {
    currentUser = await fetchUser();
    if (currentUser) {
      const bal = await fetchBalance();
      updateBalanceUI(bal);
      await findProject();
      await fetchDeeixModels();
      initQuickModelSelect();
      renderModeSelector();
      syncChatsFromServer();
      migrateChatsToServer();
      await loadCustomStudentsIntoChars();
      renderCards();
      bindInvite();
    }
  }
  updateAuthUI();
}

function captureInviteCode() {
  try {
    const u = new URL(location.href);
    const code = u.searchParams.get("invite");
    if (code && /^[a-z0-9]+$/i.test(code)) {
      localStorage.setItem("ba_invite", code);
      history.replaceState(null, "", u.pathname + u.hash);
    }
  } catch (e) {}
}

async function bindInvite() {
  const code = localStorage.getItem("ba_invite");
  if (!code || !currentAccessToken) return;
  try {
    const res = await fetch("/api/ba/invite/bind", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accessToken: currentAccessToken, code })
    });
    if (res.ok) {
      const d = await res.json();
      if (d.bound) console.log("[promo] invite bound");
      localStorage.removeItem("ba_invite");
    }
  } catch (e) {}
}

async function openPromoPlan() {
  const m = document.getElementById("promoModal");
  if (m) m.classList.add("open");
  await loadPromoData();
}
function closePromoModal() {
  const m = document.getElementById("promoModal");
  if (m) m.classList.remove("open");
}
async function loadPromoData() {
  if (!currentAccessToken) return;
  try {
    const res = await fetch("/api/ba/invite/me?accessToken=" + encodeURIComponent(currentAccessToken));
    if (!res.ok) return;
    const d = await res.json();
    if (!d.enabled) {
      document.getElementById("promoTip").textContent = "推广计划暂未开放";
      document.getElementById("promoLink").value = "";
      document.getElementById("promoRecords").innerHTML = '<div class="promo-empty">暂无记录</div>';
      return;
    }
    document.getElementById("promoInvited").textContent = d.invitedCount || 0;
    document.getElementById("promoRewarded").textContent = d.rewardedCount || 0;
    document.getElementById("promoTotal").textContent = "¥" + (d.rewardsTotalRmb || 0);
    document.getElementById("promoPerInvite").textContent = d.rewardPerInviteRmb || 0;
    const linkEl = document.getElementById("promoLink");
    if (linkEl) linkEl.value = d.inviteLink || "";
    const recs = d.records || [];
    const rb = document.getElementById("promoRecords");
    if (rb) {
      if (recs.length === 0) rb.innerHTML = '<div class="promo-empty">暂无奖励记录</div>';
      else rb.innerHTML = recs.map(r => {
        const rmb = ((r.amountUsd || 0) * 7.2).toFixed(2);
        const statusTxt = r.status === "success" ? '<span class="promo-tag ok">已到账</span>' : '<span class="promo-tag fail">失败</span>';
        const dt = new Date((r.ts||0)*1000).toLocaleString("zh-CN");
        return '<div class="promo-record">' + statusTxt + '<span class="promo-record-amt">+¥' + escapeHtml(rmb) + '</span><span class="promo-record-time">' + escapeHtml(dt) + '</span></div>';
      }).join("");
    }
  } catch (e) { console.log("[promo] load error", e); }
}
function copyPromoLink() {
  const el = document.getElementById("promoLink");
  if (!el || !el.value) { toast("无链接可复制", "error"); return; }
  navigator.clipboard.writeText(el.value).then(() => toast("邀请链接已复制", "success")).catch(() => {
    el.select(); document.execCommand("copy"); toast("已复制", "success");
  });
}

async function findProject() {
  if (!currentAccessToken) return;
  try {
    const res = await fetch(DEEIX_API + "/conversation-projects", {
      headers: { Authorization: "Bearer " + currentAccessToken }
    });
    if (!res.ok) return;
    const d = await res.json();
    const projects = d.data || [];
    const ba = projects.find(p => p.name === "BA Chat");
    if (ba) { BA_PROJECT_ID = ba.publicID; console.log("[deeix] found project:", BA_PROJECT_ID); }
    else console.log("[deeix] BA Chat project not found, will create without project");
  } catch (e) { console.log("[deeix] findProject error:", e); }
}

async function fetchDeeixModels() {
  if (!currentAccessToken) return;
  try {
    const res = await fetch(DEEIX_API + "/models", {
      headers: { Authorization: "Bearer " + currentAccessToken }
    });
    if (!res.ok) return;
    const d = await res.json();
    const all = d.data || [];
    deeixModels = all.filter(m => {
      try { return JSON.parse(m.kindsJSON || "[]").includes("chat"); } catch { return true; }
    });
    console.log("[deeix] loaded", deeixModels.length, "chat models");
  } catch (e) { console.log("[deeix] fetchModels error:", e); }
}

function updateAuthUI() {
  const info = document.getElementById("userInfo");
  const loginBtn = document.getElementById("loginBtn");
  const registerBtn = document.getElementById("registerBtn");
  if (!info) return;
  if (currentUser) {
    info.style.display = "flex";
    if (loginBtn) loginBtn.style.display = "none";
    if (registerBtn) registerBtn.style.display = "none";
    const nameEl = document.getElementById("userName");
    if (nameEl) nameEl.textContent = currentUser.displayName || currentUser.username;
    const avatarEl = document.getElementById("userAvatar");
    if (avatarEl) {
      if (currentUser.avatarURL) {
        avatarEl.textContent = "";
        avatarEl.style.backgroundImage = "url(" + currentUser.avatarURL + ")";
        avatarEl.style.backgroundSize = "cover";
      } else {
        avatarEl.textContent = (currentUser.displayName || currentUser.username || "U")[0].toUpperCase();
      }
    }
    const platformDesc = document.getElementById("platformDesc");
    const platformBtn = document.getElementById("platformBtn");
    const platformLinks = document.getElementById("platformLinks");
    if (platformDesc) platformDesc.textContent = currentUser.displayName || currentUser.username;
    if (platformBtn) platformBtn.textContent = "已登录";
    if (platformLinks) platformLinks.style.display = "flex";
  } else {
    info.style.display = "none";
    if (loginBtn) loginBtn.style.display = "inline-flex";
    if (registerBtn) registerBtn.style.display = "inline-flex";
    const platformDesc = document.getElementById("platformDesc");
    const platformBtn = document.getElementById("platformBtn");
    const platformLinks = document.getElementById("platformLinks");
    const quotaList = document.getElementById("quotaList");
    if (platformDesc) platformDesc.textContent = "未登录";
    if (platformBtn) platformBtn.textContent = "登录";
    if (platformLinks) platformLinks.style.display = "none";
    if (quotaList) quotaList.style.display = "none";
  }
}

function updateBalanceUI(bal) {
  const list = document.getElementById("quotaList");
  if (!list) return;
  if (!bal) { list.style.display = "none"; return; }
  const credit = (bal.periodCreditUSD ?? 0) * 7.2;
  const used = (bal.periodUsedUSD ?? 0) * 7.2;
  const balance = (bal.account?.balanceUSD ?? 0) * 7.2;
  const planName = bal.plan?.name || bal.plan?.code || "Free";
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set("quotaPlan", planName);
  set("quotaUsed", "¥" + used.toFixed(2));
  set("quotaTotal", "¥" + credit.toFixed(2));
  set("quotaBalance", "¥" + balance.toFixed(2));
  const bar = document.getElementById("quotaBar");
  if (bar) bar.style.width = (credit > 0 ? Math.min(used / credit, 1) * 100 : 0) + "%";
  list.style.display = "block";
}

function getThirdPartyConfig() {
  const cfg = getConfig();
  return cfg.thirdParty && cfg.thirdParty.baseUrl && cfg.thirdParty.apiKey ? cfg.thirdParty : null;
}

function getThirdPartyModels(tp) {
  if (!tp) return [];
  if (Array.isArray(tp.models)) return tp.models.filter(Boolean);
  if (tp.model) return [tp.model];
  return [];
}

function renderModeSelector() {
  const cfg = getConfig();
  const mode = cfg.chatMode === "thirdparty" ? "thirdparty" : "platform";
  document.querySelectorAll(".mode-option").forEach(o =>
    o.classList.toggle("active", o.dataset.mode === mode));
  const configArea = document.getElementById("thirdpartyConfig");
  const summary = document.getElementById("thirdpartySummary");
  if (configArea) configArea.style.display = mode === "thirdparty" ? "block" : "none";
  if (summary) {
    const tp = getThirdPartyConfig();
    if (tp) {
      const pName = THIRD_PARTY_PRESETS[tp.provider]?.name || tp.provider;
      const models = getThirdPartyModels(tp);
      summary.textContent = pName + " · " + (models.length > 0 ? (tp.model || models[0]) + (models.length > 1 ? ` 等${models.length}个模型` : "") : "未设置模型");
    } else {
      summary.textContent = "未配置";
    }
  }
}

function selectMode(mode) {
  const cfg = getConfig();
  cfg.chatMode = mode;
  if (mode === "thirdparty" && !getThirdPartyConfig()) {
    openThirdPartyConfig();
  }
  saveConfig(cfg);
  renderModeSelector();
  initQuickModelSelect();
}

function openThirdPartyConfig() {
  const list = document.getElementById("tpProviderList");
  if (list) {
    list.innerHTML = Object.entries(THIRD_PARTY_PRESETS).map(([key, p]) =>
      `<div class="tp-provider" data-key="${key}" onclick="selectTpProvider('${key}')">
        <span>${p.name}</span><span class="mode-circle"></span>
      </div>`
    ).join("");
  }
  const tp = getThirdPartyConfig();
  const key = tp?.provider && THIRD_PARTY_PRESETS[tp.provider] ? tp.provider : Object.keys(THIRD_PARTY_PRESETS)[0];
  selectTpProvider(key);
  const modelEl = document.getElementById("tpModel");
  if (modelEl) modelEl.value = getThirdPartyModels(tp).join(", ");
  const keyEl = document.getElementById("tpApiKey");
  if (keyEl) keyEl.value = tp?.apiKey || "";
  document.getElementById("thirdPartyModal").classList.add("open");
  document.body.style.overflow = "hidden";
}

function selectTpProvider(key) {
  document.querySelectorAll(".tp-provider").forEach(el =>
    el.classList.toggle("active", el.dataset.key === key));
  const modelEl = document.getElementById("tpModel");
  if (modelEl && !modelEl.value.trim() && THIRD_PARTY_PRESETS[key]?.model) modelEl.value = THIRD_PARTY_PRESETS[key].model;
}

function closeThirdPartyModal() {
  document.getElementById("thirdPartyModal")?.classList.remove("open");
  document.body.style.overflow = "";
}

function saveThirdPartyConfig() {
  const active = document.querySelector(".tp-provider.active");
  if (!active) { toast("请选择厂商", "error"); return; }
  const key = active.dataset.key;
  const apiKey = document.getElementById("tpApiKey")?.value?.trim();
  const rawModel = document.getElementById("tpModel")?.value || "";
  if (!apiKey) { toast("请填写 API 密钥", "error"); return; }
  const models = rawModel.split(/[,，]/).map(s => s.trim()).filter(Boolean);
  const cfg = getConfig();
  const oldModel = cfg.thirdParty?.model;
  const activeModel = models.includes(oldModel) ? oldModel : (models[0] || "");
  cfg.chatMode = "thirdparty";
  cfg.thirdParty = { provider: key, baseUrl: THIRD_PARTY_PRESETS[key].baseUrl, apiKey, models, model: activeModel };
  saveConfig(cfg);
  closeThirdPartyModal();
  renderModeSelector();
  initQuickModelSelect();
  toast("第三方模型配置已保存", "success");
}

function switchThirdPartyModel(name) {
  const tp = getThirdPartyConfig();
  if (!tp) return;
  const cfg = getConfig();
  cfg.thirdParty.model = name;
  saveConfig(cfg);
  renderModeSelector();
  initQuickModelSelect();
  toast("第三方模型: " + name, "success");
}

function redirectLogin() {
  const here = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.href = "/auth/login?redirect=" + here;
}

function redirectRegister() {
  window.location.href = "/auth/register";
}

function redirectBilling() {
  window.location.href = "https://chat.youcha-ycat.top/setting/subscription";
}

function logout() {
  currentAccessToken = "";
  currentUser = null;
  baConvId = null;
  deeixConvId = null;
  localStorage.removeItem("ba_conv_id");
  localStorage.removeItem("ba_deeix_conv_map");
  const cfg = getConfig();
  delete cfg.apiKey; delete cfg.baseUrl; delete cfg.model;
  saveConfig(cfg);
  updateAuthUI();
  fetch(DEEIX_API + "/auth/logout", { method: "POST", credentials: "include" }).catch(() => {});
  window.location.reload();
}

async function ensureDeeixConv(title) {
  if (!currentAccessToken) { console.warn("[deeix] ensureDeeixConv: no access token"); return null; }
  if (deeixConvId) return deeixConvId;
  const convTitle = title || "BA Chat Session";
  try {
    const res = await fetch(DEEIX_API + "/conversations", {
      method: "POST", headers: { Authorization: "Bearer " + currentAccessToken, "Content-Type": "application/json" },
      body: JSON.stringify(BA_PROJECT_ID ? { title: convTitle, projectID: BA_PROJECT_ID, model: getConfig().deeixModel || deeixModels[0]?.platformModelName || "gemini-3.5-flash" } : { title: convTitle, model: getConfig().deeixModel || deeixModels[0]?.platformModelName || "gemini-3.5-flash" })
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.warn("[deeix] conv create failed:", res.status, errText);
      return { error: "HTTP " + res.status + ": " + (errText.slice(0, 100) || "unknown") };
    }
    const d = await res.json();
    deeixConvId = d.data?.publicID || null;
    if (!deeixConvId) console.warn("[deeix] conv create: no publicID in response", d);

    if (deeixConvId) {
      const convMap = JSON.parse(localStorage.getItem("ba_deeix_conv_map") || "{}");
      convMap[baConvId + "_" + currentCharId] = deeixConvId;
      localStorage.setItem("ba_deeix_conv_map", JSON.stringify(convMap));
    }

    return deeixConvId;
  } catch (e) { console.warn("[deeix] conv create exception:", e); return { error: String(e) }; }
}


function escapeHtml(text) {
  const div = document.createElement("div");
  div.appendChild(document.createTextNode(text));
  return div.innerHTML;
}

function safeUrl(u) {
  if (!u) return "";
  const s = String(u).trim();
  if (/^(https?:|data:image\/|\.|\/)/i.test(s)) return s;
  return "";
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
  fetch("/api/config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cfg) }).catch(() => {});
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
  try { localStorage.setItem(`ba_chat_draft_${charId}`, JSON.stringify(messages)); } catch {}
  syncDraftToServer(charId, messages);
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
  if (!meta) return;
  try {
    await fetch("/api/ba/chat/save", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, charId: meta.charId, charName: meta.charName, name: meta.name, messages, msgCount: messages.length, ts: meta.ts, accessToken: currentAccessToken })
    });
  } catch {}
}

async function syncDraftToServer(charId, messages) {
  if (!currentAccessToken) return;
  try {
    await fetch("/api/ba/chat/draft", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ charId, messages, accessToken: currentAccessToken })
    });
  } catch {}
}

async function syncChatsFromServer() {
  if (!currentAccessToken) return;
  try {
    const res = await fetch("/api/ba/chat/list?accessToken=" + encodeURIComponent(currentAccessToken));
    const serverList = await res.json();
    if (!Array.isArray(serverList)) return;
    const localIdx = getChatFilesIndex();
    const localIds = new Set(localIdx.map(f => f.id));
    const serverIds = new Set(serverList.map(f => f.id));
    let merged = [...localIdx];
    for (const f of serverList) {
      if (!localIds.has(f.id)) merged.push(f);
    }
    merged.sort((a, b) => b.ts - a.ts);
    localStorage.setItem("ba_chats_index", JSON.stringify(merged));
    for (const f of serverList) {
      if (!localIds.has(f.id)) {
        try {
          const r = await fetch("/api/ba/chat/load/" + f.id + "?accessToken=" + encodeURIComponent(currentAccessToken));
          const data = await r.json();
          if (data.messages) localStorage.setItem("ba_chat_data_" + f.id, JSON.stringify(data.messages));
        } catch {}
      }
    }
  } catch {}
}

async function syncDraftFromServer(charId) {
  if (!currentAccessToken) return;
  try {
    const res = await fetch("/api/ba/chat/draft/" + charId + "?accessToken=" + encodeURIComponent(currentAccessToken));
    const data = await res.json();
    if (data.messages && data.messages.length > 0) {
      const local = loadChatDraft(charId);
      if (local.length === 0) {
        localStorage.setItem("ba_chat_draft_" + charId, JSON.stringify(data.messages));
      }
    }
  } catch {}
}

async function migrateChatsToServer() {
  if (!currentAccessToken) return;
  const idx = getChatFilesIndex();
  for (const f of idx) {
    const msgs = getChatFileData(f.id);
    if (msgs.length > 0) {
      try {
        await fetch("/api/ba/chat/save", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: f.id, charId: f.charId, charName: f.charName, name: f.name, messages: msgs, msgCount: msgs.length, ts: f.ts, accessToken: currentAccessToken })
        });
      } catch {}
    }
  }
}

function deleteChatFileData(id) {
  localStorage.removeItem(`ba_chat_data_${id}`);
  saveChatFilesIndex(getChatFilesIndex().filter(f => f.id !== id));
  if (currentAccessToken) {
    fetch("/api/ba/chat/delete/" + id + "?accessToken=" + encodeURIComponent(currentAccessToken), { method: "DELETE" }).catch(() => {});
  }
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

function renderCards() {
  const container = document.getElementById("cards");
  if (!container) return;
  const groups = {};
  CHARACTERS.forEach(c => {
    const g = getSchoolGroup(c);
    if (!groups[g]) groups[g] = [];
    groups[g].push(c);
  });
  container.innerHTML = Object.entries(groups).map(([school, chars]) =>
    `<div class="school-group" data-school="${escapeHtml(school)}">
      <div class="school-group-header">${escapeHtml(school)}</div>
      ${chars.map(c => {
        const files = getChatFilesByChar(c.id);
        const fileCount = files.length;
        let preview = c.desc;
        if (fileCount > 0) preview = `${fileCount} 份对话记录`;
        return `
          <div class="contact-item" onclick="openChat(${c.id})">
            <img class="contact-avatar" src="${escapeHtml(safeUrl(c.image))}" alt="${escapeHtml(c.zh)}" loading="lazy" onerror="this.style.opacity=0.2" />
            <div class="contact-info">
              <div class="contact-name">${escapeHtml(c.zh)}</div>
              <div class="contact-preview">${escapeHtml(preview)}</div>
            </div>
            ${fileCount > 0 ? `<span class="contact-badge">${fileCount}</span>` : ''}
          </div>
        `;
      }).join("")}
    </div>`
  ).join("");
}

function openChat(charId) {
  currentCharId = charId;
  const convMap = JSON.parse(localStorage.getItem("ba_deeix_conv_map") || "{}");
  deeixConvId = convMap[baConvId + "_" + charId] || null;
  currentChatId = null;
  currentChatMessages = loadChatDraft(charId);
  if (currentChatMessages.length === 0) {
    syncDraftFromServer(charId).then(() => {
      const draft = loadChatDraft(charId);
      if (draft.length > 0) {
        currentChatMessages = draft;
        renderChatMessages();
      }
    });
  }
  const c = CHARACTERS.find(x => x.id === charId);
  if (!c) return;
  const avatar = document.getElementById("chatAvatar");
  const name = document.getElementById("chatName");
  if (avatar) { avatar.src = c.image; avatar.onerror = function() { this.style.opacity = 0.2; }; }
  if (name) name.textContent = c.zh;
  updateChatSub(c, null);
  updateNavChatInfo(c, null);
  document.getElementById("chatOverlay").classList.add("open");
  document.body.style.overflow = "hidden";
  renderChatMessages();
  initApiStatus();
  initQuickModelSelect();
  setTimeout(() => { const inp = document.getElementById("chatInput"); if (inp && window.innerWidth >= 1024) inp.focus(); }, 350);
}

function updateChatSub(c, fileMeta) {
  const sub = document.getElementById("chatSub");
  if (!sub) return;
  const base = `${escapeHtml(c.school)} · ${escapeHtml(c.role)}`;
  let tag = "";
  if (fileMeta) {
    tag = `<br><span class="chat-current" title="${escapeHtml(fileMeta.name)}"><svg class="icon-svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg> ${escapeHtml(fileMeta.name)}</span>`;
  }
  sub.innerHTML = base + tag;
}

function updateNavChatInfo(c, fileMeta) {
  const container = document.getElementById("navChatInfo");
  const avatar = document.getElementById("navChatAvatar");
  const name = document.getElementById("navChatName");
  const sub = document.getElementById("navChatSub");
  if (!container) return;
  if (!c) { container.style.display = "none"; return; }
  container.style.display = "flex";
  if (avatar) { avatar.src = c.image; avatar.onerror = function() { this.style.opacity = 0.2; }; }
  if (name) name.textContent = c.zh;
  if (sub) {
    const base = `${c.school} · ${c.role}`;
    sub.textContent = fileMeta ? fileMeta.name : base;
  }
}

function closeChat() {
  const overlay = document.getElementById("chatOverlay");
  if (overlay) {
    overlay.classList.remove("open");
    overlay.style.height = "";
    overlay.style.top = "";
  }
  const navInfo = document.getElementById("navChatInfo");
  if (navInfo) { navInfo.style.display = "none"; }
  document.body.style.overflow = "";
  currentCharId = null;
  currentChatId = null;
  currentChatMessages = [];
  pendingRetry = null;
  const cs = document.getElementById("chatSettings");
  if (cs) cs.classList.remove("open");
  renderCards();
}

function clearChat() {
  if (!currentCharId) return;
  if (currentChatMessages.length === 0) { toast("当前对话已经是空的", "info"); return; }
  if (!confirm(currentChatId ? "清空当前对话内容？已保存文件中的内容也会被覆盖为空。" : "清空当前未保存的对话内容？")) return;

  const oldConvMap = JSON.parse(localStorage.getItem("ba_deeix_conv_map") || "{}");
  Object.keys(oldConvMap).forEach(k => {
    if (k === baConvId || k.startsWith(baConvId + "_")) delete oldConvMap[k];
  });
  localStorage.setItem("ba_deeix_conv_map", JSON.stringify(oldConvMap));
  baConvId = crypto.randomUUID();
  localStorage.setItem("ba_conv_id", baConvId);
  deeixConvId = null;

  currentChatMessages = [];
  clearChatDraft(currentCharId);
  if (currentChatId) {
    saveChatFileData(currentChatId, []);
    const c = CHARACTERS.find(x => x.id === currentCharId);
    const f = getChatFilesIndex().find(x => x.id === currentChatId);
    if (c && f) upsertChatFile(currentChatId, c.id, c.zh, f.name, []);
  }
  const c2 = CHARACTERS.find(x => x.id === currentCharId);
  if (c2) {
    updateChatSub(c2, currentChatId ? getChatFilesIndex().find(x => x.id === currentChatId) : null);
    updateNavChatInfo(c2, currentChatId ? getChatFilesIndex().find(x => x.id === currentChatId) : null);
  }
  renderChatMessages();
  toast("已清空当前对话", "success");
}

function renderChatMessages() {
  const container = document.getElementById("chatMessages");
  const c = CHARACTERS.find(x => x.id === currentCharId);
  if (!c || !container) return;
  if (currentCharId) saveChatDraft(currentCharId, currentChatMessages);
  if (currentChatMessages.length === 0) {
    container.innerHTML = `
      <div class="chat-empty">
        <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
        </svg>
        <h3>与 ${escapeHtml(c.zh)} 的对话</h3>
        <p>可以随便输入...</p>
        <p style="margin-top:14px;font-size:11px;opacity:0.6;">发送消息开始对话 · 聊天记录自动保存</p>
      </div>
    `;
    updateContextLength();
    return;
  }
  let html = "";
  for (let i = 0; i < currentChatMessages.length; i++) {
    const m = currentChatMessages[i];
    const prev = i > 0 ? currentChatMessages[i - 1] : null;
    if (prev && m.ts && prev.ts && m.ts - prev.ts > 300000) {
      const d = new Date(m.ts);
      const hh = String(d.getHours()).padStart(2, "0");
      const mm = String(d.getMinutes()).padStart(2, "0");
      html += '<div class="msg-time-divider">' + hh + ':' + mm + '</div>';
    }
    html += renderMessage(m, c, i);
  }
  container.innerHTML = html;
  container.querySelectorAll(".msg").forEach(el => {
    el.addEventListener("click", () => {
      container.querySelectorAll(".msg.active").forEach(m => { if (m !== el) { m.classList.remove("active"); clearTimeout(m._actionTimer); } });
      el.classList.toggle("active");
      clearTimeout(el._actionTimer);
      if (el.classList.contains("active")) {
        el._actionTimer = setTimeout(() => el.classList.remove("active"), 3000);
      }
    });
  });
  scrollChatToBottom();
  updateContextLength();
}

function parseSegments(text) {
  const normal = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!normal) return [];
  const actionMatch = normal.match(/^\*([^*]+)\*/);
  if (actionMatch && actionMatch.index === 0) {
    const rest = normal.slice(actionMatch.index + actionMatch[0].length).trim();
    const segs = [{ type: "action", content: actionMatch[0] }];
    if (rest) segs.push({ type: "dialogue", content: rest });
    return segs;
  }
  return [{ type: "dialogue", content: normal }];
}

function createParagraphStreamer() {
  const startIdx = currentChatMessages.length;
  let hasSlot = false;
  let rendered = false;

  function ensureSlot() {
    if (!hasSlot) {
      currentChatMessages.push({ role: "assistant", content: "", ts: Date.now(), loading: true });
      hasSlot = true;
    }
  }

  function update(fullText) {
    const normal = fullText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    ensureSlot();
    const slot = currentChatMessages[startIdx];
    if (slot.loading) delete slot.loading;
    slot.content = normal;
    if (!rendered) {
      renderChatMessages();
      rendered = true;
    } else {
      const el = document.getElementById("msg-" + startIdx);
      if (el) { const b = el.querySelector(".msg-bubble"); if (b) b.innerHTML = renderMarkdown(normal); }
    }
    scrollChatToBottom();
  }

  function finalize(text) {
    const full = (text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    ensureSlot();
    const slot = currentChatMessages[startIdx];
    if (slot.loading) delete slot.loading;
    slot.content = full;
    renderChatMessages();
    scrollChatToBottom();
  }

  function abort(errorMsg) {
    ensureSlot();
    const slot = currentChatMessages[startIdx];
    if (slot.loading) delete slot.loading;
    slot.content = errorMsg || slot.content || "";
    renderChatMessages();
  }

  ensureSlot();
  renderChatMessages();
  return { update, finalize, abort };
}

function scrollChatToBottom() {
  const body = document.querySelector(".chat-body");
  if (body) setTimeout(() => { body.scrollTop = body.scrollHeight; }, 50);
}

function renderMarkdown(content) {
  try {
    if (typeof marked !== "undefined" && marked.parse) {
      marked.setOptions({ breaks: true, gfm: true });
      const html = (marked.parse(content || "")).trim();
      if (typeof DOMPurify !== "undefined" && DOMPurify.sanitize) return DOMPurify.sanitize(html, { ADD_ATTR: ["target"] });
      return html;
    }
  } catch (e) { console.warn("marked render error:", e); }
  return escapeHtml(content || "");
}

function formatTimestamp(ts) {
  if (!ts) return "--:--";
  const d = new Date(ts);
  if (isNaN(d.getTime())) return "--:--";
  const hh = pad(d.getHours());
  const mm = pad(d.getMinutes());
  const full = `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${hh}:${mm}:${pad(d.getSeconds())}`;
  return `<span class="msg-timestamp" title="${full}">${hh}:${mm}</span>`;
}

function renderMessage(m, char, idx) {
  if (m.role === "system") {
    return `<div class="msg system"><div class="msg-bubble">${escapeHtml(m.content)}</div></div>`;
  }
  const isUser = m.role === "user";
  const avatar = isUser
    ? `<div class="msg-avatar user-avatar">老</div>`
    : `<img class="msg-avatar" src="${escapeHtml(safeUrl(char.image))}" alt="" decoding="async" />`;
  const actions = renderMessageActions(idx, isUser);
  const bubbleContent = m.loading ? `<div class="msg-loading"><span>正在输出</span><div class="dots"><span></span><span></span><span></span></div></div>` : (isUser ? escapeHtml(m.content) : renderMarkdown(m.content));
  const bubbleClass = isUser ? "msg-bubble" : m.type === "dialogue" ? "msg-bubble markdown-body dialogue" : "msg-bubble markdown-body";
  const tsHtml = m.ts ? formatTimestamp(m.ts) : "";
  const senderName = !isUser ? `<div class="msg-sender-name">${escapeHtml(char.zh)}</div>` : "";
  return `
    <div class="msg ${isUser ? 'user' : 'ai'}" id="msg-${idx}">
      ${!isUser ? avatar : ''}
      <div class="msg-content-wrap">
        ${senderName}
        <div class="${bubbleClass}">${bubbleContent}</div>
        ${tsHtml}
        <div class="msg-actions">${actions}</div>
      </div>
      ${isUser ? avatar : ''}
    </div>
  `;
}

function isLastUserMsg(idx) {
  for (let i = currentChatMessages.length - 1; i >= 0; i--) {
    if (currentChatMessages[i].role === "user") return i === idx;
  }
  return false;
}

function isLastAiMsg(idx) {
  for (let i = currentChatMessages.length - 1; i >= 0; i--) {
    if (currentChatMessages[i].role === "assistant") return i === idx;
  }
  return false;
}

function renderMessageActions(idx, isUser) {
  if (!idx && idx !== 0) return "";
  const btns = [];
  btns.push(`<button class="msg-action-btn icon-only" onclick="copyMsg(${idx})" title="复制"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>`);
  if (isUser && isLastUserMsg(idx) && !currentChatId) {
    btns.push(`<button class="msg-action-btn icon-only" onclick="editMsg(${idx})" title="编辑"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg></button>`);
  }
  if (!isUser && isLastAiMsg(idx) && !currentChatId) {
    btns.push(`<button class="msg-action-btn icon-only" onclick="regenerateMsg(${idx})" title="重新输出"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg></button>`);
  }
  return btns.join("");
}

function copyMsg(idx) {
  const m = currentChatMessages[idx];
  if (!m) return;
  navigator.clipboard.writeText(m.content).then(() => toast("已复制", "success")).catch(() => {});
}

function regenerateMsg(idx) {
  const m = currentChatMessages[idx];
  if (!m || m.role !== "assistant") return;
  let userIdx = -1;
  for (let i = idx - 1; i >= 0; i--) {
    if (currentChatMessages[i].role === "user") { userIdx = i; break; }
  }
  if (userIdx < 0) return;
  currentChatMessages.splice(idx, 1);
  renderChatMessages();
  const c = CHARACTERS.find(x => x.id === currentCharId);
  if (c) generateAIResponse(c, { retract: true });
}

function editMsg(idx) {
  const m = currentChatMessages[idx];
  if (!m || m.role !== "user") return;
  const msgEl = document.getElementById("msg-" + idx);
  if (!msgEl) return;
  const bubble = msgEl.querySelector(".msg-bubble");
  if (!bubble) return;
  bubble.innerHTML = '<textarea class="edit-textarea" id="editArea-' + idx + '">' + escapeHtml(m.content) + '</textarea><div class="edit-actions"><button class="btn-cancel" onclick="cancelEdit(' + idx + ')">取消</button><button class="btn-primary" onclick="saveEdit(' + idx + ')">保存</button></div>';
  const ta = document.getElementById("editArea-" + idx);
  if (ta) { ta.focus(); ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px"; ta.addEventListener("input", function() { this.style.height = "auto"; this.style.height = this.scrollHeight + "px"; }); }
}

function cancelEdit(idx) {
  renderChatMessages();
}

function saveEdit(idx) {
  const m = currentChatMessages[idx];
  if (!m) return;
  const ta = document.getElementById("editArea-" + idx);
  if (!ta) return;
  const newText = ta.value.trim();
  if (newText === m.content || !newText) { renderChatMessages(); return; }
  m.content = newText;
  if (idx + 1 < currentChatMessages.length && currentChatMessages[idx + 1].role === "assistant") {
    currentChatMessages.splice(idx + 1, 1);
  }
  renderChatMessages();
  const c = CHARACTERS.find(x => x.id === currentCharId);
  if (c) generateAIResponse(c, { retract: true });
}

function updateContextLength() {
  const el = document.getElementById("chatContextText");
  if (!el) return;
  el.textContent = currentChatMessages.length;
}


function initApiStatus() {
  apiStatus = currentUser
    ? { state: "online", latency: 0, ts: 0, msg: "已连接" }
    : { state: "untested", latency: 0, ts: 0, msg: "未登录" };
  updateApiStatusUI();
}

function updateApiStatusUI() {
  const el = document.getElementById("apiStatus");
  if (!el) return;
  const dot = el.querySelector(".status-dot");
  const txt = document.getElementById("apiStatusText");
  el.className = "api-status " + apiStatus.state;
  if (dot) dot.style.background = apiStatus.state === "online" ? "#66bb6a" : apiStatus.state === "error" ? "#ef5350" : apiStatus.state === "testing" ? "#ffa726" : "#999";
  if (txt) txt.textContent = apiStatus.msg || (apiStatus.state === "online" ? (apiStatus.latency ? `${apiStatus.latency}ms` : "在线") : apiStatus.state === "error" ? "连接失败" : "未测试");
}


function toggleApiPanel() {
  const panel = document.getElementById("apiPanel");
  if (!panel) return;
  panel.classList.toggle("open");
}

function switchPanelTab(name) {
  document.querySelectorAll(".panel-tab").forEach(t =>
    t.classList.toggle("active", t.dataset.tab === name));
  document.querySelectorAll(".tab-content").forEach(c =>
    c.classList.toggle("active", c.id === "tab-" + name));
}

function toggleChatSettings() {
  const panel = document.getElementById("chatSettings");
  if (!panel) return;
  panel.classList.toggle("open");
  if (panel.classList.contains("open")) loadChatSettings();
}
function loadChatSettings() {
  const cfg = getConfig();
  const temp = cfg.chatTemp ?? 0.8;
  const affinity = cfg.chatAffinity ?? 50;
  const imagine = cfg.chatImagination ?? 1;
  const words = cfg.chatOutputWords ?? 0;
  const action = cfg.chatActionDesc !== false;
  const tEl = document.getElementById("csTemp");
  const aEl = document.getElementById("csAffinity");
  const iEl = document.getElementById("csImagine");
  const tvEl = document.getElementById("csTempVal");
  const avEl = document.getElementById("csAffinityVal");
  const ivEl = document.getElementById("csImagineVal");
  const atEl = document.getElementById("csActionToggle");
  if (tEl) { tEl.value = temp; if (tvEl) tvEl.textContent = temp; }
  if (aEl) { aEl.value = affinity; if (avEl) avEl.textContent = affinity; }
  if (iEl) { iEl.value = imagine; if (ivEl) ivEl.textContent = imagine; }
  document.querySelectorAll(".cs-word-opt").forEach(el => {
    el.classList.toggle("active", parseInt(el.dataset.v) === words);
  });
  if (atEl) { atEl.classList.toggle("active", action); atEl.setAttribute("aria-checked", action); }
  const qrEl = document.getElementById("csQuickReplyToggle");
  if (qrEl) { const qr = cfg.chatQuickReply !== false; qrEl.classList.toggle("active", qr); qrEl.setAttribute("aria-checked", qr); }
}
function saveChatSetting(key, val) {
  const cfg = getConfig();
  if (key === "temp") cfg.chatTemp = parseFloat(val);
  else if (key === "affinity") cfg.chatAffinity = parseInt(val);
  else if (key === "imagination") cfg.chatImagination = parseInt(val);
  saveConfig(cfg);
}
function selectOutputWords(val) {
  const cfg = getConfig();
  cfg.chatOutputWords = val;
  saveConfig(cfg);
  document.querySelectorAll(".cs-word-opt").forEach(el => el.classList.toggle("active", parseInt(el.dataset.v) === val));
}
function toggleActionDesc() {
  const el = document.getElementById("csActionToggle");
  if (!el) return;
  const now = el.classList.contains("active");
  const cfg = getConfig();
  cfg.chatActionDesc = !now;
  saveConfig(cfg);
  el.classList.toggle("active");
  el.setAttribute("aria-checked", !now);
}
function toggleQuickReply() {
  const el = document.getElementById("csQuickReplyToggle");
  if (!el) return;
  const now = el.classList.contains("active");
  const cfg = getConfig();
  cfg.chatQuickReply = !now;
  saveConfig(cfg);
  el.classList.toggle("active");
  el.setAttribute("aria-checked", !now);
  if (now) hideQuickReplies();
}
function quickReplyEnabled() {
  return getConfig().chatQuickReply !== false;
}
function hideQuickReplies() {
  const bar = document.getElementById("quickReplyBar");
  if (bar) { bar.innerHTML = ""; bar.style.display = "none"; }
}
function fillQuickReply(text) {
  const inp = document.getElementById("chatInput");
  if (!inp) return;
  inp.value = text;
  inp.focus();
  autoResize(inp);
  hideQuickReplies();
}
async function loadQuickReplies(c) {
  if (!quickReplyEnabled() || !currentAccessToken) { hideQuickReplies(); return; }
  const cfg = getConfig();
  const model = cfg.deeixModel || deeixModels[0]?.platformModelName || "gemini-3.5-flash";
  const thirdParty = cfg.chatMode === "thirdparty" ? getThirdPartyConfig() : null;
  const settings = {
    affinity: cfg.chatAffinity ?? 50,
    imagination: cfg.chatImagination ?? 50,
    wordLimit: cfg.chatOutputWords || 0,
    actionDesc: cfg.chatActionDesc !== false,
  };
  let msgs = [];
  const ctx = currentChatMessages.filter(m => m.role !== "system");
  if (ctx.length > 0) msgs = ctx.slice(-6).map(m => ({ role: m.role, content: m.content }));
  const body = {
    accessToken: currentAccessToken, characterId: currentCharId,
    messages: msgs, model, settings,
  };
  try {
    const res = await fetch("/api/ba/suggest", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    if (!res.ok) { hideQuickReplies(); return; }
    const d = await res.json();
    const list = d.suggestions || [];
    if (!list.length) { hideQuickReplies(); return; }
    const bar = document.getElementById("quickReplyBar");
    if (!bar) return;
    bar.innerHTML = list.map(s => `<button class="quick-reply-chip" onclick="fillQuickReply('${escapeHtml(s).replace(/'/g, "\\'")}')">${escapeHtml(s)}</button>`).join("");
    bar.style.display = "flex";
  } catch (e) { hideQuickReplies(); }
}

let genImgSize = "1024x1024";
let genImgModel = "";
let genImgAbort = null;

function toggleImageGen() {
  const area = document.getElementById("imageGenArea");
  if (!area) return;
  const show = area.style.display !== "block";
  area.style.display = show ? "block" : "none";
  if (show) initImageGen();
}

function initImageGen() {
  loadImageGenModels();
  const preview = document.getElementById("genPreview");
  if (preview) {
    preview.classList.remove("has-image");
    preview.innerHTML = '<div class="gen-placeholder">🎨 点击「生成」按钮</div>';
  }
  const btn = document.getElementById("genGoBtn");
  if (btn) btn.disabled = false;
}

function loadImageGenModels() {
  const container = document.getElementById("genModelOptions");
  if (!container) return;
  const imgModels = deeixModels.filter(m => {
    try { const k = JSON.parse(m.kindsJSON || "[]"); return k.includes("image_gen") || k.includes("image_generation"); }
    catch { return false; }
  });
  if (imgModels.length === 0) {
    container.innerHTML = '<span style="font-size:11px;color:var(--text-secondary);opacity:0.5">无可用生图模型</span>';
    return;
  }
  if (!genImgModel) genImgModel = imgModels[0].platformModelName;
  container.innerHTML = imgModels.map(m =>
    `<span class="gen-model-opt ${m.platformModelName === genImgModel ? 'active' : ''}" onclick="selectGenModel('${escapeHtml(m.platformModelName)}')">${m.vendor ? escapeHtml(m.vendor) + ' ' : ''}${escapeHtml(m.platformModelName)}</span>`
  ).join("");
}

function selectGenModel(name) {
  genImgModel = name;
  document.querySelectorAll(".gen-model-opt").forEach(el => el.classList.toggle("active", el.textContent.trim().includes(name)));
}

function selectGenSize(size) {
  genImgSize = size;
  document.querySelectorAll(".gen-size-opt").forEach(el => el.classList.toggle("active", el.dataset.s === size));
}

async function startImageGen() {
  if (genImgAbort) { genImgAbort.abort(); genImgAbort = null; }
  const lastMsg = [...currentChatMessages].reverse().find(m => m.role === "assistant" && m.content);
  if (!lastMsg) { toast("没有可用的 AI 回复作为提示词", "error"); return; }
  const prompt = lastMsg.content.slice(0, 2000);
  const convId = deeixConvId;
  if (!convId && currentAccessToken) {
    const r = await ensureDeeixConv("Image Generation");
    if (!r || r.error) { toast("无法创建对话", "error"); return; }
  }
  if (!deeixConvId) { toast("请先开始对话", "error"); return; }
  const preview = document.getElementById("genPreview");
  const btn = document.getElementById("genGoBtn");
  if (!preview || !btn) return;
  preview.classList.remove("has-image");
  preview.innerHTML = '<div class="gen-loading"><div class="gen-loading-bar"></div><span>✨ 生成中...</span></div>';
  btn.disabled = true;
  genImgAbort = new AbortController();
  try {
    const res = await fetch(DEEIX_API + "/conversations/" + deeixConvId + "/media/images/generations/stream", {
      method: "POST",
      headers: { Authorization: "Bearer " + currentAccessToken, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, size: genImgSize, model: genImgModel }),
      signal: genImgAbort.signal
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      preview.innerHTML = '<div class="gen-placeholder">❌ 生成失败</div>';
      toast("生图失败: HTTP " + res.status, "error");
      return;
    }
    let imageUrl = "";
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        const t = line.trim();
        if (!t) continue;
        try {
          let json;
          if (t.startsWith("data:")) json = JSON.parse(t.slice(5).trim());
          else json = JSON.parse(t);
          if (json.type === "delta" && json.delta) imageUrl = json.delta;
          else if (json.type === "completed" && json.data?.imageUrl) imageUrl = json.data.imageUrl;
          else if (json.type === "completed" && json.data?.url) imageUrl = json.data.url;
          else if (json.type === "completed" && json.data?.data?.url) imageUrl = json.data.data.url;
          else if (json.errorMsg || json.errorCode) throw new Error(json.errorMsg || json.errorCode);
          else if (json.status === "error") throw new Error(json.errorText || "unknown");
          else if (json.status === "completed") {
            if (json.data?.url) imageUrl = json.data.url;
            else if (json.data?.imageUrl) imageUrl = json.data.imageUrl;
            else if (json.url) imageUrl = json.url;
            else if (json.imageUrl) imageUrl = json.imageUrl;
          }
          if (imageUrl) {
            preview.classList.add("has-image");
            preview.innerHTML = `<img src="${escapeHtml(safeUrl(imageUrl))}" alt="generated" />`;
            btn.disabled = false;
          }
        } catch {}
      }
    }
    if (!imageUrl) {
      preview.innerHTML = '<div class="gen-placeholder">❌ 未生成图片</div>';
      toast("生图未返回图片", "error");
    }
  } catch (e) {
    if (e.name === "AbortError") return;
    preview.innerHTML = '<div class="gen-placeholder">❌ 生成失败</div>';
    toast("生图失败: " + e.message, "error");
  }
  btn.disabled = false;
  genImgAbort = null;
}

function openGenImageFull() {
  const img = document.querySelector(".gen-preview img");
  if (!img) return;
  window.open(img.src, "_blank");
}

function showContextDetail() {
  const total = currentChatMessages.length;
  toast(`当前对话共 ${total} 条消息`, "info");
}

async function sendMessage() {
  const input = document.getElementById("chatInput");
  if (!input) return;
  const text = input.value.trim();
  if (!text) return;
  if (!currentCharId) { toast("请先选择角色", "error"); return; }
  if (isGenerating) { toast("正在生成中...", "info"); return; }
  const c = CHARACTERS.find(x => x.id === currentCharId);
  if (!c) return;
  input.value = "";
  input.style.height = "44px";
  hideQuickReplies();
  currentChatMessages.push({ role: "user", content: text, ts: Date.now() });
  renderChatMessages();
  await generateAIResponse(c);
}

async function generateAIResponse(c, opts = {}) {
  const cfg = getConfig();
  if (!currentAccessToken || !currentUser) { toast("请先登录平台账号", "error"); return; }
  const wordLimit = cfg.chatOutputWords || 0;
  const maxOutput = wordLimit > 0 ? Math.max(cfg.maxOutput || 500, wordLimit * 3) : (cfg.maxOutput || 500);
  const temperature = cfg.chatTemp ?? 0.8;

  const thirdParty = cfg.chatMode === "thirdparty" ? getThirdPartyConfig() : null;
  let model, url, payload;
  if (thirdParty) {
    url = "/api/ba-thirdparty";
    model = thirdParty.model || THIRD_PARTY_PRESETS[thirdParty.provider]?.model || "";
    payload = { characterId: currentCharId, baseUrl: thirdParty.baseUrl, apiKey: thirdParty.apiKey, model, messages: null, settings: null, maxOutput, temperature };
  } else {
    model = getConfig().deeixModel || deeixModels[0]?.platformModelName || "gemini-3.5-flash";
    const modelCfg = deeixModels.find(m => m.platformModelName === model);
    if (modelCfg?.pricing?.isFree) {
      const now = Date.now();
      freeRateLimit.timestamps = freeRateLimit.timestamps.filter(t => now - t < freeRateLimit.window);
      if (freeRateLimit.timestamps.length >= freeRateLimit.max) {
        toast("免费模型请求频繁，请等待30秒后再试", "error");
        return;
      }
      freeRateLimit.timestamps.push(now);
    }
    url = "/api/ba-deeix";
    payload = { characterId: currentCharId, accessToken: currentAccessToken, model, messages: null, settings: null, maxOutput, temperature };
  }

  let msgs = [];
  if (cfg.contextEnabled !== false) {
    const ctx = currentChatMessages.filter(m => m.role !== "system");
    if (ctx.length > 0) msgs = ctx.map(m => ({ role: m.role, content: m.content }));
  } else {
    const lastUser = [...currentChatMessages].reverse().find(m => m.role === "user");
    if (lastUser) msgs = [{ role: "user", content: lastUser.content }];
  }
  if (msgs.length === 0) msgs = [{ role: "user", content: "你好" }];

  const settings = {
    affinity: cfg.chatAffinity ?? 50,
    imagination: cfg.chatImagination ?? 50,
    wordLimit,
    actionDesc: cfg.chatActionDesc !== false,
    retract: !!opts.retract,
  };

  payload.messages = msgs;
  payload.settings = settings;

  const streamer = createParagraphStreamer();
  isGenerating = true;
  currentAbortController = new AbortController();
  document.getElementById("stopBtn").style.display = "grid";
  document.getElementById("sendBtn").style.display = "none";

  let fullText = "";

  try {
    const res = await fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: currentAbortController.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}${errText ? ": " + errText.slice(0, 150) : ""}`);
    }
    let streamFinished = false;
    let streamError = false;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const line of lines) {
        const t = line.trim();
        if (!t) continue;
        try {
          let j;
          if (t.startsWith("data:")) { const p = t.slice(5).trim(); if (p === "[DONE]") continue; j = JSON.parse(p); }
          else j = JSON.parse(t);
          if (j.type === "delta" || j.type === "message") { const text = j.delta || j.content; if (text) { fullText += text; streamer.update(fullText); } }
          else if (j.type === "done" || j.done || j.type === "completed") { streamFinished = true; }
          else if (j.type === "error" || j.error) {
            let m = j.errorMsg || j.errorCode || j.error || "未知错误";
            const tips = [];
            if (m.includes("insufficient balance") || m.includes("insufficient_funds")) { m = "余额不足，无法调用模型"; tips.push("去 订阅管理 充值"); }
            else if (m.includes("project not found")) { m = "对话项目不存在，已自动跳过"; }
            else if (m.includes("upstream.unavailable") || m.includes("No available channel") || m.includes("all routes unavailable")) { m = "此模型不可用"; }
            else if (m.includes("Rate limit") || m.includes("rate limit")) { m = "模型调用频率超限，请稍后再试"; }
            if (tips.length) m += "\n\n" + tips.map(t => "→ " + t).join("\n");
            streamError = true;
            streamer.abort(m);
          }
          else if (j.content && !j.type) { fullText += j.content; streamer.update(fullText); }
        } catch {}
      }
    }
    if (streamFinished && !streamError) {
      streamer.finalize(fullText);
      saveChatDraft(currentCharId, currentChatMessages);
    } else if (fullText && !streamError) {
      streamer.finalize(fullText);
      saveChatDraft(currentCharId, currentChatMessages);
    }
    loadQuickReplies(c).catch(() => {});
  } catch (err) {
    if (err.name === "AbortError") {
      streamer.finalize(fullText || "[已停止]");
    } else {
      streamer.abort(`[错误] ${err.message}`);
    }
  }
  isGenerating = false;
  currentAbortController = null;
  document.getElementById("stopBtn").style.display = "none";
  document.getElementById("sendBtn").style.display = "grid";
}

function stopGeneration() {
  if (currentAbortController) {
    currentAbortController.abort();
    toast("已停止生成", "info");
  }
}

function openChatFiles() {
  const modal = document.getElementById("chatFilesModal");
  if (!modal) return;
  modal.classList.add("open");
  document.body.style.overflow = "hidden";
  renderChatFiles();
}

function closeChatFiles() {
  document.getElementById("chatFilesModal")?.classList.remove("open");
  if (!currentCharId) document.body.style.overflow = "";
}

function renderChatFiles() {
  const body = document.getElementById("chatFilesBody");
  if (!body) return;
  const idx = getChatFilesIndex();
  const query = (document.getElementById("chatSearchInput")?.value || "").toLowerCase();
  let filtered = idx;
  if (query) {
    filtered = idx.filter(f => {
      if (f.name.toLowerCase().includes(query)) return true;
      const data = getChatFileData(f.id);
      return data.some(m => m.content?.toLowerCase().includes(query));
    });
  }
  if (filtered.length === 0) {
    body.innerHTML = `<div class="empty-files">${query ? "未找到匹配的对话记录" : "暂无保存的对话记录"}</div>`;
    return;
  }
  body.innerHTML = filtered.sort((a, b) => b.ts - a.ts).map(f => {
    const c = CHARACTERS.find(x => x.id === f.charId);
    return `
      <div class="chat-file">
        <img class="chat-file-icon" src="${escapeHtml(safeUrl(c?.image || ''))}" alt="" onerror="this.style.opacity=0.2" />
        <div class="chat-file-info">
          <div class="name">${escapeHtml(f.name)}</div>
          <div class="meta">${escapeHtml(f.charName || '未知')} · ${f.msgCount} 条消息 · ${new Date(f.ts).toLocaleDateString()}</div>
        </div>
        <button class="file-action-btn" onclick="loadChatFile('${f.id}')">打开</button>
        <button class="file-action-btn danger" onclick="deleteChatFile('${f.id}')">删除</button>
      </div>
    `;
  }).join("");
}

function filterChatFiles() {
  renderChatFiles();
}

function loadChatFile(id) {
  const idx = getChatFilesIndex();
  const f = idx.find(x => x.id === id);
  if (!f) { toast("对话记录不存在", "error"); return; }
  currentCharId = f.charId;
  currentChatId = f.id;
  currentChatMessages = getChatFileData(f.id);
  const c = CHARACTERS.find(x => x.id === f.charId);
  if (!c) { toast("角色数据不存在", "error"); return; }
  const avatar = document.getElementById("chatAvatar");
  const name = document.getElementById("chatName");
  if (avatar) { avatar.src = c.image; avatar.onerror = function() { this.style.opacity = 0.2; }; }
  if (name) name.textContent = c.zh;
  updateChatSub(c, f);
  updateNavChatInfo(c, f);
  document.getElementById("chatOverlay").classList.add("open");
  document.body.style.overflow = "hidden";
  renderChatMessages();
  initApiStatus();
  initQuickModelSelect();
  closeChatFiles();
  setTimeout(() => { const inp = document.getElementById("chatInput"); if (inp && window.innerWidth >= 1024) inp.focus(); }, 350);
}

function deleteChatFile(id) {
  if (!confirm("确定删除此对话记录？")) return;
  const idx = getChatFilesIndex();
  const f = idx.find(x => x.id === id);
  if (f && currentCharId === f.charId && currentChatId === f.id) {
    currentChatId = null;
    currentChatMessages = [];
  }
  deleteChatFileData(id);
  renderChatFiles();
  toast("已删除", "success");
}

function exportAllChats() {
  const idx = getChatFilesIndex();
  const data = idx.map(f => ({ ...f, messages: getChatFileData(f.id) }));
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `ba-chat-export-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  toast("已导出", "success");
}

function handleImportData(obj) {
  if (!obj || !Array.isArray(obj)) return 0;
  let count = 0;
  const idx = getChatFilesIndex();
  const existIds = new Set(idx.map(f => f.id));
  for (const item of obj) {
    if (!item.id || !item.charId || !item.name || !Array.isArray(item.messages)) continue;
    if (existIds.has(item.id)) {
      item.id = genUniqueId();
    }
    existIds.add(item.id);
    idx.push({ id: item.id, charId: item.charId, charName: item.charName || "", name: item.name, ts: item.ts || Date.now(), msgCount: item.messages.length });
    saveChatFileData(item.id, item.messages);
    count++;
  }
  saveChatFilesIndex(idx);
  return count;
}

function importChatsFromFile(input) {
  const file = input.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const obj = JSON.parse(e.target.result);
      const count = handleImportData(obj);
      if (count > 0) {
        toast(`已导入 ${count} 份对话`, "success");
        renderChatFiles();
        renderCards();
      } else {
        toast("未导入任何对话", "error");
      }
    } catch { toast("文件格式错误", "error"); }
  };
  reader.readAsText(file);
  input.value = "";
}

function openNameModal(mode) {
  saveAsMode = mode || "new";
  const title = document.getElementById("nameModalTitle");
  const sub = document.getElementById("nameModalSub");
  const input = document.getElementById("nameInput");
  if (title) title.textContent = mode === "rename" ? "重命名" : mode === "branch" ? "另存为新对话" : "保存对话";
  if (sub) sub.textContent = mode === "rename" ? "修改对话名称" : "为这份聊天记录起个名字";
  if (input) {
    input.value = mode === "rename" && editingChatId ? (getChatFilesIndex().find(f => f.id === editingChatId)?.name || "") : "";
    input.placeholder = currentCharId ? `与 ${CHARACTERS.find(c => c.id === currentCharId)?.zh || ''} 的对话` : "对话名称";
  }
  document.getElementById("nameModal")?.classList.add("open");
  document.body.style.overflow = "hidden";
  setTimeout(() => input?.focus(), 100);
}

function closeNameModal() {
  document.getElementById("nameModal")?.classList.remove("open");
  if (!currentCharId) document.body.style.overflow = "";
}

function confirmSaveName() {
  const input = document.getElementById("nameInput");
  if (!input) return;
  const name = input.value.trim() || `对话 ${new Date().toLocaleString()}`;
  if (!currentCharId) { toast("请先选择角色", "error"); return; }
  const c = CHARACTERS.find(x => x.id === currentCharId);
  if (!c) { toast("角色不存在", "error"); return; }

  if (saveAsMode === "rename" && editingChatId) {
    const idx = getChatFilesIndex();
    const f = idx.find(x => x.id === editingChatId);
    if (f) { f.name = name; f.ts = Date.now(); saveChatFilesIndex(idx); }
    if (currentChatId === editingChatId) { updateChatSub(c, f); updateNavChatInfo(c, f); }
    toast("已重命名", "success");
  } else {
    const id = genUniqueId();
    const n = genUniqueName(name, currentCharId, null);
    saveChatFileData(id, currentChatMessages);
    upsertChatFile(id, currentCharId, c.zh, n, currentChatMessages);
    currentChatId = id;
    const fm = { id, name: n, charId: currentCharId, charName: c.zh, ts: Date.now(), msgCount: currentChatMessages.length };
    updateChatSub(c, fm);
    updateNavChatInfo(c, fm);
    toast("对话已保存", "success");
  }
  closeNameModal();
  renderCards();
  renderChatFiles();
}

function openCustomRoleModal() {
  document.getElementById("customRoleModal")?.classList.add("open");
  document.body.style.overflow = "hidden";
}

function closeCustomRoleModal() {
  document.getElementById("customRoleModal")?.classList.remove("open");
  if (!currentCharId) document.body.style.overflow = "";
}

async function loadCustomStudentsIntoChars() {
  CHARACTERS.length = ORIGINAL_CHARACTERS_COUNT;
  if (!currentAccessToken) return;
  try {
    const res = await fetch("/api/ba/char/list?accessToken=" + encodeURIComponent(currentAccessToken));
    if (!res.ok) return;
    const students = await res.json();
    if (!Array.isArray(students)) return;
    for (const s of students) {
      if (!s.id || !s.zh || !s.persona) continue;
      CHARACTERS.push({
        id: s.id,
        zh: s.zh, jp: s.jp || "", tw: "",
        school: s.school || "自定义", role: s.role || "角色", rarity: s.rarity || 1,
        image: s.image || "https://via.placeholder.com/100?text=OC",
        desc: s.zh,
        persona: s.persona,
      });
    }
  } catch {}
}

async function saveCustomStudent() {
  const zh = document.getElementById("customName")?.value?.trim();
  const persona = document.getElementById("customPersona")?.value?.trim();
  if (!zh || !persona) { toast("请填写角色名和人设", "error"); return; }
  if (!currentAccessToken) { toast("请先登录平台账号", "error"); return; }
  const school = document.getElementById("customSchool")?.value?.trim() || "自定义";
  const role = document.getElementById("customRole")?.value?.trim() || "角色";
  const image = document.getElementById("customImage")?.value?.trim() || "";
  try {
    const res = await fetch("/api/ba/char/save", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accessToken: currentAccessToken, zh, persona, school, role, image }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { toast("保存失败: " + (d.error || res.status), "error"); return; }
  } catch { toast("保存失败", "error"); return; }
  document.getElementById("customName").value = "";
  document.getElementById("customPersona").value = "";
  document.getElementById("customSchool").value = "";
  document.getElementById("customRole").value = "";
  document.getElementById("customImage").value = "";
  closeCustomRoleModal();
  await loadCustomStudentsIntoChars();
  renderCards();
  toast(`已添加自定义角色「${zh}」`, "success");
}

function setupDragDrop() {
  const modal = document.querySelector(".modal-overlay");
  if (!modal) return;
  modal.addEventListener("dragover", (e) => { e.preventDefault(); e.stopPropagation(); modal.classList.add("drag-over"); });
  modal.addEventListener("dragleave", () => modal.classList.remove("drag-over"));
  modal.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    modal.classList.remove("drag-over");
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;
    let importedCount = 0;
    let pending = files.length;
    for (const file of files) {
      if (!file.name.endsWith(".json") && file.type !== "application/json") { pending--; continue; }
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const obj = JSON.parse(ev.target.result);
          importedCount += handleImportData(obj);
        } catch {}
        pending--;
        if (pending <= 0) {
          if (importedCount > 0) { toast(`已导入 ${importedCount} 份对话`, "success"); renderChatFiles(); renderCards(); }
          else toast("未导入任何对话（文件格式不支持）", "error");
        }
      };
      reader.readAsText(file);
    }
    if (pending === 0) toast("请拖入 JSON 文件", "error");
  });
}

function setupViewportHandler() {
  if (!window.visualViewport) return;
  let scrollTimer = null;

  document.addEventListener("focusout", (e) => {
    if (["INPUT", "TEXTAREA"].includes(e.target.tagName)) {
      setTimeout(() => {
        window.scrollTo({ top: 0, behavior: "instant" });
      }, 50);
    }
  });

  window.visualViewport.addEventListener("resize", () => {
    const overlay = document.getElementById("chatOverlay");
    if (!overlay || !overlay.classList.contains("open")) return;
    
    if (window.innerWidth < 1024) {
      const height = window.visualViewport.height;
      const offsetTop = window.visualViewport.offsetTop;
      overlay.style.height = `${height}px`;
      overlay.style.top = `${offsetTop}px`;
      if (height >= window.innerHeight - 20) {
        window.scrollTo({ top: 0, behavior: "instant" });
      }
    } else {
      overlay.style.height = "";
      overlay.style.top = "";
    }

    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => scrollChatToBottom(), 100);
  });
}

function toggleChatMenu(e) {
  e.stopPropagation();
  const wrap = e.currentTarget.closest(".chat-more-wrap");
  if (!wrap) return;
  const menu = wrap.querySelector(".chat-menu");
  if (!menu) return;
  document.querySelectorAll(".chat-menu.show").forEach(m => { if (m !== menu) m.classList.remove("show"); });
  menu.classList.toggle("show");
}

document.addEventListener("click", () => {
  document.querySelectorAll(".chat-menu.show").forEach(m => m.classList.remove("show"));
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (document.getElementById("nameModal")?.classList.contains("open")) { closeNameModal(); return; }
  if (document.getElementById("customRoleModal")?.classList.contains("open")) { closeCustomRoleModal(); return; }
  if (document.getElementById("thirdPartyModal")?.classList.contains("open")) { closeThirdPartyModal(); return; }
  if (document.getElementById("chatFilesModal")?.classList.contains("open")) { closeChatFiles(); return; }
  if (document.getElementById("chatOverlay")?.classList.contains("open")) { closeChat(); return; }
  if (document.getElementById("apiPanel")?.classList.contains("open")) { toggleApiPanel(); return; }
});

// Boot screen animation
document.addEventListener("DOMContentLoaded", () => {
  const bootScreen = document.getElementById("bootScreen");
  const bootStatus = document.getElementById("bootStatus");
  if (!bootScreen) return;

  const statuses = [
    "INITIALIZING MEMORIES...",
    "LOADING CHARACTERS DATABASE...",
    "VERIFYING SCHALE AUTHORIZATION...",
    "ESTABLISHING MOMOTALK ENCRYPTION...",
    "AUTHENTICATING WITH PLATFORM...",
    "SYSTEM READY."
  ];

  let step = 0;
  const interval = setInterval(() => {
    if (step < statuses.length) {
      if (bootStatus) bootStatus.textContent = statuses[step];
      step++;
    } else {
      clearInterval(interval);
      bootScreen.classList.add("fade-out");
      setTimeout(() => {
        bootScreen.style.display = "none";
      }, 600);
    }
  }, 300);
  initAuth();
  captureInviteCode();
  const ni = document.getElementById("navChatInfo");
  if (ni) ni.style.display = "none";
});

// Model management and quick model switch
function initQuickModelSelect() {
  const dropdown = document.getElementById("navModelDropdown");
  const textEl = document.getElementById("navModelText");
  if (!dropdown || !textEl) return;

  const cfg = getConfig();
  const thirdParty = cfg.chatMode === "thirdparty" ? getThirdPartyConfig() : null;

  let displayText = "";
  let itemsHtml = "";
  const svgChip = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/></svg>';
  const svgCloud = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><path d="M17.5 19a4.5 4.5 0 0 0 0-9 6 6 0 0 0-11.4 1.5A4 4 0 0 0 7 19h10.5z"/></svg>';
  const svgGear = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';

  if (thirdParty) {
    const pName = THIRD_PARTY_PRESETS[thirdParty.provider]?.name || thirdParty.provider;
    const models = getThirdPartyModels(thirdParty);
    const activeModel = thirdParty.model || models[0] || "";
    displayText = escapeHtml(pName) + " · " + escapeHtml(activeModel || "默认");
    itemsHtml = models.map(m =>
      `<div class="nav-model-item ${m === activeModel ? 'active' : ''}" onclick="switchThirdPartyModel('${escapeHtml(m).replace(/'/g, "\\'")}')">${svgChip}<span class="nav-model-name">${escapeHtml(m)}</span></div>`
    ).join("");
    itemsHtml += `
      <div class="nav-model-item" onclick="openThirdPartyConfig()">${svgGear}配置</div>
      <div class="nav-model-item" onclick="selectMode('platform')">${svgCloud}切换为平台模型</div>
    `;
    textEl.innerHTML = svgChip + '<span>' + displayText + '</span>';
    dropdown.innerHTML = itemsHtml;
    return;
  }

  const currentModel = cfg.deeixModel || (deeixModels[0]?.platformModelName || "");

  displayText = currentUser ? currentModel : "请登录";

  if (currentUser && deeixModels.length > 0) {
    deeixModels.forEach(m => {
      const name = m.platformModelName;
      const isSelected = name === currentModel;
      if (isSelected) displayText = name;
      let badge = "";
      if (m.pricing?.isFree) badge = " <span class='price-badge free'>免费</span>";
      else if (m.pricing?.mode === "call") badge = " <span class='price-badge paid'>$" + (m.pricing.callUSDPerCall || 0).toFixed(2) + "/次</span>";
      else if (m.pricing?.mode === "token") badge = " <span class='price-badge paid'>$" + (m.pricing.inputUSDPerMTokens || 0).toFixed(2) + "/M</span>";
      const vendor = m.vendor ? `<span class='vendor-badge'>${escapeHtml(m.vendor)}</span> ` : "";

      itemsHtml += `
        <div class="nav-model-item ${isSelected ? 'active' : ''}" onclick="selectNavModel('deeix:${escapeHtml(name)}')">
          ${vendor}<span class="nav-model-name">${escapeHtml(name)}</span>${badge}
        </div>
      `;
    });
  } else if (!currentUser) {
    itemsHtml = `<div class="nav-model-item">请先登录平台账号</div>`;
  }

  textEl.innerHTML = svgCloud + '<span>' + escapeHtml(displayText) + '</span>';
  dropdown.innerHTML = itemsHtml;
}

function selectNavModel(val) {
  quickSwitchModel(val);
  const dropdown = document.getElementById("navModelDropdown");
  if (dropdown) dropdown.classList.remove("open");
}

function toggleNavModelDropdown(event) {
  event.stopPropagation();
  const dropdown = document.getElementById("navModelDropdown");
  if (dropdown) dropdown.classList.toggle("open");
}

document.addEventListener("click", (e) => {
  const dropdown = document.getElementById("navModelDropdown");
  if (dropdown) dropdown.classList.remove("open");
  const settings = document.getElementById("chatSettings");
  if (settings && settings.classList.contains("open")) {
    if (!settings.contains(e.target) && !e.target.closest("[onclick*='toggleChatSettings']")) {
      settings.classList.remove("open");
    }
  }
});

function quickSwitchModel(val) {
  if (!val.startsWith("deeix:")) return;
  const cfg = getConfig();
  const model = val.slice(6);
  cfg.deeixModel = model;
  delete cfg.provider;
  delete cfg.baseUrl;
  delete cfg.apiKey;
  saveConfig(cfg);
  deeixConvId = null;
  const convMap = JSON.parse(localStorage.getItem("ba_deeix_conv_map") || "{}");
  Object.keys(convMap).forEach(k => {
    if (k === baConvId || k.startsWith(baConvId + "_")) delete convMap[k];
  });
  localStorage.setItem("ba_deeix_conv_map", JSON.stringify(convMap));
  toast("平台模型: " + model, "success");
  initApiStatus();
  initQuickModelSelect();
}

// Export Chat as Image using html2canvas
function exportChatAsImage() {
  const chatMessages = document.getElementById("chatMessages");
  const studentName = document.getElementById("chatName")?.textContent || "学生";
  if (!chatMessages || currentChatMessages.length === 0) {
    toast("聊天内容为空，无法导出图片", "error");
    return;
  }

  toast("正在生成聊天长图，请稍候...", "info");

  // Create temporary container to format for image export
  const clone = chatMessages.cloneNode(true);
  clone.style.position = "absolute";
  clone.style.left = "-9999px";
  clone.style.top = "-9999px";
  clone.style.width = "480px"; // standard mobile width for beautiful export
  clone.style.maxHeight = "none";
  clone.style.height = "auto";
  clone.style.padding = "24px 16px";
  clone.style.background = document.documentElement.getAttribute("data-theme") === "dark" ? "#1a1520" : "#fff";
  clone.style.display = "flex";
  clone.style.flexDirection = "column";
  clone.style.gap = "16px";
  
  // Hide action buttons in clone
  clone.querySelectorAll(".msg-actions").forEach(el => el.style.display = "none");
  document.body.appendChild(clone);

  html2canvas(clone, {
    useCORS: true,
    backgroundColor: document.documentElement.getAttribute("data-theme") === "dark" ? "#1a1520" : "#fff",
    scale: 2, // Retinal high resolution
    logging: false
  }).then(canvas => {
    document.body.removeChild(clone);
    const link = document.createElement("a");
    link.download = `MomoTalk_与${studentName}_的对话_${Date.now()}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
    toast("图片已成功生成并下载！", "success");
  }).catch(err => {
    console.error("Export image error:", err);
    if (clone.parentNode) {
      document.body.removeChild(clone);
    }
    toast("图片生成失败，请重试", "error");
  });
}

initTheme();
renderCards();
initApiStatus();
initQuickModelSelect();
renderModeSelector();
setupDragDrop();
loadCustomStudentsIntoChars().then(() => { renderCards(); });

const _preload = {};
CHARACTERS.forEach(c => {
  const img = new Image();
  img.src = c.image;
  _preload[c.id] = img;
});
const _preloadHolder = document.createElement("div");
_preloadHolder.style.cssText = "position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none";
CHARACTERS.forEach(c => {
  const im = document.createElement("img");
  im.src = c.image; im.decoding = "async"; im.loading = "eager";
  _preloadHolder.appendChild(im);
});
document.body.appendChild(_preloadHolder);
function filterContacts() {
  const query = (document.getElementById("contactSearch")?.value || "").toLowerCase();
  document.querySelectorAll(".school-group").forEach(group => {
    let visible = false;
    group.querySelectorAll(".contact-item").forEach(el => {
      const name = el.querySelector(".contact-name")?.textContent?.toLowerCase() || "";
      const match = name.includes(query);
      el.style.display = match ? "" : "none";
      if (match) visible = true;
    });
    const header = group.querySelector(".school-group-header");
    if (header) header.style.display = visible ? "" : "none";
  });
}

function saveChat() {
  if (!currentCharId) { toast("请先选择角色", "error"); return; }
  if (currentChatMessages.length === 0) { toast("对话为空，无需保存", "info"); return; }
  if (currentChatId) {
    saveChatFileData(currentChatId, currentChatMessages);
    const c = CHARACTERS.find(x => x.id === currentCharId);
    if (c) upsertChatFile(currentChatId, currentCharId, c.zh, getChatFilesIndex().find(f => f.id === currentChatId)?.name || "对话", currentChatMessages);
    toast("已保存", "success");
  } else {
    openNameModal("save");
  }
}

function exportChat() {
  if (!currentCharId || currentChatMessages.length === 0) { toast("没有可导出的内容", "info"); return; }
  const c = CHARACTERS.find(x => x.id === currentCharId);
  const data = [{ charId: currentCharId, charName: c?.zh || "", name: `对话 ${new Date().toLocaleString()}`, ts: Date.now(), msgCount: currentChatMessages.length, messages: currentChatMessages }];
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `ba-chat-${c?.zh || 'export'}-${Date.now()}.json`;
  a.click(); URL.revokeObjectURL(url);
  toast("已导出", "success");
}

function undoLastTurn() {
  if (currentChatMessages.length < 2) { toast("没有可撤回的内容", "info"); return; }
  const lastUserIdx = [...currentChatMessages].reverse().findIndex(m => m.role === "user");
  if (lastUserIdx === -1) { toast("没有可撤回的用户消息", "info"); return; }
  const removeCount = lastUserIdx + 1;
  currentChatMessages.splice(-removeCount);
  renderChatMessages();
  if (currentChatId) { saveChatFileData(currentChatId, currentChatMessages); }
  toast("已撤回", "success");
}

function autoResize(el) {
  el.style.height = "auto";
  el.style.height = Math.min(el.scrollHeight, 120) + "px";
}

setupViewportHandler();

function applyBackground() {
  const url = document.getElementById("bgUrlInput")?.value?.trim();
  if (url) {
    localStorage.setItem("ba_bg_url", url);
    localStorage.removeItem("ba_bg_data");
    const bg = document.getElementById("bgLayer");
    if (bg) { bg.style.backgroundImage = "url(" + url + ")"; bg.classList.add("has-bg"); }
    toast("背景已应用", "success");
  }
}
function handleBgUpload(input) {
  const file = input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(e) {
    const data = e.target.result;
    localStorage.setItem("ba_bg_data", data);
    localStorage.removeItem("ba_bg_url");
    const bg = document.getElementById("bgLayer");
    if (bg) { bg.style.backgroundImage = "url(" + data + ")"; bg.classList.add("has-bg"); }
    toast("背景已上传", "success");
  };
  reader.readAsDataURL(file);
}
function resetBackground() {
  localStorage.removeItem("ba_bg_url");
  localStorage.removeItem("ba_bg_data");
  const bg = document.getElementById("bgLayer");
  if (bg) { bg.style.backgroundImage = ""; bg.classList.remove("has-bg"); }
  const urlInput = document.getElementById("bgUrlInput");
  if (urlInput) urlInput.value = "";
  const fileInput = document.getElementById("bgFileInput");
  if (fileInput) fileInput.value = "";
  toast("已恢复默认背景", "info");
}
function loadBackground() {
  const url = localStorage.getItem("ba_bg_url");
  const data = localStorage.getItem("ba_bg_data");
  const bg = document.getElementById("bgLayer");
  if (!bg) return;
  if (url) { bg.style.backgroundImage = "url(" + url + ")"; bg.classList.add("has-bg"); }
  else if (data) { bg.style.backgroundImage = "url(" + data + ")"; bg.classList.add("has-bg"); }
}
document.getElementById("menuToggle")?.addEventListener("click", function() {
  document.getElementById("sidebar")?.classList.toggle("open");
});
loadBackground();
