const DEFAULT_DATABASE_ID = "228ff5b77c814338a282f52c633e3f88";
const DEFAULT_SERIES_DATABASE_ID = "af78fe2225d040d4a2e50aa2a38e0925";

const tokenInput = document.getElementById("token");
const dbidInput = document.getElementById("dbid");
const seriesDbidInput = document.getElementById("seriesDbid");
const quickAddInput = document.getElementById("quickAdd");
const saveBtn = document.getElementById("save");
const testBtn = document.getElementById("test");
const status = document.getElementById("status");

async function load() {
  const { notionToken, databaseId, seriesDatabaseId, quickAdd } = await browser.storage.local.get([
    "notionToken", "databaseId", "seriesDatabaseId", "quickAdd",
  ]);
  if (notionToken) tokenInput.value = notionToken;
  dbidInput.value = databaseId || DEFAULT_DATABASE_ID;
  seriesDbidInput.value = seriesDatabaseId || DEFAULT_SERIES_DATABASE_ID;
  quickAddInput.checked = !!quickAdd;
}

function setStatus(message, type = "") { status.textContent = message; status.className = type; }

async function persist() {
  const notionToken = tokenInput.value.trim();
  const databaseId = dbidInput.value.trim().replace(/-/g, "");
  const seriesDatabaseId = seriesDbidInput.value.trim().replace(/-/g, "");
  if (!notionToken) throw new Error("Renseigne le token Notion.");
  if (!databaseId) throw new Error("Renseigne l'ID de la base Films.");
  if (!seriesDatabaseId) throw new Error("Renseigne l'ID de la base Séries.");
  await browser.storage.local.set({ notionToken, databaseId, seriesDatabaseId, quickAdd: quickAddInput.checked });
}

saveBtn.addEventListener("click", async () => {
  try { await persist(); setStatus("✅ Enregistré !", "ok"); }
  catch (e) { setStatus(`⚠️ ${e.message}`, "error"); }
});

testBtn.addEventListener("click", async () => {
  testBtn.disabled = true;
  try {
    await persist();
    setStatus("Vérification des bases Films et Séries…");
    const response = await browser.runtime.sendMessage({ type: "TEST_NOTION_CONNECTION" });
    if (!response?.ok) throw new Error(response?.error || "Erreur inconnue");
    const r = response.result;
    if (r.valid) {
      setStatus(`✅ Connexion OK — ${r.films.title} + ${r.series.title} — structures compatibles.`, "ok");
    } else {
      const problems = [];
      for (const [label, db] of [["Films", r.films], ["Séries", r.series]]) {
        if (db.missing.length) problems.push(`${label}: propriétés manquantes ${db.missing.join(", ")}`);
        if (db.wrongType.length) problems.push(`${label}: types incompatibles ${db.wrongType.join(", ")}`);
      }
      setStatus(`⚠️ Connexion OK, mais ${problems.join(" ; ")}.`, "error");
    }
  } catch (e) { setStatus(`❌ ${e.message}`, "error"); }
  finally { testBtn.disabled = false; }
});

load();
