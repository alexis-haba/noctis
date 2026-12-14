export interface HandlerResult {
  /** Soirée à laquelle l'opération est rattachée (D28 : identité conservée après minuit). */
  nightId?: string | null;
  result: Record<string, unknown>;
}
