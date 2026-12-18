<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules (المندوب sales-rep app)

- Every business table carries `user_id` (default `auth.uid()`) with owner-only RLS; never add shared/anon policies — each account sees only its own data.
- Invoice save, delete and backup restore go through the `save_invoice`, `delete_invoice`, `restore_backup` database functions so numbering, party creation and stock updates stay atomic.
- Stock direction lives in one place per side: `invoice_stock_sign()` in SQL and `stockSign()` in `src/lib/accounting.ts`; keep them identical.
- All app pages live under `src/routes/_authenticated/` (client-only, sign-in required); client reads use the browser client with react-query `queryOptions` in `src/lib/data.ts`.
- Google Drive backup runs only in server functions (`src/lib/backup.functions.ts`) through the connector gateway; files go to the Drive app-data folder tagged with the owner's user id, and restore refuses files of other accounts.
- Printing uses the browser print dialog and PDFs are rendered client-side (html-to-image + jsPDF); there is no native Bluetooth module on the web.
- UI is Arabic RTL, mobile-first (max-w-lg); colors come only from tokens in `src/styles.css`.
- **Version code:** every pull request that changes app code also raises `android-apk/VERSION_CODE` by one and sets `android-apk/VERSION_NAME` to match, in the same PR. Android refuses an APK whose code is not above the one already on the phone («الحزمة تبدو غير صالحة»), and the build refuses to run when the code is not above every code in `android-apk/version-history.txt` or the release tags. `android-apk/build.sh` writes the number into `android/app/build.gradle`; never type it there by hand.
