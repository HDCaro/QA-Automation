"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { test } = require("node:test");
const { readProject, makePlan, linkProject, assertProjectLink, isLoopbackUrl } = require("../engine/project.cjs");
const { ENGINE_ROOT, configuration, exactPathPattern, loadConfiguration, runDirectory } = require("../engine/configuration.cjs");
const { parseCommand, createRunId } = require("../scripts/qa.cjs");

function fixture(t, edit = () => {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "qa-core-"));
    t.after(() => {
        const link = path.join(root, "qa", "node_modules", "qa-automation");
        if (fs.existsSync(link) && fs.lstatSync(link).isSymbolicLink()) fs.unlinkSync(link);
        fs.rmSync(root, { recursive: true, force: true });
    });
    const qa = path.join(root, "qa");
    fs.mkdirSync(path.join(qa, "tests", "analytics"), { recursive: true });
    fs.writeFileSync(path.join(qa, "tests", "smoke.spec.ts"), "");
    fs.writeFileSync(path.join(qa, "tests", "analytics", "reach.spec.ts"), "");
    fs.writeFileSync(path.join(qa, "tests", "analytics", "notes.md"), "");
    const manifest = {
        schemaVersion: 1, projectId: "demo-project", baseURL: "http://127.0.0.1:8000/",
        suites: {
            smoke: { mode: "offline", path: "smoke.spec.ts" },
            reach: { mode: "live", path: "analytics" },
        },
    };
    edit(manifest, root);
    if (manifest !== null) fs.writeFileSync(path.join(qa, "project.json"), JSON.stringify(manifest));
    return root;
}

test("default plan selects only offline suites", t => {
    const root = fixture(t);
    const plan = makePlan({ projectRoot: root });
    assert.deepEqual(plan.suites, ["smoke"]);
    assert.deepEqual(plan.browsers, ["chromium"]);
    assert.equal(plan.files.length, 1);
    assert.equal(plan.project.baseURL, "http://127.0.0.1:8000/");
});

test("live needs explicit suite, approval and exactly one browser", t => {
    const root = fixture(t);
    for (const options of [
        { suite: "reach" }, { live: true }, { suite: "smoke", live: true },
        { suite: "reach", live: true, browser: "both" }, { suite: "unknown" },
    ]) {
        assert.throws(() => makePlan({ projectRoot: root, ...options }));
    }
    const live = makePlan({ projectRoot: root, suite: "reach", live: true, browser: "edge" });
    assert.deepEqual(live.suites, ["reach"]);
    assert.deepEqual(live.browsers, ["edge"]);
    assert.equal(live.files.length, 1);
    assert.match(live.files[0], /reach\.spec\.ts$/);
});

test("rejects overlap between live and offline suites", t => {
    const root = fixture(t, manifest => { manifest.suites.smoke.path = "analytics"; });
    assert.throws(() => readProject(root), /multiple suites/);
});

test("rejects traversal, absolute paths, missing and empty suites", t => {
    for (const bad of ["../smoke.spec.ts", "C:/temp/test.spec.ts", "/tmp/test.spec.ts", "missing", "analytics/notes.md"]) {
        const root = fixture(t, manifest => { manifest.suites.smoke.path = bad; });
        assert.throws(() => readProject(root));
    }
});

test("rejects invalid manifest and external base URL", t => {
    for (const mutate of [
        m => { m.schemaVersion = 2; }, m => { m.projectId = "../x"; },
        m => { m.projectId = "con"; }, m => { m.baseURL = "https://example.com/"; },
        m => { m.baseURL = "http://user:secret@localhost:8000/"; },
        m => { m.baseURL = "http://localhost/?a=1"; },
        m => { m.suites.smoke.mode = "automatic"; },
        m => { m.extra = "unknown"; },
    ]) {
        const root = fixture(t, mutate);
        assert.throws(() => readProject(root));
    }
});

test("loopback URL policy is precise", () => {
    for (const allowed of ["http://localhost:8000/", "https://127.0.0.1/", "http://[::1]:9000/"]) {
        assert.equal(isLoopbackUrl(allowed), true);
    }
    for (const banned of ["https://localhost.example.com/", "http://127.0.0.1@evil.test/",
        "http://user:pw@localhost/", "ftp://localhost/", "bad"]) {
        assert.equal(isLoopbackUrl(banned), false);
    }
});

test("link is explicit, idempotent and resolves the actual central module", t => {
    const root = fixture(t);
    const project = readProject(root);
    assert.throws(() => assertProjectLink(project, ENGINE_ROOT), /link/);
    const link = linkProject(root, ENGINE_ROOT);
    assert.equal(linkProject(root, ENGINE_ROOT), link);
    assert.doesNotThrow(() => assertProjectLink(project, ENGINE_ROOT));
    const resolved = createRequire(path.join(project.testRoot, "smoke.spec.ts")).resolve("qa-automation/test");
    assert.equal(fs.realpathSync(resolved), fs.realpathSync(path.join(ENGINE_ROOT, "engine", "test.cjs")));
});

test("ESM import condition resolves the same engine's ESM bridge", t => {
    const root = fixture(t);
    const project = readProject(root);
    linkProject(root, ENGINE_ROOT);
    const result = spawnSync(process.execPath, [
        "--input-type=module", "--eval", 'console.log(import.meta.resolve("qa-automation/test"))',
    ], { cwd: project.testRoot, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    const resolved = result.stdout.trim();
    assert.equal(resolved, pathToFileURL(path.join(ENGINE_ROOT, "engine", "test.mjs")).href);
});

test("link never replaces an existing unrelated directory", t => {
    const root = fixture(t);
    const existing = path.join(root, "qa", "node_modules", "qa-automation");
    fs.mkdirSync(existing, { recursive: true });
    fs.writeFileSync(path.join(existing, "keep.txt"), "unchanged");
    assert.throws(() => linkProject(root, ENGINE_ROOT), /points elsewhere/);
    assert.equal(fs.readFileSync(path.join(existing, "keep.txt"), "utf8"), "unchanged");
});

test("link refuses an existing qa/node_modules symlink", t => {
    const root = fixture(t);
    const modules = path.join(root, "qa", "node_modules");
    const other = path.join(root, "different");
    fs.mkdirSync(other);
    fs.symlinkSync(other, modules, process.platform === "win32" ? "junction" : "dir");
    t.after(() => { if (fs.existsSync(modules)) fs.unlinkSync(modules); });
    assert.throws(() => linkProject(root, ENGINE_ROOT), /real directory/);
    assert.deepEqual(fs.readdirSync(other), []);
});

test("config selects exact files and browser channels; no automated retries", t => {
    const root = fixture(t);
    const plan = makePlan({ projectRoot: root, browser: "both", headed: true });
    const config = configuration(plan, createRunId());
    assert.equal(config.workers, 1);
    assert.equal(config.retries, 0);
    assert.equal(config.forbidOnly, true);
    assert.equal(config.use.headless, false);
    assert.equal(config.use.screenshot, "only-on-failure");
    assert.equal(config.use.trace, "retain-on-failure");
    assert.equal(config.use.serviceWorkers, "block");
    assert.deepEqual(config.projects.map(p => p.name), ["chromium", "edge"]);
    assert.equal(config.projects[1].use.channel, "msedge");
    assert.equal(config.projects[0].metadata.qaMode, "offline");
    assert.equal(config.testMatch[0].test(plan.files[0]), true);
    assert.equal(config.testMatch[0].test(path.join(plan.project.testRoot, "analytics", "reach.spec.ts")), false);
    assert.equal(config.reporter[1][0], "html");
    assert.equal(config.reporter[2][0], "json");
});

test("live config deliberately stops on its first failure", t => {
    const root = fixture(t);
    const plan = makePlan({ projectRoot: root, suite: "reach", live: true });
    const config = configuration(plan, createRunId());
    assert.equal(config.maxFailures, 1);
    assert.equal(config.projects[0].metadata.qaMode, "live");
    assert.equal(config.retries, 0);
    assert.equal(config.workers, 1);
    assert.equal(config.timeout, 600_000);
});

test("exact matcher accepts native and normalized separators, not nearby paths", () => {
    const file = String.raw`C:\Projects\QA (demo)\smoke.spec.ts`;
    const matcher = exactPathPattern(file);
    assert.equal(matcher.test(file), true);
    assert.equal(matcher.test(file.replaceAll("\\", "/")), true);
    assert.equal(matcher.test(file + ".bak"), false);
});

test("unique run directory and safe editor defaults", () => {
    const first = createRunId();
    const second = createRunId();
    assert.notEqual(first, second);
    assert.notEqual(runDirectory("demo", first), runDirectory("demo", second));
    assert.throws(() => runDirectory("demo", "../escape"));
    assert.throws(() => runDirectory("../escape", first));
    const config = loadConfiguration({});
    assert.equal(config.projects.length, 2);
    assert(config.outputDir.endsWith(path.join("qa-automation", "editor", "test-results")));
});

test("CLI rejects unknown options and preserves absolute project paths", () => {
    const command = parseCommand(["run", "--project", ENGINE_ROOT, "--suite", "smoke", "--browser", "edge"]);
    assert.equal(command.projectRoot, ENGINE_ROOT);
    assert.equal(command.browser, "edge");
    assert.throws(() => parseCommand(["run", "--retries", "10"]));
    assert.throws(() => parseCommand(["link", "--live"]));
    assert.throws(() => parseCommand(["link"]));
});
