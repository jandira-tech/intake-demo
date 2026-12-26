// Demo mode: without ADMIN_TOKEN nobody can read stored intakes (backend/auth.ts), so
// storing a visitor's submission would keep personal data no one may use. The Worker then
// validates submissions and stores nothing. No D1 or model imports: testable offline.

/** True when submissions should be stored: only when an admin can read them back. */
export function persistenceEnabled(token: string | undefined): boolean {
  return (token ?? "").trim() !== "";
}
