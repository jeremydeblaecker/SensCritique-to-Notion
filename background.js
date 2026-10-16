// SensCritique → Notion : background script
// Gestion séparée des bases Films et Séries, avec prise en charge optionnelle de la propriété Affiche.

const NOTION_VERSION = "2022-06-28";
const NOTION_API = "https://api.notion.com/v1";
const DEFAULT_FILM_DATABASE_ID = "228ff5b77c814338a282f52c633e3f88";
const DEFAULT_SERIES_DATABASE_ID = "af78fe2225d040d4a2e50aa2a38e0925";

const databaseSchemaCache = new Map();

async function getDatabaseSchema(databaseId) {
  if (databaseSchemaCache.has(databaseId)) return databaseSchemaCache.get(databaseId);
  const db = await notionFetch(`/databases/${databaseId}`, { method: "GET" });
  databaseSchemaCache.set(databaseId, db);
  return db;
}

function hasFilesProperty(schema, propertyName) {
  return schema?.properties?.[propertyName]?.type === "files";
}

function buildExternalFileValue(url, name = "Affiche") {
  if (!url) return null;
  return {
    files: [
      {
        name,
        type: "external",
        external: { url },
      },
    ],
  };
}


browser.runtime.onMessage.addListener((message) => {
  if (!message || !message.type) return undefined;

  const handlers = {
    SAVE_TO_NOTION: () => saveToNotion(message.payload),
    CHECK_EXISTING: () => findExisting(message.payload),
    TEST_NOTION_CONNECTION: () => testNotionConnection(),
  };

  const handler = handlers[message.type];
  if (!handler) return undefined;

  return handler()
    .then((result) => ({ ok: true, result }))
    .catch((err) => ({ ok: false, error: err.message || String(err) }));
});

async function getSettings() {
  const { notionToken, databaseId, seriesDatabaseId } = await browser.storage.local.get([
    "notionToken",
    "databaseId",
    "seriesDatabaseId",
  ]);
  if (!notionToken) throw new Error("Aucun token Notion configuré. Ouvre les options de l'extension.");
  return {
    notionToken,
    databaseId: String(databaseId || DEFAULT_FILM_DATABASE_ID).replace(/-/g, ""),
    seriesDatabaseId: String(seriesDatabaseId || DEFAULT_SERIES_DATABASE_ID).replace(/-/g, ""),
  };
}

async function notionFetch(path, options = {}) {
  const { notionToken } = await getSettings();
  const res = await fetch(`${NOTION_API}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${notionToken}`,
      "Notion-Version": NOTION_VERSION,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  let json = null;
  try { json = await res.json(); } catch (_) {}
  if (!res.ok) {
    throw new Error(json?.message ? `Notion: ${json.message}` : `Erreur Notion (${res.status})`);
  }
  return json;
}

function databaseIdFor(mediaType, settings) {
  return mediaType === "series" ? settings.seriesDatabaseId : settings.databaseId;
}

function buildFilmProperties(data, includeEmpty = false, schema = null) {
  const properties = {
    Titre: { title: [{ text: { content: String(data.title || "").slice(0, 2000) } }] },
    Vu: { checkbox: !!data.watched },
  };
  if (data.originalTitle || includeEmpty) properties["Titre originel"] = { rich_text: data.originalTitle ? [{ text: { content: String(data.originalTitle).slice(0, 2000) } }] : [] };
  if (data.director || includeEmpty) {
    const names = String(data.director || "").split(",").map((n) => n.trim()).filter(Boolean).slice(0, 20);
    properties["Réalisateur"] = { multi_select: names.map((name) => ({ name })) };
  }
  if (data.year || includeEmpty) properties["Année"] = { select: data.year ? { name: String(data.year) } : null };
  if (data.releaseDate || includeEmpty) properties["Date de sortie"] = { date: data.releaseDate ? { start: data.releaseDate } : null };
  if (data.watchDate || includeEmpty) properties["Date de visionnage"] = { date: data.watchDate ? { start: data.watchDate } : null };
  if ((data.watchCount !== "" && data.watchCount != null) || includeEmpty) {
    const n = parseInt(data.watchCount, 10);
    properties["Nbr de visionnage"] = { number: Number.isNaN(n) ? null : Math.max(0, n) };
  }
  if (data.note || includeEmpty) properties.Note = { select: data.note ? { name: data.note } : null };
  if (data.poster && hasFilesProperty(schema, "Affiche")) properties.Affiche = buildExternalFileValue(data.poster);
  return properties;
}

function buildSeriesProperties(data, includeEmpty = false, schema = null) {
  const properties = {
    Nom: { title: [{ text: { content: String(data.title || "").slice(0, 2000) } }] },
    Vu: { checkbox: !!data.watched },
  };
  if (data.originalTitle || includeEmpty) properties["Nom originel"] = { rich_text: data.originalTitle ? [{ text: { content: String(data.originalTitle).slice(0, 2000) } }] : [] };
  if (data.director || includeEmpty) {
    const names = String(data.director || "").split(",").map((n) => n.trim()).filter(Boolean).slice(0, 20);
    properties["Réalisateur"] = { multi_select: names.map((name) => ({ name })) };
  }
  if (data.year || includeEmpty) properties.Date = { select: data.year ? { name: String(data.year) } : null };
  if (data.seasonCount || includeEmpty) properties["Nbr de saison"] = { select: data.seasonCount ? { name: String(data.seasonCount) } : null };
  if (data.lastEpisode || includeEmpty) properties["Dernier épisode vu"] = { rich_text: data.lastEpisode ? [{ text: { content: String(data.lastEpisode).slice(0, 2000) } }] : [] };
  if (data.note || includeEmpty) properties.Note = { select: data.note ? { name: data.note } : null };
  if (data.status || includeEmpty) properties.Statut = { select: data.status ? { name: data.status } : null };
  if (data.poster && hasFilesProperty(schema, "Affiche")) properties.Affiche = buildExternalFileValue(data.poster);
  return properties;
}

function buildProperties(data, includeEmpty = false, schema = null) {
  return data.mediaType === "series"
    ? buildSeriesProperties(data, includeEmpty, schema)
    : buildFilmProperties(data, includeEmpty, schema);
}

function plainTitle(property) { return (property?.title || []).map((x) => x.plain_text || x.text?.content || "").join("").trim(); }
function plainRichText(property) { return (property?.rich_text || []).map((x) => x.plain_text || x.text?.content || "").join("").trim(); }

function pageToExisting(page, mediaType) {
  const p = page.properties || {};
  if (mediaType === "series") {
    return {
      id: page.id, url: page.url || "", title: plainTitle(p.Nom),
      originalTitle: plainRichText(p["Nom originel"]),
      director: (p["Réalisateur"]?.multi_select || []).map((x) => x.name).join(", "),
      year: p.Date?.select?.name || "", seasonCount: p["Nbr de saison"]?.select?.name || "",
      lastEpisode: plainRichText(p["Dernier épisode vu"]), note: p.Note?.select?.name || "",
      status: p.Statut?.select?.name || "", watched: !!p.Vu?.checkbox,
    };
  }
  return {
    id: page.id, url: page.url || "", title: plainTitle(p.Titre),
    originalTitle: plainRichText(p["Titre originel"]),
    director: (p["Réalisateur"]?.multi_select || []).map((x) => x.name).join(", "),
    year: p["Année"]?.select?.name || "", releaseDate: p["Date de sortie"]?.date?.start || "",
    watchDate: p["Date de visionnage"]?.date?.start || "", watchCount: p["Nbr de visionnage"]?.number ?? 0,
    note: p.Note?.select?.name || "", watched: !!p.Vu?.checkbox,
  };
}

async function findExisting(data) {
  if (!data?.title) return null;
  const settings = await getSettings();
  const mediaType = data.mediaType === "series" ? "series" : "film";
  const databaseId = databaseIdFor(mediaType, settings);
  const titleProperty = mediaType === "series" ? "Nom" : "Titre";

  const response = await notionFetch(`/databases/${databaseId}/query`, {
    method: "POST",
    body: JSON.stringify({ page_size: 20, filter: { property: titleProperty, title: { equals: String(data.title).trim() } } }),
  });

  const candidates = (response.results || []).map((page) => pageToExisting(page, mediaType));
  if (!candidates.length) return null;
  if (data.year) {
    const exact = candidates.find((x) => String(x.year) === String(data.year));
    return exact || null;
  }
  return candidates.length === 1 ? candidates[0] : null;
}

function sourceLinkChildren(sourceUrl) {
  if (!sourceUrl) return undefined;
  return [{ object: "block", type: "paragraph", paragraph: { rich_text: [{ type: "text", text: { content: "Voir sur SensCritique", link: { url: sourceUrl } } }] } }];
}

async function saveToNotion(data) {
  if (!data?.title?.trim()) throw new Error("Le titre est obligatoire.");
  const settings = await getSettings();
  const mediaType = data.mediaType === "series" ? "series" : "film";
  const databaseId = databaseIdFor(mediaType, settings);
  const schema = await getDatabaseSchema(databaseId);
  const useAfficheProperty = hasFilesProperty(schema, "Affiche");
  const existing = data.existingPageId ? { id: data.existingPageId, url: data.existingPageUrl || "" } : await findExisting(data);

  if (existing) {
    const patchBody = { properties: buildProperties(data, true, schema) };
    if (data.poster && !useAfficheProperty) {
      patchBody.cover = { type: "external", external: { url: data.poster } };
    }
    const updated = await notionFetch(`/pages/${existing.id}`, { method: "PATCH", body: JSON.stringify(patchBody) });
    return { action: "updated", page: updated, url: updated.url || existing.url || "" };
  }

  const body = { parent: { database_id: databaseId }, properties: buildProperties(data, false, schema) };
  if (data.poster && !useAfficheProperty) {
    body.cover = { type: "external", external: { url: data.poster } };
  }
  const children = sourceLinkChildren(data.sourceUrl);
  if (children) body.children = children;
  const created = await notionFetch("/pages", { method: "POST", body: JSON.stringify(body) });
  return { action: "created", page: created, url: created.url || "" };
}

async function inspectDatabase(databaseId, expected) {
  const db = await getDatabaseSchema(databaseId);
  const missing = [], wrongType = [];
  for (const [name, type] of Object.entries(expected)) {
    const prop = db.properties?.[name];
    if (!prop) missing.push(name);
    else if (prop.type !== type) wrongType.push(`${name} (${prop.type} au lieu de ${type})`);
  }
  const title = (db.title || []).map((x) => x.plain_text || "").join("") || "Base Notion";
  return {
    title,
    missing,
    wrongType,
    valid: !missing.length && !wrongType.length,
    hasAffiche: hasFilesProperty(db, "Affiche"),
  };
}

async function testNotionConnection() {
  const { databaseId, seriesDatabaseId } = await getSettings();
  const films = await inspectDatabase(databaseId, {
    Titre: "title", "Titre originel": "rich_text", "Réalisateur": "multi_select", "Année": "select",
    "Date de sortie": "date", "Date de visionnage": "date", "Nbr de visionnage": "number", Note: "select", Vu: "checkbox",
  });
  const series = await inspectDatabase(seriesDatabaseId, {
    Nom: "title", "Nom originel": "rich_text", "Réalisateur": "multi_select", Date: "select",
    "Nbr de saison": "select", "Dernier épisode vu": "rich_text", Note: "select", Statut: "select", Vu: "checkbox",
  });
  return { films, series, valid: films.valid && series.valid };
}
