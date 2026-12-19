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

export class ApiError extends Error {
  constructor(readonly status: number) {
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
