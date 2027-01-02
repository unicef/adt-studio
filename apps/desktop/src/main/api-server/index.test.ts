import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
const fork = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({ utilityProcess: { fork } }));
vi.mock("./paths", () => ({ resolvePaths: () => ({ root: "/app", serverPath: "/app/api/server.mjs", booksDir: "/books", promptsDir: "/app/prompts", configPath: "/app/config.yaml", webAssetsDir: "/app/assets/adt" }) }));
vi.mock("./wait-ready", () => ({ waitForApiReady: async () => ({ port: 12345 }) }));
vi.mock("../services/debug-info", () => ({ pushDebugLog: () => {} }));
import { startApiServer, stopApiServer } from "./index";
afterEach(() => { stopApiServer(); vi.unstubAllEnvs(); fork.mockReset(); });
it("launches the API with the explicit Electron host and configured asset directory", async () => {
  vi.stubEnv("ADT_ENVIRONMENT", "untrusted-parent-value");
  vi.stubEnv("ADT_RESOURCES_ZIP", "/inherited-obsolete.zip");
  const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn() });
  fork.mockReturnValue(child);
  await startApiServer();
  expect(fork).toHaveBeenCalledTimes(1);
  expect(fork.mock.calls[0][2].env).toMatchObject({ ADT_ENVIRONMENT: "electron", WEB_ASSETS_DIR: "/app/assets/adt" });
  expect(fork.mock.calls[0][2].env.ADT_RESOURCES_ZIP).toBe("/inherited-obsolete.zip");
});
