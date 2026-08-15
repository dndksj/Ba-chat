// @ba-version announce.js@5
let _announcementsCache = [];
let _announcementsLoading = false;

async function loadAnnouncements() {
  if (_announcementsLoading) return;
  _announcementsLoading = true;
  try {
    const res = await fetch("/api/ba/announcements");
    if (!res.ok) return;
    const d = await res.json();
    const list = Array.isArray(d.data) ? d.data : [];
    _announcementsCache = list;
    updateAnnounceBadge();
    if (document.getElementById("announceModal")?.classList.contains("open")) {
      renderAnnouncements();
    }
  } catch (e) {
    console.warn("[announce] load failed", e);
  } finally {
    _announcementsLoading = false;
  }
}

function updateAnnounceBadge() {
  const badge = document.getElementById("announceBadge");
  if (!badge) return;
  const count = _announcementsCache.length;
  if (count > 0) {
    badge.textContent = count > 99 ? "99+" : String(count);
    badge.style.display = "";
  } else {
    badge.style.display = "none";
  }
}

function openAnnouncements() {
  const modal = document.getElementById("announceModal");
  if (!modal) return;

  // If cache is empty, fetch data first
  if (!_announcementsCache.length) {
    loadAnnouncements().then(() => {
      if (_announcementsCache.length) {
        modal.classList.add("open");
        document.body.style.overflow = "hidden";
        renderAnnouncements();
      }
    });
    return;
  }

  // If cache is non-empty, open immediately
  modal.classList.add("open");
  document.body.style.overflow = "hidden";
  renderAnnouncements();
}

function closeAnnounceModal() {
  const modal = document.getElementById("announceModal");
  if (!modal) return;
  modal.classList.remove("open");
  document.body.style.overflow = "";
}

function baToday() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

function isAnnounceDismissedToday() {
  try {
    return localStorage.getItem("ba_announce_dismiss_date") === baToday();
  } catch (e) {
    return false;
  }
}

function dismissAnnounceToday() {
  try {
    localStorage.setItem("ba_announce_dismiss_date", baToday());
  } catch (e) {}
  closeAnnounceModal();
}

async function maybeAutoShowAnnouncements() {
  if (isAnnounceDismissedToday()) return;
  await loadAnnouncements();
  if (_announcementsCache.length > 0) openAnnouncements();
}

function renderAnnouncements() {
  const body = document.getElementById("announceBody");
  if (!body) return;
  if (!_announcementsCache.length) {
    closeAnnounceModal();
    return;
  }
  const sorted = _announcementsCache.slice().sort((a, b) => {
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    return new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0);
  });
  body.innerHTML = sorted.map(a => {
    const pinned = a.pinned ? '<span class="announce-tag">置顶</span>' : "";
    const content = DOMPurify.sanitize(marked.parse(a.contentMarkdown || ""));
    return '<div class="announce-item">' +
      '<div class="announce-title">' + pinned + escapeHtml(a.title || "") + "</div>" +
      '<div class="announce-content">' + content + "</div>" +
      "</div>";
  }).join("");
}