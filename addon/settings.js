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

    function singleId(url, name) {
        const values = url.searchParams.getAll(name);
        return values.length === 1 && moduleId.test(values[0]) ? values[0] : null;
    }

    function normalizeQuizUrl(value) {
        const url = typeof value === "string" && getWebUrl(value);
        if (!url) return null;
        if (url.pathname.endsWith("/mod/quiz/view.php")) {
            const id = singleId(url, "id");
            return id ? quizUrl(url, id) : null;
        }
        if (url.pathname.endsWith("/mod/quiz/attempt.php") && singleId(url, "attempt")) {
            const id = singleId(url, "cmid");
            return id ? quizUrl(url, id) : null;
        }
        return null;
    }

    function getAttemptQuizUrl(value, body) {
        const url = getWebUrl(value);
        if (!url || !url.pathname.endsWith("/mod/quiz/attempt.php") || body?.id !== "page-mod-quiz-attempt" ||
            !singleId(url, "attempt")) return null;

        const ids = [...body.classList].filter((name) => name.startsWith("cmid-"));
        const pageId = ids[0]?.slice(5);
        const queryId = singleId(url, "cmid");
        // Some themes omit the cmid class. Use the URL in that case, but reject conflicts.
        if (ids.length > 1 || (ids.length === 1 && !moduleId.test(pageId)) ||
            (url.searchParams.has("cmid") && !queryId) || (pageId && queryId && pageId !== queryId)) return null;
        const id = pageId || queryId;
        return id ? quizUrl(url, id) : null;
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
