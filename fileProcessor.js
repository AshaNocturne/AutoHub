// ============================================================
// fileProcessor.js — завантаження файлів, парсинг txt/xlsx,
//                    вибір колонок, формування Excel-звіту
// ============================================================

function parseTxtFileData(text) {
    return text.split(/\r?\n/).reduce((acc, line) => {
        const trimmed = line.trim();
        if (!trimmed) return acc;
        const found = findBrandWithReason(trimmed);
        acc.push(found
            ? { source: trimmed, found: true, brand: found.brand, reason: found.reason }
            : { source: trimmed, found: false, brand: _notFoundBrand(), reason: "Не знайдено" }
        );
        return acc;
    }, []);
}

function parseExcelFileData(rows) {
    return rows.reduce((acc, row, rIdx) => {
        let foundInfo = null, searchKey = "", matchReason = "Не знайдено";

        for (let c = 0; c < row.length; c++) {
            const cellVal = String(row[c] || "").trim();
            if (cellVal.length > 1) {
                const found = findBrandWithReason(cellVal);
                if (found) { foundInfo = found.brand; searchKey = cellVal; matchReason = found.reason; break; }
            }
        }

        if (rIdx === 0 && !foundInfo) return acc; // skip header row if unrecognised

        if (foundInfo) {
            acc.push({ source: searchKey, found: true, brand: foundInfo, reason: matchReason });
        } else {
            const repText = row.find(c => String(c || "").trim().length > 0) || `Рядок ${rIdx + 1}`;
            acc.push({ source: String(repText).trim(), found: false, brand: _notFoundBrand(), reason: "Не знайдено" });
        }
        return acc;
    }, []);
}

function _notFoundBrand() {
    return { fullName: "НЕ ЗНАЙДЕНО", status: "Не знайдено", prefix: "-", country: "-", typeofsparepart: "-", site: "-", catalog: "-" };
}

function showColumnSelector() {
    if (Dom.columnSelectorBlock) {
        Dom.columnSelectorBlock.style.display = "block";
        document.querySelectorAll(".col-check").forEach(cb => (cb.checked = true));
    }
}

function hideColumnSelector() {
    if (Dom.columnSelectorBlock) Dom.columnSelectorBlock.style.display = "none";
}

function finalizeFileProcessing() {
    if (!State.pendingFileData) return;

    const uiRows = State.pendingFileData.map(item => ({
        source:   item.source,
        fullName: item.found ? item.brand.fullName : "НЕ ЗНАЙДЕНО",
        status:   item.found ? item.brand.status   : "Не знайдено",
        found:    item.found,
        reason:   item.reason,
        ...item.brand,
    }));

    // Include "Збіг за" column only if filter is "all"
    const includeReasonColumn = (State && State.searchFilter === "all") || !State;
    
    // Filter columns based on search filter - make a copy to avoid mutating original
    let filteredColumns = State && State.currentSelectedColumns ? [...State.currentSelectedColumns] : [];
    if (State && State.searchFilter === "prefix") {
        // Exclude "prefix" column when searching by prefix
        filteredColumns = filteredColumns.filter(key => key !== "prefix");
    }
    
    const excelHeader = ["Запит", "Найменування в Gomer", "Статус бренду"];
    if (includeReasonColumn) {
        excelHeader.push("Збіг за");
    }
    filteredColumns.forEach(key => {
        const col = COLUMN_OPTIONS.find(o => o.key === key);
        if (col) excelHeader.push(col.label);
    });

    const excelRows = [excelHeader];
    State.pendingFileData.forEach(item => {
        const row = [
            item.source,
            item.found ? item.brand.fullName : "НЕ ЗНАЙДЕНО",
            item.found ? item.brand.status   : "Не знайдено",
        ];
        if (includeReasonColumn) {
            row.push(item.reason);
        }
        filteredColumns.forEach(key => row.push(item.brand[key] || "-"));
        excelRows.push(row);
    });

    State.currentReportData    = uiRows;
    State.exportDataArray      = excelRows;
    State.isExcelArrayExport   = true;

    Dom.CampResultsContainer.style.display = "none";
    State.currentlySelectedBrand = "";
    syncFeedbackBrandField();
    saveExtensionState();

    Dom.fileUploadInput.value = "";
    State.pendingFileData  = null;
    State.pendingFileName  = null;

    downloadCurrentExcel();
}

function initFileUpload() {
    if (!Dom.uploadFileBtn || !Dom.fileUploadInput) return;

    Dom.uploadFileBtn.addEventListener("click", () => Dom.fileUploadInput.click());

    Dom.fileUploadInput.addEventListener("change", e => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();

        if (file.name.endsWith(".txt")) {
            reader.onload = ev => {
                State.pendingFileData = parseTxtFileData(ev.target.result);
                State.pendingFileName = file.name;
                showColumnSelector();
            };
            reader.readAsText(file);
        } else {
            reader.onload = ev => {
                try {
                    const workbook = XLSX.read(new Uint8Array(ev.target.result), { type: "array" });
                    const rows     = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1 });
                    State.pendingFileData = parseExcelFileData(rows);
                    State.pendingFileName = file.name;
                    showColumnSelector();
                } catch {
                    alert("Помилка читання файлу.");
                    Dom.fileUploadInput.value = "";
                }
            };
            reader.readAsArrayBuffer(file);
        }
    });
}

function initColumnSelector() {
    if (Dom.confirmColumnsBtn) {
        Dom.confirmColumnsBtn.addEventListener("click", () => {
            State.currentSelectedColumns = Array.from(document.querySelectorAll(".col-check:checked")).map(cb => cb.value);
            hideColumnSelector();
            finalizeFileProcessing();
        });
    }
    if (Dom.cancelColumnsBtn) {
        Dom.cancelColumnsBtn.addEventListener("click", () => {
            hideColumnSelector();
            Dom.fileUploadInput.value = "";
            State.pendingFileData     = null;
            State.pendingFileName     = null;
        });
    }
}
