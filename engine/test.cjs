"use strict";

const playwright = require("@playwright/test");
const { isLoopbackUrl } = require("./project.cjs");

// Automatic UI guard for ordinary regression tests. Not an OS/network sandbox:
// the app server, Node processes and APIRequestContext are outside this route.
const test = playwright.test.extend({
    qaBrowserGuard: [async ({ context }, use, testInfo) => {
        if (testInfo.project.metadata?.qaMode === "live") {
            await use();
            return;
        }
        const handler = async route => {
            const url = route.request().url();
            if (/^https?:/i.test(url) && !isLoopbackUrl(url)) {
                await route.abort("blockedbyclient");
            } else {
                await route.continue();
            }
        };
        await context.route("**/*", handler);
        try {
            await use();
        } finally {
            await context.unroute("**/*", handler);
        }
    }, { auto: true }],
});

module.exports = { ...playwright, test };
