// Short names for the shared modules, and the default settings. Loaded before the files that
// use them, and after the modules themselves.

const KS = self.SidecarKeystore;
const PERMS = self.SidecarPermissions;
const SIGNER = self.SidecarSigner;
const BUDGETS = self.SidecarBudgets;
const NWC = self.SidecarNWC;
const POLICY = self.SidecarSigningPolicy;
const RELAX = self.SidecarRelax;
const KINDS = self.SidecarKindGrants;
const BASELINE = self.SidecarBaseline;
const ZAPREQ = self.SidecarZapRequests;
const DEFAULT_RELAYS = self.SidecarRelayPolicy.DEFAULT_RELAYS;

const AUTO_LOCK_ALARM = 'coaster-auto-lock';
const DEFAULT_AUTO_LOCK_MINUTES = 30; // 0 = when the browser closes
function resolveSettings(stored) {
  return { autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES, ...(stored || {}) };
}

// Coaster has no translations yet. Without this, a browser in another language would get
// English words with that language's numbers and direction. Remove it with the first locale file.
async function keepEnglish() {
  const s = (await sget('sidecar_settings')).sidecar_settings || {};
  if (!s.language) await sset({ sidecar_settings: { ...s, language: 'en' } });
}
