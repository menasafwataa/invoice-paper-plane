/**
 * Egyptian Tax Authority (ETA) e-invoice: PLACEHOLDER ONLY. Not active.
 * Needs the company's own ETA portal registration and credentials, which only the owner can create.
 * Required later: client id/secret (kept server-side, never in the app), tax registration number,
 * activity code, branch id, and an e-signature token/certificate. See docs/ETA_PLAN.md.
 */
export const ETA = {
  enabled: false,
  environment: "preprod" as "preprod" | "prod",
  taxRegistrationNumber: "", // رقم التسجيل الضريبي
  activityCode: "",
  branchId: "0",
} as const;
