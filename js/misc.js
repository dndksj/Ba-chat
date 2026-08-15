// @ba-version misc.js@5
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
  if (document.getElementById("chatOverlay")?.classList.contains("open")) { closeChat(); return; }
  if (document.getElementById("apiPanel")?.classList.contains("open")) { toggleApiPanel(); return; }
});

// Boot initialization（开屏动画已取消，仅保留初始化）
document.addEventListener("DOMContentLoaded", () => {
  const bootScreen = document.getElementById("bootScreen");
  if (bootScreen) bootScreen.style.display = "none";
  checkTermsModal();
  if (localStorage.getItem("ba_terms_accepted")) maybeAutoShowAnnouncements();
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
      `<div class="nav-model-item ${m === activeModel ? 'active' : ''}" onclick="switchThirdPartyModel('${jsStr(m)}')">${svgChip}<span class="nav-model-name">${escapeHtml(m)}</span></div>`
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

  displayText = currentUser ? currentModel : "请登录账户或使用自己的API";

  if (currentUser && deeixModels.length > 0) {
    deeixModels.forEach(m => {
      const name = m.platformModelName;
      const isSelected = name === currentModel;
      if (isSelected) displayText = name;
      let badge = "";
      const bp = baPricing?.models?.find(x => x.name === name);
      if (bp?.isFree) badge = " <span class='price-badge free'>免费</span>";
      else if (bp) {
        const v = modelPlanRmb(bp);
        if (bp.mode === "call") badge = " <span class='price-badge paid'>" + rmb(v) + "/次</span>";
        else if (v > 0) badge = " <span class='price-badge paid'>" + rmb(v) + "/M</span>";
        else badge = " <span class='price-badge free'>免费</span>";
      } else if (m.pricing?.isFree) badge = " <span class='price-badge free'>免费</span>";
      else if (m.pricing?.mode === "call") badge = " <span class='price-badge paid'>" + rmb(m.pricing.yourRmb) + "/次</span>";
      else if (m.pricing?.mode === "token") badge = " <span class='price-badge paid'>" + rmb((m.pricing.inputUSDPerMTokens || 0) * CNY_PER_USD) + "/M</span>";
      const vendor = m.vendor ? `<span class='vendor-badge'>${escapeHtml(m.vendor)}</span> ` : "";

      itemsHtml += `
        <div class="nav-model-item ${isSelected ? 'active' : ''}" onclick="selectNavModel('deeix:${jsStr(name)}')">
          ${vendor}<span class="nav-model-name">${escapeHtml(name)}</span>${badge}
        </div>
      `;
    });
  } else if (!currentUser) {
    itemsHtml = `
      <div class="nav-model-item" onclick="redirectLogin()">请登录账户</div>
      <div class="nav-model-item" onclick="selectMode('thirdparty')">使用自己的API</div>
    `;
  }

  textEl.innerHTML = svgCloud + '<span>' + escapeHtml(displayText) + '</span>';
  dropdown.innerHTML = itemsHtml;
}

function selectNavModel(val) {
  quickSwitchModel(val);
  const dropdown = document.getElementById("navModelDropdown");
  if (dropdown) dropdown.classList.remove("open");
}

function positionNavModelDropdown() {
  const dropdown = document.getElementById("navModelDropdown");
  const trigger = document.getElementById("navModelTrigger");
  if (!dropdown || !trigger) return;
  const rect = trigger.getBoundingClientRect();
  const gap = 7;
  const pad = 12;
  const maxW = Math.min(430, window.innerWidth - pad * 2);
  dropdown.style.position = "fixed";
  dropdown.style.top = (rect.bottom + gap) + "px";
  dropdown.style.maxWidth = maxW + "px";
  dropdown.style.left = Math.max(pad, Math.min(rect.left, window.innerWidth - maxW - pad)) + "px";
  dropdown.style.maxHeight = Math.max(180, window.innerHeight - (rect.bottom + gap) - pad) + "px";
}

function toggleNavModelDropdown(event) {
  event.stopPropagation();
  const dropdown = document.getElementById("navModelDropdown");
  if (!dropdown) return;
  const nowOpen = !dropdown.classList.contains("open");
  dropdown.classList.toggle("open", nowOpen);
  if (nowOpen) positionNavModelDropdown();
}

window.addEventListener("resize", () => {
  const dropdown = document.getElementById("navModelDropdown");
  if (dropdown && dropdown.classList.contains("open")) positionNavModelDropdown();
});
document.addEventListener("scroll", () => {
  const dropdown = document.getElementById("navModelDropdown");
  if (dropdown && dropdown.classList.contains("open")) positionNavModelDropdown();
}, true);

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
renderImageModeSelector();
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
  const query = (document.getElementById("contactSearch")?.value || "").toLowerCase().trim();
  document.querySelectorAll(".school-group").forEach(group => {
    let visible = false;
    group.querySelectorAll(".contact-item").forEach(el => {
      const name = el.querySelector(".contact-name")?.textContent?.toLowerCase() || "";
      const school = (el.dataset.school || "").toLowerCase();
      const role = (el.dataset.role || "").toLowerCase();
      const match = !query || name.includes(query) || school.includes(query) || role.includes(query);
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

function autoResize(el) {
  el.style.height = "auto";
  el.style.height = Math.min(el.scrollHeight, 120) + "px";
}

setupViewportHandler();

function applyUserAvatar() {
  const url = document.getElementById("avatarUrlInput")?.value?.trim();
  if (url) {
    localStorage.setItem("ba_user_avatar_url", url);
    localStorage.removeItem("ba_user_avatar_data");
    updateAuthUI();
    toast("头像已应用", "success");
  }
}
function handleAvatarUpload(input) {
  const file = input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(e) {
    const data = e.target.result;
    try {
      localStorage.setItem("ba_user_avatar_data", data);
    } catch {
      toast("图片过大，无法保存（建议使用压缩后的图片或 URL 方式）", "error");
      return;
    }
    localStorage.removeItem("ba_user_avatar_url");
    updateAuthUI();
    toast("头像已上传", "success");
  };
  reader.readAsDataURL(file);
}
function resetUserAvatar() {
  localStorage.removeItem("ba_user_avatar_url");
  localStorage.removeItem("ba_user_avatar_data");
  const urlInput = document.getElementById("avatarUrlInput");
  if (urlInput) urlInput.value = "";
  const fileInput = document.getElementById("avatarFileInput");
  if (fileInput) fileInput.value = "";
  updateAuthUI();
  toast("已恢复默认头像", "info");
}
function loadUserAvatar() {
  const url = localStorage.getItem("ba_user_avatar_url");
  const urlInput = document.getElementById("avatarUrlInput");
  if (urlInput && url) urlInput.value = url;
}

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
    try {
      localStorage.setItem("ba_bg_data", data);
    } catch {
      toast("图片过大，无法保存（建议使用压缩后的图片或 URL 方式）", "error");
      return;
    }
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
loadUserAvatar();
