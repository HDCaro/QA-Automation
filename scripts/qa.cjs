#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { parseArgs } = require("node:util");
const { spawnSync } = require("node:child_process");
const { makePlan, linkProject, assertProjectLink } = require("../engine/project.cjs");
const { ENGINE_ROOT, RUN_ENV, runDirectory } = require("../engine/configuration.cjs");

const HELP = [
    "QA Automation Engine",
    "  npm run qa -- link --project C:\\Projects\\MyProject",
    "  npm run qa -- run [--project PATH] [--suite NAME] [--browser chromium|edge|both]",
    "                 [--headed] [--list] [--live]",
    "Without a suite, run all offline suites only. Live requires one explicitly named live suite.",
].join("\n");

function parseCommand(args) {
    const [command, ...rest] = args;
    if (!command || command === "--help" || command === "help") return { command: "help" };
    if (!["link", "run"].includes(command)) throw new Error("Unknown command: " + command);
    const options = { project: { type: "string" } };
    if (command === "run") {
        Object.assign(options, {
            suite: { type: "string" },
            browser: { type: "string", default: "chromium" },
            live: { type: "boolean", default: false },
            headed: { type: "boolean", default: false },
            list: { type: "boolean", default: false },
        });
    }
    const { values } = parseArgs({ args: rest, options, strict: true, allowPositionals: false });
    if (command === "link" && !values.project) throw new Error("Link requires --project PATH.");
    const { project, ...flags } = values;
    return { command, projectRoot: path.resolve(project || ENGINE_ROOT), ...flags };
}

function createRunId() {
    return new Date().toISOString().replace(/[-:.]/g, "") + "-" + randomUUID().slice(0, 8);
}

function writeReceipt(directory, value) {
    fs.writeFileSync(path.join(directory, "run.json"), JSON.stringify(value, null, 2) + "\n", "utf8");
}

function runTests(request) {
    const plan = makePlan(request);
    assertProjectLink(plan.project, ENGINE_ROOT);
    const runId = createRunId();
    const directory = runDirectory(plan.project.id, runId);
    fs.mkdirSync(path.dirname(directory), { recursive: true });
    fs.mkdirSync(directory); // refuse to overwrite a prior run
    const receipt = {
        runId, project: plan.project.id, suites: plan.suites, browsers: plan.browsers,
        mode: plan.live ? "live" : "offline", listOnly: plan.list, headed: plan.headed,
        startedAt: new Date().toISOString(), status: "RUNNING",
    };
    writeReceipt(directory, receipt);
    console.log("QA run:", runId, "| Project:", plan.project.id, "| Suites:", plan.suites.join(", "));
    console.log("Mode:", receipt.mode, "| Browsers:", plan.browsers.join(", "));
    console.log("Artifacts:", directory);
    const cli = path.join(ENGINE_ROOT, "node_modules", "@playwright", "test", "cli.js");
    let result;
    try {
        if (!fs.existsSync(cli)) throw new Error("Playwright is not installed. Run npm ci in the engine.");
        const args = [cli, "test", "--config", path.join(ENGINE_ROOT, "playwright.config.ts")];
        if (plan.list) args.push("--list");
        result = spawnSync(process.execPath, args, {
            cwd: ENGINE_ROOT,
            stdio: "inherit",
            env: { ...process.env, [RUN_ENV]: JSON.stringify({ ...request, runId }) },
        });
        if (result.error) throw result.error;
    } catch (error) {
        writeReceipt(directory, { ...receipt, status: "ERROR", finishedAt: new Date().toISOString() });
        throw error;
    }
    const exitCode = Number.isInteger(result.status) ? result.status : 1;
    const status = exitCode === 0 ? (plan.list ? "LISTED" : "PASS") : "FAIL";
    writeReceipt(directory, { ...receipt, status, exitCode, finishedAt: new Date().toISOString() });
    console.log("QA result:", status);
    if (!plan.list) console.log("HTML report:", path.join(directory, "html", "index.html"));
    return exitCode;
}

function main(argv = process.argv.slice(2)) {
    const request = parseCommand(argv);
    if (request.command === "help") {
        console.log(HELP);
        return 0;
    }
    if (request.command === "link") {
        const link = linkProject(request.projectRoot, ENGINE_ROOT);
        console.log(link ? "QA engine link: " + link : "Engine project uses its own package.");
        return 0;
    }
    return runTests(request);
}

if (require.main === module) {
    try {
        process.exitCode = main();
    } catch (error) {
        console.error("QA Automation:", error.message);
        process.exitCode = 1;
    }
}

module.exports = { parseCommand, createRunId, main };
