export class HttpError extends Error {
  readonly status: number;
  /** The provider's own error name, such as `invalid_grant` or `rateLimitExceeded`. */
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
  }

  get isTemporary(): boolean {
    return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500 || isRateLimit(this);
  }
}

export interface CallOptions {
  method?: string;
  token?: string;
  headers?: Record<string, string>;
  json?: unknown;
  form?: Record<string, string>;
  attempts?: number;
  /** How often to ask while the service says it is too much. It hasn't done anything then, so asking again is safe. */
  attemptsIfLimited?: number;
  onLimit?: () => void;
  /** Ask again after "not found" as well, since that can be a slip or mean "not yet". */
  retryMissing?: boolean;
  timeout?: number;
}

const FIRST_WAIT = 500;
const MAX_WAIT = 20_000;

/**
 * Fetches JSON and retries whatever is worth retrying. Every write Carryover makes carries
 * its own id, so sending one twice is harmless.
 */
export async function call<T>(url: string, options: CallOptions = {}): Promise<T> {
  const { attempts = 4, attemptsIfLimited = attempts } = options;
  for (let attempt = 1; ; attempt++) {
    const { result, error, wait } = await once<T>(url, options, attempt);
    if (!error) return result as T;
    const isLimited = isRateLimit(error);
    if (isLimited) options.onLimit?.();
    const mayPass = error.isTemporary || (options.retryMissing && error.status === 404);
    if (!mayPass || attempt >= (isLimited ? attemptsIfLimited : attempts) || wait > MAX_WAIT) throw error;
    await pause(wait);
  }
}

/** Tests turn WAIT_FACTOR down, so that nobody has to sit through the waiting. */
export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms * Number(process.env.WAIT_FACTOR ?? 1)));

async function once<T>(url: string, options: CallOptions, attempt: number): Promise<{ result?: T; error?: HttpError; wait: number }> {
  const headers: Record<string, string> = { accept: "application/json", ...options.headers };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  let body: string | undefined;
  if (options.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.json);
  } else if (options.form) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(options.form).toString();
  }

  const backoff = FIRST_WAIT * 2 ** (attempt - 1) * (0.75 + Math.random() / 2);
  try {
    const response = await fetch(url, { method: options.method ?? "GET", headers, body, cache: "no-store", signal: AbortSignal.timeout(options.timeout ?? 20_000) });
    const text = await response.text();
    if (response.ok) return { result: (text ? JSON.parse(text) : undefined) as T, wait: 0 };
    const asked = Number(response.headers.get("retry-after")) * 1000;
    return { error: explain(response.status, text), wait: asked > 0 ? asked : backoff };
  } catch (error) {
    return { error: new HttpError(0, "network", error instanceof Error ? error.message : String(error)), wait: backoff };
  }
}

interface ErrorBody {
  error?: string | { code?: string | number; message?: string; status?: string; errors?: { reason?: string }[] };
  error_description?: string;
}

function explain(status: number, text: string): HttpError {
  let body: ErrorBody = {};
  try {
    body = JSON.parse(text) as ErrorBody;
  } catch {
    // Gateways answer with HTML. The status says enough.
  }
  if (typeof body.error === "string") return new HttpError(status, body.error, body.error_description?.split(/\r?\n/)[0] ?? body.error);
  const code = body.error?.errors?.[0]?.reason ?? body.error?.code ?? body.error?.status ?? `http_${status}`;
  return new HttpError(status, String(code), body.error?.message ?? `The service answered ${status}`);
}

/** What goes into the log. A provider's error name says what went wrong where its message may only say "Bad Request". */
export function forLog(error: unknown): string {
  if (error instanceof HttpError) return `${error.status} ${error.code}: ${error.message}`;
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

export function isRateLimit(error: unknown): boolean {
  return error instanceof HttpError && (error.status === 429 || (error.status === 403 && /rateLimitExceeded/i.test(error.code)));
}
