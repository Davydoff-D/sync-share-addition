import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";

const [settingsCode, pickerCode] = await Promise.all(
    ["settings", "auto-pick"].map((name) => readFile(new URL(`../addon/${name}.js`, import.meta.url), "utf8")),
);
const quizUrl = "https://moodle.example/lms/mod/quiz/view.php?id=42";
const attemptUrl = "https://moodle.example/lms/mod/quiz/attempt.php?attempt=99&cmid=42";

class Element {
    closest(selector) { return this[selector] ?? null; }
}
class Radio extends Element {
    type = "radio";
    name = "q99:1_answer";
    value = "0";
    checked = false;
    disabled = false;
    maxLength = -1;
    matches(selector) { return selector === ":disabled" && this.disabled; }
}
class Select extends Element {
    name = "q99:1_sub1";
    selectedIndex = 0;
    constructor(labels, placeholder = "") {
        super();
        this.options = ["Choose…", ...labels].map((text, index) => ({
            text, index, value: index ? String(placeholder === "0" ? index : index - 1) : placeholder,
            matches: () => false,
        }));
    }
    matches() { return false; }
}

function setup(config = {}) {
    const listeners = new Map();
    const location = { href: attemptUrl };
    const document = {
        body: { id: "page-mod-quiz-attempt", classList: ["course-7", "cmid-42"] },
        addEventListener: (name, handler) => listeners.set(name, handler),
    };
    let saved = { enabled: true, threshold: 70, allowedQuizzes: [quizUrl], ...config };
    const storage = { get: async (key) => ({ [key]: saved }) };
    const context = createContext({ document, location, URL, Element, HTMLInputElement: Radio, HTMLSelectElement: Select,
        chrome: { storage: { local: storage } } });
    runInContext(settingsCode, context);
    runInContext(pickerCode, context);
    const settings = runInContext("SyncSharePlusSettings", context);
    const picker = runInContext("SyncSharePlusAutoPick", context);
    const controls = [new Radio(), new Radio()];
    const container = { isConnected: true, matches: (s) => s === ".que", contains: (el) => controls.includes(el) };
    const form = { id: "responseform", contains: (el) => el === container };
    const anchors = [["Один"], ["Два"]];
    function attach(control) {
        control.form = form;
        control[".que"] = container;
        return control;
    }
    controls.forEach(attach);
    const question = {
        __type: "multichoice",
        containerElement: container,
        wrapper: {
            multipleAnswersAllowed: false,
            answerOptions: controls.map((control, i) => ({ getControl: () => control, getAnchor: () => anchors[i] })),
        },
    };
    return {
        settings, picker, question, controls, container, anchors, listeners, document, location, storage, attach,
        consider: (solutions = result()) => picker.consider(question, solutions),
        checked: () => controls.map((control) => control.checked),
        setSaved: (value) => { saved = value; },
    };
}

function result(one = 3, two = 7) {
    return [{
        suggestions: [{ data: { anchor: ["Один"] }, confidence: 1 }],
        submissions: [{ data: { anchor: ["Один"] }, count: one }, { data: { anchor: ["Два"] }, count: two }],
    }];
}

test("takes submissions, not suggestions, and accepts an exact threshold", async () => {
    const quiz = setup();
    await quiz.consider();
    assert.deepEqual(quiz.checked(), [false, true]);
});

test("does not fill at a higher threshold, with a tie, or without submission data", async () => {
    const high = setup({ threshold: 71 });
    await high.consider();
    assert.deepEqual(high.checked(), [false, false]);
    const quiz = setup({ threshold: 1 });
    for (const response of [result(5, 5), [{ suggestions: result()[0].suggestions }], [...result(), ...result()]]) {
        await quiz.consider(response);
        assert.deepEqual(quiz.checked(), [false, false]);
    }
});

test("skips malformed counts, mismatches and ambiguous anchors", async () => {
    const quiz = setup();
    for (const count of ["7", -1, 0, NaN, 1.5, Number.MAX_SAFE_INTEGER]) {
        await quiz.consider(result(3, count));
        assert.deepEqual(quiz.checked(), [false, false]);
    }
    const unknown = result();
    unknown[0].submissions[0].data.anchor = ["Несовпадение"];
    await quiz.consider(unknown);
    assert.deepEqual(quiz.checked(), [false, false]);
    const duplicate = result();
    duplicate[0].submissions[0].data.anchor = ["Два"];
    await quiz.consider(duplicate);
    assert.deepEqual(quiz.checked(), [false, false]);
    quiz.anchors[0] = ["Два"];
    await quiz.consider([{ submissions: [result()[0].submissions[1]] }]);
    assert.deepEqual(quiz.checked(), [false, false]);
});

test("requires enabled settings and an exact allowlist match", async () => {
    for (const config of [{ enabled: false }, { enabled: "true" }, { allowedQuizzes: [] },
        { allowedQuizzes: [quizUrl.replace("id=42", "id=7")] },
        { allowedQuizzes: [quizUrl.replace("/lms/", "/other/")] },
        { allowedQuizzes: [quizUrl.replace("https://", "http://")] }, { threshold: 0 }]) {
        const quiz = setup(config);
        await quiz.consider();
        assert.deepEqual(quiz.checked(), [false, false]);
    }
    const quiz = setup();
    quiz.setSaved(undefined);
    await quiz.consider();
    assert.deepEqual(quiz.checked(), [false, false]);
    quiz.storage.get = async () => { throw new Error("storage unavailable"); };
    await quiz.consider();
    assert.deepEqual(quiz.checked(), [false, false]);
});

test("validates exact quiz URLs and fails closed without a reliable module ID", () => {
    const { settings, document } = setup();
    assert.equal(settings.normalizeQuizUrl(`${quizUrl}&foo=bar#section`), quizUrl);
    assert.equal(settings.normalizeQuizUrl(attemptUrl), quizUrl);
    assert.equal(settings.normalizeQuizUrl(attemptUrl + "&page=2"), quizUrl);
    for (const url of [attemptUrl.replace("&cmid=42", ""), attemptUrl.replace("attempt=99&", ""),
        attemptUrl + "&cmid=42", attemptUrl + "&attempt=99", attemptUrl.replace("attempt.php", "review.php"),
        "file:///mod/quiz/view.php?id=42", quizUrl + "&id=42", quizUrl.replace("id=42", "id=-1")]) {
        assert.equal(settings.normalizeQuizUrl(url), null);
    }
    assert.equal(settings.getAttemptQuizUrl(attemptUrl, document.body), quizUrl);
    assert.equal(settings.getAttemptQuizUrl(attemptUrl.replace("&cmid=42", ""), document.body), quizUrl);
    for (const url of [attemptUrl.replace("attempt.php", "review.php"), attemptUrl.replace("cmid=42", "cmid=7"),
        attemptUrl + "&cmid=42", attemptUrl + "&attempt=100"]) {
        assert.equal(settings.getAttemptQuizUrl(url, document.body), null);
    }
    const noClass = { ...document.body, classList: [] };
    assert.equal(settings.getAttemptQuizUrl(attemptUrl, noClass), quizUrl);
    assert.equal(settings.getAttemptQuizUrl(attemptUrl.replace("&cmid=42", ""), noClass), null);
    assert.equal(settings.getAttemptQuizUrl(attemptUrl, { ...noClass, classList: ["cmid-42", "cmid-7"] }), null);
    assert.equal(settings.getAttemptQuizUrl(attemptUrl, { ...document.body, id: "page-mod-quiz-review" }), null);
});

test("picks on the attempt page when its URL is the allowlist entry", async () => {
    const quiz = setup({ allowedQuizzes: [attemptUrl] });
    quiz.document.body.classList = ["course-7"];
    await quiz.consider();
    assert.deepEqual(quiz.checked(), [false, true]);
});

test("preserves a previously checked answer and skips disabled or unsupported controls", async () => {
    const quiz = setup();
    quiz.controls[0].checked = true;
    await quiz.consider();
    assert.deepEqual(quiz.checked(), [true, false]);
    quiz.controls[0].checked = false;
    quiz.controls[0].disabled = true;
    await quiz.consider();
    assert.deepEqual(quiz.checked(), [false, false]);
    quiz.controls[0].disabled = false;
    quiz.question.wrapper.multipleAnswersAllowed = true;
    await quiz.consider();
    assert.deepEqual(quiz.checked(), [false, false]);
});

test("does not refill a user-cleared question or repeat an automatic selection", async () => {
    const quiz = setup();
    quiz.listeners.get("change")({ target: quiz.controls[0] });
    await quiz.consider();
    assert.deepEqual(quiz.checked(), [false, false]);
    const cleared = setup();
    const clearButton = new Element();
    clearButton[".qtype_multichoice_clearchoice"] = clearButton;
    const blank = cleared.attach(new Radio());
    blank.value = "-1";
    clearButton.querySelector = () => blank;
    cleared.listeners.get("click")({ target: clearButton });
    await cleared.consider();
    assert.deepEqual(cleared.checked(), [false, false]);
    const picked = setup();
    await picked.consider();
    picked.controls[1].checked = false;
    await picked.consider();
    assert.deepEqual(picked.checked(), [false, false]);
});

test("rechecks user interaction and page identity after the asynchronous storage read", async () => {
    const quiz = setup();
    const pending = quiz.consider();
    quiz.listeners.get("input")({ target: quiz.controls[0] });
    await pending;
    assert.deepEqual(quiz.checked(), [false, false]);
    const changed = setup();
    const inFlight = changed.consider();
    changed.location.href = attemptUrl.replace("attempt=99", "attempt=100");
    await inFlight;
    assert.deepEqual(changed.checked(), [false, false]);
});

test("uses saved settings at response time rather than at page load", async () => {
    const quiz = setup();
    quiz.setSaved({ enabled: false, threshold: 70, allowedQuizzes: [quizUrl] });
    await quiz.consider();
    assert.deepEqual(quiz.checked(), [false, false]);
    quiz.setSaved({ enabled: true, threshold: 70, allowedQuizzes: [quizUrl] });
    await quiz.consider();
    assert.deepEqual(quiz.checked(), [false, true]);
});

function cloze(labels, type = "multianswer") {
    const quiz = setup();
    const controls = labels.map((options) => quiz.attach(new Select(options, type === "gapselect" ? "0" : "")));
    quiz.controls.push(...controls);
    quiz.question.__type = type;
    quiz.question.subquestions = new Map(controls.map((control, i) => [i + 1, { __type: "cb", control }]));
    return { quiz, controls };
}

const dropdown = (index, ...data) => ({
    anchor: { index, __type: "cb" },
    submissions: data.map(([value, count, correctness]) => ({ data: value, count, correctness })),
});

test("fills Cloze dropdowns independently, preserving filled and manually cleared fields", async () => {
    const { quiz, controls } = cloze([["had known", "knew"], ["for", "since"], ["when", "while"], ["much", "many"]]);
    controls[1].selectedIndex = 2;
    quiz.listeners.get("change")({ target: controls[2] });
    await quiz.consider([dropdown(1, ["knew", 8, 0], ["had known", 2, 2]),
        dropdown(2, ["for", 9], ["since", 1]), dropdown(3, ["while", 10]), dropdown(4, ["many", 10])]);
    assert.deepEqual(controls.map((control) => control.selectedIndex), [1, 2, 0, 2]);
});

test("handles the Moodle gapselect placeholder but does not replace an actual Cloze value of 0", async () => {
    const gap = cloze([["had known", "knew"]], "gapselect");
    assert.equal(gap.controls[0].options[0].value, "0");
    await gap.quiz.consider([dropdown(1, ["knew", 10])]);
    assert.equal(gap.controls[0].selectedIndex, 2);
    const normal = cloze([["had known", "knew"]]);
    normal.controls[0].selectedIndex = 1;
    assert.equal(normal.controls[0].options[1].value, "0");
    await normal.quiz.consider([dropdown(1, ["knew", 10])]);
    assert.equal(normal.controls[0].selectedIndex, 1);
});

test("skips ambiguous options, conflicting correctness, and known incorrect winners", async () => {
    const { quiz, controls } = cloze([["same", "same"], ["one", "two"], ["one", "two"], ["one", "two"]]);
    await quiz.consider([dropdown(1, ["same", 10, 2]), dropdown(2, ["one", 8, 2], ["two", 2, 2]),
        dropdown(3, ["one", 8, 0], ["two", 2]), dropdown(4, ["three", 10])]);
    assert.deepEqual(controls.map((control) => control.selectedIndex), [0, 0, 0, 0]);
});

test("matches rows by anchor and writes a confirmed short answer", async () => {
    const { quiz, controls } = cloze([["A", "B"], ["C", "D"]]);
    quiz.question.__type = "match";
    quiz.question.subquestions = controls.map((control, i) => ({ wrapper: { control }, getAnchor: () => [`row ${i}`] }));
    await quiz.consider([{ anchor: ["row 1"], suggestions: [{ data: "D", correctness: 2 }] },
        { anchor: ["row 0"], submissions: [{ data: "A", count: 10 }] }]);
    assert.deepEqual(controls.map((control) => control.selectedIndex), [1, 2]);
    const text = quiz.controls[0];
    text.type = "text";
    text.value = "";
    quiz.question.__type = "shortanswer";
    quiz.question.wrapper = { control: text };
    await quiz.consider([{ suggestions: [{ data: "had known", correctness: 2 }] }]);
    assert.equal(text.value, "had known");
});

test("uses independent checkbox statistics without changing a manually answered group", async () => {
    const quiz = setup();
    quiz.question.wrapper.multipleAnswersAllowed = true;
    quiz.controls.forEach((control) => { control.type = "checkbox"; });
    const answers = [{ anchor: ["Один"], submissions: [{ data: { checked: true }, count: 9 },
        { data: { checked: false }, count: 1 }] },
    { anchor: ["Два"], submissions: [{ data: { checked: false }, count: 9 }, { data: { checked: true }, count: 1 }] }];
    quiz.controls[1].checked = true;
    await quiz.consider(answers);
    assert.deepEqual(quiz.checked(), [false, true]);
    quiz.controls[1].checked = false;
    await quiz.consider(answers);
    assert.deepEqual(quiz.checked(), [true, false]);
});
