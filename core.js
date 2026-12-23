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

// The browser lets a page's relay script read and write local storage unless told not to. Ours
// never does, and what is there (the encrypted keys, each site's permissions) is not its business.
try {
  const shut = chrome.storage.local.setAccessLevel && chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  if (shut && shut.catch) shut.catch(() => {});
} catch (_) { /* Firefox has no such setting */ }

const AUTO_LOCK_ALARM = 'coaster-auto-lock';
const DEFAULT_AUTO_LOCK_MINUTES = 30; // 0 = when the browser closes
function resolveSettings(stored) {
  return { autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES, ...(stored || {}) };
}
