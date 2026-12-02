// Exécuter avec : node --test tests/sync-metadata.test.cjs
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "background.js"), "utf8");
const FILMS = "228ff5b77c814338a282f52c633e3f88";
const SERIES = "af78fe2225d040d4a2e50aa2a38e0925";

function property(type, value) { return { type, ...value }; }
function setup({ mediaType = "film", found = true, existingProperties = {} } = {}) {
  const requests = [];
  const database = mediaType === "series" ? SERIES : FILMS;
  const titleKey = mediaType === "series" ? "Nom" : "Titre";
  const schema = {
    properties: {
      "Titre originel": { type: "rich_text" }, "Nom originel": { type: "rich_text" },
      "Réalisateur": { type: "multi_select" }, "Année": { type: "select" },
      "Date": { type: "select" }, "Date de sortie": { type: "date" },
      "Nbr de saison": { type: "select" }, "Affiche": { type: "files" },
      "Note": { type: "select" }, "Vu": { type: "checkbox" },
      "Date de visionnage": { type: "date" }, "Nbr de visionnage": { type: "number" },
      "Statut": { type: "select" }, "Dernier épisode vu": { type: "rich_text" },
    },
  };
  const page = {
    id: "page-1", url: "https://notion.so/page-1",
    parent: { type: "database_id", database_id: database },
    properties: {
      [titleKey]: { type: "title", title: [{ plain_text: "Exemple" }] },
      [mediaType === "series" ? "Date" : "Année"]: property("select", { select: { name: "2020" } }),
      Note: property("select", { select: { name: "⭐⭐⭐⭐⭐" } }),
      Vu: property("checkbox", { checkbox: true }),
      Statut: property("select", { select: { name: "En cours" } }),
      "Dernier épisode vu": property("rich_text", { rich_text: [{ plain_text: "S02E04" }] }),
      "Date de visionnage": property("date", { date: { start: "2025-01-03" } }),
      "Nbr de visionnage": property("number", { number: 5 }),
      ...existingProperties,
    },
  };
  const browser = {
    runtime: { onMessage: { addListener() {} } },
    storage: { local: { async get() { return { notionToken: "test-token", databaseId: FILMS, seriesDatabaseId: SERIES }; } } },
  };
  const fetch = async (url, opts = {}) => {
    const pathname = new URL(url).pathname.replace(/^\/v1/, "");
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    requests.push({ pathname, method: opts.method || "GET", body });
    let result;
    if (pathname === `/databases/${database}/query`) {
      result = { results: found ? [page] : [] };
    } else if (pathname === `/databases/${database}`) {
      result = schema;
    } else if (pathname === "/pages/page-1") {
      result = opts.method === "PATCH" ? { ...page, properties: { ...page.properties, ...body.properties } } : page;
    } else throw Error(`Requête inattendue : ${pathname}`);
    return { ok: true, async json() { return result; } };
  };
  const context = vm.createContext({ browser, fetch, console, URL });
  vm.runInContext(SOURCE, context);
  return { context, requests, page };
}

test("film : seulement les métadonnées changent, jamais les visionnages", async () => {
  const { context, requests } = setup();
  const result = await context.syncMetadata({
    mediaType: "film", title: "Exemple", year: "2020",
    originalTitle: "Example", director: "Jane Doe", releaseDate: "2020-04-15",
    poster: "https://media.senscritique.com/media/123/0/poster.jpg",
    note: "⭐", watched: false, watchCount: 0, watchDate: "",
  });
  assert.equal(result.action, "synced");
  const patch = requests.find((r) => r.method === "PATCH");
  assert.ok(patch);
  assert.deepEqual(Object.keys(patch.body), ["properties"]);
  assert.deepEqual(Object.keys(patch.body.properties).sort(), ["Affiche", "Date de sortie", "Réalisateur", "Titre originel"].sort());
  assert.equal(patch.body.properties.Affiche.files[0].type, "external");
  assert.equal(patch.body.properties.Affiche.files[0].external.url, "https://media.senscritique.com/media/123/0/poster.jpg");
});

test("série : seuls le nom originel, la réalisation et les saisons peuvent changer", async () => {
  const { context, requests } = setup({ mediaType: "series" });
  await context.syncMetadata({
    mediaType: "series", title: "Exemple", year: "2020",
    originalTitle: "Example", director: "Jane Doe", seasonCount: "3 saisons",
    status: "Fini", lastEpisode: "", note: "⭐", watched: false,
  });
  const patch = requests.find((r) => r.method === "PATCH");
  assert.deepEqual(Object.keys(patch.body.properties).sort(), ["Nom originel", "Réalisateur", "Nbr de saison"].sort());
});

test("absence de nouvelle valeur ou métadonnées identiques : aucune requête PATCH", async () => {
  const { context, requests } = setup();
  const result = await context.syncMetadata({
    mediaType: "film", title: "Exemple", year: "2020",
    director: "", releaseDate: "", poster: "", originalTitle: "Exemple",
  });
  assert.equal(result.action, "unchanged");
  assert.equal(requests.some((r) => r.method === "PATCH"), false);
});

test("fiche absente : ne crée ni ne met à jour de page", async () => {
  const { context, requests } = setup({ found: false });
  await assert.rejects(context.syncMetadata({ mediaType: "film", title: "Introuvable", year: "2020" }), /introuvable/i);
  assert.equal(requests.some((r) => r.method === "POST" && r.pathname === "/pages"), false);
  assert.equal(requests.some((r) => r.method === "PATCH"), false);
});
