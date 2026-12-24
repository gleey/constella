import assert from "node:assert/strict";
import { formatMonitorEnv, parseMonitorEnv } from "../src/lib/monitor-config";

const parsed = parseMonitorEnv([
  "# comment",
  'MONITOR_LLM_BASE_URL="https://api.example.com/v1"',
  "MONITOR_LLM_API_KEY='sk-secret-1234'",
  "MONITOR_LLM_MODEL=model-x",
  "",
].join("\r\n"));
assert.deepEqual(parsed, {
  baseUrl: "https://api.example.com/v1",
  apiKey: "sk-secret-1234",
  model: "model-x",
});

const text = formatMonitorEnv({ baseUrl: "https://api.example.com/v1", model: "model-x", apiKey: "sk-abc" });
assert.deepEqual(parseMonitorEnv(text), {
  baseUrl: "https://api.example.com/v1",
  model: "model-x",
  apiKey: "sk-abc",
});
assert.deepEqual(parseMonitorEnv(""), { baseUrl: "", model: "", apiKey: "" });

console.log("monitor-config tests passed");
