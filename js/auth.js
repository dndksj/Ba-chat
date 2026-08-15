// @ba-version auth.js@2
// ---------------- Auth modal (login / register / reset / 2FA) ----------------
let pendingChallengeToken = "";
let authCountdownTimer = null;
let paymentPollTimer = null;
let pendingPaidPriceID = 0;
let cachedPayTypes = null;

function setAuthErr(id, msg) {
  const el = typeof id === "string" ? document.getElementById(id) : id;
  if (!el) return;
  if (msg) { el.textContent = msg; el.classList.add("show"); }
  else { el.textContent = ""; el.classList.remove("show"); }
}

function switchAuthTab(tab) {
  const tabsBar = document.getElementById("authTabs");
  const panels = { login: "panelLogin", register: "panelRegister", reset: "panelReset", "2fa": "panel2fa" };
  Object.values(panels).forEach(id => { const el = document.getElementById(id); if (el) el.style.display = "none"; });
  const show = document.getElementById(panels[tab]);
  if (show) show.style.display = "block";
  if (tab === "login" || tab === "register") {
    if (tabsBar) tabsBar.style.display = "flex";
    ["tabLogin", "tabRegister"].forEach(id => {
      const e = document.getElementById(id);
      if (e) e.classList.toggle("active", id === "tab" + tab[0].toUpperCase() + tab.slice(1));
    });
  } else if (tabsBar) {
    tabsBar.style.display = "none";
  }
}

function openAuthModal(tab) {
  const m = document.getElementById("authModal");
  if (!m) return;
  ["authLoginPass", "authRegPass", "authRegCode", "authResetCode", "authResetPass", "auth2faCode"].forEach(id => {
    const e = document.getElementById(id); if (e) e.value = "";
  });
  ["authLoginErr", "authRegErr", "authResetErr", "auth2faErr"].forEach(id => setAuthErr(id, ""));
  pendingChallengeToken = "";
  switchAuthTab(tab || "login");
  m.classList.add("open");
  const first = document.getElementById(tab === "register" ? "authRegEmail" : "authLoginUser");
  if (first) setTimeout(() => { try { first.focus(); } catch (e) {} }, 60);
}

function closeAuthModal() {
  const m = document.getElementById("authModal");
  if (m) m.classList.remove("open");
}

function startCountdown(btn, left) {
  if (!btn) return;
  if (authCountdownTimer) clearInterval(authCountdownTimer);
  btn.disabled = true;
  btn.textContent = left + " 秒";
  authCountdownTimer = setInterval(() => {
    left--;
    if (left <= 0) { clearInterval(authCountdownTimer); btn.disabled = false; btn.textContent = "发送验证码"; }
    else btn.textContent = left + " 秒";
  }, 1000);
}

async function submitAuthLogin() {
  const userEl = document.getElementById("authLoginUser");
  const passEl = document.getElementById("authLoginPass");
  const btn = document.getElementById("authLoginBtn");
  const errEl = document.getElementById("authLoginErr");
  const user = (userEl.value || "").trim();
  const pass = passEl.value || "";
  if (!user || !pass) return setAuthErr(errEl, "请输入账号和密码");
  if (btn.disabled) return;
  btn.disabled = true; btn.textContent = "登录中...";
  setAuthErr(errEl, "");
  try {
    const res = await fetch(DEEIX_API + "/auth/login", {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: user, password: pass })
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) setAuthErr(errEl, "账号或密码错误");
      else if (res.status === 429) setAuthErr(errEl, "尝试过于频繁，请稍后再试");
      else setAuthErr(errEl, localizeErr(d.errorMsg) || "登录失败，请稍后重试");
      return;
    }
    const data = d.data || {};
    if (data.twoFactorRequired) {
      pendingChallengeToken = data.twoFactorChallengeToken || "";
      switchAuthTab("2fa");
      const c = document.getElementById("auth2faCode");
      if (c) setTimeout(() => { try { c.focus(); } catch (e) {} }, 60);
      return;
    }
    await applyAuthSession(data);
  } catch (e) {
    setAuthErr(errEl, "网络异常，请检查网络");
  } finally {
    btn.disabled = false; btn.textContent = "登 录";
  }
}

async function submit2faCode() {
  const codeEl = document.getElementById("auth2faCode");
  const btn = document.getElementById("auth2faBtn");
  const errEl = document.getElementById("auth2faErr");
  const code = (codeEl.value || "").trim();
  if (!code) return setAuthErr(errEl, "请输入验证码");
  if (btn.disabled) return;
  btn.disabled = true; btn.textContent = "验证中...";
  setAuthErr(errEl, "");
  try {
    const res = await fetch(DEEIX_API + "/auth/2fa/verify", {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challengeToken: pendingChallengeToken, verificationMethod: "two_factor", code })
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setAuthErr(errEl, res.status === 401 ? "验证码错误或已过期" : (localizeErr(d.errorMsg) || "验证失败"));
      return;
    }
    await applyAuthSession(d.data || {});
  } catch (e) {
    setAuthErr(errEl, "网络异常");
  } finally {
    btn.disabled = false; btn.textContent = "验 证";
  }
}

async function sendRegisterCode() {
  const em = document.getElementById("authRegEmail");
  const btn = document.getElementById("authRegCodeBtn");
  const errEl = document.getElementById("authRegErr");
  const email = (em.value || "").trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return setAuthErr(errEl, "请输入正确的邮箱");
  if (btn.disabled) return;
  btn.disabled = true; btn.textContent = "发送中...";
  setAuthErr(errEl, "");
  try {
    const res = await fetch(DEEIX_API + "/auth/register/email/start", {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email })
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      btn.disabled = false; btn.textContent = "发送验证码";
      setAuthErr(errEl, localizeErr(d && d.errorMsg) || "发送失败，请稍后重试");
      return;
    }
    startCountdown(btn, 60);
    toast("验证码已发送到邮箱（若无请查垃圾箱）", "success");
  } catch (e) {
    setAuthErr(errEl, "网络异常");
    btn.disabled = false; btn.textContent = "发送验证码";
  }
}

async function submitAuthRegister() {
  const em = document.getElementById("authRegEmail");
  const co = document.getElementById("authRegCode");
  const pw = document.getElementById("authRegPass");
  const errEl = document.getElementById("authRegErr");
  const btn = document.getElementById("authRegBtn");
  const email = (em.value || "").trim(), code = (co.value || "").trim(), password = pw.value || "";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return setAuthErr(errEl, "请输入正确的邮箱");
  if (code.length !== 6) return setAuthErr(errEl, "请输入 6 位邮箱验证码");
  if (password.length < 8) return setAuthErr(errEl, "密码至少 8 位");
  if (btn.disabled) return;
  btn.disabled = true; btn.textContent = "注册中...";
  setAuthErr(errEl, "");
  try {
    const res = await fetch(DEEIX_API + "/auth/register/email/complete", {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, code })
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 429) setAuthErr(errEl, "尝试过于频繁，请稍后再试");
      else setAuthErr(errEl, localizeErr(d && d.errorMsg) || "注册失败，请检查验证码");
      return;
    }
    await applyAuthSession(d.data || {});
  } catch (e) {
    setAuthErr(errEl, "网络异常");
  } finally {
    btn.disabled = false; btn.textContent = "注 册";
  }
}

async function sendResetCode() {
  const em = document.getElementById("authResetEmail");
  const btn = document.getElementById("authResetCodeBtn");
  const errEl = document.getElementById("authResetErr");
  const email = (em.value || "").trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return setAuthErr(errEl, "请输入正确的邮箱");
  if (btn.disabled) return;
  btn.disabled = true; btn.textContent = "发送中...";
  setAuthErr(errEl, "");
  try {
    const res = await fetch(DEEIX_API + "/auth/password/reset/start", {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email })
    });
    if (!res.ok) {
      btn.disabled = false; btn.textContent = "发送验证码";
      setAuthErr(errEl, "发送失败，请稍后重试");
      return;
    }
    startCountdown(btn, 60);
    toast("验证码已发送到邮箱", "success");
  } catch (e) {
    setAuthErr(errEl, "网络异常");
    btn.disabled = false; btn.textContent = "发送验证码";
  }
}

async function submitPasswordReset() {
  const em = document.getElementById("authResetEmail");
  const co = document.getElementById("authResetCode");
  const pw = document.getElementById("authResetPass");
  const errEl = document.getElementById("authResetErr");
  const btn = document.getElementById("authResetBtn");
  const email = (em.value || "").trim(), code = (co.value || "").trim(), password = pw.value || "";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return setAuthErr(errEl, "请输入正确的邮箱");
  if (code.length !== 6) return setAuthErr(errEl, "请输入 6 位验证码");
  if (password.length < 8) return setAuthErr(errEl, "新密码至少 8 位");
  if (btn.disabled) return;
  btn.disabled = true; btn.textContent = "提交中...";
  setAuthErr(errEl, "");
  try {
    const res = await fetch(DEEIX_API + "/auth/password/reset/complete", {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, code, newPassword: password })
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setAuthErr(errEl, localizeErr(d && d.errorMsg) || "重置失败，请检查验证码");
      return;
    }
    toast("密码已重置，请用新密码登录", "success");
    switchAuthTab("login");
  } catch (e) {
    setAuthErr(errEl, "网络异常");
  } finally {
    btn.disabled = false; btn.textContent = "重置密码";
  }
}

async function applyAuthSession(data) {
  if (data && data.accessToken) {
    currentAccessToken = data.accessToken;
    tokenRefreshedAt = Date.now();
  }
  closeAuthModal();
  const subs = document.getElementById("subsModal");
  const subsOpen = subs && subs.classList.contains("open");
  await bootAuthenticated();
  renderAccountPanel();
  if (subsOpen) {
    renderSubsStatus(await fetchBalance());
    loadPlansIntoSubs();
  }
  toast("登录成功，欢迎回来", "success");
}

