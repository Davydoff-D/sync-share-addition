"use strict";

(() => {
    const form = document.querySelector("#ss-plus-settings");
    const enabled = form.elements.namedItem("enabled");
    const threshold = form.elements.namedItem("threshold");
    const allowed = form.elements.namedItem("allowed");
    const fields = form.querySelector("fieldset");
    const status = form.querySelector("output");

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const urls = allowed.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        const quizzes = urls.map(SyncSharePlusSettings.normalizeQuizUrl);
        if (quizzes.includes(null)) {
            status.textContent = "Нужны полные ссылки на страницы тестов вида …/mod/quiz/view.php?id=123, по одной на строку.";
            return;
        }
        if (enabled.checked && !quizzes.length) {
            status.textContent = "Чтобы включить автовыбор, добавь хотя бы один разрешённый тест.";
            return;
        }
        if (!SyncSharePlusSettings.validThreshold(threshold.valueAsNumber)) return;
        const next = {
            enabled: enabled.checked,
            threshold: threshold.valueAsNumber,
            allowedQuizzes: [...new Set(quizzes)],
        };
        fields.disabled = true;
        try {
            await chrome.storage.local.set({ [SyncSharePlusSettings.key]: next });
            allowed.value = next.allowedQuizzes.join("\n");
            status.textContent = "Сохранено. Чтобы применить к уже загруженным ответам, открой новую страницу попытки.";
        } catch {
            status.textContent = "Не удалось сохранить настройки.";
        } finally {
            fields.disabled = false;
        }
    });

    form.querySelector("#ss-plus-stop").addEventListener("click", async () => {
        fields.disabled = true;
        try {
            const previous = await SyncSharePlusSettings.read();
            await chrome.storage.local.set({ [SyncSharePlusSettings.key]: { ...previous, enabled: false } });
            enabled.checked = false;
            status.textContent = "Автовыбор выключен. Уже отмеченные ответы не сброшены.";
        } catch {
            status.textContent = "Не удалось выключить автовыбор.";
        } finally {
            fields.disabled = false;
        }
    });

    SyncSharePlusSettings.read().then((saved) => {
        enabled.checked = saved.enabled;
        threshold.value = saved.threshold;
        allowed.value = saved.allowedQuizzes.join("\n");
        fields.disabled = false;
    }).catch(() => {
        status.textContent = "Не удалось загрузить локальные настройки.";
    });
})();
