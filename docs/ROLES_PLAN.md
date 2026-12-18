# Company and rep roles: BUILT (migration 20261201140000_company_roles.sql)
Status: built and tested on real Postgres. Confirmed by the owner (2026-12-01): a rep sees the company-wide catalog (products, customers, suppliers) but ONLY their own invoices, payments and expenses; every report, statement, balance and aging figure a rep sees is computed from those own rows only (enforced by RLS, so there is no client-side leak path). Note: a shared customer's opening balance is a static field on the customer record and shows in each rep's own statement for that customer. Invites use join codes (no e-mail sender needed). Original plan below.

Today every account is one company/one user, isolated by RLS (user_id = auth.uid()).
To add reps under a company without breaking isolation:
1. Table `companies(id, owner_id, name)` and `company_members(company_id, user_id, role)` where role is owner | manager | rep.
2. Add `company_id` to all business tables; RLS: member of the company, and for role = rep only rows where `created_by = auth.uid()`.
3. Invoice numbers per company with a rep prefix (e.g. R1-00001) so reps never collide.
4. Owner invites reps by e-mail from Settings. Needs an e-mail sender (backend secret) the owner must configure.
Decision needed from the owner: can a rep see company-wide stock and customers, or only their own?
