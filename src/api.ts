export interface BankRules {
  sec: number;
  roundsPer: number;
  allowSkip: boolean;
  skipCap: number;
  skipPenalty: boolean;
  foulPenalty: boolean;
}

export interface BankTextResponse {
  text?: unknown;
  title?: unknown;
  subtitle?: unknown;
  rules?: Partial<BankRules> | null;
}

export interface AccountResponse {
  user: { username: string };
  bank?: { slug?: string; name?: string };
}

export interface AuthResponse {
  token: string;
  user?: { username: string };
  bank?: { slug?: string; name?: string };
  error?: string;
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly serverError?: string) {
    super(`Request failed with status ${status}`);
    this.name = "ApiError";
  }
}

const BANK_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,31}$/i;

export function bankApiUrl(bank: string): string {
  if (!BANK_SLUG_PATTERN.test(bank)) throw new TypeError("Invalid bank slug");
  return "/api/text?b=" + encodeURIComponent(bank);
}

export async function fetchBankText(bank: string): Promise<BankTextResponse> {
  const response = await fetch(bankApiUrl(bank), { cache: "no-store" });
  if (!response.ok) throw new ApiError(response.status);
  return response.json();
}

export async function saveBankText(
  bank: string,
  token: string,
  payload: { text: string; title: string; subtitle: string; rules: BankRules },
): Promise<void> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(bankApiUrl(bank), {
    method: "PUT",
    headers,
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new ApiError(response.status);
}

export async function fetchConfig(): Promise<{ invite?: boolean }> {
  const response = await fetch("/api/config", { cache: "no-store" });
  if (!response.ok) throw new ApiError(response.status);
  return response.json();
}

export async function authenticate(
  mode: "login" | "signup",
  payload: { username: string; password: string; code?: string },
): Promise<AuthResponse> {
  const path = mode === "login" ? "/api/login" : "/api/signup";
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await response.json().catch(() => ({}))) as Partial<AuthResponse>;
  if (!response.ok) throw new ApiError(response.status, typeof data.error === "string" ? data.error : undefined);
  return data as AuthResponse;
}

export async function fetchCurrentUser(token: string): Promise<AccountResponse> {
  const response = await fetch("/api/me", {
    cache: "no-store",
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new ApiError(response.status);
  return response.json();
}

export async function submitReport(report: unknown): Promise<void> {
  const response = await fetch("/api/report", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(report),
  });
  if (!response.ok) throw new ApiError(response.status);
}

export async function logout(token: string): Promise<void> {
  const response = await fetch("/api/logout", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new ApiError(response.status);
}
