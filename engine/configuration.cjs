"use strict";

const path = require("node:path");
const { makePlan, assertProjectLink } = require("./project.cjs");

const ENGINE_ROOT = path.resolve(__dirname, "..");
const RUN_ENV = "QA_AUTOMATION_RUN";
const RUN_ID = /^[0-9]{8}T[0-9]{9}Z-[a-f0-9]{8}$/;
const ARTIFACTS = "artifacts";

function exactPathPattern(file) {
    const parts = file.split(/[\\/]/).map(segment => segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return new RegExp("^" + parts.join("[\\\\/]") + "$", process.platform === "win32" ? "i" : "");
}

function runDirectory(projectId, runId) {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(projectId)) throw new Error("Invalid project ID.");
    if (runId !== "editor" && !RUN_ID.test(runId)) throw new Error("Invalid run ID.");
    return path.join(ENGINE_ROOT, ARTIFACTS, projectId, runId);
}

function configuration(plan, runId) {
    const output = runDirectory(plan.project.id, runId);
    return {
        testDir: plan.project.testRoot,
        testMatch: plan.files.map(exactPathPattern),
        outputDir: path.join(output, "test-results"),
        fullyParallel: false,
        workers: 1,
        retries: 0,
        forbidOnly: true,
        maxFailures: plan.live ? 1 : 0,
        timeout: plan.live ? 600_000 : 60_000,
        expect: { timeout: plan.live ? 30_000 : 10_000 },
        reporter: plan.list ? [["list"]] : [
            ["list"],
            ["html", { outputFolder: path.join(output, "html"), open: "never" }],
            ["json", { outputFile: path.join(output, "results.json") }],
        ],
        use: {
            ...(plan.project.baseURL ? { baseURL: plan.project.baseURL } : {}),
            headless: !plan.headed,
            screenshot: "only-on-failure",
            trace: "retain-on-failure",
            video: "off",
            serviceWorkers: "block",
            actionTimeout: 15_000,
            navigationTimeout: plan.live ? 480_000 : 30_000,
        },
        projects: plan.browsers.map(browser => ({
            name: browser,
            metadata: { qaMode: plan.live ? "live" : "offline" },
            use: { browserName: "chromium", ...(browser === "edge" ? { channel: "msedge" } : {}) },
        })),
    };
}

function loadConfiguration(env = process.env) {
    const run = env[RUN_ENV] ? JSON.parse(env[RUN_ENV]) : {
        projectRoot: ENGINE_ROOT, browser: "both", runId: "editor",
    };
    const plan = makePlan(run);
    assertProjectLink(plan.project, ENGINE_ROOT);
    return configuration(plan, run.runId);
}

module.exports = { ENGINE_ROOT, RUN_ENV, runDirectory, configuration, loadConfiguration, exactPathPattern };
