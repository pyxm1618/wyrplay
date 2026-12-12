const SENSITIVE_KEY =
  /(?:authorization|cookie|email|password|secret|token|api[_-]?key|session|checkouturl|signature|private[_-]?key|buyer|customer|payment[_-]?card|card[_-]?(?:number|details)|ip(?:address)?)/i;

function redactValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value;

  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }

  if (typeof value !== "object") return value;

  if (seen.has(value)) return "[CIRCULAR]";
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, seen));
  }

  const output: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value)) {
    output[key] = SENSITIVE_KEY.test(key) ? "[REDACTED]" : redactValue(nested, seen);
  }
  return output;
}

export function redactForLogging(value: unknown): unknown {
  return redactValue(value, new WeakSet<object>());
}

const SAFE_ERROR_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const SAFE_ERROR_CODE = /^[A-Za-z0-9_.-]{1,32}$/;

function extractSafeErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const directCode = (error as { code?: unknown }).code;
  if (typeof directCode === "string" && SAFE_ERROR_CODE.test(directCode)) {
    return directCode;
  }
  const cause = (error as { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    const causeCode = (cause as { code?: unknown }).code;
    if (typeof causeCode === "string" && SAFE_ERROR_CODE.test(causeCode)) {
      return causeCode;
    }
  }
  return undefined;
}

/**
 * Produces a bounded, non-sensitive error summary for database and request failure logs.
 * Never retains raw error.message, SQL query text, bind parameters, or stack traces.
 */
export function summarizeErrorForLogging(error: unknown): {
  readonly errorType: string;
  readonly errorCode?: string;
} {
  const rawName = error instanceof Error ? error.name : undefined;
  const errorType = rawName && SAFE_ERROR_NAME.test(rawName) ? rawName : "UnknownError";
  const errorCode = extractSafeErrorCode(error);
  return errorCode ? { errorType, errorCode } : { errorType };
}
