// SensCritique → Notion : content script
// Extraction robuste des fiches film + panneau d'édition + détection des doublons.

(function () {
  "use strict";

  const STARS = ["⭐", "⭐⭐", "⭐⭐⭐", "⭐⭐⭐⭐", "⭐⭐⭐⭐⭐"];
  let currentUrl = location.href;

  function qMeta(name) {
    const el =
      document.querySelector(`meta[property="${name}"]`) ||
      document.querySelector(`meta[name="${name}"]`);
    return el?.getAttribute("content")?.trim() || "";
  }

  function flattenJsonLd(value, out = []) {
    if (!value) return out;
    if (Array.isArray(value)) {
      value.forEach((x) => flattenJsonLd(x, out));
      return out;
    }
    if (typeof value === "object") {
      out.push(value);
      if (value["@graph"]) flattenJsonLd(value["@graph"], out);
    }
    return out;
  }

  function getJsonLdMedia() {
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const parsed = JSON.parse(script.textContent);
        const items = flattenJsonLd(parsed);
        const movie = items.find((item) => {
          const type = item?.["@type"];
          return type === "Movie" || type === "TVSeries" || (Array.isArray(type) && (type.includes("Movie") || type.includes("TVSeries")));
        });
        if (movie) return movie;
      } catch (_) {
        // JSON-LD malformé : on continue avec les autres sources.
      }
    }
    return null;
  }

  function pageScopeText() {
    const main = document.querySelector("main") || document.querySelector('[role="main"]');
    return (main?.innerText || document.body?.innerText || "").trim();
  }

  const MONTHS = {
    janvier: "01", février: "02", mars: "03", avril: "04", mai: "05", juin: "06",
    juillet: "07", août: "08", septembre: "09", octobre: "10", novembre: "11", décembre: "12",
  };

  function parseFrenchDate(text) {
    const match = String(text || "").match(
      /\b(\d{1,2})\s+(janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)\s+(\d{4})\b/i
    );
    if (!match) return "";
    return `${match[3]}-${MONTHS[match[2].toLowerCase()]}-${match[1].padStart(2, "0")}`;
  }

  function normalizeIsoDate(value) {
    if (!value) return "";
    const text = String(value);
    const iso = text.match(/^(\d{4}-\d{2}-\d{2})/);
    if (iso) return iso[1];
    return parseFrenchDate(text);
  }

  function extractDisplayedReleaseDate(text, mediaType) {
    if (mediaType !== "film") return "";

    // SensCritique expose parfois dans le JSON-LD une date internationale différente
    // de la date française réellement affichée. On cherche donc d'abord la ligne
    // visible « Film de ... · ... · 5 avril 2025 (France) » directement dans le DOM.
    const candidates = [];
    for (const el of document.querySelectorAll("p, div, span, li")) {
      const value = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
      if (!value || value.length > 500) continue;
      if (!/\b(?:Film|Long-métrage)\s+(?:de|par)\b/i.test(value)) continue;
      if (!/\(France\)/i.test(value)) continue;
      if (!parseFrenchDate(value)) continue;

      // Les petits éléments sont préférés afin d'éviter de sélectionner un conteneur
      // qui contient plusieurs dates différentes.
      candidates.push(value);
    }

    if (candidates.length) {
      candidates.sort((a, b) => a.length - b.length);
      return parseFrenchDate(candidates[0]);
    }

    // Fallback sur le texte fourni, puis sur toute la page si le conteneur principal
    // de SensCritique ne contient pas les métadonnées du film.
    const sources = [String(text || ""), document.body?.innerText || ""];
    for (const source of sources) {
      const lines = source.split(/\n+/).map((line) => line.trim()).filter(Boolean);
      const infoLine = lines.find((line) =>
        /^(?:Film|Long-métrage)\s+(?:de|par)\b/i.test(line) &&
        /\(France\)/i.test(line) &&
        parseFrenchDate(line)
      );
      if (infoLine) return parseFrenchDate(infoLine);

      const localized = source.match(
        /(?:Film|Long-métrage)\s+(?:de|par)[^\n]{0,300}?(\d{1,2}\s+(?:janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)\s+\d{4})\s*\(France\)/i
      );
      if (localized) return parseFrenchDate(localized[1]);
    }

    return "";
  }

  function extractDirector(jsonLd, text) {
    const directorSource = jsonLd?.director || jsonLd?.creator;
    if (directorSource) {
      const list = Array.isArray(directorSource) ? directorSource : [directorSource];
      const names = list
        .map((x) => (typeof x === "string" ? x : x?.name))
        .filter(Boolean);
      if (names.length) return names.join(", ");
    }

    // Le motif est volontairement limité à une ligne du contenu principal.
    const match = text.match(/(?:Film|Long-métrage|Série)\s+(?:de|par)\s+([^\n·]{1,100})/i);
    return match ? match[1].trim() : "";
  }

  function extractOriginalTitle(title, jsonLd) {
    if (jsonLd?.alternateName && jsonLd.alternateName !== title) {
      return String(jsonLd.alternateName).trim();
    }

    const h1 = document.querySelector("h1");
    if (!h1) return title;

    // On ne parcourt que le voisinage immédiat du titre et on exclut les textes d'actions/métadonnées.
    const candidates = [];
    let node = h1.nextElementSibling;
    for (let i = 0; node && i < 3; i++, node = node.nextElementSibling) {
      const text = node.innerText?.trim();
      if (text) candidates.push(text);
    }

    return (
      candidates.find((text) =>
        text !== title &&
        text.length < 120 &&
        !/\n/.test(text) &&
        !/^\d{4}$/.test(text) &&
        !/^(Vu|Envie|En cours|Ma note|Film de|Sortie|Durée|Genre)/i.test(text)
      ) || title
    );
  }

  function scoreToStars(score) {
    const n = Number(score);
    if (!Number.isFinite(n) || n < 1 || n > 10) return "";
    return STARS[Math.min(4, Math.max(0, Math.ceil(n / 2) - 1))];
  }

  function extractPersonalState() {
    let note = "";
    let watched = null;

    // Priorité aux contrôles interactifs : cela évite de confondre la note moyenne du film avec "Ma note".
    const controls = [...document.querySelectorAll('button, [role="button"], [aria-pressed]')];
    for (const el of controls) {
      const text = `${el.getAttribute("aria-label") || ""} ${el.textContent || ""}`.replace(/\s+/g, " ").trim();
      const score = text.match(/(?:ma note|votre note)\D{0,12}(10|[1-9])(?:\s*\/\s*10)?/i);
      if (score && !note) note = scoreToStars(score[1]);

      const pressed = el.getAttribute("aria-pressed");
      const selected = pressed === "true" || el.getAttribute("data-state") === "checked";
      if (selected && /\bvu\b|déjà vu|revoir/i.test(text)) watched = true;
      if (selected && /envie de (?:le )?voir|à voir/i.test(text)) watched = false;
    }

    const text = pageScopeText();
    if (!note) {
      const score = text.match(/(?:Ma note|Votre note)\s*[:\n]?\s*(10|[1-9])(?:\s*\/\s*10)?/i);
      if (score) note = scoreToStars(score[1]);
    }
    if (watched === null && /(?:Vous avez|J'ai)\s+(?:déjà\s+)?vu/i.test(text)) watched = true;

    return { note, watched };
  }

  function extractSeasonCount(jsonLd, text) {
    const raw = Number(jsonLd?.numberOfSeasons);
    if (Number.isFinite(raw) && raw > 0) return `${raw} saison${raw > 1 ? "s" : ""}`;
    const match = String(text || "").match(/\b(\d{1,2})\s+saisons?\b/i);
    if (!match) return "";
    const n = Number(match[1]);
    return `${n} saison${n > 1 ? "s" : ""}`;
  }

  function imageSource(img) {
    return (
      img?.currentSrc ||
      img?.getAttribute("src") ||
      img?.getAttribute("data-src") ||
      img?.getAttribute("data-lazy-src") ||
      img?.getAttribute("data-original") ||
      ""
    ).trim();
  }

  function normalizedImageUrl(url) {
    if (!url) return "";
    try {
      return new URL(url, location.href).href;
    } catch (_) {
      return url;
    }
  }

  function upgradeSensCritiqueImageUrl(url) {
    const normalized = normalizedImageUrl(url);
    if (!normalized) return "";

    try {
      const parsed = new URL(normalized);
      if (parsed.hostname !== "media.senscritique.com") return normalized;

      // Les affiches de fiche sont souvent servies en miniature, par exemple :
      // /media/000022419108/300/old_guy.jpg
      // SensCritique expose l'original avec le segment /0/.
      parsed.pathname = parsed.pathname.replace(
        /(\/media\/\d+\/)(?:\d+|\d+x\d+)(\/[^/]+)$/i,
        "$10$2"
      );
      return parsed.href;
    } catch (_) {
      return normalized;
    }
  }

  function parseSrcset(srcset) {
    return String(srcset || "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => {
        const parts = entry.split(/\s+/);
        const url = parts[0] || "";
        const descriptor = parts[1] || "";
        let size = 0;
        const width = descriptor.match(/^(\d+)w$/i);
        const density = descriptor.match(/^([\d.]+)x$/i);
        if (width) size = Number(width[1]);
        else if (density) size = Number(density[1]) * 1000;
        return { url, size };
      });
  }

  function bestImageSource(img) {
    const candidates = [];
    const add = (url, size = 0) => {
      if (!url) return;
      candidates.push({ url: upgradeSensCritiqueImageUrl(url), size });
    };

    for (const attr of ["srcset", "data-srcset"]) {
      for (const item of parseSrcset(img?.getAttribute(attr))) add(item.url, item.size);
    }

    const picture = img?.closest("picture");
    if (picture) {
      for (const source of picture.querySelectorAll("source")) {
        for (const attr of ["srcset", "data-srcset"]) {
          for (const item of parseSrcset(source.getAttribute(attr))) add(item.url, item.size);
        }
      }
    }

    add(img?.getAttribute("data-original"), 8000);
    add(img?.getAttribute("data-src"), 5000);
    add(img?.getAttribute("data-lazy-src"), 4000);
    add(img?.currentSrc, img?.naturalWidth || 0);
    add(img?.getAttribute("src"), img?.naturalWidth || 0);

    candidates.sort((a, b) => b.size - a.size);
    return candidates.find((candidate) => candidate.url && !/^data:/i.test(candidate.url))?.url || "";
  }

  function extractPosterUrl(title) {
    const selectors = ['main img', '[role="main"] img', 'img'];
    const seen = new Set();
    const images = [];

    for (const selector of selectors) {
      for (const img of document.querySelectorAll(selector)) {
        if (seen.has(img)) continue;
        seen.add(img);
        images.push(img);
      }
    }

    const titleLower = String(title || '').toLowerCase();
    let best = { score: -Infinity, url: '' };

    for (const img of images) {
      const url = bestImageSource(img) || upgradeSensCritiqueImageUrl(imageSource(img));
      if (!url || /^data:/i.test(url)) continue;

      const rect = img.getBoundingClientRect();
      const width = rect.width || img.naturalWidth || 0;
      const height = rect.height || img.naturalHeight || 0;
      if (width < 80 || height < 120) continue;

      const ratio = width / height;
      const alt = (img.getAttribute('alt') || '').toLowerCase();
      const classes = (img.className || '').toString().toLowerCase();
      const parentText = (img.parentElement?.innerText || '').toLowerCase();
      const haystack = `${url.toLowerCase()} ${classes} ${alt} ${parentText}`;

      let score = 0;
      if (ratio >= 0.55 && ratio <= 0.78) score += 8;
      else if (ratio >= 0.5 && ratio <= 0.9) score += 4;
      else if (ratio > 1.1) score -= 8;

      if (height >= 300) score += 6;
      if (width >= 180) score += 4;
      if (rect.top >= 0 && rect.top < 900) score += 2;
      if (rect.left >= 0 && rect.left < 700) score += 2;
      if (/poster|affiche|cover/.test(haystack)) score += 10;
      if (titleLower && haystack.includes(titleLower)) score += 4;
      if (/avatar|profile|user|logo|icon/.test(haystack)) score -= 12;
      if (/note|community|communauté|ma note/.test(parentText)) score -= 6;

      if (score > best.score) best = { score, url };
    }

    return upgradeSensCritiqueImageUrl(best.url);
  }

  function extractMediaData() {
    const mediaType = /^\/serie\//.test(location.pathname) ? "series" : "film";
    const jsonLd = getJsonLdMedia();
    const text = pageScopeText();

    let title = String(jsonLd?.name || qMeta("og:title") || document.querySelector("h1")?.textContent || document.title)
      .replace(/\s*[–—-]\s*(?:Film|SensCritique).*$/i, "")
      .trim();

    const posterValue = jsonLd?.image;
    const poster = extractPosterUrl(title) ||
      (typeof posterValue === "string" ? upgradeSensCritiqueImageUrl(posterValue) : upgradeSensCritiqueImageUrl(posterValue?.url || "")) ||
      upgradeSensCritiqueImageUrl(qMeta("og:image"));

    const displayedReleaseDate = extractDisplayedReleaseDate(text, mediaType);
    const releaseDate = displayedReleaseDate || normalizeIsoDate(jsonLd?.datePublished) || parseFrenchDate(text);
    let year = releaseDate ? releaseDate.slice(0, 4) : "";
    if (!year) {
      // Fallback : recherche limitée à la zone proche du H1, puis au début du contenu principal.
      const h1 = document.querySelector("h1");
      const nearTitle = h1?.parentElement?.innerText || text.slice(0, 2000);
      year = nearTitle.match(/\b(?:19|20)\d{2}\b/)?.[0] || "";
    }

    const personal = extractPersonalState();

    return {
      title,
      originalTitle: extractOriginalTitle(title, jsonLd),
      director: extractDirector(jsonLd, text),
      year,
      mediaType,
      releaseDate,
      poster,
      sourceUrl: location.href.split(/[?#]/)[0],
      note: personal.note,
      // Si SensCritique n'expose pas d'état personnel, un contenu dont la sortie est future
      // est naturellement proposé en « Envie de voir ». Pour les autres, on conserve le
      // comportement historique « Vu » afin de ne pas surprendre les utilisateurs existants.
      watched: personal.watched === null
        ? !(releaseDate && releaseDate > todayISO())
        : personal.watched,
      seasonCount: mediaType === "series" ? extractSeasonCount(jsonLd, text) : "",
      lastEpisode: "",
      status: "",
    };
  }

  function todayISO() {
    const d = new Date();
    const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function escapeAttr(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  const PANEL_CSS = `
:host, .sc2n-wrap { all: initial; font-family: -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif; }
.sc2n-fab { position:fixed; bottom:28px; right:28px; z-index:2147483000; width:56px; height:56px; border-radius:50%; background:#141418; border:2px solid #ffc700; box-shadow:0 6px 20px rgba(0,0,0,.35); cursor:pointer; display:flex; align-items:center; justify-content:center; transition:transform .15s ease; }
.sc2n-fab:hover { transform:scale(1.06); } .sc2n-fab:disabled { opacity:.7; cursor:wait; }
.sc2n-fab-icon { font-size:24px; line-height:1; } .sc2n-badge { position:absolute; top:-5px; right:-5px; min-width:18px; height:18px; padding:0 3px; border-radius:10px; background:#1a8f4c; color:white; font-size:11px; font-weight:700; display:flex; align-items:center; justify-content:center; border:2px solid white; }
.sc2n-panel { position:fixed; bottom:96px; right:28px; z-index:2147483000; width:340px; max-height:82vh; overflow-y:auto; background:#fff; border-radius:14px; box-shadow:0 12px 40px rgba(0,0,0,.28); border:1px solid #ececec; color:#16161a; }
.sc2n-header { display:flex; align-items:center; justify-content:space-between; padding:14px 16px; font-weight:600; font-size:14px; border-bottom:1px solid #f0f0f0; background:#141418; color:#fff; border-radius:14px 14px 0 0; }
.sc2n-close { background:transparent; border:none; color:#fff; cursor:pointer; font-size:14px; opacity:.75; padding:2px 6px; } .sc2n-close:hover{opacity:1}
.sc2n-existing { margin:12px 16px 0; padding:9px 10px; border-radius:8px; background:#e7f7ee; color:#176c3a; font-size:12px; line-height:1.4; }
.sc2n-body { padding:14px 16px; display:flex; flex-direction:column; gap:10px; }
.sc2n-preview img { width:100%; max-height:150px; object-fit:cover; border-radius:8px; display:block; }
.sc2n-body label { display:flex; flex-direction:column; gap:4px; font-size:12px; font-weight:600; color:#444; }
.sc2n-hint { font-weight:400; color:#999; font-size:11px; }
.sc2n-body input[type="text"],.sc2n-body input[type="number"],.sc2n-body input[type="date"],.sc2n-body select { font-size:13px; font-weight:400; color:#16161a; padding:7px 9px; border:1px solid #ddd; border-radius:8px; outline:none; background:#fafafa; font-family:inherit; box-sizing:border-box; width:100%; }
.sc2n-body input:focus,.sc2n-body select:focus { border-color:#ffc700; background:#fff; }
.sc2n-row { display:flex; gap:8px; } .sc2n-row label { flex:1; min-width:0; }
.sc2n-checkbox { flex-direction:row!important; align-items:center; gap:6px!important; font-size:13px!important; } .sc2n-checkbox input { width:15px; height:15px; }
.sc2n-rewatch { padding:9px 10px; border:1px dashed #d7d7d7; border-radius:8px; background:#fafafa; }
.sc2n-footer { padding:12px 16px 16px; display:flex; flex-direction:column; gap:8px; border-top:1px solid #f0f0f0; }
.sc2n-actions { display:flex; gap:8px; }
.sc2n-sync { border:1px solid #d5d5d5; border-radius:8px; padding:9px 12px; font-size:13px; font-weight:700; cursor:pointer; background:#fff; color:#16161a; width:100%; } .sc2n-sync:hover { background:#f6f6f6; } .sc2n-sync:disabled { opacity:.6; cursor:default; } .sc2n-sync[hidden] { display:none; }
.sc2n-save,.sc2n-open { flex:1; border:none; border-radius:8px; padding:10px 12px; font-size:13px; font-weight:700; cursor:pointer; }
.sc2n-save { background:#ffc700; color:#16161a; } .sc2n-save:hover{background:#ffd633}.sc2n-save:disabled{opacity:.6;cursor:default}
.sc2n-open { background:#eee; color:#16161a; } .sc2n-open[hidden]{display:none}
.sc2n-status { font-size:12px; min-height:14px; color:#666; line-height:1.4; } .sc2n-success{color:#1a8f4c;font-weight:600}.sc2n-error{color:#d13438;font-weight:600}
`;

  async function send(type, payload) {
    const response = await browser.runtime.sendMessage({ type, payload });
    if (!response?.ok) throw new Error(response?.error || "Erreur inconnue.");
    return response.result;
  }

  function createPayload(data, panel, existing) {
    const values = {};
    panel.querySelectorAll("input, select").forEach((el) => {
      values[el.name] = el.type === "checkbox" ? el.checked : el.value;
    });

    const rewatch = !!values.rewatch && data.mediaType !== "series";
    delete values.rewatch;

    values.watched = values.viewingState === "watched";
    delete values.viewingState;

    if (!values.watched) {
      if (data.mediaType === "series") {
        // Une série non vue peut désormais conserver un statut explicite
        // comme « À voir » ou « À venir » dans la base Notion.
        values.lastEpisode = "";
      } else {
        values.watchDate = "";
        values.watchCount = "0";
      }
    } else if (existing && rewatch) {
      values.watchCount = String((Number(existing.watchCount) || 0) + 1);
      values.watchDate = todayISO();
    }

    return {
      ...values,
      mediaType: data.mediaType,
      poster: data.poster,
      sourceUrl: data.sourceUrl,
      existingPageId: existing?.id || "",
      existingPageUrl: existing?.url || "",
    };
  }

  async function buildPanel(data) {
    const host = document.createElement("div");
    host.id = "sc2notion-host";
    document.documentElement.appendChild(host);
    const shadow = host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = PANEL_CSS;
    shadow.appendChild(style);

    const wrap = document.createElement("div");
    wrap.className = "sc2n-wrap";
    wrap.innerHTML = `
      <button class="sc2n-fab" title="Ajouter à Notion"><span class="sc2n-fab-icon">${data.mediaType === "series" ? "📺" : "🎬"}</span><span class="sc2n-badge" hidden>✓</span></button>
      <div class="sc2n-panel" hidden>
        <div class="sc2n-header"><span class="sc2n-header-title">${data.mediaType === "series" ? "Ajouter la série à Notion" : "Ajouter à Notion"}</span><button class="sc2n-close" aria-label="Fermer">✕</button></div>
        <div class="sc2n-existing" hidden></div>
        <div class="sc2n-body">
          <div class="sc2n-preview">${data.poster ? `<img src="${escapeAttr(data.poster)}" alt="">` : ""}</div>
          <label>${data.mediaType === "series" ? "Nom" : "Titre"}<input type="text" name="title" value="${escapeAttr(data.title)}"></label>
          <label>${data.mediaType === "series" ? "Nom originel" : "Titre originel"}<input type="text" name="originalTitle" value="${escapeAttr(data.originalTitle)}"></label>
          <label>Réalisateur·rice(s) <span class="sc2n-hint">(séparés par une virgule)</span><input type="text" name="director" value="${escapeAttr(data.director)}"></label>
          ${data.mediaType === "series" ? `
            <div class="sc2n-row"><label>Année<input type="number" name="year" value="${escapeAttr(data.year)}" min="1880" max="2100"></label><label>Nbr de saison<input type="text" name="seasonCount" value="${escapeAttr(data.seasonCount)}" placeholder="2 saisons"></label></div>
            <label>Dernier épisode vu<input type="text" name="lastEpisode" value="${escapeAttr(data.lastEpisode)}" placeholder="S02E06"></label>
            <label>Statut<select name="status"><option value="">— Aucun —</option><option value="À voir">À voir</option><option value="À venir">À venir</option><option value="En cours">En cours</option><option value="À jour">À jour</option><option value="Fini">Fini</option></select></label>
          ` : `
            <div class="sc2n-row"><label>Année<input type="number" name="year" value="${escapeAttr(data.year)}" min="1880" max="2100"></label><label>Date de sortie<input type="date" name="releaseDate" value="${escapeAttr(data.releaseDate)}"></label></div>
            <div class="sc2n-row"><label>Saga / Franchise<input type="text" name="saga" value="" placeholder="Ex. Le Seigneur des anneaux"></label><label>N° dans la saga<input type="number" name="sagaNumber" value="" min="1" step="1" placeholder="Ex. 2"></label></div>
          `}
          <label>Ma note<select name="note"><option value="">— Pas de note —</option>${STARS.map((s) => `<option value="${s}" ${s === data.note ? "selected" : ""}>${s}</option>`).join("")}</select></label>
          ${data.mediaType === "series" ? `
            <label>État<select name="viewingState"><option value="wishlist" ${!data.watched ? "selected" : ""}>💛 Envie de voir</option><option value="watched" ${data.watched ? "selected" : ""}>✅ Vu</option></select></label>
          ` : `
            <div class="sc2n-row"><label>Date de visionnage<input type="date" name="watchDate" value="${todayISO()}"></label><label>Nbr de visionnage<input type="number" name="watchCount" value="1" min="0"></label></div>
            <label>État<select name="viewingState"><option value="wishlist" ${!data.watched ? "selected" : ""}>💛 Envie de voir</option><option value="watched" ${data.watched ? "selected" : ""}>✅ Vu</option></select></label>
            <label class="sc2n-checkbox sc2n-rewatch" hidden><input type="checkbox" name="rewatch">Compter comme un nouveau visionnage <span class="sc2n-hint">(+1 et date = aujourd'hui)</span></label>
          `}
        </div>
        <div class="sc2n-footer"><span class="sc2n-status" role="status" aria-live="polite"></span><button class="sc2n-sync" type="button" hidden>↻ Resynchroniser les métadonnées</button><div class="sc2n-actions"><button class="sc2n-save">Enregistrer dans Notion</button><button class="sc2n-open" hidden>Ouvrir dans Notion</button></div></div>
      </div>`;
    shadow.appendChild(wrap);

    const fab = wrap.querySelector(".sc2n-fab");
    const badge = wrap.querySelector(".sc2n-badge");
    const panel = wrap.querySelector(".sc2n-panel");
    const closeBtn = wrap.querySelector(".sc2n-close");
    const saveBtn = wrap.querySelector(".sc2n-save");
    const syncBtn = wrap.querySelector(".sc2n-sync");
    const openBtn = wrap.querySelector(".sc2n-open");
    const status = wrap.querySelector(".sc2n-status");
    const existingBox = wrap.querySelector(".sc2n-existing");
    const rewatchBox = wrap.querySelector(".sc2n-rewatch");
    const headerTitle = wrap.querySelector(".sc2n-header-title");
    let existing = null;
    let existingChecked = false;
    let lastNotionUrl = "";

    function syncViewingState() {
      const state = panel.querySelector('[name="viewingState"]')?.value || "watched";
      const isWatched = state === "watched";
      if (data.mediaType !== "series") {
        const watchDate = panel.querySelector('[name="watchDate"]');
        const watchCount = panel.querySelector('[name="watchCount"]');
        if (watchDate) {
          watchDate.disabled = !isWatched;
          if (!isWatched) watchDate.value = "";
          else if (!watchDate.value) watchDate.value = todayISO();
        }
        if (watchCount) {
          watchCount.disabled = !isWatched;
          if (!isWatched) watchCount.value = "0";
          else if (!watchCount.value || Number(watchCount.value) < 1) watchCount.value = existing?.watchCount || 1;
        }
        const rewatchInput = panel.querySelector('[name="rewatch"]');
        if (rewatchInput) {
          rewatchInput.disabled = !isWatched;
          if (!isWatched) rewatchInput.checked = false;
        }
      }
    }

    function applyExisting(found) {
      existing = found;
      existingChecked = true;
      syncBtn.hidden = !found;
      if (!found) return;

      badge.hidden = false;
      fab.title = "Déjà dans Notion — ouvrir pour mettre à jour";
      headerTitle.textContent = data.mediaType === "series" ? "Mettre à jour la série" : "Mettre à jour dans Notion";
      existingBox.hidden = false;
      existingBox.textContent = data.mediaType === "series"
        ? `✅ Série déjà présente dans Notion${found.status ? ` · ${found.status}` : ""}.`
        : `✅ Déjà présent dans Notion${found.watchCount ? ` · ${found.watchCount} visionnage${found.watchCount > 1 ? "s" : ""}` : ""}.`;
      if (rewatchBox) rewatchBox.hidden = data.mediaType === "series";
      saveBtn.textContent = "Mettre à jour";

      // On préserve les données personnelles existantes. Les métadonnées fraîchement extraites
      // restent prioritaires quand elles sont présentes.
      const setIfEmpty = (name, value) => {
        const el = panel.querySelector(`[name="${name}"]`);
        if (el && !el.value && value != null) el.value = value;
      };
      setIfEmpty("originalTitle", found.originalTitle);
      setIfEmpty("director", found.director);
      setIfEmpty("year", found.year);
      if (data.mediaType === "series") {
        setIfEmpty("seasonCount", found.seasonCount);
        setIfEmpty("lastEpisode", found.lastEpisode);
        if (found.status) panel.querySelector('[name="status"]').value = found.status;
      } else {
        setIfEmpty("releaseDate", found.releaseDate);
        setIfEmpty("saga", found.saga);
        setIfEmpty("sagaNumber", found.sagaNumber);
        panel.querySelector('[name="watchDate"]').value = found.watchDate || todayISO();
        panel.querySelector('[name="watchCount"]').value = found.watchCount ?? 0;
      }
      if (!data.note && found.note) panel.querySelector('[name="note"]').value = found.note;
      panel.querySelector('[name="viewingState"]').value = found.watched ? "watched" : "wishlist";
      syncViewingState();
      lastNotionUrl = found.url || "";
      openBtn.hidden = !lastNotionUrl;
    }

    async function ensureExistingChecked() {
      if (existingChecked) return existing;
      try {
        const found = await send("CHECK_EXISTING", { title: data.title, year: data.year, mediaType: data.mediaType });
        applyExisting(found);
        existingChecked = true;
      } catch (e) {
        // Une erreur de configuration ne doit pas empêcher l'ouverture du formulaire.
        existingChecked = true;
        console.warn("[SensCritique → Notion] Vérification du doublon impossible:", e.message);
      }
      return existing;
    }

    async function save({ closeAfter = false } = {}) {
      const payload = createPayload(data, panel, existing);
      if (!String(payload.title || "").trim()) {
        status.textContent = "Le titre est obligatoire.";
        status.className = "sc2n-status sc2n-error";
        return false;
      }

      if (data.mediaType !== "series") {
        const sagaNumber = String(payload.sagaNumber || "").trim();
        if (sagaNumber && (!/^[1-9]\d*$/.test(sagaNumber) || !Number.isSafeInteger(Number(sagaNumber)))) {
          status.textContent = "Le numéro dans la saga doit être un entier positif.";
          status.className = "sc2n-status sc2n-error";
          return false;
        }
      }

      saveBtn.disabled = true;
      fab.disabled = true;
      status.textContent = existing ? "Mise à jour…" : "Enregistrement…";
      status.className = "sc2n-status";

      try {
        const result = await send("SAVE_TO_NOTION", payload);
        const updated = result?.action === "updated";
        status.textContent = updated ? `✅ ${data.mediaType === "series" ? "Série" : "Film"} mise à jour dans Notion !` : `✅ ${data.mediaType === "series" ? "Série" : "Film"} ajouté${data.mediaType === "series" ? "e" : ""} à Notion !`;
        status.className = "sc2n-status sc2n-success";
        lastNotionUrl = result?.url || result?.page?.url || lastNotionUrl;
        openBtn.hidden = !lastNotionUrl;
        badge.hidden = false;
        fab.title = "Déjà dans Notion";
        if (!existing && result?.page?.id) {
          existing = data.mediaType === "series"
            ? { id: result.page.id, url: lastNotionUrl, status: payload.status || "", watched: payload.watched }
            : { id: result.page.id, url: lastNotionUrl, watchCount: Number(payload.watchCount) || 0, watched: payload.watched, saga: payload.saga || "", sagaNumber: payload.sagaNumber || "" };
          if (rewatchBox) rewatchBox.hidden = data.mediaType === "series";
          syncBtn.hidden = false;
          existingBox.hidden = false;
          headerTitle.textContent = data.mediaType === "series" ? "Mettre à jour la série" : "Mettre à jour dans Notion";
          saveBtn.textContent = "Mettre à jour";
        }
        if (existing) {
          existing.watched = !!payload.watched;
          existing.url = lastNotionUrl || existing.url;
          if (data.mediaType === "series") {
            existing.status = payload.status || "";
            existingBox.textContent = `✅ Série déjà présente dans Notion${existing.status ? ` · ${existing.status}` : ""}.`;
          } else {
            existing.watchCount = Number(payload.watchCount) || 0;
            existing.saga = payload.saga || "";
            existing.sagaNumber = payload.sagaNumber || "";
            existingBox.textContent = `✅ Déjà présent dans Notion${existing.watchCount ? ` · ${existing.watchCount} visionnage${existing.watchCount > 1 ? "s" : ""}` : ""}.`;
          }
        }
        const rewatchInput = panel.querySelector('[name="rewatch"]');
        if (rewatchInput) rewatchInput.checked = false;
        if (closeAfter) setTimeout(() => (panel.hidden = true), 900);
        return true;
      } catch (e) {
        status.textContent = `❌ ${e.message}`;
        status.className = "sc2n-status sc2n-error";
        return false;
      } finally {
        saveBtn.disabled = false;
        fab.disabled = false;
      }
    }

    fab.addEventListener("click", async () => {
      fab.disabled = true;
      await ensureExistingChecked();
      const { quickAdd } = await browser.storage.local.get("quickAdd");
      fab.disabled = false;

      if (quickAdd && !existing) {
        panel.hidden = false;
        status.textContent = "Ajout rapide…";
        await save({ closeAfter: true });
      } else {
        panel.hidden = !panel.hidden;
      }
    });

    panel.querySelector('[name="viewingState"]')?.addEventListener("change", syncViewingState);
    syncViewingState();

    syncBtn.addEventListener("click", async () => {
      if (!existing) {
        status.textContent = "Cette fiche n'existe pas dans Notion.";
        status.className = "sc2n-status sc2n-error";
        return;
      }
      syncBtn.disabled = true;
      saveBtn.disabled = true;
      fab.disabled = true;
      status.textContent = "Resynchronisation des métadonnées…";
      status.className = "sc2n-status";
      try {
        // On utilise les valeurs extraites, jamais celles du formulaire (notes, statut ou visionnages).
        const result = await send("SYNC_METADATA", {
          mediaType: data.mediaType, title: data.title, year: data.year,
          originalTitle: data.originalTitle, director: data.director,
          releaseDate: data.releaseDate, seasonCount: data.seasonCount, poster: data.poster,
        });
        lastNotionUrl = result.url || lastNotionUrl;
        openBtn.hidden = !lastNotionUrl;
        status.textContent = result.action === "unchanged"
          ? "✅ Métadonnées déjà à jour. Données personnelles conservées."
          : `✅ Métadonnées mises à jour : ${result.fields.join(", ")}. Données personnelles conservées.`;
        status.className = "sc2n-status sc2n-success";
      } catch (e) {
        status.textContent = `❌ ${e.message}`;
        status.className = "sc2n-status sc2n-error";
      } finally {
        syncBtn.disabled = false;
        saveBtn.disabled = false;
        fab.disabled = false;
      }
    });

    closeBtn.addEventListener("click", () => (panel.hidden = true));
    saveBtn.addEventListener("click", async () => {
      await ensureExistingChecked();
      await save();
    });
    openBtn.addEventListener("click", () => {
      if (lastNotionUrl) window.open(lastNotionUrl, "_blank", "noopener,noreferrer");
    });

    // Pré-détection non bloquante : le badge ✓ apparaît dès que possible.
    ensureExistingChecked();
  }

  function init() {
    if (document.getElementById("sc2notion-host")) return;
    if (!/^\/(film|serie)\//.test(location.pathname)) return;
    const data = extractMediaData();
    if (!data.title) return;
    console.debug("[SensCritique → Notion] Fiche détectée", data);
    buildPanel(data);
  }

  function handleNavigation() {
    if (location.href === currentUrl) return;
    currentUrl = location.href;
    document.getElementById("sc2notion-host")?.remove();
    setTimeout(init, 500);
  }

  // SensCritique utilise une navigation SPA : on surveille à la fois le DOM et history.
  const observer = new MutationObserver(handleNavigation);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("popstate", () => setTimeout(handleNavigation, 0));

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => setTimeout(init, 300), { once: true });
  } else {
    setTimeout(init, 300);
  }
})();
