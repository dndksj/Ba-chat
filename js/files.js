// @ba-version files.js@5
function openChatFiles() {
  const panel = document.getElementById("apiPanel");
  if (!panel) return;
  if (!panel.classList.contains("open")) toggleApiPanel();
  switchPanelTab("records");
  renderChatFiles();
}

let chatSearchPrefetchBusy = false;

function renderChatFiles() {
  const body = document.getElementById("chatFilesBody");
  if (!body) return;
  const idx = getChatFilesIndex();
  const query = (document.getElementById("chatSearchInput")?.value || "").toLowerCase();
  let filtered = idx;
  if (query) {
    const cloudMissing = idx.filter(f => f.cloud && getChatFileData(f.id).length === 0);
    if (cloudMissing.length > 0 && !chatSearchPrefetchBusy) {
      chatSearchPrefetchBusy = true;
      Promise.all(cloudMissing.map(async f => {
        if (!currentAccessToken) return;
        try {
          const r = await fetch("/api/ba/chat/load/" + f.id, { headers: { Authorization: "Bearer " + currentAccessToken } });
          const d = await r.json();
          if (Array.isArray(d.messages)) {
            try { localStorage.setItem(`ba_chat_data_${f.id}`, JSON.stringify(d.messages)); } catch {}
          }
        } catch {}
      })).finally(() => { chatSearchPrefetchBusy = false; renderChatFiles(); });
    }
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
    const cloudBtn = f.cloud
      ? `<span class="file-cloud-badge" title="已上传到云端">☁️ 已上传</span>`
      : `<button class="file-action-btn" onclick="uploadChatToCloud('${jsStr(f.id)}')">☁️ 上传</button>`;
    return `
      <div class="chat-file">
        <img class="chat-file-icon" src="${escapeHtml(safeUrl(c?.image || ''))}" alt="" onerror="this.style.opacity=0.2" />
        <div class="chat-file-info">
          <div class="name">${escapeHtml(f.name)}</div>
          <div class="meta">${escapeHtml(f.charName || '未知')} · ${f.msgCount} 条消息 · ${new Date(f.ts).toLocaleDateString()}</div>
        </div>
        ${cloudBtn}
        <button class="file-action-btn" onclick="loadChatFile('${jsStr(f.id)}')">打开</button>
        <button class="file-action-btn danger" onclick="deleteChatFile('${jsStr(f.id)}')">删除</button>
      </div>
    `;
  }).join("");
}

function filterChatFiles() {
  renderChatFiles();
}

async function loadChatFile(id) {
  const idx = getChatFilesIndex();
  const f = idx.find(x => x.id === id);
  if (!f) { toast("对话记录不存在", "error"); return; }
  currentCharId = f.charId;
  currentChatId = f.id;
  let msgs = getChatFileData(f.id);
  if (msgs.length === 0 && f.cloud && currentAccessToken) {
    try {
      const r = await fetch("/api/ba/chat/load/" + id, { headers: { Authorization: "Bearer " + currentAccessToken } });
      const data = await r.json();
      if (Array.isArray(data.messages)) {
        msgs = data.messages;
        try { localStorage.setItem(`ba_chat_data_${id}`, JSON.stringify(data.messages)); } catch {}
      }
    } catch {}
  }
  currentChatMessages = msgs;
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
  const panel = document.getElementById("apiPanel");
  if (panel?.classList.contains("open")) toggleApiPanel();
  setTimeout(() => { const inp = document.getElementById("chatInput"); if (inp && window.innerWidth >= 1024) inp.focus(); }, 350);
}

function deleteChatFile(id) {
  const found = getChatFilesIndex().find(x => x.id === id);
  const msg = found?.cloud
    ? "确定删除此对话记录？仅删除本机记录，云端副本仍保留（可在 设置→云端 中删除）。"
    : "确定删除此对话记录？";
  if (!confirm(msg)) return;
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
    if (f) {
      f.name = name; f.ts = Date.now(); saveChatFilesIndex(idx);
      if (f.cloud) syncChatToServer(editingChatId, getChatFileData(editingChatId));
    }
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

function openCustomRoleModal(c) {
  const title = document.getElementById("customRoleModalTitle");
  const btn = document.getElementById("customRoleModalBtn");
  const nameEl = document.getElementById("customName");
  const schoolEl = document.getElementById("customSchool");
  const roleEl = document.getElementById("customRole");
  const imageEl = document.getElementById("customImage");
  const personaEl = document.getElementById("customPersona");
  editingCustomId = c ? (c.id || null) : null;
  if (title) title.textContent = c ? "编辑自定义角色" : "自定义角色";
  if (btn) btn.textContent = c ? "保存修改" : "添加角色";
  if (nameEl) nameEl.value = c?.zh || "";
  if (schoolEl) schoolEl.value = c?.school || "";
  if (roleEl) roleEl.value = c?.role || "";
  if (imageEl) imageEl.value = c?.image || "";
  if (personaEl) personaEl.value = c?.persona || "";
  document.getElementById("customRoleModal")?.classList.add("open");
  document.body.style.overflow = "hidden";
  setTimeout(() => nameEl?.focus(), 100);
}

async function editCustomStudent(id) {
  const c = CHARACTERS.find(x => x.id === id);
  if (!c) return;
  let persona = c.persona || "";
  if (!persona && currentAccessToken) {
    try {
      const res = await fetch("/api/ba/char/get?characterId=" + encodeURIComponent(id), {
        headers: { Authorization: "Bearer " + currentAccessToken }
      });
      if (res.ok) {
        const d = await res.json();
        persona = d.persona || "";
      }
    } catch {}
  }
  openCustomRoleModal({ ...c, persona });
}

function closeCustomRoleModal() {
  document.getElementById("customRoleModal")?.classList.remove("open");
  editingCustomId = null;
  if (!currentCharId) document.body.style.overflow = "";
}

async function loadCustomStudentsIntoChars() {
  CHARACTERS.length = ORIGINAL_CHARACTERS_COUNT;
  if (!currentAccessToken) return;
  try {
    const res = await fetch("/api/ba/char/list", { headers: { Authorization: "Bearer " + currentAccessToken } });
    if (!res.ok) return;
    const students = await res.json();
    if (!Array.isArray(students)) return;
    for (const s of students) {
      if (!s.id || !s.zh) continue;
      CHARACTERS.push({
        id: s.id,
        zh: s.zh, jp: s.jp || "", tw: "",
        school: s.school || "自定义", role: s.role || "角色", rarity: s.rarity || 1,
        image: s.image || DEFAULT_OC_AVATAR,
        desc: s.zh,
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
  const isEdit = !!editingCustomId;
  try {
    const bodyStr = JSON.stringify({ accessToken: currentAccessToken, id: editingCustomId, zh, persona, school, role, image });
    const res = await fetch("/api/ba/char/save", {
      method: "POST", headers: { "Content-Type": "application/json", ...(await replayHeaders(bodyStr)) },
      body: bodyStr,
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { toast("保存失败: " + localizeErr(d.error) || "保存失败", "error"); return; }
  } catch { toast("保存失败", "error"); return; }
  if (editingCustomId) {
    const c = CHARACTERS.find(x => x.id === editingCustomId);
    if (c) {
      c.zh = zh; c.persona = persona; c.school = school; c.role = role; c.image = image || c.image;
      if (currentCharId === editingCustomId) {
        const nameEl = document.getElementById("chatName");
        const avatarEl = document.getElementById("chatAvatar");
        if (nameEl) nameEl.textContent = zh;
        if (avatarEl) avatarEl.src = c.image;
        updateChatSub(c, null);
        updateNavChatInfo(c, null);
      }
    }
  }
  editingCustomId = null;
  closeCustomRoleModal();
  await loadCustomStudentsIntoChars();
  renderCards();
  toast(`${isEdit ? "已更新自定义角色" : "已添加自定义角色"}「${zh}」`, "success");
}

async function deleteCustomStudent(id) {
  if (!currentAccessToken) { toast("请先登录平台账号", "error"); return; }
  const zh = CHARACTERS.find(x => x.id === id)?.zh || "该角色";
  if (!confirm(`删除自定义角色「${zh}」？该角色的本地草稿/对话记录也会被清除。`)) return;
  try {
    const bodyStr = JSON.stringify({ accessToken: currentAccessToken, id });
    const res = await fetch("/api/ba/char/delete", {
      method: "POST", headers: { "Content-Type": "application/json", ...(await replayHeaders(bodyStr)) },
      body: bodyStr,
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.success) { toast("删除失败: " + localizeErr(d.error) || "删除失败", "error"); return; }
  } catch { toast("删除失败", "error"); return; }
  // 清理本地草稿/对话
  localStorage.removeItem("ba_chat_draft_" + id);
  const idx = getChatFilesIndex();
  const kept = [];
  for (const f of idx) {
    if (f.charId === id) {
      localStorage.removeItem("ba_chat_data_" + f.id);
    } else {
      kept.push(f);
    }
  }
  saveChatFilesIndex(kept);
  const convMap = JSON.parse(localStorage.getItem("ba_deeix_conv_map") || "{}");
  Object.keys(convMap).forEach(k => {
    if (k.endsWith("_" + id)) delete convMap[k];
  });
  localStorage.setItem("ba_deeix_conv_map", JSON.stringify(convMap));
  if (currentCharId === id) {
    const overlay = document.getElementById("chatOverlay");
    if (overlay) overlay.classList.remove("open");
    document.body.style.overflow = "";
    currentCharId = null;
    currentChatId = null;
    currentChatMessages = [];
    const navInfo = document.getElementById("navChatInfo");
    if (navInfo) navInfo.style.display = "none";
  }
  await loadCustomStudentsIntoChars();
  renderCards();
  renderChatFiles();
  toast("已删除", "success");
}

