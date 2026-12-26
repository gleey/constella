export interface MonitorConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
  fallbackBaseUrl: string;
  fallbackModel: string;
  fallbackApiKey: string;
  fallback2BaseUrl: string;
  fallback2Model: string;
  fallback2ApiKey: string;
}

const KEY_BASE_URL = "MONITOR_LLM_BASE_URL";
const KEY_MODEL = "MONITOR_LLM_MODEL";
const KEY_API_KEY = "MONITOR_LLM_API_KEY";
const KEY_FALLBACK_BASE_URL = "MONITOR_LLM_FALLBACK_BASE_URL";
const KEY_FALLBACK_MODEL = "MONITOR_LLM_FALLBACK_MODEL";
const KEY_FALLBACK_API_KEY = "MONITOR_LLM_FALLBACK_API_KEY";
const KEY_FALLBACK2_BASE_URL = "MONITOR_LLM_FALLBACK2_BASE_URL";
const KEY_FALLBACK2_MODEL = "MONITOR_LLM_FALLBACK2_MODEL";
const KEY_FALLBACK2_API_KEY = "MONITOR_LLM_FALLBACK2_API_KEY";

function unquote(value: string): string {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1);
    }
  }
  return value;
}

export function parseMonitorEnv(text: string): MonitorConfig {
  const values: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    values[trimmed.slice(0, eq).trim()] = unquote(trimmed.slice(eq + 1).trim());
  }
  return {
    baseUrl: values[KEY_BASE_URL] || "",
    model: values[KEY_MODEL] || "",
    apiKey: values[KEY_API_KEY] || "",
    fallbackBaseUrl: values[KEY_FALLBACK_BASE_URL] || "",
    fallbackModel: values[KEY_FALLBACK_MODEL] || "",
    fallbackApiKey: values[KEY_FALLBACK_API_KEY] || "",
    fallback2BaseUrl: values[KEY_FALLBACK2_BASE_URL] || "",
    fallback2Model: values[KEY_FALLBACK2_MODEL] || "",
    fallback2ApiKey: values[KEY_FALLBACK2_API_KEY] || "",
  };
}

export function formatMonitorEnv(config: MonitorConfig): string {
  return [
    `${KEY_BASE_URL}=${config.baseUrl}`,
    `${KEY_API_KEY}=${config.apiKey}`,
    `${KEY_MODEL}=${config.model}`,
    `${KEY_FALLBACK_BASE_URL}=${config.fallbackBaseUrl}`,
    `${KEY_FALLBACK_API_KEY}=${config.fallbackApiKey}`,
    `${KEY_FALLBACK_MODEL}=${config.fallbackModel}`,
    `${KEY_FALLBACK2_BASE_URL}=${config.fallback2BaseUrl}`,
    `${KEY_FALLBACK2_API_KEY}=${config.fallback2ApiKey}`,
    `${KEY_FALLBACK2_MODEL}=${config.fallback2Model}`,
    "",
  ].join("\n");
}
