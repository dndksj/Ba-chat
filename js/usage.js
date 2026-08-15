// @ba-version usage.js@2
/* 用量记录模块：展示聊天/生图/视频生成的扣费与退款明细。
   数据源 GET /api/ba/usage/list?offset=&limit=，分页加载。 */

let usageOffset = 0;
let usageHasMore = false;
let usageLoading = false;

const USAGE_TYPE_META = {
  chat:   { label: "聊天",   cls: "usage-badge-chat" },
  image:  { label: "生图",   cls: "usage-badge-image" },
  video:  { label: "视频",   cls: "usage-badge-video" },
  refund: { label: "退款",   cls: "usage-badge-refund" },
};

function fmtUsageTime(iso) {
  if (!iso) return "--";
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "--";
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mi = String(d.getMinutes()).padStart(2, "0");
    return mm + "-" + dd + " " + hh + ":" + mi;
  } catch (e) {
    return "--";
  }
}

function fmtUsageCost(nano) {
  const cny = (nano || 0) / 1e9 * CNY_PER_USD;
  const sign = cny < 0 ? "" : "";  // 负值自带符号
  return "¥" + cny.toFixed(3);
}

async function loadCallLog(reset) {
  if (usageLoading) return;
  if (!currentAccessToken) {
    const list = document.getElementById("usageLogList");
    if (list) list.innerHTML = '<div class="usage-empty">未登录</div>';
    const btn = document.getElementById("usageLoadMoreBtn");
    if (btn) btn.style.display = "none";
    return;
  }
  if (reset) {
    usageOffset = 0;
    const list = document.getElementById("usageLogList");
    if (list) list.innerHTML = '<div class="usage-loading">加载中...</div>';
  }
  usageLoading = true;
  try {
    await ensureAuth();
    let res = await fetch("/api/ba/usage/list?offset=" + usageOffset + "&limit=50", {
      headers: { Authorization: "Bearer " + currentAccessToken },
    });
    if (res.status === 401) {
      const ok = await refreshToken();
      if (ok) {
        res = await fetch("/api/ba/usage/list?offset=" + usageOffset + "&limit=50", {
          headers: { Authorization: "Bearer " + currentAccessToken },
        });
      }
    }
    if (!res.ok) {
      const list = document.getElementById("usageLogList");
      if (list && usageOffset === 0) list.innerHTML = '<div class="usage-empty">加载失败</div>';
      toast("用量记录加载失败", "error");
      return;
    }
    const data = await res.json();
    const logs = (data && data.logs) || [];
    usageHasMore = !!(data && data.hasMore);
    renderUsageLogs(logs, reset);
  } catch (e) {
    const list = document.getElementById("usageLogList");
    if (list && usageOffset === 0) list.innerHTML = '<div class="usage-empty">加载失败</div>';
    toast("用量记录加载失败", "error");
  } finally {
    usageLoading = false;
  }
}

function loadCallLogMore() {
  if (usageLoading || !usageHasMore) return;
  usageOffset += 50;
  loadCallLog(false);
}

function renderUsageLogs(logs, reset) {
  const list = document.getElementById("usageLogList");
  if (!list) return;
  if (reset) list.innerHTML = "";
  if (!logs.length && usageOffset === 0) {
    list.innerHTML = '<div class="usage-empty">暂无用量记录</div>';
    const btn = document.getElementById("usageLoadMoreBtn");
    if (btn) btn.style.display = "none";
    return;
  }
  for (const log of logs) {
    const meta = USAGE_TYPE_META[log.type] || { label: log.type || "--", cls: "usage-badge-chat" };
    const isRefund = log.type === "refund";
    const costCls = isRefund ? "usage-cost-refund" : "usage-cost";
    const tokens = (log.type === "chat" && !isRefund)
      ? (escapeHtml(String(log.inputTokens || 0)) + "→" + escapeHtml(String(log.outputTokens || 0)))
      : (log.isFree ? "免费" : "—");
    const modelText = log.model ? escapeHtml(log.model) : "";
    const row = document.createElement("div");
    row.className = "usage-log-item";
    row.innerHTML =
      '<div class="usage-col-time">' + fmtUsageTime(log.time) + '</div>' +
      '<div class="usage-col-type"><span class="usage-badge ' + meta.cls + '">' + meta.label + '</span></div>' +
      '<div class="usage-col-model">' + modelText + '</div>' +
      '<div class="usage-col-cost ' + costCls + '">' + fmtUsageCost(log.costNano) + '</div>' +
      '<div class="usage-col-tokens">' + tokens + '</div>';
    list.appendChild(row);
  }
  const btn = document.getElementById("usageLoadMoreBtn");
  if (btn) btn.style.display = usageHasMore ? "" : "none";
}
