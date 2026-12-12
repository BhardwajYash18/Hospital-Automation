function resolveApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL || "").trim().replace(/\/+$/, "");
  if (configured) {
    if (configured.endsWith("/api/v1")) return configured;
    if (configured.endsWith("/api")) return `${configured}/v1`;
    return `${configured}/api/v1`;
  }
  return import.meta.env.DEV ? "/api/v1" : "http://localhost:8000/api/v1";
}

export const API_BASE_URL = resolveApiBaseUrl();

export function resolveApiMediaUrl(pathOrUrl: string): string {
  if (!pathOrUrl) return "";
  if (pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://")) {
    return pathOrUrl;
  }
  const baseOrigin = API_BASE_URL.replace(/\/api\/v1\/?$/, "");
  return `${baseOrigin}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;
}

const TOKEN_KEY = "hospiq_access_token";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string, rememberMe: boolean): void {
  clearStoredToken();
  if (rememberMe) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    sessionStorage.setItem(TOKEN_KEY, token);
  }
}

export function clearStoredToken(): void {
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 500, code = "API_ERROR") {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function parseResponse<T>(response: Response): Promise<T> {
  let payload: Record<string, unknown> | null = null;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    payload = (await response.json()) as Record<string, unknown>;
  } else {
    const text = await response.text();
    payload = text ? { message: text } : null;
  }

  if (!response.ok) {
    const errObj = payload?.error as { message?: string; code?: string } | undefined;
    const message =
      errObj?.message ||
      (typeof payload?.detail === "string" ? payload.detail : null) ||
      (typeof payload?.message === "string" ? payload.message : null) ||
      `Request failed with status ${response.status}`;
    const code = errObj?.code || `HTTP_${response.status}`;
    throw new ApiError(message, response.status, code);
  }

  return payload as T;
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const token = getStoredToken();
  const headers = new Headers(options.headers || {});
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  try {
    const response = await fetch(`${API_BASE_URL}${normalizedPath}`, {
      ...options,
      headers,
    });
    return await parseResponse<T>(response);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(
      "Unable to reach the HOSPIQ AI FastAPI backend on port 8000.",
      0,
      "NETWORK_ERROR"
    );
  }
}

export function apiGetJson<T>(path: string): Promise<T> {
  return apiRequest<T>(path, { method: "GET" });
}

export function apiPostJson<T>(path: string, body: unknown = {}): Promise<T> {
  return apiRequest<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function apiPatchJson<T>(path: string, body: unknown = {}): Promise<T> {
  return apiRequest<T>(path, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function apiPostForm<T>(
  path: string,
  formData: FormData,
  signal?: AbortSignal
): Promise<T> {
  return apiRequest<T>(path, {
    method: "POST",
    body: formData,
    signal,
  });
}
