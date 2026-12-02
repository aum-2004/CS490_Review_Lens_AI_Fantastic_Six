import type { Config } from "jest";
import nextJest from "next/jest.js";

const createJestConfig = nextJest({
  dir: "./",
});

const config: Config = {
  clearMocks: true,
  modulePathIgnorePatterns: ["<rootDir>/review-pr", "<rootDir>/.next/"],
  collectCoverageFrom: [
    "src/**/*.{ts,tsx}",
    "scripts/**/*.ts",
    "!src/**/*.d.ts",
    "!src/app/layout.tsx",
  ],
  coverageProvider: "v8",
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/src/$1",
    // marked (S3-018 renderer test) exports only an ES module; Jest loads its UMD build instead.
    "^marked$": "<rootDir>/node_modules/marked/lib/marked.umd.js",
  },
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  testEnvironment: "jsdom",
  testMatch: ["<rootDir>/tests/unit/**/*.test.{ts,tsx}"],
};

export default createJestConfig(config);
