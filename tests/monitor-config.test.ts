import assert from "node:assert/strict";
import { formatMonitorEnv, parseMonitorEnv } from "../src/lib/monitor-config";

const empty = {
  baseUrl: "",
  model: "",
  apiKey: "",
  fallbackBaseUrl: "",
  fallbackModel: "",
  fallbackApiKey: "",
  fallback2BaseUrl: "",
  fallback2Model: "",
  fallback2ApiKey: "",
};

const parsed = parseMonitorEnv([
  "# comment",
  'MONITOR_LLM_BASE_URL="https://api.example.com/v1"',
  "MONITOR_LLM_API_KEY='sk-secret-1234'",
  "MONITOR_LLM_MODEL=model-x",
  "MONITOR_LLM_FALLBACK_BASE_URL=https://fallback.example.com/v1",
  "MONITOR_LLM_FALLBACK_API_KEY=sk-fallback-5678",
  "MONITOR_LLM_FALLBACK_MODEL=model-y",
  "MONITOR_LLM_FALLBACK2_BASE_URL=https://fallback2.example.com/v1",
  "MONITOR_LLM_FALLBACK2_API_KEY=sk-fallback2-9012",
  "MONITOR_LLM_FALLBACK2_MODEL=model-z",
  "",
].join("\r\n"));
assert.deepEqual(parsed, {
  baseUrl: "https://api.example.com/v1",
  apiKey: "sk-secret-1234",
  model: "model-x",
  fallbackBaseUrl: "https://fallback.example.com/v1",
  fallbackApiKey: "sk-fallback-5678",
  fallbackModel: "model-y",
  fallback2BaseUrl: "https://fallback2.example.com/v1",
  fallback2ApiKey: "sk-fallback2-9012",
  fallback2Model: "model-z",
});

const text = formatMonitorEnv({
  baseUrl: "https://api.example.com/v1",
  model: "model-x",
  apiKey: "sk-abc",
  fallbackBaseUrl: "https://fallback.example.com/v1",
  fallbackModel: "model-y",
  fallbackApiKey: "sk-def",
  fallback2BaseUrl: "https://fallback2.example.com/v1",
  fallback2Model: "model-z",
  fallback2ApiKey: "sk-ghi",
});
assert.deepEqual(parseMonitorEnv(text), {
  baseUrl: "https://api.example.com/v1",
  model: "model-x",
  apiKey: "sk-abc",
  fallbackBaseUrl: "https://fallback.example.com/v1",
  fallbackModel: "model-y",
  fallbackApiKey: "sk-def",
  fallback2BaseUrl: "https://fallback2.example.com/v1",
  fallback2Model: "model-z",
  fallback2ApiKey: "sk-ghi",
});

assert.deepEqual(parseMonitorEnv(""), empty);
assert.deepEqual(
  parseMonitorEnv("MONITOR_LLM_BASE_URL=https://api.example.com/v1\nMONITOR_LLM_MODEL=model-x"),
  { ...empty, baseUrl: "https://api.example.com/v1", model: "model-x" },
);

console.log("monitor-config tests passed");
