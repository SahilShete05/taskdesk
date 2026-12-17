export type Check = { what: string; url: string; auth: string; method?: string; body?: string; headers?: Record<string, string>; slack?: boolean; forbiddenOk?: boolean; restrictedOk?: boolean };
export type Verdict = { ok: boolean | null; detail: string };
export function checkFor(service: string, name: string, value: string, file?: Record<string, unknown>): Check | null;
export function headersFor(c: Check, value: string): Record<string, string>;
export function verdict(c: Check, status: number, j: unknown): Verdict;
export function unreachable(c: Check, e: unknown): Verdict;
