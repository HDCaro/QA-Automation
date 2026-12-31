"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { spawnSync } = require("node:child_process");
const { ENGINE_ROOT } = require("../engine/configuration.cjs");
const { linkProject } = require("../engine/project.cjs");

function runExternalFixture(moduleType) {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), "qa-external-"));
    const link = path.join(project, "qa", "node_modules", "qa-automation");
    try {
        fs.cpSync(path.join(ENGINE_ROOT, "examples", "demo-project", "qa"), path.join(project, "qa"), {
            recursive: true,
            filter: source => path.basename(source) !== "node_modules",
        });
        fs.writeFileSync(path.join(project, "package.json"), JSON.stringify({ private: true, type: moduleType }));
        linkProject(project, ENGINE_ROOT);
        const fromProject = createRequire(path.join(project, "qa", "tests", "demo.spec.ts"));
        const actual = fs.realpathSync(fromProject.resolve("qa-automation/test"));
        const expected = fs.realpathSync(path.join(ENGINE_ROOT, "engine", "test.cjs"));
        if (actual !== expected) throw new Error("External project did not resolve the central package.");
        console.log("External project (" + moduleType + ") resolves central engine:", actual);
        const result = spawnSync(process.execPath, [
            path.join(ENGINE_ROOT, "scripts", "qa.cjs"), "run",
            "--project", project, "--suite", "smoke", "--browser", "chromium",
        ], { cwd: project, stdio: "inherit" });
        if (result.error) throw result.error;
        return result.status ?? 1;
    } finally {
        // Remove only our link; cleanup never traverses the engine.
        if (fs.existsSync(link) && fs.lstatSync(link).isSymbolicLink()) fs.unlinkSync(link);
        fs.rmSync(project, { recursive: true, force: true });
    }
}

try {
    const commonjs = runExternalFixture("commonjs");
    process.exitCode = commonjs === 0 ? runExternalFixture("module") : commonjs;
} catch (error) {
    console.error("External fixture:", error.message);
    process.exitCode = 1;
}
