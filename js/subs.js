// @ba-version subs.js@6
// ---------------- Subscription modal (plans / checkout / redeem) ----------------
function setSubsErr(msg) {
  const el = document.getElementById("subsErr");
  if (!el) return;
  if (msg) { el.textContent = msg; el.classList.add("show"); }
  else { el.textContent = ""; el.classList.remove("show"); }
}

function openSubsModal() {
  if (!currentAccessToken) { toast("请先登录账户", "info"); openAuthModal("login"); return; }
  const m = document.getElementById("subsModal");
  if (!m) return;
  m.classList.add("open");
  setSubsErr("");
  loadSubs();
}

function closeSubsModal() {
  const m = document.getElementById("subsModal");
  if (m) m.classList.remove("open");
  closePayRow();
}

// ---------------- Balance top-up (recharge) ----------------
let topupSelectedYuan = 0;
let cachedDisplayCurrency = "CNY";

function setTopupErr(msg) {
  const el = document.getElementById("topupErr");
  if (!el) return;
  if (msg) { el.textContent = msg; el.classList.add("show"); }
  else { el.textContent = ""; el.classList.remove("show"); }
}

function openTopupModal() {
  if (!currentAccessToken) { toast("请先登录账户", "info"); openAuthModal("login"); return; }
  const m = document.getElementById("topupModal");
  if (!m) return;
  topupSelectedYuan = 0;
  setTopupErr("");
  const statusEl = document.getElementById("topupStatus");
  const grid = document.getElementById("topupAmountGrid");
  const customInput = document.getElementById("topupCustomInput");
  const payRow = document.getElementById("topupPayRow");
  if (statusEl) statusEl.textContent = "加载中...";
  if (grid) grid.querySelectorAll(".topup-amount-btn").forEach(b => b.classList.remove("active"));
  if (customInput) customInput.value = "";
  if (payRow) payRow.style.display = "none";
  m.classList.add("open");
  fetchBalance().then(bal => {
    const b = (bal && bal.account && bal.account.balanceUSD) ? "¥" + (bal.account.balanceUSD * CNY_PER_USD).toFixed(2) : "--";
    if (statusEl) statusEl.textContent = "当前余额：" + b;
  });
}

function closeTopupModal() {
  const m = document.getElementById("topupModal");
  if (m) m.classList.remove("open");
  topupSelectedYuan = 0;
  setTopupErr("");
}

function selectTopupAmount(yuan) {
  topupSelectedYuan = yuan;
  const grid = document.getElementById("topupAmountGrid");
  if (grid) grid.querySelectorAll(".topup-amount-btn").forEach(b => b.classList.toggle("active", parseInt(b.dataset.y, 10) === yuan));
  const customInput = document.getElementById("topupCustomInput");
  if (customInput) customInput.value = "";
  setTopupErr("");
  showTopupPayRow();
}

function selectTopupCustom() {
  const input = document.getElementById("topupCustomInput");
  if (!input) return;
  let raw = input.value.replace(/[^\d.]/g, "");
  const dotIdx = raw.indexOf(".");
  if (dotIdx >= 0) raw = raw.slice(0, dotIdx + 1) + raw.slice(dotIdx + 1).replace(/\./g, "");
  if (dotIdx >= 0 && raw.length > dotIdx + 3) raw = raw.slice(0, dotIdx + 3);
  raw = raw.replace(/^0+(?=\d)/, "");
  if (raw !== input.value) input.value = raw;
  const v = parseFloat(raw);
  if (v >= 1) {
    topupSelectedYuan = v;
    const grid = document.getElementById("topupAmountGrid");
    if (grid) grid.querySelectorAll(".topup-amount-btn").forEach(b => b.classList.remove("active"));
    setTopupErr("");
    showTopupPayRow();
  } else {
    topupSelectedYuan = 0;
    const payRow = document.getElementById("topupPayRow");
    if (payRow) payRow.style.display = "none";
  }
}

async function showTopupPayRow() {
  const row = document.getElementById("topupPayRow");
  const btns = document.getElementById("topupPayBtns");
  if (!row || !btns) return;
  const types = await fetchPayTypes();
  btns.innerHTML = types.map(t =>
    `<button class="subs-price-btn" type="button" onclick="submitTopup('${jsStr(t.type)}')">${escapeHtml(t.name || t.type)}</button>`
  ).join("");
  row.style.display = "block";
}

async function submitTopup(epayType) {
  const yuan = topupSelectedYuan;
  if (!yuan || yuan < 1) { setTopupErr("请选择充值金额"); return; }
  setTopupErr("");
  const amountMinorUnits = cachedDisplayCurrency === "CNY"
    ? Math.round(yuan * 100)
    : Math.round(yuan / CNY_PER_USD * 100);
  if (amountMinorUnits <= 0) { setTopupErr("充值金额无效"); return; }
  toast("正在创建充值订单...", "info");
  const body = JSON.stringify({
    orderType: "topup", amountMinorUnits, paymentProvider: "epay",
    epayType: epayType || "alipay",
    successURL: "https://chat.youcha-ycat.top/bachat/",
    cancelURL: "https://chat.youcha-ycat.top/bachat/"
  });
  let url = "";
  try {
    const res = await fetch(DEEIX_API + "/billing/payments/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + currentAccessToken },
      body
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (d && d.errorMsg) || "";
      setTopupErr(localizeErr(msg) || "创建充值订单失败，请稍后重试");
      return;
    }
    url = (d && d.data && d.data.checkout && d.data.checkout.checkoutURL) || "";
  } catch (e) {
    setTopupErr("网络异常");
    return;
  }
  if (!url) { setTopupErr("创建充值订单失败，请稍后重试或到网页端支付"); return; }
  window.open(url, "_blank");
  toast("请在收银台完成支付，支付完成后将自动确认", "info");
  startTopupPoll();
}

async function startTopupPoll() {
  if (paymentPollTimer) clearInterval(paymentPollTimer);
  const beforeBal = await fetchBalance();
  const beforeUSD = (beforeBal && beforeBal.account && beforeBal.account.balanceUSD) || 0;
  let tries = 0;
  paymentPollTimer = setInterval(async () => {
    tries++;
    const bal = await fetchBalance();
    const nowUSD = (bal && bal.account && bal.account.balanceUSD) || 0;
    if (nowUSD > beforeUSD + 0.001) {
      clearInterval(paymentPollTimer); paymentPollTimer = null;
      updateBalanceUI(bal);
      renderSubsStatus(bal);
      const statusEl = document.getElementById("topupStatus");
      if (statusEl) statusEl.textContent = "当前余额：¥" + (nowUSD * CNY_PER_USD).toFixed(2);
      closeTopupModal();
      toast("充值成功", "success");
      return;
    }
    if (tries >= 60) {
      clearInterval(paymentPollTimer); paymentPollTimer = null;
      toast("支付状态未确认，可稍后在设置-账号查看余额", "info");
    }
  }, 3000);
}

async function loadSubs() {
  const bal = await fetchBalance();
  renderSubsStatus(bal);
  loadPlansIntoSubs();
}

function renderSubsStatus(bal) {
  const el = document.getElementById("subsStatus");
  if (!el) return;
  if (!currentAccessToken) {
    el.innerHTML = '<span style="color:var(--pink-deep);cursor:pointer" onclick="openAuthModal(\'login\')">请先登录账户</span>';
    return;
  }
  const planName = (bal && bal.plan && (bal.plan.name || bal.plan.code)) || (currentPlanCode ? currentPlanCode : "免费");
  const balTxt = bal && bal.account ? "¥" + ((bal.account.balanceUSD || 0) * CNY_PER_USD).toFixed(2) : "--";
  const credit = bal ? "¥" + ((bal.periodCreditUSD || 0) * CNY_PER_USD).toFixed(2) : "--";
  const used = bal ? "¥" + ((bal.periodUsedUSD || 0) * CNY_PER_USD).toFixed(2) : "--";
  el.innerHTML = '当前套餐：<span class="subs-plan-badge">' + escapeHtml(planName) + '</span>　余额：' + balTxt + '　已用：' + used + '/' + credit;
}

function fmtPrice(p) {
  if (!p || p.amountCents == null) return "";
  let v = p.amountCents / 100;
  if (p.currency && p.currency.toUpperCase() === "USD") v = v * CNY_PER_USD;
  return "¥" + (v % 1 ? v.toFixed(2) : v.toFixed(0)) + cycleLabel(p.billingInterval);
}

function planCreditText(p) {
  const nano = p && p.periodCreditNanousd;
  if (typeof nano !== "number" || isNaN(nano) || nano <= 0) return "--";
  return "¥" + (nano / 1e9 * CNY_PER_USD).toFixed(2);
}

function cycleLabel(iv) {
  if (!iv) return "";
  const m = { month: "/月", monthly: "/月", week: "/周", quarterly: "/季", quarter: "/季", year: "/年", day: "/天" };
  return m[iv] || ("/" + iv);
}

async function loadPlansIntoSubs() {
  const listEl = document.getElementById("subsPlans");
  if (!listEl) return;
  if (!currentAccessToken) {
    listEl.innerHTML = '<div class="panel-hint" style="margin:0">登录后查看套餐与订阅。</div>';
    return;
  }
  listEl.innerHTML = "<div class='panel-hint' style='margin:0'>加载中...</div>";
  try {
    const ts = Date.now();
    const res = await fetch(DEEIX_API + "/billing/plans?t=" + ts, { cache: "no-store", headers: { Authorization: "Bearer " + currentAccessToken } });
    if (!res.ok) { listEl.innerHTML = "<div class='panel-hint' style='margin:0'>获取套餐失败</div>"; return; }
    const d = await res.json();
    const raw = (d && d.data) ? (Array.isArray(d.data) ? d.data : (d.data.plans || [])) : [];
    const active = raw.filter(p => p && p.isActive);
    if (!active.length) { listEl.innerHTML = "<div class='panel-hint' style='margin:0'>暂无可订阅套餐</div>"; return; }
    listEl.innerHTML = active.map(p => {
      const isCurrent = !!(currentPlanCode && p.code === currentPlanCode);
      const prices = (p.prices || []).filter(x => x && x.id != null);
      const priceRow = prices.length
        ? prices.map(pr => `<button class="subs-price-btn ${isCurrent ? "disabled" : ""}" type="button" ${isCurrent ? 'disabled' : ''} onclick="subscribeToPlan(${pr.id})">${escapeHtml(fmtPrice(pr))}</button>`).join("")
        : '<span class="panel-hint" style="margin:0">暂不可订阅</span>';
      return `<div class="subs-plan ${isCurrent ? "active" : ""}">
        <div class="subs-plan-info">
          <div class="subs-plan-name">${escapeHtml(p.name)}${isCurrent ? '<span class="subs-current">当前</span>' : ""}</div>
          ${p.description ? '<div class="subs-plan-desc">' + escapeHtml(p.description) + '</div>' : ""}
          <div class="subs-plan-credit">月额度：${escapeHtml(planCreditText(p))}</div>
        </div>
        <div class="subs-price-row">${priceRow}</div>
      </div>`;
    }).join("");
  } catch (e) {
    listEl.innerHTML = "<div class='panel-hint' style='margin:0'>网络异常</div>";
  }
}

async function subscribeToPlan(priceID) {
  if (!currentAccessToken) { openAuthModal("login"); return; }
  setSubsErr("");
  try {
    const res = await fetch(DEEIX_API + "/billing/subscriptions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + currentAccessToken },
      body: JSON.stringify({ priceID })
    });
    const d = await res.json().catch(() => ({}));
    if (res.ok) {
      toast("订阅成功", "success");
      refreshOverview();
      return;
    }
    const msg = (d && d.errorMsg) || "";
    if (res.status === 400 && /payment is required/i.test(msg)) {
      pendingPaidPriceID = priceID;
      await showPayRow();
      return;
    }
    setSubsErr(localizeErr(msg) || "订阅失败，请稍后重试");
  } catch (e) {
    setSubsErr("网络异常");
  }
}

async function fetchPayTypes() {
  if (cachedPayTypes && cachedPayTypes.length) return cachedPayTypes;
  const fallback = [{ name: "支付宝", type: "alipay" }, { name: "微信支付", type: "wxpay" }];
  try {
    const res = await fetch(DEEIX_API + "/billing/config", { headers: { Authorization: "Bearer " + currentAccessToken } });
    const d = await res.json().catch(() => ({}));
    const cfg = d && d.data && d.data.config;
    if (cfg && cfg.displayCurrency) cachedDisplayCurrency = cfg.displayCurrency;
    const types = (cfg && Array.isArray(cfg.epayTypes) && cfg.epayTypes.length)
      ? cfg.epayTypes
      : (Array.isArray(cfg && cfg.paymentProviders) && cfg.paymentProviders.includes("epay")) ? fallback : [];
    cachedPayTypes = types.length ? types : fallback;
  } catch (e) {
    cachedPayTypes = fallback;
  }
  return cachedPayTypes;
}

async function showPayRow() {
  const row = document.getElementById("subsPayRow");
  const btns = document.getElementById("subsPayBtns");
  if (!row || !btns) return;
  setSubsErr("");
  const types = await fetchPayTypes();
  if (!types.length) {
    await createCheckoutAndPay(pendingPaidPriceID, "alipay");
    return;
  }
  btns.innerHTML = types.map(t =>
    `<button class="subs-price-btn" type="button" onclick="initCheckout('${jsStr(t.type)}')">${escapeHtml(t.name || t.type)}</button>`
  ).join("");
  row.style.display = "block";
}

function closePayRow() {
  const row = document.getElementById("subsPayRow");
  if (row) row.style.display = "none";
  pendingPaidPriceID = 0;
}

function initCheckout(epayType) {
  const priceID = pendingPaidPriceID;
  closePayRow();
  if (priceID) createCheckoutAndPay(priceID, epayType);
}

async function createCheckoutAndPay(priceID, epayType) {
  setSubsErr("");
  toast("正在创建支付订单...", "info");
  const body = JSON.stringify({
    orderType: "subscription", priceID, cycles: 1, paymentProvider: "epay",
    epayType: epayType || "alipay",
    successURL: "https://chat.youcha-ycat.top/bachat/",
    cancelURL: "https://chat.youcha-ycat.top/bachat/"
  });
  let url = "";
  try {
    const res = await fetch(DEEIX_API + "/billing/payments/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + currentAccessToken },
      body
    });
    const d = await res.json().catch(() => ({}));
    url = (d && d.data && d.data.checkout && d.data.checkout.checkoutURL) || "";
  } catch (e) {
    setSubsErr("网络异常");
    return;
  }
  if (!url) { setSubsErr("创建支付订单失败，请稍后重试或到网页端支付"); return; }
  window.open(url, "_blank");
  toast("请在收银台完成支付，支付完成后将自动确认", "info");
  startPaymentPoll();
}

function startPaymentPoll() {
  if (paymentPollTimer) clearInterval(paymentPollTimer);
  const before = currentPlanCode;
  let tries = 0;
  paymentPollTimer = setInterval(async () => {
    tries++;
    const bal = await fetchBalance();
    if (bal && bal.plan && bal.plan.code && bal.plan.code !== before) {
      clearInterval(paymentPollTimer); paymentPollTimer = null;
      updateBalanceUI(bal);
      renderSubsStatus(bal);
      loadPlansIntoSubs();
      toast("支付成功，会员已开通", "success");
      return;
    }
    if (tries >= 60) {
      clearInterval(paymentPollTimer); paymentPollTimer = null;
      toast("支付状态未确认，可稍后在订阅管理查看", "info");
    }
  }, 3000);
}

async function refreshOverview() {
  const bal = await fetchBalance();
  if (bal) updateBalanceUI(bal);
  const m = document.getElementById("subsModal");
  if (m && m.classList.contains("open")) {
    renderSubsStatus(bal);
    loadPlansIntoSubs();
  }
}

async function redeemCode() {
  const inp = document.getElementById("subsRedeemInput");
  const btn = document.getElementById("subsRedeemBtn");
  const code = (inp.value || "").trim();
  if (!code) return setSubsErr("请输入兑换码");
  if (btn.disabled) return;
  btn.disabled = true;
  setSubsErr("");
  try {
    const res = await fetch(DEEIX_API + "/billing/redemptions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + currentAccessToken },
      body: JSON.stringify({ code })
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setSubsErr(localizeErr(d && d.errorMsg) || "兑换失败，请检查兑换码");
      return;
    }
    const ov = d && d.data && d.data.overview;
    if (ov) updateBalanceUI(ov);
    toast("兑换成功", "success");
    inp.value = "";
    renderSubsStatus(ov || null);
    loadPlansIntoSubs();
  } catch (e) {
    setSubsErr("网络异常");
  } finally {
    btn.disabled = false;
  }
}

async function bootAuthenticated() {
  currentUser = await fetchUser();
  if (!currentUser) return;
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
  loadAnnouncements();
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeAuthModal();
    closeSubsModal();
    closeTopupModal();
    closeAnnounceModal();
  }
});

async function logout() {
  const token = currentAccessToken;
  currentAccessToken = "";
  currentUser = null;
  baConvId = null;
  deeixConvId = null;
  try {
    Object.keys(localStorage).forEach(k => {
      if (k.startsWith("ba_chat") || k === "ba_conv_id" || k === "ba_deeix_conv_map") localStorage.removeItem(k);
    });
  } catch {}
  const cfg = getConfig();
  delete cfg.apiKey; delete cfg.baseUrl; delete cfg.model;
  saveConfig(cfg);
  updateAuthUI();
  const headers = { "Content-Type": "application/json" };
  if (token) headers["Authorization"] = "Bearer " + token;
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 3000));
  try {
    await Promise.race([
      fetch(DEEIX_API + "/auth/logout", { method: "POST", credentials: "include", headers }),
      timeout
    ]);
  } catch (e) {
    console.warn("[deeix] logout call failed, reloading anyway", e);
  }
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


