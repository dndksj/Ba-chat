// @ba-version core.js@8
const ORIGINAL_CHARACTERS_COUNT = CHARACTERS.length;

const THIRD_PARTY_PRESETS = {
  openai:      { name: "OpenAI",     model: "gpt-4o-mini", baseUrl: "https://api.openai.com/v1/chat/completions" },
  anthropic:   { name: "Anthropic",  model: "claude-3-5-haiku-latest", baseUrl: "https://api.anthropic.com/v1/messages" },
  google:      { name: "Google",     model: "gemini-2.0-flash", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions" },
  moonshot:    { name: "Moonshot",   model: "moonshot-v1-8k", baseUrl: "https://api.moonshot.cn/v1/chat/completions" },
  deepseek:    { name: "DeepSeek",   model: "deepseek-chat", baseUrl: "https://api.deepseek.com/v1/chat/completions" },
  qwen:        { name: "通义千问",   model: "qwen-plus", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions" },
  baidu:       { name: "百度文心",   model: "ERNIE-4.0", baseUrl: "https://aip.baidubce.com/rpc/2.0/ai_custom/v1/wenxinworkshop/chat/completions_pro" },
  qianfan:     { name: "千帆",       model: "ernie-4.0-turbo-128k", baseUrl: "https://qianfan.baidubce.com/v2/chat/completions" },
  volcengine:  { name: "火山引擎",   model: "", baseUrl: "https://ark.cn-beijing.volces.com/api/v3/chat/completions" },
  lingyi:      { name: "零一万物",   model: "yi-lightning", baseUrl: "https://api.lingyiwanwu.com/v1/chat/completions" },
  siliconflow: { name: "硅基流动",   model: "deepseek-ai/DeepSeek-V2.5", baseUrl: "https://api.siliconflow.cn/v1/chat/completions" },
  youcha:      { name: "柚茶",       model: "", baseUrl: "https://youcha-ycat.top/v1/chat/completions" },
};

const DEFAULT_USER_AVATAR = "https://www.momotalk.top/API%E6%A1%83%E4%BF%A1/Momotalk/%E7%94%A8%E6%88%B7%E5%A4%B4%E5%83%8F.jpg";
const DEFAULT_OC_AVATAR = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='100'%3E%3Crect width='100' height='100' fill='%23f5e6ea'/%3E%3Ctext x='50' y='62' font-size='36' text-anchor='middle' fill='%23d67285' font-family='sans-serif'%3EOC%3C/text%3E%3C/svg%3E";
const AFFINITY_STEP_PER_TURN = 10;
const CNY_PER_USD = 7.2;

let currentCharId = null;
let currentChatId = null;
let currentChatMessages = [];
let currentPlanCode = "";
let isGenerating = false;
let currentAbortController = null;
let saveAsMode = "new";
let editingChatId = null;
let editingCustomId = null;
let apiStatus = { state: "untested", latency: 0, ts: 0, msg: "" };

const DEEIX_API = "/api/v1";
let BA_PROJECT_ID = null;

let currentAccessToken = "";
let currentUser = null;
let tokenRefreshedAt = 0;
let baConvId = null;
let deeixConvId = null;
let deeixModels = [];
let allDeeixModels = [];
let baPricing = null;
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
      tokenRefreshedAt = Date.now();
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

async function ensureAuth() {
  if (!currentAccessToken) return false;
  if (Date.now() - tokenRefreshedAt < 20 * 60 * 1000) return true;
  const ok = await refreshToken();
  if (ok) currentUser = await fetchUser();
  return !!currentAccessToken;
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

async function fetchBaPricing() {
  if (!currentAccessToken) return;
  try {
    const res = await fetch("/api/ba/pricing", {
      headers: { Authorization: "Bearer " + currentAccessToken }
    });
    if (!res.ok) return;
    const d = await res.json();
    if (d.ok && d.data) {
      baPricing = d.data;
      refreshPricingUI();
    }
  } catch (e) { console.log("[ba] pricing fetch error:", e); }
}

function rmb(n, digits) {
  if (n == null || isNaN(n)) return "";
  const v = Number(n);
  const d = digits != null ? digits : (Math.abs(v) < 0.1 ? 3 : 2);
  return "¥" + v.toFixed(d);
}

function imageBaseRmb() {
  return baPricing?.image?.baseRmb != null ? baPricing.image.baseRmb : 0.32;
}

function imagePriceFor(planCode) {
  const r = baPricing?.image?.planRmb?.[planCode || "free"];
  return r != null ? r : imageBaseRmb();
}

function imageYourRmb() {
  const r = baPricing?.image?.yourRmb;
  return r != null ? r : imageBaseRmb();
}

function modelPlanRmb(model) {
  const planRmb = model?.planRmb;
  if (planRmb) {
    const r = planRmb[currentPlanCode || "free"];
    if (r != null) return r;
  }
  const disc = baPricing?.image?.yourDiscount;
  const mult = (disc && disc > 0 && disc < 100) ? disc / 100 : 1;
  if (model?.isFree) return 0;
  if (model?.mode === "call") return (model.callRmb || 0) * mult;
  return (model.inputRmbPerM || 0) * mult;
}

function refreshPricingUI() {
  renderImageGenGate();
  if (typeof initQuickModelSelect === "function") initQuickModelSelect();
}

let accountPanelSeq = 0;

async function renderAccountPanel() {
  const el = document.getElementById("platformSection");
  if (!el) return;
  const seq = ++accountPanelSeq;
  try {
    const headers = {};
    if (currentAccessToken) headers["Authorization"] = "Bearer " + currentAccessToken;
    const res = await fetch("/api/ba/ui/account", { cache: "no-store", headers });
    if (!res.ok) throw new Error("panel http " + res.status);
    const d = await res.json();
    const data = d?.data;
    if (!data || !data.html) throw new Error("panel bad payload");
    if (seq !== accountPanelSeq) return;
    el.innerHTML = data.html;
    if (typeof data.planCode === "string") currentPlanCode = data.planCode;
    renderImageGenGate();
  } catch (e) {
    if (seq !== accountPanelSeq) return;
    console.log("[account] panel fetch fallback:", e);
    updateAuthUI();
    if (currentAccessToken) {
      try {
        const bal = await fetchBalance();
        if (bal && seq === accountPanelSeq) updateBalanceUI(bal);
      } catch (e2) { console.log("[account] fallback balance also failed:", e2); }
    }
  }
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
      await fetchPlatformModels();
      await fetchBaPricing();
      initQuickModelSelect();
      renderModeSelector();
      syncChatsFromServer();
      migrateChatsToServer();
      await loadCustomStudentsIntoChars();
      renderCards();
      bindInvite();
    }
  }
  setInterval(async () => {
    if (!currentAccessToken || document.hidden) return;
    await refreshTokenIfNeeded();
  }, 25 * 60 * 1000);
  document.addEventListener("visibilitychange", async () => {
    if (!document.hidden && currentAccessToken) {
      await refreshTokenIfNeeded();
    }
  });
  updateAuthUI();
  renderAccountPanel();
}

async function refreshTokenIfNeeded() {
  if (!currentAccessToken) return;
  try {
    const ok = await refreshToken();
    if (ok) { const u = await fetchUser(); if (u) { currentUser = u; updateAuthUI(); renderAccountPanel(); } }
  } catch (e) {}
}

function captureInviteCode() {
  try {
    const u = new URL(location.href);
    const legacy = u.search.match(/^\?invite=?([a-z0-9]+)$/i);
    const code = u.searchParams.get("invite") || legacy?.[1] || "";
    if (code && /^[a-z0-9]+$/i.test(code)) {
      localStorage.setItem("ba_invite", code);
      history.replaceState(null, "", u.pathname + u.hash);
      toast("已保存邀请码，登录后将自动绑定", "info");
    }
  } catch (e) {}
}

async function sha256Hex(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function replayHeaders(nonceSource) {
  const ts = Date.now().toString();
  const nonce = await sha256Hex(nonceSource);
  return { "X-BA-TS": ts, "X-BA-Nonce": nonce, "X-BA-NV": "2" };
}

async function bindInvite() {
  const code = localStorage.getItem("ba_invite");
  if (!code || !currentAccessToken) return;
  try {
    const bodyStr = JSON.stringify({ code });
    const res = await fetch("/api/ba/invite/bind", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + currentAccessToken, ...(await replayHeaders(bodyStr)) },
      body: bodyStr
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      console.warn("[promo] invite/bind http", res.status);
      if (res.status === 401) toast("邀请绑定失败：登录状态已失效", "error");
      else if (d.error === "invalid code") {
        toast("邀请码无效或已过期", "error");
        localStorage.removeItem("ba_invite");
      } else toast("邀请绑定失败，请稍后重试", "error");
      return;
    }
    const d = await res.json();
    if (d.bound) {
      console.log("[promo] invite bound");
      toast("邀请绑定成功", "success");
      localStorage.removeItem("ba_invite");
    } else {
      const reason = d.reason || "";
      if (reason === "self") {
        toast("不能绑定自己的邀请码", "error");
        localStorage.removeItem("ba_invite");
      } else if (reason === "already") {
        toast("已绑定过邀请", "info");
        localStorage.removeItem("ba_invite");
      } else {
        console.warn("[promo] invite/bind bound=false reason=", reason);
      }
    }
  } catch (e) { console.warn("[promo] invite/bind exception", e); }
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
  const tip = document.getElementById("promoTip");
  if (!currentAccessToken) {
    if (tip) tip.textContent = "登录后即可生成邀请链接并查看推广记录";
    return;
  }
  try {
    const res = await fetch("/api/ba/invite/me", { headers: { Authorization: "Bearer " + currentAccessToken } });
    if (!res.ok) {
      if (tip) tip.textContent = res.status === 401 ? "登录状态已失效，请重新登录" : "推广数据加载失败，请稍后重试";
      return;
    }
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
    if (tip) tip.innerHTML = '每成功邀请一位好友完成首次对话，奖励 ¥<span id="promoPerInvite">' + escapeHtml(d.rewardPerInviteRmb || 0) + '</span>（自动到账账户余额）';
    const linkEl = document.getElementById("promoLink");
    if (linkEl) linkEl.value = d.inviteLink || "";
    const recs = d.records || [];
    const rb = document.getElementById("promoRecords");
    if (rb) {
      if (recs.length === 0) rb.innerHTML = '<div class="promo-empty">暂无奖励记录</div>';
      else rb.innerHTML = recs.map(r => {
        const rmb = ((r.amountUsd || 0) * CNY_PER_USD).toFixed(2);
        const statusTxt = r.status === "success" ? '<span class="promo-tag ok">已到账</span>' : '<span class="promo-tag fail">失败</span>';
        const dt = new Date((r.ts||0)*1000).toLocaleString("zh-CN");
        return '<div class="promo-record">' + statusTxt + '<span class="promo-record-amt">+¥' + escapeHtml(rmb) + '</span><span class="promo-record-time">' + escapeHtml(dt) + '</span></div>';
      }).join("");
    }
  } catch (e) {
    if (tip) tip.textContent = "推广数据加载失败，请检查网络后重试";
    console.log("[promo] load error", e);
  }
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

async function fetchPlatformModels() {
  if (!currentAccessToken) return;
  try {
    const res = await fetch("/api/ba/models", {
      headers: { Authorization: "Bearer " + currentAccessToken }
    });
    if (!res.ok) return;
    const d = await res.json();
    deeixModels = d.data?.models || [];
    allDeeixModels = d.data?.imageModels || [];
    const cfg = getConfig();
    if (!deeixModels.some(m => m.platformModelName === cfg.deeixModel)) {
      cfg.deeixModel = deeixModels[0]?.platformModelName || "";
      saveConfig(cfg);
    }
    console.log("[deeix] loaded", deeixModels.length, "chat models");
    loadImageGenModels();
  } catch (e) { console.log("[deeix] fetchModels error:", e); }
}

function modelMaxTemp(model) {
  const m = deeixModels.find(x => x.platformModelName === model);
  const v = Number(m?.maxTemp);
  return isFinite(v) && v > 0 ? v : 1.0;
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
      const av = getUserAvatar();
      avatarEl.textContent = "";
      avatarEl.style.backgroundImage = "url(" + av + ")";
      avatarEl.style.backgroundSize = "cover";
    }
    const platformDesc = document.getElementById("platformDesc");
    const platformBtn = document.getElementById("platformBtn");
    const platformLinks = document.getElementById("platformLinks");
    if (platformDesc) platformDesc.textContent = currentUser.displayName || currentUser.username;
    if (platformBtn) {
      platformBtn.textContent = "已登录";
      platformBtn.onclick = null;
    }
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
    if (platformBtn) {
      platformBtn.textContent = "登录";
      platformBtn.onclick = redirectLogin;
    }
    if (platformLinks) platformLinks.style.display = "none";
    if (quotaList) quotaList.style.display = "none";
  }
}

function updateBalanceUI(bal) {
  const list = document.getElementById("quotaList");
  if (!list) return;
  if (!bal) { list.style.display = "none"; return; }
  currentPlanCode = bal.plan?.code || "";
  const credit = (bal.periodCreditUSD ?? 0) * CNY_PER_USD;
  const used = (bal.periodUsedUSD ?? 0) * CNY_PER_USD;
  const balance = (bal.account?.balanceUSD ?? 0) * CNY_PER_USD;
  const planName = bal.plan?.name || bal.plan?.code || "Free";
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set("quotaPlan", planName);
  set("quotaUsed", "¥" + used.toFixed(2));
  set("quotaTotal", "¥" + credit.toFixed(2));
  set("quotaBalance", "¥" + balance.toFixed(2));
  const bar = document.getElementById("quotaBar");
  if (bar) bar.style.width = (credit > 0 ? Math.min(used / credit, 1) * 100 : 0) + "%";
  list.style.display = "block";
  renderImageGenGate();
}

function isImageGenAllowed() {
  return ["pro", "max", "ultra"].includes(currentPlanCode);
}

function renderImageGenGate() {
  const opts = document.getElementById("genModelOptions");
  const area = document.getElementById("imageGenArea");
  if (!opts || !area) return;
  let gate = document.getElementById("genUpgradeGate");
  if (currentAccessToken && currentPlanCode && !isImageGenAllowed()) {
    if (!gate) {
      gate = document.createElement("div");
      gate.id = "genUpgradeGate";
      gate.className = "gen-upgrade-gate";
      gate.style.cssText = "margin-top:10px;padding:10px 12px;border-radius:12px;border:1px solid var(--line);background:var(--surface-muted);font-size:12px;color:var(--ink);line-height:1.6;";
      gate.innerHTML = '<div>生图需 <b>Pro 及以上会员</b>，每次 ' + rmb(imageBaseRmb()) + '</div><div style="margin-top:4px;opacity:0.8">开通会员后生图低至 ' + rmb(imagePriceFor("pro")) + '/次</div><button type="button" class="save-btn" style="margin-top:8px;width:auto;min-height:32px;padding:0 16px;margin-bottom:0;" onclick="redirectBilling()">升级会员</button>';
      area.appendChild(gate);
    }
    opts.style.opacity = "0.5";
    opts.style.pointerEvents = "none";
  } else if (gate) {
    gate.remove();
    opts.style.opacity = "";
    opts.style.pointerEvents = "";
  }
}

function videoBaseRmb() {
  return 1.0;
}

function videoYourRmb() {
  return 1.0;
}

function isVideoGenAllowed() {
  return ["pro", "max", "ultra"].includes(currentPlanCode);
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
  const baseEl = document.getElementById("tpBaseUrl");
  if (baseEl) baseEl.value = (tp?.baseUrl) || (THIRD_PARTY_PRESETS[key]?.baseUrl || "");
  document.getElementById("thirdPartyModal").classList.add("open");
  document.body.style.overflow = "hidden";
}

function selectTpProvider(key) {
  document.querySelectorAll(".tp-provider").forEach(el =>
    el.classList.toggle("active", el.dataset.key === key));
  const preset = THIRD_PARTY_PRESETS[key];
  const modelEl = document.getElementById("tpModel");
  if (modelEl && !modelEl.value.trim() && preset?.model) modelEl.value = preset.model;
  const baseEl = document.getElementById("tpBaseUrl");
  if (baseEl) baseEl.value = preset?.baseUrl || "";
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
  const baseUrl = (document.getElementById("tpBaseUrl")?.value || "").trim() || THIRD_PARTY_PRESETS[key].baseUrl;
  const models = rawModel.split(/[,，]/).map(s => s.trim()).filter(Boolean);
  const cfg = getConfig();
  const oldModel = cfg.thirdParty?.model;
  const activeModel = models.includes(oldModel) ? oldModel : (models[0] || "");
  cfg.chatMode = "thirdparty";
  cfg.thirdParty = { provider: key, baseUrl, apiKey, models, model: activeModel };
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
  openAuthModal("login");
}

function redirectRegister() {
  openAuthModal("register");
}

function redirectBilling() {
  openSubsModal();
}

// ---------------- Error localization ----------------
let LOC_ERR_CODE = {
  "auth.email_already_exists": "该邮箱已被注册",
  "auth.verification_code_invalid": "验证码错误或已过期",
  "auth.verification_code_recent": "验证码发送过于频繁，请稍后再试",
  "auth.invalid_email": "邮箱格式不正确",
  "auth.email_not_verified": "邮箱未完成验证",
  "auth.email_registration_disabled": "当前未开放邮箱注册",
  "auth.email_verification_disabled": "当前未开放邮箱验证",
  "auth.invalid_password": "密码需至少 8 位且不能为纯数字",
  "auth.email_domain_not_allowed": "该邮箱域名不被允许",
  "auth.email_alias_not_allowed": "该邮箱使用了不支持的别名格式",
  "auth.email_unchanged": "新邮箱与当前邮箱相同",
  "auth.email_bootstrap_not_allowed": "暂不支持该邮箱注册",
  "auth.password_reset_failed": "密码重置失败，请稍后重试",
  "auth.password_reset_required": "需要重置密码后才能继续",
  "auth.password_reuse_not_allowed": "新密码不能与旧密码相同",
  "auth.invalid_two_factor_code": "双重验证码错误或已过期",
  "auth.two_factor_expired": "两步验证已过期，请重新登录",
  "auth.two_factor_not_started": "两步验证尚未启动，请重新登录",
  "auth.two_factor_already_enabled": "双重验证已开启",
  "auth.invalid_credentials": "账号或密码错误",
  "auth.invalid_token": "登录状态已过期，请重新登录",
  "auth.session_invalid": "登录状态无效，请重新登录",
  "auth.forbidden": "没有权限执行该操作",
  "auth.invalid_current_password": "当前密码不正确",
  "billing.invalid_redemption_code": "兑换码无效",
  "billing.redemption_code_conflict": "该兑换码已被使用",
  "billing.payment_required": "请先支付后再继续",
  "billing.insufficient_funds": "余额不足，请充值",
  "billing.reservation_conflict": "请求冲突，请稍后重试",
  "billing.pricing_required": "定价信息缺失",
  "billing.subscription_conflict": "订阅配置冲突",
  "resource.not_found": "资源不存在",
  "resource.conflict": "资源冲突",
  "rate_limit.exceeded": "请求过于频繁，请稍后再试",
  "file.too_large": "文件过大",
  "file.type_blocked": "文件类型不支持",
  "file.not_ready": "文件尚未就绪",
  "quota.exceeded": "配额已用尽",
  "user.username_already_exists": "用户名已被占用",
  "llm.platform_model_name_exists": "模型名称已存在",
  "internal": "服务器开小差了，请稍后重试",
  "internal_server_error": "服务器开小差了，请稍后重试",
  "internal server error": "服务器开小差了，请稍后重试",
  "server error": "服务器开小差了，请稍后重试"
};
let LOCALE_MSG_EXACT = {
  "invalid username or password": "账号或密码错误",
  "email already exists": "该邮箱已被注册",
  "user email is not verified": "邮箱未完成验证",
  "invalid email": "邮箱格式不正确",
  "email registration is disabled": "当前未开放邮箱注册",
  "email verification is disabled": "当前未开放邮箱验证",
  "email domain is not allowed": "该邮箱域名不被允许",
  "email aliases are not allowed": "该邮箱使用了不支持的别名格式",
  "invalid two factor code": "双重验证码错误或已过期",
  "two factor challenge expired": "两步验证已过期，请重新登录",
  "invalid password": "密码需至少 8 位且不能为纯数字",
  "account locked": "账号或密码错误",
  "invalid redemption code": "兑换码无效",
  "redemption code already exists": "该兑换码已被使用",
  "insufficient funds": "余额不足，请充值",
  "insufficient balance": "余额不足，请充值",
  "payment is required": "请先支付后再继续",
  "invalid token": "登录状态已过期，请重新登录",
  "unauthorized": "请先登录",
  "forbidden": "没有权限执行该操作"
};
let LOCALE_ERR_CONTAINS = [
  ["email already exists", "该邮箱已被注册"],
  ["verification code is invalid", "验证码错误或已过期"],
  ["verification code was sent recently", "验证码发送过于频繁，请稍后再试"],
  ["invalid email", "邮箱格式不正确"],
  ["email is not verified", "邮箱未完成验证"],
  ["email registration is disabled", "当前未开放邮箱注册"],
  ["invalid password", "密码需至少 8 位且不能为纯数字"],
  ["two factor", "双重验证码错误或已过期"],
  ["invalid redemption code", "兑换码无效"],
  ["redemption code", "兑换码无效"],
  ["insufficient", "余额不足"],
  ["payment required", "请先完成支付"],
  ["invalid token", "登录状态已过期，请重新登录"],
  ["invalid username or password", "账号或密码错误"],
  ["account locked", "账号或密码错误"],
  ["too many requests", "请求过于频繁，请稍后再试"],
  ["rate limit", "请求过于频繁，请稍后再试"],
  ["internal server error", "服务器开小差了，请稍后重试"]
];
function localizeErr(msg) {
  if (msg == null) return "";
  const s = String(msg);
  const code = LOC_ERR_CODE[s];
  if (code) return code;
  const low = s.toLowerCase();
  const exact = LOCALE_MSG_EXACT[low];
  if (exact) return exact;
  for (const [en, zh] of LOCALE_ERR_CONTAINS) {
    if (low.includes(en)) return zh;
  }
  return s;
}

