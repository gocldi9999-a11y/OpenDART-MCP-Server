// 국내 공공 금융데이터(ECOS·FISIS·공공데이터포털) 공통 HTTP 유틸
// 키는 Vercel 환경변수로만 받는다. 이 저장소는 공개 저장소이므로 키를 코드에 넣지 않는다.

// 재시도 포함 60초(Vercel maxDuration) 안에 끝나도록: 15s x 3회 + 0.8s + 1.6s = 47.4s
const DEFAULT_TIMEOUT = 15000;
const RETRY_DELAYS = [800, 1600, 3200];

export type EnvKeyName = "ECOS_API_KEY" | "FISIS_API_KEY" | "DATA_GO_KR_API_KEY";

const ENV_LABEL: Record<EnvKeyName, string> = {
  ECOS_API_KEY: "한국은행 ECOS",
  FISIS_API_KEY: "금감원 FISIS",
  DATA_GO_KR_API_KEY: "공공데이터포털(data.go.kr)",
};

export function requireEnvKey(name: EnvKeyName): string {
  const v = process.env[name];
  if (!v) {
    throw new Error(
      `[${ENV_LABEL[name]}] 환경변수 ${name} 가 설정되지 않았습니다. Vercel 프로젝트 Settings > Environment Variables 에 추가 후 재배포하세요.`
    );
  }
  return v.trim();
}

export class SourceError extends Error {
  constructor(source: string, message: string) {
    super(`[${source}] ${message}`);
    this.name = "SourceError";
  }
}

// 응답 본문(text)을 그대로 돌려준다. JSON 파싱은 호출부에서 — 일부 API는 오류를 XML로 준다.
export async function fetchText(
  url: string,
  source: string,
  opts: { timeout?: number; retries?: number } = {}
): Promise<{ status: number; text: string }> {
  const { timeout = DEFAULT_TIMEOUT, retries = 2 } = opts;
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(timeout) });
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        lastErr = new SourceError(source, `HTTP ${res.status}`);
        await sleep(RETRY_DELAYS[attempt]);
        continue;
      }
      return { status: res.status, text: await res.text() };
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await sleep(RETRY_DELAYS[attempt]);
    }
  }
  const msg =
    lastErr instanceof DOMException && lastErr.name === "TimeoutError"
      ? `응답 시간 초과(${timeout / 1000}초)`
      : lastErr instanceof Error
        ? lastErr.message
        : String(lastErr);
  throw new SourceError(source, `요청 실패: ${msg}`);
}

export function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

// 동시 실행 개수를 제한해 순서대로 결과를 돌려준다.
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}
