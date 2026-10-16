const statusEl = document.getElementById("status");

browser.storage.local.get(["notionToken", "databaseId", "seriesDatabaseId"]).then((res) => {
  if (res.notionToken && res.databaseId && res.seriesDatabaseId) {
    statusEl.textContent = "✅ Connecté à Notion";
    statusEl.className = "status ok";
  } else {
    statusEl.textContent = "⚠️ Configuration requise";
    statusEl.className = "status warn";
  }
});

document.getElementById("openOptions").addEventListener("click", () => {
  browser.runtime.openOptionsPage();
});
