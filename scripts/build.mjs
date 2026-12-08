#!/usr/bin/env node
import { cp, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const id = "lngijbnmdkejbgnkakeiapeppbpaapib";
const version = "2.24.1";
const config = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
const defaultPaths = ["chromium", "google-chrome"].map((browser) =>
    join(config, browser, "Default", "Extensions", id, `${version}_0`));
const dist = join(root, "dist");
const output = join(dist, "syncshare-plus");

function replaceOne(text, before, after) {
    const index = text.indexOf(before);
    if (index === -1 || index !== text.lastIndexOf(before)) {
        throw new Error(`Не найдено уникальное место для правки: ${before}`);
    }
    return text.slice(0, index) + after + text.slice(index + before.length);
}

async function findSource() {
    for (const path of process.argv[2] ? [resolve(process.argv[2])] : defaultPaths) {
        try {
            const manifest = JSON.parse(await readFile(join(path, "manifest.json"), "utf8"));
            return { path, manifest };
        } catch (error) {
            if (error.code !== "ENOENT") throw error;
        }
    }
    throw new Error(`SyncShare ${version} не найден. Передай путь к папке версии с manifest.json.`);
}

async function build() {
    if (process.argv.length > 3) throw new Error("Использование: node scripts/build.mjs [папка установленного расширения]");
    const { path, manifest } = await findSource();
    if (manifest.name !== "SyncShare" || manifest.version !== version || manifest.manifest_version !== 3) {
        throw new Error(`Ожидается оригинальная SyncShare ${version} (Manifest V3).`);
    }
    const attemptPath = "js/quiz_attempt.js";
    const entry = manifest.content_scripts.filter((item) => item.js?.includes(attemptPath));
    if (entry.length !== 1 || manifest.options_ui || manifest.options_page) {
        throw new Error("Неожиданная структура manifest.json; сборка отменена.");
    }

    const hook = "for(const n of e)t.handleSolution(n,this.magicButtonRegistry)";
    let bundle = replaceOne(await readFile(join(path, attemptPath), "utf8"), hook,
        `void SyncSharePlusAutoPick.consider(t,e);${hook}`);
    // Cloze and missing-word selects can lack the class expected by SyncShare.
    const select = 'select.select, select[name*="_sub"], select[name*="_p"]';
    for (const target of ["this.container", "n"]) {
        bundle = replaceOne(bundle, `${target}.querySelectorAll("select.select")`,
            `${target}.querySelectorAll(${JSON.stringify(select)})`);
    }
    const popupPath = manifest.action.default_popup;
    const popupSource = await readFile(join(path, popupPath), "utf8");
    const popup = replaceOne(replaceOne(popupSource,
        'class="d-flex justify-content-center"', 'class="d-flex flex-column align-items-center"'), '</div></body>',
        '</div><footer class="text-center pb-3 flex-shrink-0"><a href="../../addon/options.html" target="_blank" rel="noopener">Автовыбор (тренировка)</a></footer></body>');

    manifest.name = "SyncShare Plus";
    manifest.action.default_title = "SyncShare Plus";
    manifest.options_ui = { page: "addon/options.html", open_in_tab: true };
    entry[0].js.splice(entry[0].js.indexOf(attemptPath), 0, "addon/settings.js", "addon/auto-pick.js");
    // Use a separate unpacked ID and don't try to update it from the Web Store.
    delete manifest.key;
    delete manifest.update_url;

    await mkdir(dist, { recursive: true });
    const staging = await mkdtemp(join(dist, ".syncshare-plus-"));
    try {
        try {
            const previous = await lstat(output);
            if (!previous.isDirectory() || !(await lstat(join(output, ".syncshare-plus-build"))).isFile()) {
                throw new Error(`Отказ от замены чужой папки: ${output}`);
            }
        } catch (error) {
            if (error.code !== "ENOENT") throw error;
            // If the directory exists but the marker doesn't, it is not ours.
            if (error.path !== output) throw new Error(`Отказ от замены чужой папки: ${output}`);
        }
        await cp(path, staging, { recursive: true, filter: (source) => source !== join(path, "_metadata") });
        await cp(join(root, "addon"), join(staging, "addon"), { recursive: true });
        await writeFile(join(staging, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
        await writeFile(join(staging, attemptPath), bundle);
        await writeFile(join(staging, popupPath), popup);
        await writeFile(join(staging, ".syncshare-plus-build"), "Generated locally. Do not redistribute.\n");
        await rm(output, { recursive: true, force: true });
        await rename(staging, output);
    } finally {
        await rm(staging, { recursive: true, force: true });
    }
    console.log(`Готово: ${output}`);
}

build().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
