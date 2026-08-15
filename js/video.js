// @ba-version video.js@5
let genVideoAbort = null;
let genVideoTarget = -1;

function updateVideoGenStatus(idx, text) {
  const el = document.querySelector("#msg-" + idx + " .msg-generated-video .gen-status-text");
  if (el && text) el.textContent = text;
}

function persistGeneratedVideo() {
  if (currentCharId) saveChatDraft(currentCharId, currentChatMessages);
  if (currentChatId) saveChatFileData(currentChatId, currentChatMessages);
}

async function startVideoGen(idx, event) {
  if (event) event.stopPropagation();
  if (!currentAccessToken) { toast("请先登录后使用视频生成", "error"); return; }
  if (!isVideoGenAllowed()) {
    toast("视频生成需开通 Pro 及以上会员，每次 " + rmb(videoBaseRmb()), "error");
    redirectBilling();
    return;
  }
  const message = currentChatMessages[idx];
  if (!message || message.role !== "assistant" || !message.content || message.loading) {
    toast("这段回复暂时不能生成视频", "error"); return;
  }
  if (genVideoAbort) {
    genVideoAbort.abort();
    const previous = currentChatMessages[genVideoTarget];
    if (previous?.videoLoading) delete previous.videoLoading;
  }
  genVideoTarget = idx;
  message.videoLoading = true;
  message.videoProgress = 0;
  delete message.videoUrl;
  delete message.videoError;
  renderChatMessages();
  const controller = new AbortController();
  genVideoAbort = controller;
  if (controller.signal.aborted) {
    if (genVideoAbort === controller) { genVideoAbort = null; genVideoTarget = -1; }
    return;
  }
  const convId = deeixConvId;
  if (!convId && currentAccessToken) {
    const r = await ensureDeeixConv("Video Generation");
    if (!r || r.error) {
      delete message.videoLoading;
      message.videoError = "无法创建对话";
      renderChatMessages();
      toast("无法创建对话", "error");
      return;
    }
  }
  if (!deeixConvId) {
    delete message.videoLoading;
    message.videoError = "请先开始对话";
    renderChatMessages();
    if (genVideoAbort === controller) { genVideoAbort = null; genVideoTarget = -1; }
    return;
  }
  try {
    const bodyStr = JSON.stringify({ characterId: currentCharId, messageContent: message.content });
    const res = await fetch(DEEIX_API + "/conversations/" + deeixConvId + "/media/videos/generations/stream", {
      method: "POST",
      headers: { Authorization: "Bearer " + currentAccessToken, "Content-Type": "application/json", ...(await replayHeaders(bodyStr)) },
      body: bodyStr,
      signal: controller.signal
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      if (res.status === 403) {
        const err = new Error("视频生成需开通 Pro 及以上会员");
        err.videoGate = true;
        throw err;
      }
      if (res.status === 402) {
        const err = new Error("余额不足，视频生成需 " + rmb(videoYourRmb()) + "/次");
        err.videoGate = true;
        throw err;
      }
      throw new Error(errText || "HTTP " + res.status);
    }
    let videoUrl = "";
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const handleEvent = json => {
      if (!json || typeof json !== "object") return;
      if (json.type === "media_status") {
        const progress = json.progress || 0;
        message.videoProgress = progress;
        const st = json.status === "queued" ? "排队中…" : "生成中… " + progress + "%";
        updateVideoGenStatus(idx, st);
        return;
      }
      if (json.type === "error") throw new Error(localizeErr(json.message) || "生成失败");
      if (json.errorMsg || json.errorCode) throw new Error(localizeErr(json.errorMsg) || localizeErr(json.errorCode));
      if (json.type === "completed") {
        const d = json.data || {};
        videoUrl = d.videoUrl || d.url || "";
      }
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
    if (!videoUrl) throw new Error("未返回视频");
    delete message.videoLoading;
    delete message.videoProgress;
    message.videoUrl = videoUrl;
    delete message.videoError;
    persistGeneratedVideo();
    renderChatMessages();
    const balance = await fetchBalance();
    updateBalanceUI(balance);
  } catch (e) {
    if (e.name === "AbortError") return;
    if (e.videoGate) {
      delete message.videoLoading;
      delete message.videoError;
      renderChatMessages();
      toast(e.message, "error");
      redirectBilling();
      return;
    }
    delete message.videoLoading;
    delete message.videoProgress;
    message.videoError = "生成失败：" + localizeErr(e.message || "未知错误").slice(0, 60);
    renderChatMessages();
    toast("视频生成失败: " + localizeErr(e.message), "error");
  } finally {
    if (genVideoAbort === controller) {
      genVideoAbort = null;
      genVideoTarget = -1;
    }
  }
}

async function openGeneratedVideo(idx, event) {
  if (event) event.stopPropagation();
  const ref = currentChatMessages[idx]?.videoUrl || "";
  if (!ref) return;
  const url = safeUrl(ref);
  if (url) window.open(url, "_blank", "noopener,noreferrer");
}
