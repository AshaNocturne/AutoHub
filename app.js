// ============================================================
// app.js — точка входу: підключення подій і ініціалізація
// ============================================================

// ---------- Текстові константи для фільтрів (placeholder) ----------
const FILTER_PLACEHOLDERS = {
    "all":              "Введіть назву бренду...",
    "fullName":         "Пошук за Gomer...",
    "enterpriseName":   "Пошук за Enterprise...",
    "prefix":           "Пошук за приставкою...",
    "synonyms":         "Пошук за синонімом...",
};

// Функція для оновлення placeholder'у при зміні фільтру
function updateSearchPlaceholder(filterValue) {
    if (!Dom.brandSearch) return;
    const placeholder = FILTER_PLACEHOLDERS[filterValue] || FILTER_PLACEHOLDERS["all"];
    Dom.brandSearch.placeholder = placeholder;
}

// ---------- Логотип / повернення на головну ----------

if (Dom.logoHomeBtn) {
    Dom.logoHomeBtn.addEventListener("click", () => {
        Dom.brandSearch.value                  = "";
        Dom.clearSearch.style.display          = "none";
        Dom.infoCard.style.display             = "none";
        Dom.searchSuggestions.style.display    = "none";
        Dom.CampResultsContainer.style.display = "none";
        State.currentlySelectedBrand           = "";
        State.currentReportData                = [];
        State.exportDataArray                  = null;
        State.searchFilter                     = "all";
        if (Dom.searchFilterSelect) Dom.searchFilterSelect.value = "all";
        updateSearchPlaceholder("all");
        if (Dom.feedbackFormBlock) {
            Dom.feedbackFormBlock.style.display = "none";
            syncFeedbackBrandField();
        }
        if (Dom.historyContainer) Dom.historyContainer.style.display = "block";
        if (Dom.dbChangesLog) {
            Dom.dbChangesLog.style.display = "none";
        }
        if (Dom.changeLogFilters) {
            Dom.changeLogFilters.style.display = "none";
        }
        if (Dom.changeFilterCount) {
            Dom.changeFilterCount.style.display = "none";
        }
        if (Dom.changeLogPagination) {
            Dom.changeLogPagination.style.display = "none";
        }
        if (Dom.syncCollapseText) {
            Dom.syncCollapseText.classList.remove("expanded");
        }
        State.isSyncBlockCollapsed = true;
        State.changeLogFilter = "all";
        State.currentChangeLogPage = 1;
        State.changeLogPageByFilter = { all: 1 };
        updateChangeFilterButtons();
        if (Dom.searchHint) Dom.searchHint.style.display = "none";
        saveExtensionState();
    });
}

function isSameCalendarMonth(timestampA, timestampB) {
    if (!timestampA || !timestampB) return false;
    const a = new Date(timestampA);
    const b = new Date(timestampB);
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
}

function clearSavedFilterFields() {
    if (Dom.brandSearch) Dom.brandSearch.value = "";
    if (Dom.clearSearch) Dom.clearSearch.style.display = "none";
    if (Dom.searchSuggestions) Dom.searchSuggestions.style.display = "none";
    if (Dom.searchHint) Dom.searchHint.style.display = "none";
    if (Dom.infoCard) Dom.infoCard.style.display = "none";
    if (Dom.historyContainer) Dom.historyContainer.style.display = "block";
    if (Dom.dbChangesLog) Dom.dbChangesLog.style.display = "none";
    State.currentlySelectedBrand = "";
    State.currentReportData = [];
    State.exportDataArray = null;
    State.isExcelArrayExport = false;
    State.searchFilter = "all";
    if (Dom.searchFilterSelect) Dom.searchFilterSelect.value = "all";
    updateSearchPlaceholder("all");
    if (Dom.resultsTitle) Dom.resultsTitle.innerText = "";
    State.changeLogFilter = "all";
    updateChangeFilterButtons();
    syncFeedbackBrandField();
}

function maybeResetSavedFiltersMonthly() {
    return new Promise(resolve => {
        chrome.storage.local.get(["filtersLastResetTimestamp", "extensionState"], result => {
            const now = Date.now();
            if (!isSameCalendarMonth(result.filtersLastResetTimestamp, now)) {
                chrome.storage.local.set({
                    extensionState: {
                        searchValue:            "",
                        infoCardVisible:        false,
                        resultsVisible:         false,
                        reportData:             [],
                        exportDataArray:        null,
                        isExcelArrayExport:     false,
                        currentlySelectedBrand: "",
                        resultsTitleText:       "",
                    },
                    filtersLastResetTimestamp: now,
                }, () => {
                    clearSavedFilterFields();
                    resolve(true);
                });
            } else {
                resolve(false);
            }
        });
    });
}

// ---------- Згортання блоків ----------

if (Dom.syncToggleHeader && Dom.dbChangesLog) {
    Dom.syncToggleHeader.addEventListener("click", () => {
        const expanded = Dom.dbChangesLog.style.display !== "flex" && Dom.dbChangesLog.style.display !== "block";
        State.isSyncBlockCollapsed = !expanded;
        if (expanded) {
            renderChangesLog(State.currentChangesHistory || []);
        }
        Dom.dbChangesLog.style.display = expanded ? "flex" : "none";
        if (Dom.syncCollapseText) Dom.syncCollapseText.classList.toggle("expanded", expanded);
        syncChangeLogFiltersVisibility();
        saveExtensionState();
    });
}

if (Dom.requestToggleHeader && Dom.requestChangesLog) {
    Dom.requestToggleHeader.addEventListener("click", () => {
        if (Dom.requestChangesLog.style.display === "none" || !Dom.requestChangesLog.style.display) {
            Dom.requestChangesLog.style.display = "flex";
            if (Dom.requestCollapseText) Dom.requestCollapseText.innerText = "[Згорнути]";
            State.isRequestBlockCollapsed       = false;
        } else {
            Dom.requestChangesLog.style.display = "none";
            if (Dom.requestCollapseText) Dom.requestCollapseText.innerText = "[Розгорнути]";
            State.isRequestBlockCollapsed       = true;
        }
    });
}

// ---------- Скачати лог ----------

if (Dom.downloadLogBtn) {
    Dom.downloadLogBtn.addEventListener("click", e => {
        e.stopPropagation();
        downloadChangesHistory();
    });
}

if (Dom.syncRefreshBtn) {
    Dom.syncRefreshBtn.addEventListener("click", async e => {
        e.stopPropagation();
        await refreshDatabaseRemote();
    });
}

// ---------- Пошук ----------
// debounce helper to reduce frequency of search computations
// initial debounce value (ms) — may be overridden from storage
let DEBOUNCE_MS = 150;

// request token to avoid rendering stale results
window._searchRequestToken = 1;

// create a DocumentFragment with highlighted matches (safe, no innerHTML)
function createHighlightedFragment(text, query) {
    const frag = document.createDocumentFragment();
    if (!query) { frag.appendChild(document.createTextNode(text)); return frag; }
    try {
        const q = String(query).trim();
        if (!q) { frag.appendChild(document.createTextNode(text)); return frag; }
        const re = new RegExp(q.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&'), 'ig');
        let lastIndex = 0;
        let match;
        while ((match = re.exec(text)) !== null) {
            if (match.index > lastIndex) {
                frag.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
            }
            const mark = document.createElement('mark');
            mark.className = 'search-hl';
            mark.textContent = match[0];
            frag.appendChild(mark);
            lastIndex = match.index + match[0].length;
        }
        if (lastIndex < text.length) frag.appendChild(document.createTextNode(text.slice(lastIndex)));
        return frag;
    } catch (e) {
        frag.appendChild(document.createTextNode(text));
        return frag;
    }
}

function shouldHighlightSearchMatches() {
    const filter = (State && State.searchFilter) || "all";
    return filter === "all" || filter === "fullName" || filter === "enterpriseName";
}

function processBrandSearchInput(val, token) {
    if (!val) {
        if (Dom.infoCard) Dom.infoCard.style.display = "none";
        if (Dom.searchSuggestions) Dom.searchSuggestions.style.display = "none";
        if (Dom.searchHint) Dom.searchHint.style.display = "none";
        State.currentlySelectedBrand = "";
        if (Dom.historyContainer) Dom.historyContainer.style.display = "block";
        if (Dom.CampResultsContainer) Dom.CampResultsContainer.style.display = "none";
        syncFeedbackBrandField();
        saveExtensionState();
        return;
    }

    // stale guard: ensure token matches current request
    if (typeof token === 'number' && token !== window._searchRequestToken) return;

    const sug = getFilteredSuggestions(val);
    if (Dom.searchSuggestions) Dom.searchSuggestions.textContent = '';

    if (sug.length === 1 && (!sug[0].brand)) {
        if (Dom.searchHint) {
            Dom.searchHint.innerText = sug[0].displayName || "Бренд не знайдено. Спробуйте іншу назву або префікс.";
            Dom.searchHint.style.display = "block";
        }
        if (Dom.searchSuggestions) Dom.searchSuggestions.style.display = "none";
        if (Dom.infoCard) Dom.infoCard.style.display = "none";
        return;
    } else if (sug.length > 0) {
        if (Dom.searchHint) Dom.searchHint.style.display = "none";
        // render suggestions with highlight and keyboard navigation
        let idx = 0;
        sug.forEach(item => {
            if (!item || !item.brand) return;
            const div = document.createElement('div');
            div.className = 'suggestion-item';
            // accessibility
            div.setAttribute('role', 'option');
            div.id = `search-sugg-${token || 't'}-${idx}`;
            const label = document.createElement('span');
            label.className = 'label';
            label.style.fontWeight = 600;
            if (shouldHighlightSearchMatches()) {
                const frag = createHighlightedFragment(item.displayName || item.brand.fullName || '', val);
                label.appendChild(frag);
            } else {
                label.appendChild(document.createTextNode(item.displayName || item.brand.fullName || ''));
            }
            const badge = document.createElement('span');
            badge.className = 'search-reason-badge';
            badge.textContent = item.reason || '';
            div.appendChild(label);
            div.appendChild(badge);
            div.setAttribute('data-index', String(idx));
            div.addEventListener('click', () => {
                Dom.brandSearch.value = item.brand.fullName;
                if (Dom.searchSuggestions) Dom.searchSuggestions.style.display = 'none';
                if (Dom.searchHint) Dom.searchHint.style.display = 'none';
                showBrandInfo(item.brand);
            });
            if (Dom.searchSuggestions) Dom.searchSuggestions.appendChild(div);
            idx += 1;
        });
        if (Dom.searchSuggestions) {
            Dom.searchSuggestions.setAttribute('role', 'listbox');
            Dom.searchSuggestions.setAttribute('aria-label', 'Підказки брендів');
            Dom.searchSuggestions.querySelectorAll('.suggestion-item').forEach(el => el.classList.remove('active'));
            Dom.searchSuggestions.dataset.activeIndex = "-1";
            Dom.searchSuggestions.style.display = "block";
            updateAriaActive(Dom.searchSuggestions, Dom.brandSearch);
        }
    } else {
        if (Dom.searchSuggestions) Dom.searchSuggestions.style.display = "none";
        if (Dom.searchHint) Dom.searchHint.style.display = "none";
        if (Dom.infoCard) Dom.infoCard.style.display = "none";
    }
}

// keyboard navigation for suggestions
if (Dom.brandSearch) {
    Dom.brandSearch.addEventListener('keydown', e => {
        const list = Dom.searchSuggestions;
        if (!list || list.style.display === 'none') return;
        const items = Array.from(list.querySelectorAll('.suggestion-item'));
        if (items.length === 0) return;
        let active = parseInt(list.dataset.activeIndex || "-1", 10);
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            active = Math.min(items.length - 1, active + 1);
            setActive(items, active, list);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            active = Math.max(-1, active - 1);
            setActive(items, active, list);
        } else if (e.key === 'Enter') {
            if (active >= 0 && items[active]) {
                e.preventDefault();
                items[active].click();
            }
        } else if (e.key === 'Escape') {
            list.style.display = 'none';
        }
    });
}

function setActive(items, index, list) {
    items.forEach((it, i) => it.classList.toggle('active', i === index));
    list.dataset.activeIndex = String(index);
    if (index >= 0 && items[index]) {
        // move visually into view
        const el = items[index];
        if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
    }
    // update aria-activedescendant for accessibility
    try { updateAriaActive(list, Dom.brandSearch); } catch (e) {}
}

// set ARIA activedescendant on the input when active suggestion changes
function updateAriaActive(list, input) {
    if (!list || !input) return;
    const idx = parseInt(list.dataset.activeIndex || '-1', 10);
    const items = Array.from(list.querySelectorAll('.suggestion-item'));
    if (idx >= 0 && items[idx]) input.setAttribute('aria-activedescendant', items[idx].id || '');
    else input.removeAttribute('aria-activedescendant');
}

let _brandSearchTimer = null;

if (Dom.brandSearch) {
    Dom.brandSearch.addEventListener("input", () => {
        const val = Dom.brandSearch.value.trim();
        if (Dom.clearSearch) Dom.clearSearch.style.display = val ? "flex" : "none";

        // increment token for new search request
        window._searchRequestToken += 1;
        const myToken = window._searchRequestToken;
        
        if (!val) {
            processBrandSearchInput("", myToken);
            return;
        }

        // dynamic debounce using timer so DEBOUNCE_MS can be changed at runtime
        if (_brandSearchTimer) clearTimeout(_brandSearchTimer);
        _brandSearchTimer = setTimeout(() => processBrandSearchInput(val, myToken), DEBOUNCE_MS);
    });
}

if (Dom.brandSearch) {
    Dom.brandSearch.addEventListener("keydown", e => {
        // if suggestion dropdown is open, let keyboard navigation handler manage Enter
        if (Dom.searchSuggestions && Dom.searchSuggestions.style.display && Dom.searchSuggestions.style.display !== 'none') return;
        if (e.key !== "Enter") return;
        const val = Dom.brandSearch.value.trim();
        if (!val) return;
        const matches = getFilteredSuggestions(val);
        if (matches.length > 0 && matches[0].brand) {
            if (Dom.searchSuggestions) Dom.searchSuggestions.style.display = "none";
            Dom.brandSearch.value = matches[0].brand.fullName;
            if (Dom.searchHint) Dom.searchHint.style.display = "none";
            showBrandInfo(matches[0].brand);
        }
    });
}

// Handle search filter changes
if (Dom.searchFilterSelect) {
    Dom.searchFilterSelect.addEventListener("change", () => {
        State.searchFilter = Dom.searchFilterSelect.value || "all";
        updateSearchPlaceholder(State.searchFilter);
        // Retrigger search with new filter if there's text in input
        const val = Dom.brandSearch ? Dom.brandSearch.value.trim() : "";
        if (val) {
            window._searchRequestToken += 1;
            const myToken = window._searchRequestToken;
            if (_brandSearchTimer) clearTimeout(_brandSearchTimer);
            _brandSearchTimer = setTimeout(() => processBrandSearchInput(val, myToken), 50);
        }
        saveExtensionState();
    });
}

if (Dom.clearSearch && Dom.brandSearch) {
    Dom.clearSearch.addEventListener("click", () => {
        Dom.brandSearch.value                  = "";
        Dom.clearSearch.style.display          = "none";
        if (Dom.infoCard) Dom.infoCard.style.display = "none";
        if (Dom.searchSuggestions) Dom.searchSuggestions.style.display = "none";
        if (Dom.searchHint) Dom.searchHint.style.display = "none";
        if (Dom.CampResultsContainer) Dom.CampResultsContainer.style.display = "none";
        State.currentlySelectedBrand           = "";
        State.currentReportData                = [];
        State.exportDataArray                  = null;
        if (Dom.feedbackFormBlock) Dom.feedbackFormBlock.style.display = "none";
        if (Dom.historyContainer)  Dom.historyContainer.style.display  = "block";
        syncFeedbackBrandField();
        saveExtensionState();
    });
}


document.addEventListener("click", e => {
    if (!e.target.closest(".search-container") && Dom.searchSuggestions) Dom.searchSuggestions.style.display = "none";
    if (!e.target.closest(".search-container") && Dom.searchHint) Dom.searchHint.style.display = "none";
    if (Dom.feedbackBrandSuggestions && !e.target.closest("#feedbackBrandInput"))
        Dom.feedbackBrandSuggestions.style.display = "none";
});

// ---------- Кнопка експорту ----------

if (Dom.exportBtn) {
    Dom.exportBtn.addEventListener("click", () => {
        if (State.isExcelArrayExport && State.exportDataArray) {
            downloadCurrentExcel();
        } else {
            if (!State.currentReportData || State.currentReportData.length === 0)
                return alert("Немає даних.");
            downloadReportFromJson(State.currentReportData);
        }
    });
}

// ---------- Ініціалізація підмодулів ----------

if (typeof initFileUpload === "function") {
    try { initFileUpload(); } catch (e) { console.error("initFileUpload failed", e); }
}
if (typeof initColumnSelector === "function") {
    try { initColumnSelector(); } catch (e) { console.error("initColumnSelector failed", e); }
}
if (typeof initFeedbackForm === "function") {
    try { initFeedbackForm(); } catch (e) { console.error("initFeedbackForm failed", e); }
}
if (typeof window !== "undefined" && typeof window.initChangeLogFilters === "function") {
    window.initChangeLogFilters();
}

// ---------- DOMContentLoaded ----------

document.addEventListener("DOMContentLoaded", async () => {
    if (Dom.mainContent) Dom.mainContent.style.display = "block";

    // Ensure change-log filter defaults to 'all' on each popup open until we restore saved state
    State.changeLogFilter = "all";
    State.currentChangeLogPage = 1;
    State.isSyncBlockCollapsed = true;
    updateChangeFilterButtons();

    await maybeResetSavedFiltersMonthly();

    await new Promise(resolve => {
        chrome.storage.local.get(["savedManagerText", "authState", "extensionState"], result => {
            const savedManager = typeof result?.savedManagerText === "string" ? result.savedManagerText.trim() : "";
            const authManager = typeof result?.authState?.currentUser?.name === "string" ? result.authState.currentUser.name.trim() : "";
            const manager = savedManager && !/^(анонімно|анонимно|anonymous|anon)$/i.test(savedManager)
                ? savedManager
                : authManager;

            if (manager && Dom.feedbackManager) {
                Dom.feedbackManager.value = manager;
                chrome.storage.local.set({ savedManagerText: manager });
                fetchUserRequests();
            }

            if (result?.extensionState) {
                const state = result.extensionState;
                Dom.brandSearch.value = state.searchValue || "";
                if (Dom.brandSearch.value) Dom.clearSearch.style.display = "flex";
                State.currentlySelectedBrand = state.currentlySelectedBrand || "";
                State.exportDataArray        = state.exportDataArray        || null;
                State.isExcelArrayExport     = state.isExcelArrayExport     || false;
                State.currentReportData      = state.currentReportData      || [];
                State.changeLogFilter        = state.changeLogFilter || "all";
                State.currentChangeLogPage   = state.currentChangeLogPage || 1;
                State.changeLogPageByFilter  = state.changeLogPageByFilter || { all: 1 };
                State.isSyncBlockCollapsed   = typeof state.isSyncBlockCollapsed === "boolean" ? state.isSyncBlockCollapsed : true;
                State.searchFilter           = state.searchFilter || "all";
                if (Dom.searchFilterSelect) Dom.searchFilterSelect.value = State.searchFilter;
                updateSearchPlaceholder(State.searchFilter);
                if (state.resultsTitleText && Dom.resultsTitle)
                    Dom.resultsTitle.innerText = state.resultsTitleText;
            } else {
                // First time: set default placeholder
                updateSearchPlaceholder("all");
            }
            syncFeedbackBrandField();
            resolve();
        });
    });

    // load optional settings (debounce ms)
    try {
        chrome.storage.local.get(['debounceMs'], res => {
            if (res && typeof res.debounceMs === 'number' && !Number.isNaN(res.debounceMs)) {
                DEBOUNCE_MS = Math.max(30, Math.min(1000, Math.round(res.debounceMs)));
                window.DEBOUNCE_MS = DEBOUNCE_MS;
            } else {
                window.DEBOUNCE_MS = DEBOUNCE_MS;
            }
        });
    } catch (e) {
        window.DEBOUNCE_MS = DEBOUNCE_MS;
    }

    await loadDatabase();

    // try restore compact search index; if not available or invalid, build fresh index
    let restoredIndex = false;
    try {
        if (typeof window !== 'undefined' && typeof window.restoreSearchIndexFromStorage === 'function') {
            restoredIndex = await window.restoreSearchIndexFromStorage();
        }
    } catch (e) {
        restoredIndex = false;
    }
    if (!restoredIndex && typeof window.buildSearchIndex === 'function') {
        window.buildSearchIndex();
    }

    if (Dom.syncCollapseText) {
        Dom.syncCollapseText.classList.toggle("expanded", !State.isSyncBlockCollapsed);
    }
    syncChangeLogFiltersVisibility();
});
