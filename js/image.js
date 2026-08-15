// @ba-version image.js@6
let genImgSize = "1024x1024";
let genImgModel = "";
let genImgAbort = null;
let genImgTarget = -1;

const IMAGE_PROVIDER_PRESETS = {
  openai:      { name: "OpenAI",    model: "dall-e-3", baseUrl: "https://api.openai.com/v1/images/generations" },
  siliconflow: { name: "硅基流动",  model: "stabilityai/stable-diffusion-3.5-large", baseUrl: "https://api.siliconflow.cn/v1/images/generations" },
  youcha:      { name: "柚茶",      model: "", baseUrl: "https://youcha-ycat.top/v1/images/generations" },
};

function getImageProviderConfig() {
  const cfg = getConfig();
  return cfg.imageProvider && cfg.imageProvider.baseUrl && cfg.imageProvider.apiKey ? cfg.imageProvider : null;
}

function renderImageModeSelector() {
  const cfg = getConfig();
  const mode = cfg.imageMode === "custom" ? "custom" : "platform";
  document.querySelectorAll("#imageModeSelect .mode-option").forEach(o =>
    o.classList.toggle("active", o.dataset.mode === mode));
  const configArea = document.getElementById("imageProviderConfig");
  if (configArea) configArea.style.display = mode === "custom" ? "block" : "none";
  const summary = document.getElementById("imageProviderSummary");
  if (summary) {
    const ip = getImageProviderConfig();
    if (ip) {
      const pName = IMAGE_PROVIDER_PRESETS[ip.provider]?.name || ip.provider;
      summary.textContent = pName + " · " + (ip.model || "未设置模型");
    } else {
      summary.textContent = "未配置";
    }
  }
}

function selectImageMode(mode) {
  const cfg = getConfig();
  cfg.imageMode = mode;
  if (mode === "custom" && !getImageProviderConfig()) openImageProviderConfig();
  saveConfig(cfg);
  renderImageModeSelector();
}

function openImageProviderConfig() {
  const list = document.getElementById("imgProviderList");
  if (list) {
    list.innerHTML = Object.entries(IMAGE_PROVIDER_PRESETS).map(([key, p]) =>
      `<div class="tp-provider" data-key="${key}" onclick="selectImgProvider('${key}')">
        <span>${p.name}</span><span class="mode-circle"></span>
      </div>`
    ).join("");
  }
  const ip = getImageProviderConfig();
  const key = ip?.provider && IMAGE_PROVIDER_PRESETS[ip.provider] ? ip.provider : Object.keys(IMAGE_PROVIDER_PRESETS)[0];
  selectImgProvider(key);
  const modelEl = document.getElementById("imgModel");
  if (modelEl) modelEl.value = ip?.model || IMAGE_PROVIDER_PRESETS[key]?.model || "";
  const keyEl = document.getElementById("imgApiKey");
  if (keyEl) keyEl.value = ip?.apiKey || "";
  const baseEl = document.getElementById("imgBaseUrl");
  if (baseEl) baseEl.value = ip?.baseUrl || IMAGE_PROVIDER_PRESETS[key]?.baseUrl || "";
  document.getElementById("imageProviderModal").classList.add("open");
  document.body.style.overflow = "hidden";
}

function selectImgProvider(key) {
  document.querySelectorAll("#imgProviderList .tp-provider").forEach(el =>
    el.classList.toggle("active", el.dataset.key === key));
  const preset = IMAGE_PROVIDER_PRESETS[key];
  const modelEl = document.getElementById("imgModel");
  if (modelEl && !modelEl.value.trim() && preset?.model) modelEl.value = preset.model;
  const baseEl = document.getElementById("imgBaseUrl");
  if (baseEl) baseEl.value = preset?.baseUrl || "";
}

function closeImageProviderModal() {
  document.getElementById("imageProviderModal")?.classList.remove("open");
  document.body.style.overflow = "";
}

function saveImageProviderConfig() {
  const active = document.querySelector("#imgProviderList .tp-provider.active");
  if (!active) { toast("请选择厂商", "error"); return; }
  const key = active.dataset.key;
  const apiKey = document.getElementById("imgApiKey")?.value?.trim();
  if (!apiKey) { toast("请填写 API 密钥", "error"); return; }
  const baseUrl = (document.getElementById("imgBaseUrl")?.value || "").trim() || IMAGE_PROVIDER_PRESETS[key].baseUrl;
  const model = (document.getElementById("imgModel")?.value || "").trim() || IMAGE_PROVIDER_PRESETS[key].model || "";
  const cfg = getConfig();
  cfg.imageMode = "custom";
  cfg.imageProvider = { provider: key, baseUrl, apiKey, model };
  saveConfig(cfg);
  closeImageProviderModal();
  renderImageModeSelector();
  toast("生图配置已保存", "success");
}

function loadImageGenModels() {
  const container = document.getElementById("genModelOptions");
  if (!container) return;
  const imgModels = allDeeixModels.filter(m => {
    try { const k = JSON.parse(m.kindsJSON || "[]"); return k.includes("image_gen") || k.includes("image_generation"); }
    catch { return false; }
  });
  if (imgModels.length === 0) {
    container.innerHTML = '<span style="font-size:11px;color:var(--text-secondary);opacity:0.5">无可用生图模型</span>';
    return;
  }
  if (!genImgModel) genImgModel = imgModels[0].platformModelName;
  container.innerHTML = imgModels.map(m =>
    `<button type="button" class="gen-model-opt ${m.platformModelName === genImgModel ? 'active' : ''}" data-model="${escapeHtml(m.platformModelName)}" onclick="selectGenModel('${jsStr(m.platformModelName)}')">${m.vendor ? escapeHtml(m.vendor) + ' ' : ''}${escapeHtml(m.platformModelName)}</button>`
  ).join("");
}

function selectGenModel(name) {
  genImgModel = name;
  document.querySelectorAll(".gen-model-opt").forEach(el => el.classList.toggle("active", el.dataset.model === name));
}

function selectGenSize(size) {
  genImgSize = size;
  document.querySelectorAll(".gen-size-opt").forEach(el => el.classList.toggle("active", el.dataset.s === size));
}

// DEEIX 生图流协议：NDJSON（平衡大括号扫描），事件类型 media_status / usage / media_image_delta / completed / error
// completed.data.assistantMessage.content = "![Generated image](/api/v1/files/{file_id}/content)"
function splitJsonDocs(text) {
  const docs = [];
  let start = -1, depth = 0, inStr = false, esc = false, i = 0;
  for (let s = 0; s < text.length; s++) {
    const ch = text[s];
    if (start < 0) {
      if (ch === "{") { start = s; depth = 1; i = s; }
      else if (/\s/.test(ch)) i = s + 1;
      else break;
      continue;
    }
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === "{") { depth++; continue; }
    if (ch === "}" && --depth === 0) { docs.push(text.slice(start, s + 1)); start = -1; i = s + 1; }
  }
  return start >= 0 ? { docs, remainder: text.slice(start) } : { docs, remainder: text.slice(i) };
}

function extractDeeixImageRef(json) {
  const msg = json?.data?.assistantMessage || {};
  const content = msg.content || "";
  const md = content.match(/\((\/api\/v1\/files\/[^)\s]+)\)/) || content.match(/(\/api\/v1\/files\/[^\s)"']+)/);
  if (md) return md[1];
  try {
    const atts = JSON.parse(msg.attachments || "[]");
    const img = atts.find(a => a && a.file_id);
    if (img) return "/api/v1/files/" + img.file_id + "/content";
  } catch {}
  return "";
}

function imageUrlFromEvent(json) {
  if (json?.type === "completed") return extractDeeixImageRef(json);
  const images = value => Array.isArray(value) ? value.map(item => typeof item === "string" ? item : item?.url || item?.imageUrl).find(Boolean) : "";
  return json?.delta?.url || json?.delta?.imageUrl ||
    json?.data?.imageUrl || json?.data?.url || json?.data?.data?.url ||
    images(json?.data?.images) || images(json?.data?.data?.images) ||
    json?.url || json?.imageUrl || images(json?.images) || "";
}

const protectedImageCache = new Map();

async function resolveProtectedImage(path) {
  if (!protectedImageCache.has(path)) {
    protectedImageCache.set(path, (async () => {
      if (!currentAccessToken) {
        try { await refreshToken(); } catch {}
      }
      const r = await fetch(path, { headers: { Authorization: "Bearer " + currentAccessToken } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const blob = await r.blob();
      if (/image\//.test(blob.type) && blob.size > 0) {
        return new Promise((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(fr.result);
          fr.onerror = () => reject(new Error("blob decode"));
          fr.readAsDataURL(blob);
        });
      }
      return URL.createObjectURL(blob);
    })().catch(e => { protectedImageCache.delete(path); throw e; }));
  }
  return protectedImageCache.get(path);
}

function loadProtectedImages(container) {
  container.querySelectorAll("img[data-protected-src]").forEach(img => {
    if (img.dataset.loading) return;
    img.dataset.loading = "1";
    const tryLoad = () => resolveProtectedImage(img.dataset.protectedSrc)
      .then(url => {
        if (img.isConnected) img.src = url;
      })
      .catch(() => {
        if (img.isConnected) img.alt = "图片加载失败";
        img.dataset.loading = "1";
        setTimeout(() => {
          if (img.isConnected && !img.src && img.alt === "图片加载失败") {
            img.dataset.loading = "0";
            loadProtectedImages(img.parentNode);
          }
        }, 2000);
      });
    tryLoad();
  });
}

function updateImageGenStatus(idx, text) {
  const el = document.querySelector("#msg-" + idx + " .msg-generated-image .gen-status-text");
  if (el && text) el.textContent = text;
}

function persistGeneratedImage() {
  if (currentCharId) saveChatDraft(currentCharId, currentChatMessages);
  if (currentChatId) saveChatFileData(currentChatId, currentChatMessages);
}

async function startImageGen(idx, event) {
  if (event) event.stopPropagation();
  if (!currentAccessToken) { toast("请先登录后使用生图", "error"); return; }
  const cfg = getConfig();
  const imgCfg = getImageProviderConfig();
  const isCustom = cfg.imageMode === "custom" && imgCfg;
  if (!isCustom) {
    if (!isImageGenAllowed()) {
      toast("生图需开通 Pro 及以上会员，每次 " + rmb(imageBaseRmb()), "error");
      redirectBilling();
      return;
    }
  }
  const message = currentChatMessages[idx];
  if (!message || message.role !== "assistant" || !message.content || message.loading) {
    toast("这段回复暂时不能生成图片", "error"); return;
  }
  if (!isCustom) {
    if (!genImgModel) loadImageGenModels();
    if (!genImgModel) { toast("DEEIX 暂无可用生图模型", "error"); return; }
  }
  if (genImgAbort) {
    genImgAbort.abort();
    const previous = currentChatMessages[genImgTarget];
    if (previous?.imageLoading) delete previous.imageLoading;
  }
  genImgTarget = idx;
  message.imageLoading = true;
  message.imageSize = genImgSize;
  delete message.imageUrl;
  delete message.imageError;
  renderChatMessages();
  const controller = new AbortController();
  genImgAbort = controller;
  if (isCustom) {
    await runCustomImageGen(idx, message, controller, imgCfg);
    return;
  }
  const convId = deeixConvId;
  if (!convId && currentAccessToken) {
    const r = await ensureDeeixConv("Image Generation");
    if (!r || r.error) {
      delete message.imageLoading;
      message.imageError = "无法创建对话";
      renderChatMessages();
      toast("无法创建对话", "error");
      return;
    }
  }
  if (!deeixConvId) {
    delete message.imageLoading;
    message.imageError = "请先开始对话";
    renderChatMessages();
    if (genImgAbort === controller) { genImgAbort = null; genImgTarget = -1; }
    return;
  }
  const RETRY_IMAGE_MSG = /timeout|timed\s?out|超时|queue|排队|busy|429|524|502|503|504|upstream|server error|too many/i;
  const attemptOnce = async () => {
    const bodyStr = JSON.stringify({ characterId: currentCharId, messageContent: message.content, size: genImgSize, model: genImgModel });
    const res = await fetch(DEEIX_API + "/conversations/" + deeixConvId + "/media/images/generations/stream", {
      method: "POST",
      headers: { Authorization: "Bearer " + currentAccessToken, "Content-Type": "application/json", ...(await replayHeaders(bodyStr)) },
      body: bodyStr,
      signal: controller.signal
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      if (res.status === 403) {
        const err = new Error("生图需开通 Pro 及以上会员");
        err.imageGate = true;
        throw err;
      }
      if (res.status === 402) {
        const err = new Error("余额不足，生图需 " + rmb(imageYourRmb()) + "/次");
        err.imageGate = true;
        throw err;
      }
      throw new Error(errText || "HTTP " + res.status);
    }
    let imageUrl = "";
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const handleEvent = json => {
      if (!json || typeof json !== "object") return;
      if (json.type === "media_status") {
        const st = { queued: "排队中…", running: "正在生成图片…", saving_artifact: "保存图片中…" }[json.status] || json.message;
        updateImageGenStatus(idx, st);
        return;
      }
      if (json.type === "usage" || json.type === "media_image_delta") return;
      if (json.type === "error") throw new Error(localizeErr(json.message) || localizeErr(json.errorCode) || "生成失败");
      if (json.errorMsg || json.errorCode) throw new Error(localizeErr(json.errorMsg) || localizeErr(json.errorCode));
      const url = imageUrlFromEvent(json);
      if (url) imageUrl = url;
    };
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { docs, remainder } = splitJsonDocs(buffer);
      buffer = remainder;
      for (const doc of docs) handleEvent(JSON.parse(doc));
    }
    const tail = buffer.trim();
    if (tail) handleEvent(JSON.parse(tail));
    if (!imageUrl) throw new Error("未返回图片");
    return imageUrl;
  };
  let lastErr = null;
  try {
    for (let attempt = 0; attempt <= 2; attempt++) {
      try {
        const imageUrl = await attemptOnce();
        delete message.imageLoading;
        message.imageUrl = imageUrl;
        delete message.imageError;
        persistGeneratedImage();
        renderChatMessages();
        const balance = await fetchBalance();
        updateBalanceUI(balance);
        return;
      } catch (e) {
        if (e.name === "AbortError") return;
        if (e.imageGate) {
          lastErr = e;
          delete message.imageLoading;
          delete message.imageError;
          renderChatMessages();
          toast(e.message, "error");
          redirectBilling();
          return;
        }
        lastErr = e;
        if (attempt < 2 && RETRY_IMAGE_MSG.test(e.message || "")) {
          updateImageGenStatus(idx, "排队中，自动重试…");
          await new Promise(r => setTimeout(r, 5000));
          if (controller.signal.aborted) return;
          continue;
        }
        break;
      }
    }
    delete message.imageLoading;
    message.imageError = "生成失败：" + localizeErr(lastErr.message || "未知错误").slice(0, 60);
    renderChatMessages();
    toast("生图失败: " + localizeErr(lastErr.message), "error");
  } finally {
    if (genImgAbort === controller) {
      genImgAbort = null;
      genImgTarget = -1;
    }
  }
}

async function runCustomImageGen(idx, message, controller, imgCfg) {
  const model = imgCfg.model;
  if (!model) {
    delete message.imageLoading;
    message.imageError = "未设置生图模型";
    renderChatMessages();
    toast("请在生图配置中选择模型", "error");
    if (genImgAbort === controller) { genImgAbort = null; genImgTarget = -1; }
    return;
  }
  const RETRY_IMAGE_MSG = /timeout|timed\s?out|超时|queue|排队|busy|429|524|502|503|504|upstream|server error|too many/i;
  const attemptOnce = async () => {
    const bodyStr = JSON.stringify({ accessToken: currentAccessToken, baseUrl: imgCfg.baseUrl, apiKey: imgCfg.apiKey, model, characterId: currentCharId, messageContent: message.content, size: genImgSize });
    const res = await fetch("/api/ba/img-gen", {
      method: "POST",
      headers: { Authorization: "Bearer " + currentAccessToken, "Content-Type": "application/json", ...(await replayHeaders(bodyStr)) },
      body: bodyStr,
      signal: controller.signal
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(errText || "HTTP " + res.status);
    }
    let imageUrl = "";
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const handleEvent = json => {
      if (!json || typeof json !== "object") return;
      if (json.type === "media_status") {
        const st = { queued: "排队中…", running: "正在生成图片…", saving_artifact: "保存图片中…" }[json.status] || json.message;
        updateImageGenStatus(idx, st);
        return;
      }
      if (json.type === "usage" || json.type === "media_image_delta") return;
      if (json.type === "error") throw new Error(localizeErr(json.message) || localizeErr(json.errorCode) || "生成失败");
      if (json.errorMsg || json.errorCode) throw new Error(localizeErr(json.errorMsg) || localizeErr(json.errorCode));
      const url = imageUrlFromEvent(json);
      if (url) imageUrl = url;
    };
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { docs, remainder } = splitJsonDocs(buffer);
      buffer = remainder;
      for (const doc of docs) handleEvent(JSON.parse(doc));
    }
    const tail = buffer.trim();
    if (tail) handleEvent(JSON.parse(tail));
    if (!imageUrl) throw new Error("未返回图片");
    return imageUrl;
  };
  let lastErr = null;
  try {
    for (let attempt = 0; attempt <= 2; attempt++) {
      try {
        const imageUrl = await attemptOnce();
        delete message.imageLoading;
        message.imageUrl = imageUrl;
        delete message.imageError;
        persistGeneratedImage();
        renderChatMessages();
        return;
      } catch (e) {
        if (e.name === "AbortError") return;
        lastErr = e;
        if (attempt < 2 && RETRY_IMAGE_MSG.test(e.message || "")) {
          updateImageGenStatus(idx, "排队中，自动重试…");
          await new Promise(r => setTimeout(r, 5000));
          if (controller.signal.aborted) return;
          continue;
        }
        break;
      }
    }
    delete message.imageLoading;
    message.imageError = "生成失败：" + localizeErr(lastErr.message || "未知错误").slice(0, 60);
    renderChatMessages();
    toast("生图失败: " + localizeErr(lastErr.message), "error");
  } finally {
    if (genImgAbort === controller) {
      genImgAbort = null;
      genImgTarget = -1;
    }
  }
}

async function openGeneratedImage(idx, event) {
  if (event) event.stopPropagation();
  const ref = currentChatMessages[idx]?.imageUrl || "";
  if (!ref) return;
  if (ref.startsWith("/api/")) {
    try {
      const url = await resolveProtectedImage(ref);
      const href = url.startsWith("data:") ? (await (async () => {
        const a = url.indexOf(",");
        const mime = (url.slice(5, a).match(/^[^;]*/) || [""])[0] || "image/png";
        const bin = atob(url.slice(a + 1));
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return URL.createObjectURL(new Blob([bytes], { type: mime }));
      })()) : url;
      window.open(href, "_blank", "noopener,noreferrer");
    } catch { toast("图片加载失败", "error"); }
    return;
  }
  const url = safeUrl(ref);
  if (url) window.open(url, "_blank", "noopener,noreferrer");
}

function showContextDetail() {
  const total = currentChatMessages.length;
  toast(`当前对话共 ${total} 条消息`, "info");
}

