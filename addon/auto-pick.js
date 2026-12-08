"use strict";

const SyncSharePlusAutoPick = (() => {
    const touched = new WeakSet();
    const picked = new WeakSet();
    const cleared = new WeakMap();
    const CORRECT = 2; // SyncShare 2.24.1 State enum.

    function rememberClear(input) {
        const question = input.closest(".que");
        if (!question || !input.name) return;
        if (!cleared.has(question)) cleared.set(question, new Set());
        cleared.get(question).add(input.name);
    }

    function rememberAnswer(event) {
        const input = event.target;
        if (input instanceof HTMLInputElement || input instanceof HTMLSelectElement) touched.add(input);
        if (input instanceof HTMLInputElement && input.type === "radio" && input.value === "-1") rememberClear(input);
    }

    document.addEventListener("input", rememberAnswer, true);
    document.addEventListener("change", rememberAnswer, true);
    document.addEventListener("click", (event) => {
        if (!(event.target instanceof Element)) return;
        const clear = event.target.closest(".qtype_multichoice_clearchoice");
        if (!clear) return;
        const blank = clear.querySelector('input[type="radio"][value="-1"]');
        if (blank) rememberClear(blank);
    }, true);

    function sameAnchor(a, b) {
        return Array.isArray(a) && Array.isArray(b) && a.length > 0 && a.length === b.length &&
            a.every((part, index) => typeof part === "string" && part.length > 0 && part === b[index]);
    }

    function uniqueMatch(items, predicate) {
        const matches = items.filter(predicate);
        return matches.length === 1 ? matches[0] : null;
    }

    function choose(solution, resolve, threshold) {
        const submissions = solution?.submissions;
        const suggestions = solution?.suggestions;
        const confirmed = new Set();
        const contradicted = new Set();
        for (const rows of [submissions, suggestions]) {
            if (!Array.isArray(rows)) continue;
            for (const row of rows) {
                const state = row?.correctness;
                if (![0, 1, CORRECT].includes(state)) continue;
                const value = resolve(row.data);
                if (state === CORRECT && value === null) return null;
                if (value !== null) (state === CORRECT ? confirmed : contradicted).add(value);
            }
        }
        if (confirmed.size) {
            if (confirmed.size !== 1) return null;
            const [value] = confirmed;
            return contradicted.has(value) ? null : value;
        }

        if (!Array.isArray(submissions) || !submissions.length) return null;
        let total = 0n, top = 0n, winner = null, tied = false;
        const seen = new Set();
        for (const row of submissions) {
            if (!Number.isSafeInteger(row?.count) || row.count <= 0) return null;
            const value = resolve(row.data);
            if (value === null || seen.has(value)) return null;
            seen.add(value);
            const count = BigInt(row.count);
            total += count;
            if (count > top) {
                top = count;
                winner = value;
                tied = false;
            } else if (count === top) {
                tied = true;
            }
        }
        if (total > BigInt(Number.MAX_SAFE_INTEGER) || tied || contradicted.has(winner)) return null;
        return top * 100n >= total * BigInt(threshold) ? winner : null;
    }

    function usable(control, container) {
        const form = control?.form;
        return form?.id === "responseform" && form.contains(container) && container.contains(control) &&
            control.name && !control.matches(":disabled") && !touched.has(control) && !picked.has(control);
    }

    function fillChoices(container, wrapper, solutions, threshold) {
        const options = wrapper.answerOptions;
        const multiple = wrapper.multipleAnswersAllowed;
        const controls = options.map((option) => option.getControl());
        if (!controls.length || !controls.every((input) => input instanceof HTMLInputElement &&
            input.type === (multiple ? "checkbox" : "radio") && input.value !== "-1" && !input.checked &&
            usable(input, container) && (multiple || input.name === controls[0].name) &&
            (multiple || !cleared.get(container)?.has(input.name)))) return;
        const exact = (anchor) => uniqueMatch(options, (option) => sameAnchor(anchor, option.getAnchor()));
        if (multiple) {
            // Each checkbox has its own yes/no statistics; do not infer combinations.
            if (new Set(controls).size !== controls.length) return;
            const counts = new Map();
            for (const solution of solutions) {
                const option = exact(solution?.anchor);
                if (option) counts.set(option, (counts.get(option) || 0) + 1);
            }
            for (const solution of solutions) {
                const option = exact(solution?.anchor);
                if (!option || counts.get(option) !== 1) continue;
                if (choose(solution, (data) => typeof data?.checked === "boolean" ? data.checked : null, threshold) !== true) continue;
                option.getControl().checked = true;
                picked.add(option.getControl());
            }
        } else if (controls.length >= 2 && solutions.length === 1) {
            const option = choose(solutions[0], (data) => exact(data?.anchor), threshold);
            if (!option) return;
            option.getControl().checked = true;
            picked.add(option.getControl());
        }
    }

    function fillSelect(container, wrapper, solutions, threshold, zeroIsBlank = false) {
        const select = wrapper.control;
        if (solutions.length !== 1 || !(select instanceof HTMLSelectElement) || select.multiple ||
            !usable(select, container)) return;
        // Matching and gapselect use Moodle's leading value="0" placeholder; Cloze can use 0 as an answer.
        const isBlank = (option) => option.value === "" || (zeroIsBlank && option.index === 0 && option.value === "0");
        const options = [...select.options];
        if (select.selectedIndex !== -1 && !isBlank(options[select.selectedIndex])) return;
        const valid = options.filter((option) => !isBlank(option));
        const winner = choose(solutions[0], (data) => typeof data === "string" && data.trim()
            ? uniqueMatch(valid, (option) => (option.innerText ?? option.text).trim() === data.trim()) : null, threshold);
        if (!winner || winner.matches(":disabled")) return;
        select.selectedIndex = winner.index;
        picked.add(select);
    }

    function fillText(container, wrapper, solutions, threshold) {
        const input = wrapper.control;
        if (solutions.length !== 1 || !(input instanceof HTMLInputElement) || input.type !== "text" ||
            input.readOnly || input.value !== "" || !usable(input, container)) return;
        const winner = choose(solutions[0], (data) => typeof data === "string" && data.trim() &&
            !/[\r\n]/.test(data) && (input.maxLength < 0 || data.length <= input.maxLength) ? data : null, threshold);
        if (winner === null) return;
        input.value = winner;
        picked.add(input);
    }

    function considerQuestion(question, solutions, threshold) {
        const container = question.containerElement;
        switch (question.__type) {
            case "multichoice": case "multichoiceset": case "truefalse":
                fillChoices(container, question.wrapper, solutions, threshold);
                break;
            case "shortanswer": case "numerical":
                fillText(container, question.wrapper, solutions, threshold);
                break;
            case "multianswer": case "gapfill": case "gapselect":
                for (const [index, field] of question.subquestions) {
                    const candidates = solutions.filter((solution) => solution?.anchor?.index === index &&
                        solution.anchor.__type === field.__type);
                    if (field.__type === "cb") fillSelect(container, field, candidates, threshold, question.__type === "gapselect");
                    else if (field.__type === "sa") fillText(container, field, candidates, threshold);
                    else if (field.__type === "mc_single" || field.__type === "mc_several") {
                        fillChoices(container, field, candidates.map((solution) => ({ ...solution, anchor: solution.anchor.anchor })), threshold);
                    }
                }
                break;
            case "match":
                for (const field of question.subquestions) {
                    const candidates = solutions.filter((solution) => uniqueMatch(question.subquestions,
                        (other) => sameAnchor(solution?.anchor, other.getAnchor())) === field);
                    fillSelect(container, field.wrapper, candidates, threshold, true);
                }
                break;
        }
    }

    async function consider(question, solutions) {
        try {
            const container = question.containerElement;
            if (!container?.matches(".que") || !Array.isArray(solutions) || !solutions.length) return;
            const attemptUrl = location.href;
            const quiz = SyncSharePlusSettings.getAttemptQuizUrl(attemptUrl, document.body);
            if (!quiz) return;
            const settings = await SyncSharePlusSettings.read();
            if (!settings.enabled || !settings.allowedQuizzes.includes(quiz) || location.href !== attemptUrl ||
                SyncSharePlusSettings.getAttemptQuizUrl(attemptUrl, document.body) !== quiz || !container.isConnected) return;
            // Direct assignments, like SyncShare's manual autofill: no synthetic events, autosave or submit.
            considerQuestion(question, solutions, settings.threshold);
        } catch {
            // An incompatible DOM or unavailable local storage must not affect SyncShare.
        }
    }

    return { consider };
})();
