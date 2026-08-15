// @ba-version terms.js@2
function checkTermsModal() {
  try {
    if (localStorage.getItem("ba_terms_accepted")) return;
  } catch (e) {}
  const m = document.getElementById("termsModal");
  if (m) m.classList.add("open");
}

function acceptTerms() {
  try {
    localStorage.setItem("ba_terms_accepted", "1");
  } catch (e) {}
  const m = document.getElementById("termsModal");
  if (m) m.classList.remove("open");
  maybeAutoShowAnnouncements();
}