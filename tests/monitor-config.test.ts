import assert from "node:assert/strict";
import { formatMonitorEnv, parseMonitorEnv } from "../src/lib/monitor-config";

const empty = {
  baseUrl: "",
  model: "",
  apiKey: "",
  fallbackBaseUrl: "",
  fallbackModel: "",
  fallbackApiKey: "",
};

const parsed = parseMonitorEnv([
  "# comment",
  'MONITOR_LLM_BASE_URL="https://api.example.com/v1"',
  "MONITOR_LLM_API_KEY='sk-secret-1234'",
  "MONITOR_LLM_MODEL=model-x",
  "MONITOR_LLM_FALLBACK_BASE_URL=https://fallback.example.com/v1",
  "MONITOR_LLM_FALLBACK_API_KEY=sk-fallback-5678",
  "MONITOR_LLM_FALLBACK_MODEL=model-y",
  "",
].join("\r\n"));
assert.deepEqual(parsed, {
  baseUrl: "https://api.example.com/v1",
  apiKey: "sk-secret-1234",
  model: "model-x",
  fallbackBaseUrl: "https://fallback.example.com/v1",
  fallbackApiKey: "sk-fallback-5678",
  fallbackModel: "model-y",
});

const text = formatMonitorEnv({
  baseUrl: "https://api.example.com/v1",
  model: "model-x",
  apiKey: "sk-abc",
  fallbackBaseUrl: "https://fallback.example.com/v1",
  fallbackModel: "model-y",
  fallbackApiKey: "sk-def",
});
assert.deepEqual(parseMonitorEnv(text), {
  baseUrl: "https://api.example.com/v1",
  model: "model-x",
  apiKey: "sk-abc",
  fallbackBaseUrl: "https://fallback.example.com/v1",
  fallbackModel: "model-y",
  fallbackApiKey: "sk-def",
});

assert.deepEqual(parseMonitorEnv(""), empty);
assert.deepEqual(
  parseMonitorEnv("MONITOR_LLM_BASE_URL=https://api.example.com/v1\nMONITOR_LLM_MODEL=model-x"),
  { ...empty, baseUrl: "https://api.example.com/v1", model: "model-x" },
);

console.log("monitor-config tests passed");
