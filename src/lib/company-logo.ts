/**
 * Which logo a printout carries.
 *
 * The logo belongs to the company, not to the account that happened to set it: a rep prints invoices
 * in the street from his own phone and must get the shop's logo without setting anything up. The
 * per-account value is only kept as the source the company logo is first carried over from, so an
 * owner who set a logo before this change does not lose it.
 */
export function effectiveLogoPath(
  companyLogo: string | null | undefined,
  userLogo: string | null | undefined,
): string | null {
  const company = (companyLogo ?? "").trim();
  if (company) return company;
  const own = (userLogo ?? "").trim();
  return own || null;
}

/**
 * Whether an account's own logo should be promoted to the company: the company has none yet and this
 * account has one. The database decides who may write it — the update policy allows the owner and a
 * manager only — so this is a request, not a permission check.
 */
export function shouldCarryOverLogo(
  companyLogo: string | null | undefined,
  userLogo: string | null | undefined,
): boolean {
  return !(companyLogo ?? "").trim() && !!(userLogo ?? "").trim();
}
