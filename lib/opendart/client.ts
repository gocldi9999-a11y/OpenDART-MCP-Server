import { AsyncLocalStorage } from "node:async_hooks";
import { checkResponse, OpenDartNetworkError } from "./errors";

const BASE_URL = "https://opendart.fss.or.kr/api";
// Vercel 함수는 60초(vercel.json maxDuration)에 강제 종료된다. 재시도까지 합친 전체 대기시간이
// 그 안에 끝나야 Bad Gateway 대신 원인이 담긴 오류 메시지가 돌아간다.
//   JSON:   15s x 3회 + 1s + 2s = 48s
//   원문(zip): 25s x 2회 + 1s     = 51s
const DEFAULT_TIMEOUT = 15000;
const BINARY_TIMEOUT = 25000;
const DEFAULT_RETRIES = 2;
const BINARY_RETRIES = 1;
const RETRY_DELAYS = [1000, 2000, 4000];

// The connection URL's ?opendart_key= must stay scoped to its own request.
// A module-level variable outlives the request on a reused (Fluid compute)
// instance, so one user's key would serve another user's tool calls, and
// concurrent requests would overwrite each other's key.
const requestContext = new AsyncLocalStorage<{ apiKey?: string }>();

export function runWithRequestApiKey<T>(apiKey: string | null | undefined, fn: () => T): T {
  return requestContext.run({ apiKey: apiKey || undefined }, fn);
}

export function getRequestApiKey(): string | undefined {
  return requestContext.getStore()?.apiKey;
}

export function resolveApiKey(toolParamKey?: string): string {
  const key = toolParamKey || getRequestApiKey() || process.env.OPENDART_API_KEY;
  if (!key) {
    throw new Error(
      "[OpenDART] API key required. Get one at https://opendart.fss.or.kr/ and append ?opendart_key=YOUR_KEY to the MCP server URL, or pass api_key to the tool. / " +
      "API 키가 필요합니다. https://opendart.fss.or.kr/ 에서 발급 후 MCP 서버 URL 끝에 ?opendart_key=발급키 를 붙이거나, 도구의 api_key 인자로 넘기세요."
    );
  }
  return key;
}

interface FetchOptions {
  timeout?: number;
  retries?: number;
  endpoint?: string;
}

async function fetchWithRetry(
  url: string,
  options: FetchOptions = {}
): Promise<Response> {
  const { timeout = DEFAULT_TIMEOUT, retries = DEFAULT_RETRIES, endpoint = "unknown" } = options;
  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
      if (response.status === 429 || response.status >= 500) {
        lastError = new OpenDartNetworkError("http", endpoint, attempt + 1, retries + 1, response.status);
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt]));
          continue;
        }
      }
      return response;
    } catch (err) {
      if (err instanceof DOMException && (err.name === "TimeoutError" || err.name === "AbortError")) {
        lastError = new OpenDartNetworkError("timeout", endpoint, attempt + 1, retries + 1);
      } else if (err instanceof TypeError) {
        lastError = new OpenDartNetworkError("network", endpoint, attempt + 1, retries + 1);
      } else {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt]));
      }
    }
  }
  throw lastError || new Error("Request failed after retries");
}

export async function getJson(
  endpoint: string,
  params: Record<string, string>,
  apiKey: string
): Promise<Record<string, unknown>> {
  const url = new URL(`${BASE_URL}/${endpoint}.json`);
  url.searchParams.set("crtfc_key", apiKey);
  for (const [k, v] of Object.entries(params)) {
    if (v) url.searchParams.set(k, v);
  }

  const response = await fetchWithRetry(url.toString(), {
    timeout: DEFAULT_TIMEOUT,
    retries: DEFAULT_RETRIES,
    endpoint,
  });
  if (!response.ok) {
    throw new OpenDartNetworkError("http", endpoint, 1, 1, response.status);
  }

  const data = await response.json() as { status: string; message: string; [key: string]: unknown };
  checkResponse(data, endpoint);
  return data;
}

export async function getBinary(
  endpoint: string,
  params: Record<string, string>,
  apiKey: string
): Promise<ArrayBuffer> {
  const url = new URL(`${BASE_URL}/${endpoint}.xml`);
  url.searchParams.set("crtfc_key", apiKey);
  for (const [k, v] of Object.entries(params)) {
    if (v) url.searchParams.set(k, v);
  }

  const response = await fetchWithRetry(url.toString(), {
    timeout: BINARY_TIMEOUT,
    retries: BINARY_RETRIES,
    endpoint,
  });
  if (!response.ok) {
    throw new OpenDartNetworkError("http", endpoint, 1, 1, response.status);
  }

  return response.arrayBuffer();
}
