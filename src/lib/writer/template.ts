import type { WriterContext } from "./context";
import { catalogue, renderPlan } from "./claims";
export function templateNote(ctx: WriterContext) {
  return renderPlan(catalogue(ctx));
}
