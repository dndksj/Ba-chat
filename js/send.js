// @ba-version send.js@6
let sendPending = false;
async function sendMessage() {
  const input = document.getElementById("chatInput");
  if (!input) return;
  const text = input.value.trim();
  if (!text) return;
  if (!currentCharId) { toast("请先选择角色", "error"); return; }
  if (isGenerating || sendPending) { toast("正在生成中...", "info"); return; }
  const c = CHARACTERS.find(x => x.id === currentCharId);
  if (!c) return;
  sendPending = true;
  try {
    input.value = "";
    input.style.height = "44px";
    hideQuickReplies();
    currentChatMessages.push({ role: "user", content: text, ts: Date.now() });
    renderChatMessages();
    await generateAIResponse(c);
  } finally {
    sendPending = false;
  }
}

async function generateAIResponse(c, opts = {}) {
  if (isGenerating) { toast("正在生成中...", "info"); return; }
  const cfg = getConfig();
  if (!currentAccessToken || !currentUser) { toast("请先登录平台账号", "error"); return; }
  isGenerating = true;
  try {
    await ensureAuth();
    const maxOutput = Number(cfg.maxOutput) || 4000;
    const rawTemp = Number(cfg.chatTemp);

    const thirdParty = cfg.chatMode === "thirdparty" ? getThirdPartyConfig() : null;
    let model, url, payload;
    if (thirdParty) {
      url = "/api/ba-thirdparty";
      model = thirdParty.model || THIRD_PARTY_PRESETS[thirdParty.provider]?.model || "";
    const temperature = Math.min(Math.max(isFinite(rawTemp) ? rawTemp : 0.8, 0), modelMaxTemp(model));
    payload = { characterId: currentCharId, accessToken: currentAccessToken, baseUrl: thirdParty.baseUrl, apiKey: thirdParty.apiKey, model, messages: null, settings: null, maxOutput, temperature };
  } else {
    model = getConfig().deeixModel || deeixModels[0]?.platformModelName || "gemini-3.5-flash";
    const modelCfg = deeixModels.find(m => m.platformModelName === model);
    if (!modelCfg) {
      toast("模型已下架，请刷新页面后重试", "error");
      return;
    }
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
    const temperature = Math.min(Math.max(isFinite(rawTemp) ? rawTemp : 0.8, 0), modelMaxTemp(model));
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
    affinity: computeAffinity(),
    imagination: cfg.chatImagination ?? 50,
    wordLimit: 0,
    actionDesc: cfg.chatActionDesc !== false,
    retract: !!opts.retract,
    knowledge: cfg.chatKnowledge !== false,
    knowledgeLevel: cfg.chatKnowledgeLevel ?? 2,
  };

  payload.messages = msgs;
  payload.settings = settings;

  currentAbortController = new AbortController();
  document.getElementById("stopBtn").style.display = "grid";
  document.getElementById("sendBtn").style.display = "none";

  let retried = false;
  const attempt = async (p) => {
    const streamer = createParagraphStreamer();
    let fullText = "";
    let invalidToken = false;
    let blockedInjection = false;
    try {
      const bodyStr = JSON.stringify(p);
      const res = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json", ...(await replayHeaders(bodyStr)) },
        body: bodyStr,
        signal: currentAbortController.signal,
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        const msg = `HTTP ${res.status}${errText ? ": " + errText.slice(0, 150) : ""}`;
        if (msg.includes("invalid token")) invalidToken = true;
        throw new Error(msg);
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
            if (t.startsWith("data:")) { const pp = t.slice(5).trim(); if (pp === "[DONE]") continue; j = JSON.parse(pp); }
            else j = JSON.parse(t);
            if (j.type === "delta" || j.type === "message") { const text = j.delta || j.content; if (text) { fullText += text; streamer.update(fullText); } }
            else if (j.type === "warn") { if (j.blocked) { blockedInjection = true; toast(j.msg || "检测到提示词注入风险，该请求已被拦截，未调用模型。", "warning"); } else toast(j.msg || "检测到提示词注入风险", "warning"); }
            else if (j.type === "done" || j.done || j.type === "completed") { streamFinished = true; }
            else if (j.type === "error" || j.error) {
              let m = j.errorMsg || j.errorCode || j.error || "未知错误";
              if (m.includes("invalid token")) invalidToken = true;
              const tips = [];
              if (m.includes("insufficient balance") || m.includes("insufficient_funds")) { m = "余额不足，无法调用模型"; tips.push("去 订阅管理 充值"); }
              else if (m.includes("project not found")) { m = "对话项目不存在，已自动跳过"; }
              else if (m.includes("upstream.unavailable") || m.includes("No available channel") || m.includes("all routes unavailable")) { m = "此模型不可用"; }
              else if (m.includes("Rate limit") || m.includes("rate limit")) { m = "模型调用频率超限，请稍后再试"; }
              else { m = localizeErr(m); }
              if (tips.length) m += "\n\n" + tips.map(t => "→ " + t).join("\n");
              streamError = true;
              streamer.abort(m);
            }
            else if (j.content && !j.type) { fullText += j.content; streamer.update(fullText); }
          } catch {}
        }
      }
      if (blockedInjection) {
        while (currentChatMessages.length && currentChatMessages[currentChatMessages.length - 1]?.role === "assistant" && !currentChatMessages[currentChatMessages.length - 1].content) {
          currentChatMessages.pop();
        }
        if (currentChatMessages.length && currentChatMessages[currentChatMessages.length - 1]?.role === "user") {
          currentChatMessages.pop();
        }
        renderChatMessages();
        return { invalidToken };
      }
      if (streamFinished && !streamError) {
        streamer.finalize(fullText);
        saveChatDraft(currentCharId, currentChatMessages);
      } else if (fullText && !streamError) {
        streamer.finalize(fullText);
        saveChatDraft(currentCharId, currentChatMessages);
      }
      loadQuickReplies(c).catch(() => {});
      return { invalidToken };
    } catch (err) {
      if (err.name === "AbortError") {
        streamer.finalize(fullText || "[已停止]");
        return { aborted: true };
      } else {
        streamer.abort(`[错误] ${err.message}`);
        return { invalidToken };
      }
    }
  };

  let r = await attempt(payload);
  if (r && r.invalidToken && !r.aborted && !retried) {
    retried = true;
    const last = currentChatMessages.length - 1;
    if (last >= 0 && currentChatMessages[last].role === "assistant") currentChatMessages.pop();
    const ok = await refreshToken();
    if (ok) {
      payload.accessToken = currentAccessToken;
      r = await attempt(payload);
      if (r && r.invalidToken) {
        const l2 = currentChatMessages.length - 1;
        if (l2 >= 0 && currentChatMessages[l2].role === "assistant") currentChatMessages.pop();
        const s = createParagraphStreamer();
        s.abort("登录态异常，请重新登录\n\n→ [点击重新登录](/login)");
      }
    } else {
      const streamer = createParagraphStreamer();
      streamer.abort("登录已过期，请重新登录\n\n→ [点击重新登录](/login)");
    }
  }
  } finally {
    isGenerating = false;
    currentAbortController = null;
    document.getElementById("stopBtn").style.display = "none";
    document.getElementById("sendBtn").style.display = "grid";
  }
}

function stopGeneration() {
  if (currentAbortController) {
    currentAbortController.abort();
    toast("已停止生成", "info");
  }
}

