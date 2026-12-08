"use strict";

const SyncSharePlusSettings = (() => {
    const key = "syncSharePlusAutoPick";
    const defaults = { enabled: false, threshold: 70, allowedQuizzes: [] };
    const moduleId = /^[1-9]\d*$/;

    function getWebUrl(value) {
        try {
            const url = new URL(value);
            if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) {
                return url;
            }
        } catch {
            // Invalid or relative URL.
        }
        return null;
    }

    function quizUrl(url, id) {
        return `${url.origin}${url.pathname.replace(/\/[^/]+$/, "/view.php")}?id=${id}`;
    }

    function normalizeQuizUrl(value) {
        const url = typeof value === "string" && getWebUrl(value);
        if (!url || !url.pathname.endsWith("/mod/quiz/view.php")) return null;
        const [id, ...rest] = url.searchParams.getAll("id");
        return id && !rest.length && moduleId.test(id) ? quizUrl(url, id) : null;
    }

    function getAttemptQuizUrl(value, body) {
        const url = getWebUrl(value);
        if (!url || !url.pathname.endsWith("/mod/quiz/attempt.php") || body?.id !== "page-mod-quiz-attempt") {
            return null;
        }
        const [attempt, ...otherAttempts] = url.searchParams.getAll("attempt");
        const ids = [...body.classList].filter((name) => name.startsWith("cmid-"));
        const [queryId, ...otherQueryIds] = url.searchParams.getAll("cmid");
        const id = ids[0]?.slice(5);
        // Use the page's activity ID (not the attempt ID). Fail closed if sources disagree.
        if (!id || !moduleId.test(id) || ids.length !== 1 || !attempt ||
            !moduleId.test(attempt) || otherAttempts.length || otherQueryIds.length ||
            (queryId !== undefined && queryId !== id)) return null;
        return quizUrl(url, id);
    }

    function validThreshold(value) {
        return Number.isInteger(value) && value >= 1 && value <= 100;
    }

    async function read(storage = chrome.storage.local) {
        const saved = (await storage.get(key))[key];
        if (!saved || !validThreshold(saved.threshold) || !Array.isArray(saved.allowedQuizzes)) {
            return { ...defaults, allowedQuizzes: [] };
        }
        return {
            enabled: saved.enabled === true,
            threshold: saved.threshold,
            allowedQuizzes: [...new Set(saved.allowedQuizzes.map(normalizeQuizUrl).filter(Boolean))],
        };
    }

    return { key, normalizeQuizUrl, getAttemptQuizUrl, validThreshold, read };
})();
