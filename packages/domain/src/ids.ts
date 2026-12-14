/** Identifiants : UUIDv7 générés à la saisie (D12). */
export const UUIDV7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const isUuidV7 = (s: string) => UUIDV7_RE.test(s);
/** Instant de création encodé dans un UUIDv7 (48 premiers bits). */
export const uuidV7Time = (id: string) => new Date(parseInt(id.slice(0, 8) + id.slice(9, 13), 16));
