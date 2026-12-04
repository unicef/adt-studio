// The existing Staging workflow sets APP_VERSION to <version>-beta-pr-<number>.
// Keep this experiment enabled only for the Add Book PR and explicit local builds.
export function renderDecisionPreviewEnabled(env = process.env) {
  return env.VITE_STAGING_RENDER_DECISION === "1" || /^\d+\.\d+\.\d+-beta-pr-1276$/.test(env.APP_VERSION ?? "");
}
