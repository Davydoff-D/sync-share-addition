"use strict";

const SyncSharePlusAutoPick = (() => {
    const touched = new WeakSet();
    const picked = new WeakSet();

    function rememberAnswer(event) {
        const input = event.target;
        if (!(input instanceof HTMLInputElement) || input.type !== "radio") return;
        const question = input.closest(".que.multichoice");
        if (question) touched.add(question);
    }

    document.addEventListener("input", rememberAnswer, true);
    document.addEventListener("change", rememberAnswer, true);
    document.addEventListener("click", (event) => {
        if (!(event.target instanceof Element) || !event.target.closest(".qtype_multichoice_clearchoice")) return;
        const question = event.target.closest(".que.multichoice");
        if (question) touched.add(question);
    }, true);

    function sameAnchor(a, b) {
        return Array.isArray(a) && Array.isArray(b) && a.length > 0 && a.length === b.length &&
            a.every((part, index) => typeof part === "string" && part.length > 0 && part === b[index]);
    }

    function findWinner(submissions, anchors, threshold) {
        if (!Array.isArray(submissions) || !submissions.length) return -1;
        let total = 0;
        let top = 0;
        let winner = -1;
        let tied = false;
        const seen = new Set();
        for (const submission of submissions) {
            const count = submission?.count;
            if (!Number.isSafeInteger(count) || count <= 0) return -1;
            const anchor = submission?.data?.anchor;
            const index = anchors.findIndex((option) => sameAnchor(anchor, option));
            if (index === -1 || seen.has(index) ||
                anchors.findLastIndex((option) => sameAnchor(anchor, option)) !== index) return -1;
            seen.add(index);
            total += count;
            if (count > top) {
                top = count;
                winner = index;
                tied = false;
            } else if (count === top) {
                tied = true;
            }
        }
        if (!Number.isSafeInteger(total) || tied) return -1;
        return BigInt(top) * 100n >= BigInt(total) * BigInt(threshold) ? winner : -1;
    }

    async function consider(question, solutions) {
        try {
            const container = question.containerElement;
            const wrapper = question.wrapper;
            if (!container?.matches(".que.multichoice") || wrapper?.multipleAnswersAllowed !== false ||
                !Array.isArray(solutions) || solutions.length !== 1 || touched.has(container) || picked.has(container)) return;

            const attemptUrl = location.href;
            const quiz = SyncSharePlusSettings.getAttemptQuizUrl(attemptUrl, document.body);
            if (!quiz) return;
            const settings = await SyncSharePlusSettings.read();
            if (!settings.enabled || !settings.allowedQuizzes.includes(quiz) || location.href !== attemptUrl ||
                SyncSharePlusSettings.getAttemptQuizUrl(attemptUrl, document.body) !== quiz ||
                !container.isConnected || touched.has(container) || picked.has(container)) return;

            const options = wrapper.answerOptions;
            const controls = options.map((option) => option.getControl());
            if (controls.length < 2) return;
            const first = controls[0];
            const form = first.form;
            if (!first.name || !form || form.id !== "responseform" || !form.contains(container)) return;
            if (!controls.every((input) => input instanceof HTMLInputElement && input.type === "radio" &&
                container.contains(input) && input.form === form && input.name === first.name &&
                input.value !== "-1" && !input.matches(":disabled") && !input.checked)) return;

            const winner = findWinner(solutions[0]?.submissions, options.map((option) => option.getAnchor()), settings.threshold);
            if (winner === -1) return;
            // As in SyncShare's manual autofill: set the radio without firing click/change,
            // triggering autosave, or submitting. Moodle reads the value on normal form submission.
            controls[winner].checked = true;
            picked.add(container);
        } catch {
            // An incompatible DOM or unavailable local storage must not affect SyncShare.
        }
    }

    return { consider };
})();
