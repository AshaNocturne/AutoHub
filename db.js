// ============================================================
// db.js — синхронізація з Google Таблицею, парсинг TSV,
//          побудова індексу брендів, відстеження змін
// ============================================================

function buildUniqueBrandsList() {
    const seen = new Set();
    State.uniqueBrandsList = [];
    for (const key in State.hubDatabase) {
        const item = State.hubDatabase[key];
        if (item.fullName && !seen.has(item.fullName.trim().toUpperCase())) {
            seen.add(item.fullName.trim().toUpperCase());
            State.uniqueBrandsList.push(item);
        }
    }
    // rebuild search index if available
    if (typeof window !== 'undefined' && typeof window.buildSearchIndex === 'function') {
        try { window.buildSearchIndex(); } catch (e) { console.warn('buildSearchIndex failed', e); }
    }
}

function formatSyncTimestamp(timestamp) {
    if (!timestamp) return "n/a";
    const date = new Date(timestamp);
    const day = String(date.getDate()).padStart(2, "0");
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const year = date.getFullYear();
    const hours = String(date.getHours()).padStart(2, "0");
    const minutes = String(date.getMinutes()).padStart(2, "0");
    return `${day}.${month}.${year} ${hours}:${minutes}`;
}

function setSyncStatus(statusLabel, timestamp, statusClass = "status-ok", statusTitle = "") {
    if (!Dom.syncStatusBlock) return;
    Dom.syncStatusBlock.textContent = statusLabel;
    Dom.syncStatusBlock.title = statusTitle;
    Dom.syncStatusBlock.classList.remove("status-ok", "status-warn", "status-error", "is-updating");
    Dom.syncStatusBlock.classList.add(statusClass);
    if (Dom.syncTimeBlock) {
        Dom.syncTimeBlock.textContent = timestamp ? formatSyncTimestamp(timestamp) : "";
    }
}

function updateSyncReason(reasonMessage) {
    if (!Dom.syncReasonBlock) return;
    if (reasonMessage) {
        Dom.syncReasonBlock.textContent = reasonMessage;
        Dom.syncReasonBlock.style.display = "block";
    } else {
        Dom.syncReasonBlock.textContent = "";
        Dom.syncReasonBlock.style.display = "none";
    }
}

function clearSyncReason() {
    updateSyncReason("");
}

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchGoogleSheetTsv() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), SYNC_FETCH_TIMEOUT);
    try {
        const response = await fetch(GOOGLE_SHEET_TSV_URL, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const text = await response.text();
        const trimmed = String(text || "").trim().toLowerCase();
        if (!text || trimmed.startsWith("<!doctype html") || trimmed.startsWith("<html")) {
            throw new Error("Google Sheets повертає сторінку входу замість TSV. Перевірте публічний доступ таблиці.");
        }
        return text;
    } finally {
        clearTimeout(timeout);
    }
}

async function updateDatabaseFromRemote() {
    let lastError = null;
    for (let attempt = 0; attempt <= MAX_SYNC_RETRIES; attempt += 1) {
        try {
            const text = await fetchGoogleSheetTsv();
            parseTSV(text);
            const now = Date.now();
            chrome.storage.local.set({ hubDbLastAttempt: now, hubDbLastError: null });
            return;
        } catch (err) {
            lastError = err;
            if (attempt < MAX_SYNC_RETRIES) await delay(SYNC_RETRY_DELAY);
        }
    }
    const now = Date.now();
    chrome.storage.local.set({ hubDbLastAttempt: now, hubDbLastError: lastError?.message || "Unknown error" });
    throw lastError;
}

function parseTSV(text) {
    const lines = text.split(/\r?\n/);
    if (lines.length < 2) return;

    const newDb  = {};
    const headers = lines[0].split("\t").map(h => h.trim());

    const map = {
        key:                    "key",
        fullName:               "fullName",
        logo:                   "logo",
        enterpriseName:         "enterpriseName",
        prefix:                 "prefix",
        country:                "country",
        typeofsparepart:        "typeofsparepart",
        synonyms:               "synonyms",
        series:                 "series",
        site:                   "site",
        catalog:                "catalog",
        status:                 "status",
        "Посилання для Gomer":       "gomerLink",
        "Посилання для Enterprise":  "enterpriseLink",
        "Посилання для Префікса":    "prefixLink",
        "Додаткова інформація":      "additionalInfo",
        "Опис (ua)":                 "descriptionUa",
    };

    for (let i = 1; i < lines.length; i++) {
        if (!lines[i].trim()) continue;
        const cols    = lines[i].split("\t");
        const rowData = {};
        headers.forEach((h, idx) => { if (map[h]) rowData[map[h]] = (cols[idx] || "").trim(); });

        if (rowData.fullName) {
            const mainKey = rowData.fullName.trim().toUpperCase();
            newDb[mainKey] = rowData;

            if (rowData.key) {
                const kKey = rowData.key.trim().toUpperCase();
                if (!newDb[kKey]) newDb[kKey] = rowData;
            }
            if (rowData.synonyms) {
                rowData.synonyms.split(",").forEach(s => {
                    const sk = s.trim().toUpperCase();
                    if (sk && !newDb[sk]) newDb[sk] = rowData;
                });
            }
            if (rowData.prefix) {
                const pk = rowData.prefix.trim().toUpperCase();
                if (!newDb[pk]) newDb[pk] = rowData;
            }
        }
    }

    State.hubDatabase = newDb;
    const now = Date.now();
    State.hubDbTime   = now;
    buildUniqueBrandsList();

    setSyncStatus("☑️", now, "status-ok", "Готово");
    clearSyncReason();
    trackDatabaseChanges(State.uniqueBrandsList);
    chrome.storage.local.set({ hubDb: newDb, hubDbTime: now });
}

async function loadDatabase() {
    try {
        const cached = await new Promise(r =>
            chrome.storage.local.get(["hubDb", "hubDbTime", "savedChangesHistory", "archivedChangesHistory", "lastHistoryClearTimestamp"], r)
        );
        State.isSyncBlockCollapsed = typeof State.isSyncBlockCollapsed === "boolean" ? State.isSyncBlockCollapsed : true;

        const ninetyDaysMs = 90 * 24 * 60 * 60 * 1000;
        const lastClear = cached.lastHistoryClearTimestamp || Date.now();

        if (!cached.lastHistoryClearTimestamp) {
            chrome.storage.local.set({ lastHistoryClearTimestamp: Date.now() });
        } else if (Date.now() - lastClear > ninetyDaysMs) {
            chrome.storage.local.set({ savedChangesHistory: [], lastHistoryClearTimestamp: Date.now() });
            cached.savedChangesHistory = [];
        }

        State.archivedChangesHistory = cached.archivedChangesHistory || [];
        if (cached.savedChangesHistory) renderChangesLog(cached.savedChangesHistory);

        if (cached.hubDb && cached.hubDbTime) {
            const timeDiff = Date.now() - cached.hubDbTime;
            State.hubDatabase = cached.hubDb;
            State.hubDbTime   = cached.hubDbTime;
            buildUniqueBrandsList();

            if (timeDiff < REFRESH_INTERVAL) {
                setSyncStatus("☑️", cached.hubDbTime, "status-ok", "Готово");
            } else {
                setSyncStatus("⚠️", cached.hubDbTime, "status-warn", "Застаріло");
            }

            trackDatabaseChanges(State.uniqueBrandsList);

            if (timeDiff >= REFRESH_INTERVAL) {
                updateDatabaseFromRemote().catch(err => {
                    setSyncStatus("❌", cached.hubDbTime, "status-error", "Офлайн");
                    updateSyncReason(`Не вдалося оновити з сервера: ${err?.message || "Unknown error"}`);
                    console.warn("Database sync failed, using cached data:", err);
                });
            } else {
                clearSyncReason();
            }
            return;
        }

        try {
            await updateDatabaseFromRemote();
        } catch (e) {
            setSyncStatus("❌", null, "status-error", "Офлайн");
            updateSyncReason(`Не вдалося завантажити дані: ${e?.message || "Unknown error"}`);
            const cachedHub = await new Promise(r => chrome.storage.local.get(["hubDb", "hubDbTime"], r));
            if (cachedHub && cachedHub.hubDb) {
                State.hubDatabase = cachedHub.hubDb;
                State.hubDbTime   = cachedHub.hubDbTime || null;
                buildUniqueBrandsList();
                trackDatabaseChanges(State.uniqueBrandsList);
            }
        }

    } catch (e) {
        setSyncStatus("❌", null, "status-error", "Помилка синхронізації");
        updateSyncReason(`Не вдалося загруити кешовані дані: ${e?.message || "Unknown error"}`);

        const cached = await new Promise(r =>
            chrome.storage ? chrome.storage.local.get(["hubDb"], r) : r({})
        );
        if (cached && cached.hubDb) {
            State.hubDatabase = cached.hubDb;
            buildUniqueBrandsList();
            trackDatabaseChanges(State.uniqueBrandsList);
        }
    }
}

async function refreshDatabaseRemote() {
    const wasExpanded = !State.isSyncBlockCollapsed;
    if (Dom.syncRefreshBtn) Dom.syncRefreshBtn.disabled = true;
    if (Dom.syncTimeBlock) Dom.syncTimeBlock.textContent = "";
    if (Dom.dbChangesLog) Dom.dbChangesLog.style.display = "none";
    if (Dom.changeLogFilters) Dom.changeLogFilters.style.display = "none";
    if (Dom.changeLogPagination) Dom.changeLogPagination.style.display = "none";
    if (Dom.changeFilterCount) {
        Dom.changeFilterCount.style.display = "none";
        Dom.changeFilterCount.innerText = "";
    }
    updateSyncReason("");

    try {
        await updateDatabaseFromRemote();
        if (State.hubDbTime) {
            setSyncStatus("☑️", State.hubDbTime, "status-ok", "Оновлено");
        }
        clearSyncReason();
    } catch (err) {
        const errorMessage = err?.message || "Unknown error";
        if (State.hubDbTime) {
            setSyncStatus("❌", State.hubDbTime, "status-error", "Офлайн");
        } else {
            setSyncStatus("❌", null, "status-error", "Офлайн");
        }
        updateSyncReason(`Не вдалося оновити дані: ${errorMessage}`);
        console.warn("Manual refresh failed:", err);
    } finally {
        if (wasExpanded) {
            if (Dom.dbChangesLog) Dom.dbChangesLog.style.display = "flex";
            if (Dom.changeLogFilters) Dom.changeLogFilters.style.display = "flex";
        }
        if (Dom.changeFilterCount) Dom.changeFilterCount.style.display = "none";
        if (Dom.syncRefreshBtn) Dom.syncRefreshBtn.disabled = false;
    }
}

function trackDatabaseChanges(newUniqueBrands) {
    chrome.storage.local.get(["previousUniqueBrandsRaw", "savedChangesHistory", "lastHistoryClearTimestamp"], result => {
        const oldBrandsRaw   = result.previousUniqueBrandsRaw || [];
        let   currentHistory = result.savedChangesHistory || [];

        const oldMap = {};
        oldBrandsRaw.forEach(b => { if (b.fullName) oldMap[b.fullName.trim()] = b; });
        const newMap = {};
        newUniqueBrands.forEach(b => { if (b.fullName) newMap[b.fullName.trim()] = b; });

        const oldNames = Object.keys(oldMap);
        const newNames = Object.keys(newMap);
        const detectedChanges = [];

        newNames.forEach(name => {
            if (!oldNames.includes(name))
                detectedChanges.push({ type: "added", name, timestamp: Date.now(), brandObj: newMap[name], details: [] });
        });

        newNames.forEach(name => {
            if (oldMap[name]) {
                const diffs = [];
                Object.keys(FIELD_LABELS).forEach(field => {
                    const oldVal = (oldMap[name][field] || "").trim();
                    const newVal = (newMap[name][field] || "").trim();
                    if (oldVal !== newVal)
                        diffs.push({ field: FIELD_LABELS[field], old: oldVal || "-", new: newVal || "-" });
                });
                if (diffs.length > 0)
                    detectedChanges.push({ type: "modified", name, timestamp: Date.now(), brandObj: newMap[name], details: diffs });
            }
        });

        oldNames.forEach(name => {
            if (!newNames.includes(name))
                detectedChanges.push({ type: "removed", name, timestamp: Date.now(), brandObj: null, details: [] });
        });

        if (detectedChanges.length > 0) {
            currentHistory = [...detectedChanges, ...currentHistory];
            if (currentHistory.length > 1000) currentHistory = currentHistory.slice(0, 1000);
            chrome.storage.local.set({ savedChangesHistory: currentHistory });
        }

        renderChangesLog(currentHistory);
        chrome.storage.local.set({ previousUniqueBrandsRaw: newUniqueBrands });
    });
}
