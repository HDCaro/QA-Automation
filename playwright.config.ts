import { defineConfig } from "@playwright/test";

const { loadConfiguration } = require("./engine/configuration.cjs");

export default defineConfig(loadConfiguration());
