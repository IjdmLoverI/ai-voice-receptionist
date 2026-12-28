export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { needsAdminPassword } = await import("@/server/access");
  if (needsAdminPassword(process.env)) {
    console.warn(
      "[receptionist] Live keys are set but ADMIN_PASSWORD is not: settings can't be changed, and the dashboard (names, phone numbers, transcripts) is open to anyone who can reach it.",
    );
  }
}
