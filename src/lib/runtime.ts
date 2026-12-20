import { AsyncLocalStorage } from "node:async_hooks";
export const runs = new AsyncLocalStorage<{ signal: AbortSignal; id: string; oidc?: string }>();
export const runSignal = () => runs.getStore()?.signal;
