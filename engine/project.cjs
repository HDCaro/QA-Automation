"use strict";

const fs = require("node:fs");
const path = require("node:path");

const NAME = /^[a-z][a-z0-9-]{0,63}$/;
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const SPEC = /\.(?:spec|test)\.ts$/;
const BROWSERS = new Set(["chromium", "edge", "both"]);

function fail(message) {
    throw new Error(message);
}

function realDirectory(directory) {
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) fail("Expected a real directory: " + directory);
    return directory;
}

function exists(entry) {
    try {
        fs.lstatSync(entry);
        return true;
    } catch (error) {
        if (error.code === "ENOENT") return false;
        throw error;
    }
}

function assertObject(value, keys, label) {
    if (!value || typeof value !== "object" || Array.isArray(value)) fail("Invalid " + label);
    for (const key of Object.keys(value)) {
        if (!keys.includes(key)) fail("Unknown " + label + " field: " + key);
    }
}

function validName(value) {
    return typeof value === "string" && NAME.test(value) && !WINDOWS_DEVICE.test(value);
}

function isLoopbackUrl(value) {
    try {
        const url = new URL(value);
        return (url.protocol === "http:" || url.protocol === "https:") &&
            ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
            !url.username && !url.password;
    } catch {
        return false;
    }
}

function validateBaseURL(value) {
    if (value === undefined) return undefined;
    if (typeof value !== "string" || !isLoopbackUrl(value)) {
        fail("baseURL must be an HTTP(S) loopback URL without credentials.");
    }
    const url = new URL(value);
    if (url.search || url.hash) fail("baseURL must not contain a query or fragment.");
    return url.href;
}

function suiteEntry(testRoot, relative) {
    if (typeof relative !== "string") fail("Suite path must be a relative path.");
    const segments = relative.split("/");
    if (!segments.length || segments.some(s => !/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(s))) {
        fail("Invalid suite path: " + relative);
    }
    let entry = testRoot;
    for (const segment of segments) {
        entry = path.join(entry, segment);
        if (fs.lstatSync(entry).isSymbolicLink()) fail("Suite symlinks are not supported: " + relative);
    }
    return entry;
}

function specFiles(entry) {
    const stat = fs.lstatSync(entry);
    if (stat.isSymbolicLink()) fail("Suite symlinks are not supported: " + entry);
    if (stat.isFile()) {
        return SPEC.test(path.basename(entry)) ? [entry] : [];
    }
    if (!stat.isDirectory()) fail("Invalid test entry: " + entry);
    return fs.readdirSync(entry, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name))
        .flatMap(child => specFiles(path.join(entry, child.name)));
}

function readSuites(value, testRoot) {
    if (!value || typeof value !== "object" || Array.isArray(value) || !Object.keys(value).length) {
        fail("At least one named suite is required.");
    }
    const seen = new Set();
    const suites = new Map();
    for (const [name, spec] of Object.entries(value)) {
        if (!validName(name) || name === "all") fail("Invalid suite name: " + name);
        assertObject(spec, ["path", "mode"], "suite");
        if (!["offline", "live"].includes(spec.mode)) fail("Invalid suite mode: " + name);
        const files = specFiles(suiteEntry(testRoot, spec.path));
        if (!files.length) fail("No TypeScript spec files in suite: " + name);
        for (const file of files) {
            const key = process.platform === "win32" ? file.toLowerCase() : file;
            if (seen.has(key)) fail("A test file belongs to multiple suites: " + file);
            seen.add(key);
        }
        suites.set(name, { name, mode: spec.mode, files });
    }
    return suites;
}

function readProject(projectRoot) {
    const root = fs.realpathSync(path.resolve(projectRoot));
    const qaRoot = realDirectory(path.join(root, "qa"));
    const testRoot = realDirectory(path.join(qaRoot, "tests"));
    const manifestPath = path.join(qaRoot, "project.json");
    const stat = fs.lstatSync(manifestPath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024) fail("Invalid project manifest.");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8").replace(/^\uFEFF/, ""));
    assertObject(manifest, ["schemaVersion", "projectId", "baseURL", "suites"], "project manifest");
    if (manifest.schemaVersion !== 1 || !validName(manifest.projectId)) fail("Invalid manifest version or project ID.");
    return {
        root, qaRoot, testRoot, id: manifest.projectId,
        baseURL: validateBaseURL(manifest.baseURL),
        suites: readSuites(manifest.suites, testRoot),
    };
}

function makePlan({ projectRoot, suite, browser = "chromium", live = false, headed = false, list = false }) {
    const project = readProject(projectRoot);
    if (!BROWSERS.has(browser)) fail("Choose chromium, edge or both.");
    if ([live, headed, list].some(value => typeof value !== "boolean")) fail("Invalid run flags.");
    const selected = suite === undefined
        ? [...project.suites.values()].filter(item => item.mode === "offline")
        : [project.suites.get(suite)];
    if (!selected.length || selected.some(item => !item)) fail("No matching suite; choose a declared suite.");
    if (live && (!suite || selected[0].mode !== "live")) fail("--live requires one explicitly named live suite.");
    if (!live && selected.some(item => item.mode === "live")) fail("Live suites require --live.");
    if (live && browser === "both") fail("Use one browser per live run; no duplicate live requests.");
    return {
        project, suites: selected.map(item => item.name),
        files: selected.flatMap(item => item.files),
        browsers: browser === "both" ? ["chromium", "edge"] : [browser],
        live, headed, list,
    };
}

function samePath(first, second) {
    return path.relative(fs.realpathSync(first), fs.realpathSync(second)) === "";
}

function projectLinkPath(project) {
    return path.join(project.qaRoot, "node_modules", "qa-automation");
}

function assertProjectLink(project, engineRoot) {
    if (samePath(project.root, engineRoot)) return;
    const modules = path.dirname(projectLinkPath(project));
    if (!exists(modules)) fail("Project has no engine link. Run the explicit link command first.");
    realDirectory(modules);
    const link = projectLinkPath(project);
    if (!exists(link) || !fs.lstatSync(link).isSymbolicLink() || !samePath(link, engineRoot)) {
        fail("Project engine link is missing or points elsewhere. Run the explicit link command first.");
    }
}

function linkProject(projectRoot, engineRoot) {
    const project = readProject(projectRoot);
    if (samePath(project.root, engineRoot)) return null;
    const link = projectLinkPath(project);
    const modules = path.dirname(link);
    if (!exists(modules)) fs.mkdirSync(modules);
    realDirectory(modules);
    if (exists(link)) {
        assertProjectLink(project, engineRoot);
        return link;
    }
    fs.symlinkSync(fs.realpathSync(engineRoot), link, process.platform === "win32" ? "junction" : "dir");
    assertProjectLink(project, engineRoot);
    return link;
}

module.exports = { readProject, makePlan, isLoopbackUrl, linkProject, assertProjectLink };
