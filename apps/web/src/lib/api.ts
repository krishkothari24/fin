import { isLocal, localSession } from "./local";
import { hostedAuth } from "./supabase";
import { ApiRequestError, type ApiError } from "./api-error";

const BASE_URL = isLocal ? "/api" : import.meta.env.VITE_API_BASE_URL || "/api";

/** Dispatched whenever a request 401s so the auth layer can redirect to sign-in. */
export const UNAUTHORIZED_EVENT = "fin:unauthorized";

let deviceRequest: import("../ios/contract").Workspace["request"] | undefined;
export function setDeviceRequest(handler?: typeof deviceRequest) {
  deviceRequest = handler;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (import.meta.env.MODE === "ios") {
    if (!deviceRequest) throw new Error("Unlock your workspace.");
    return deviceRequest(init.method ?? "GET", path, init.body ? JSON.parse(String(init.body)) : {}) as Promise<T>;
  }
  const token = isLocal
    ? localSession()?.token
    : (await (await hostedAuth()).getSession()).data.session?.access_token;

  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    ...(isLocal
      ? ({ redirect: "error", mode: "same-origin", credentials: "omit", cache: "no-store" } as const)
      : {}),
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });

  // An in-flight request from a locked trial cannot sign out a later unlock.
  if (res.status === 401 && (!isLocal || localSession()?.token === token)) {
    window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT));
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiError | null;
    throw new ApiRequestError(
      body ?? {
        statusCode: res.status,
        error: res.statusText,
        message: "Something went wrong. Please try again.",
        path,
      },
    );
  }

  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

function buildQuery(params?: Record<string, string | number | boolean | undefined>) {
  if (!params) return "";
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

export const api = {
  get: <T>(path: string, params?: Record<string, string | number | boolean | undefined>) =>
    request<T>(`${path}${buildQuery(params)}`),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PATCH", body: body ? JSON.stringify(body) : undefined }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PUT", body: body ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
};
