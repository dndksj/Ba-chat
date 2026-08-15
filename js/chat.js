// @ba-version chat.js@8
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
        const delBtn = c.id >= 100000 ? `<button class="contact-edit" title="编辑自定义角色" onclick="event.stopPropagation(); editCustomStudent(${c.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg></button><button class="contact-del" title="删除自定义角色" onclick="event.stopPropagation(); deleteCustomStudent(${c.id})">×</button>` : '';
        return `
          <div class="contact-item" onclick="openChat(${c.id})" data-school="${escapeHtml(c.school)}" data-role="${escapeHtml(c.role)}">
            <img class="contact-avatar" src="${escapeHtml(safeUrl(c.image))}" alt="${escapeHtml(c.zh)}" loading="lazy" onerror="this.style.opacity=0.2" />
            <div class="contact-info">
              <div class="contact-name">${escapeHtml(c.zh)}</div>
              <div class="contact-preview">${escapeHtml(preview)}</div>
            </div>
            ${fileCount > 0 ? `<span class="contact-badge">${fileCount}</span>` : ''}
            ${delBtn}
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
  const cs = document.getElementById("chatSettings");
  if (cs) cs.classList.remove("open");
  renderCards();
}

function clearChat() {
  if (!currentCharId) return;
  if (isGenerating) { toast("正在生成中，请先停止或等待完成", "info"); return; }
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
  loadProtectedImages(container);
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
    if (!slot) return;
    if (slot.loading) delete slot.loading;
    slot.content = normal;
    if (!rendered) {
      renderChatMessages();
      rendered = true;
    } else {
      const el = document.getElementById("msg-" + startIdx);
      if (el) { const b = el.querySelector(".msg-bubble"); if (b) b.innerHTML = renderAiContent(normal); }
    }
    scrollChatToBottom();
  }

  function finalize(text) {
    const full = (text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    ensureSlot();
    const slot = currentChatMessages[startIdx];
    if (!slot) return;
    if (slot.loading) delete slot.loading;
    slot.content = full;
    renderChatMessages();
    scrollChatToBottom();
  }

  function abort(errorMsg) {
    ensureSlot();
    const slot = currentChatMessages[startIdx];
    if (!slot) return;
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
      return escapeHtml(content || "");
    }
  } catch (e) { console.warn("marked render error:", e); }
  return escapeHtml(content || "");
}

function renderAiContent(content) {
  const text = (content || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (!text.trim()) return "";
  const parts = text.split(/(「[^」]*」)/g);
  let html = "";
  for (const p of parts) {
    if (!p) continue;
    if (p.startsWith("「") && p.endsWith("」")) html += "<span class='dialogue'>" + p + "</span>";
    else html += p;
  }
  return renderMarkdown(html);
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
    ? `<img class="msg-avatar user-avatar" src="${escapeHtml(safeUrl(getUserAvatar()))}" alt="" decoding="async" onerror="this.onerror=null;this.src='${DEFAULT_USER_AVATAR}'" />`
    : `<img class="msg-avatar" src="${escapeHtml(safeUrl(char.image))}" alt="" decoding="async" />`;
  const actions = renderMessageActions(idx, isUser);
  const bubbleContent = m.loading ? `<div class="msg-loading"><span>正在输出</span><div class="dots"><span></span><span></span><span></span></div></div>` : (isUser ? escapeHtml(m.content) : renderAiContent(m.content));
  const bubbleClass = isUser ? "msg-bubble" : "msg-bubble markdown-body";
  const tsHtml = m.ts ? formatTimestamp(m.ts) : "";
  const senderName = !isUser ? `<div class="msg-sender-name">${escapeHtml(char.zh)}</div>` : "";
  const imageHtml = isUser ? "" : renderGeneratedImage(m, idx);
  const videoHtml = isUser ? "" : renderGeneratedVideo(m, idx);
  return `
    <div class="msg ${isUser ? 'user' : 'ai'}" id="msg-${idx}">
      ${!isUser ? avatar : ''}
      <div class="msg-content-wrap">
        ${senderName}
        <div class="${bubbleClass}">${bubbleContent}</div>
        ${imageHtml}
        ${videoHtml}
        ${tsHtml}
        <div class="msg-actions">${actions}</div>
      </div>
      ${isUser ? avatar : ''}
    </div>
  `;
}

function renderGeneratedImage(m, idx) {
  if (m.imageLoading) {
    return `<div class="msg-generated-image loading" role="status"><span class="gen-status-text">正在输出</span><div class="gen-loading-bar"></div></div>`;
  }
  if (m.imageUrl) {
    const ratio = { "1024x1792": "4 / 7", "1792x1024": "7 / 4" }[m.imageSize] || "1 / 1";
    const isProtected = m.imageUrl.startsWith("/api/");
    const imgTag = isProtected
      ? `<img data-protected-src="${escapeHtml(m.imageUrl)}" alt="根据本段对话生成的图片" />`
      : `<img src="${escapeHtml(safeUrl(m.imageUrl))}" alt="根据本段对话生成的图片" loading="lazy" />`;
    return `<button type="button" class="msg-generated-image ready" style="aspect-ratio:${ratio}" onclick="openGeneratedImage(${idx},event)" title="查看原图">${imgTag}</button>`;
  }
  if (m.imageError) {
    return `<button type="button" class="msg-generated-image error" onclick="startImageGen(${idx},event)">${escapeHtml(m.imageError)}，点击重试</button>`;
  }
  return "";
}

function renderGeneratedVideo(m, idx) {
  if (m.videoLoading) {
    return `<div class="msg-generated-video loading" role="status"><span class="gen-status-text">排队中…</span><div class="gen-video-progress"><div class="gen-video-bar" style="width:${m.videoProgress || 0}%"></div></div></div>`;
  }
  if (m.videoUrl) {
    const url = safeUrl(m.videoUrl);
    return `<div class="msg-generated-video ready"><video controls preload="metadata" onclick="openGeneratedVideo(${idx},event)"><source src="${escapeHtml(url)}" type="video/mp4"></video></div>`;
  }
  if (m.videoError) {
    return `<button type="button" class="msg-generated-video error" onclick="startVideoGen(${idx},event)">${escapeHtml(m.videoError)}，点击重试</button>`;
  }
  return "";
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
  if (!isUser && !currentChatMessages[idx]?.loading && !currentChatMessages[idx]?.imageLoading) {
    btns.push(`<button class="msg-action-btn icon-only" onclick="startImageGen(${idx},event)" title="根据本段生成图片"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg></button>`);
  }
  if (!isUser && !currentChatMessages[idx]?.loading && !currentChatMessages[idx]?.videoLoading) {
    btns.push(`<button class="msg-action-btn icon-only" onclick="startVideoGen(${idx},event)" title="根据本段生成视频"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 8-6 4 6 4V8Z"/><rect x="2" y="6" width="14" height="12" rx="2"/></svg></button>`);
  }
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
  if (isGenerating) { toast("正在生成中...", "info"); return; }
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
  if (isGenerating) { toast("正在生成中...", "info"); return; }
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
  if (isGenerating) { toast("正在生成中...", "info"); return; }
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
  if (name === "cloud") refreshCloudTab();
  if (name === "records") renderChatFiles();
  if (name === "usage") loadCallLog(true);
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
  const action = cfg.chatActionDesc !== false;
  const tEl = document.getElementById("csTemp");
  const aEl = document.getElementById("csAffinity");
  const iEl = document.getElementById("csImagine");
  const tvEl = document.getElementById("csTempVal");
  const avEl = document.getElementById("csAffinityVal");
  const ivEl = document.getElementById("csImagineVal");
  const atEl = document.getElementById("csActionToggle");
  const currentModel = cfg.deeixModel || deeixModels[0]?.platformModelName || "";
  const tMax = modelMaxTemp(currentModel);
  if (tEl) {
    tEl.max = tMax;
    const clamped = Math.min(Math.max(isFinite(temp) ? temp : 0.8, 0), tMax);
    if (clamped !== temp) cfg.chatTemp = clamped;
    tEl.value = clamped;
    if (tvEl) tvEl.textContent = clamped;
  }
  if (aEl) { aEl.value = affinity; if (avEl) avEl.textContent = affinity; }
  if (iEl) { iEl.value = imagine; if (ivEl) ivEl.textContent = imagine; }
  if (atEl) { atEl.classList.toggle("active", action); atEl.setAttribute("aria-checked", action); }
  const qrEl = document.getElementById("csQuickReplyToggle");
  if (qrEl) { const qr = cfg.chatQuickReply !== false; qrEl.classList.toggle("active", qr); qrEl.setAttribute("aria-checked", qr); }
  const knEl = document.getElementById("csKnowledgeToggle");
  if (knEl) { const kn = cfg.chatKnowledge !== false; knEl.classList.toggle("active", kn); knEl.setAttribute("aria-checked", kn); }
  const klEl = document.getElementById("csKnowledgeLevel");
  const klvEl = document.getElementById("csKnowledgeLevelVal");
  const kl = cfg.chatKnowledgeLevel ?? 2;
  if (klEl) klEl.value = kl;
  if (klvEl) klvEl.textContent = {1: "低", 2: "中", 3: "高"}[kl] || "中";
}
function saveChatSetting(key, val) {
  const cfg = getConfig();
  if (key === "temp") cfg.chatTemp = parseFloat(val);
  else if (key === "affinity") cfg.chatAffinity = parseInt(val);
  else if (key === "imagination") cfg.chatImagination = parseInt(val);
  else if (key === "knowledgeLevel") cfg.chatKnowledgeLevel = parseInt(val) || 2;
  saveConfig(cfg);
}
function toggleKnowledge() {
  const el = document.getElementById("csKnowledgeToggle");
  if (!el) return;
  const now = el.classList.contains("active");
  const cfg = getConfig();
  cfg.chatKnowledge = !now;
  saveConfig(cfg);
  el.classList.toggle("active");
  el.setAttribute("aria-checked", !now);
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
    affinity: computeAffinity(),
    imagination: cfg.chatImagination ?? 50,
    wordLimit: 0,
    actionDesc: cfg.chatActionDesc !== false,
  };
  let msgs = [];
  const ctx = currentChatMessages.filter(m => m.role !== "system");
  if (ctx.length > 0) msgs = ctx.slice(-6).map(m => ({ role: m.role, content: m.content }));
  const body = {
    accessToken: currentAccessToken, characterId: currentCharId,
    messages: msgs, model, settings,
  };
  if (thirdParty) {
    body.baseUrl = thirdParty.baseUrl;
    body.apiKey = thirdParty.apiKey;
    body.thirdPartyModel = thirdParty.model || THIRD_PARTY_PRESETS[thirdParty.provider]?.model || "";
  }
  try {
    const bodyStr = JSON.stringify(body);
    const res = await fetch("/api/ba/suggest", {
      method: "POST", headers: { "Content-Type": "application/json", ...(await replayHeaders(bodyStr)) }, body: bodyStr,
    });
    if (!res.ok) { hideQuickReplies(); return; }
    const d = await res.json();
    const list = d.suggestions || [];
    if (!list.length) { hideQuickReplies(); return; }
    const bar = document.getElementById("quickReplyBar");
    if (!bar) return;
    bar.innerHTML = list.map(s => `<button class="quick-reply-chip" onclick="fillQuickReply('${jsStr(s)}')">${escapeHtml(s)}</button>`).join("");
    bar.style.display = "flex";
  } catch (e) { hideQuickReplies(); }
}

