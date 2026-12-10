/** The audience for first-party Citame app access tokens (ADR 0033). */
export const appResource = (base: string) => `${base.replace(/\/+$/, "")}/api/auth/app`;
