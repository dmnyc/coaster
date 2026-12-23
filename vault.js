// The vault: every account's key and wallet connection in one password-encrypted file.
//
// THE FORMAT IS SIDECAR'S, version 1, and has to stay that way: a vault written by either
// extension restores in the other.
//
//   file    = { version: 1, exportedAt, kdf, iv, ct }          PBKDF2 -> AES-GCM
//   payload = { version: 1, exportedAt, accounts: [
//               { pubkey, npub, name, picture, nsec, nwc } ] }  nwc is null without a wallet
//
// Fields this version does not know are ignored, so Sidecar can add to the payload
// without breaking a restore here.
(function (root) {
  'use strict';

  const VERSION = 1;
  const MIN_PASSWORD = 8;
  // The file says how much work its own password takes. Bound it, or a hostile file could
  // hang the panel.
  const MAX_ITERATIONS = 10000000;

  function fail(code, message) {
    const e = new Error(message);
    e.code = code;
    return e;
  }

  async function seal(accounts, password) {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
      throw fail('weak-password', 'Use a password of at least 8 characters.');
    }
    if (!Array.isArray(accounts) || !accounts.length) throw fail('empty', 'There are no accounts to export.');
    const C = root.SidecarCrypto;
    const exportedAt = new Date().toISOString();
    const payload = {
      version: VERSION,
      exportedAt,
      accounts: accounts.map((a) => {
        // An export that quietly left out a key would be found on the day it was needed.
        if (!a || !a.nsec) throw fail('missing-key', 'An account is missing its key, so nothing was exported.');
        return {
          pubkey: a.pubkey, npub: a.npub, name: a.name || '', picture: a.picture || '',
          nsec: a.nsec, nwc: a.nwc || null,
        };
      }),
    };
    const kdf = C.newKdf();
    const key = await C.deriveKey(password, kdf);
    const { iv, ct } = await C.encryptString(key, JSON.stringify(payload));
    return { version: VERSION, exportedAt, kdf, iv, ct };
  }

  // Whether this is a vault this version can open. Needs no password, so a wrong file is turned
  // away before one is asked for.
  function check(file) {
    const k = file && file.kdf;
    if (!k || typeof k.salt !== 'string' || typeof file.iv !== 'string' || typeof file.ct !== 'string' ||
        !Number.isInteger(k.iterations) || k.iterations < 1 || k.iterations > MAX_ITERATIONS) {
      throw fail('not-a-vault', 'Not a valid vault file.');
    }
    if (file.version > VERSION) throw fail('too-new', 'This vault was made by a newer version. Update, then try again.');
  }

  async function open(file, password) {
    check(file);
    let bundle;
    try {
      const key = await root.SidecarCrypto.deriveKey(password, file.kdf);
      bundle = JSON.parse(await root.SidecarCrypto.decryptString(key, { iv: file.iv, ct: file.ct }));
    } catch (_) {
      throw fail('cannot-open', 'Incorrect password, or a corrupted file.');
    }
    if (bundle && bundle.version > VERSION) {
      throw fail('too-new', 'This vault was made by a newer version. Update, then try again.');
    }
    const accounts = bundle && Array.isArray(bundle.accounts) ? bundle.accounts : [];
    if (!accounts.length) throw fail('empty', 'That vault has no accounts to restore.');
    return accounts;
  }

  // Adds what is not here yet and never touches what is. Each account lands in exactly one
  // of added, present or failed; a wallet that could not be saved is listed as well, so a
  // restored account is never reported as whole when it is not.
  async function restore(accounts, keystore) {
    const out = { added: [], present: [], failed: [], walletFailed: [] };
    for (const a of accounts) {
      let pubkey = null;
      try {
        const hex = root.NostrTools.nip19.decode(String(a.nsec).trim());
        if (hex.type !== 'nsec') throw new Error('not a secret key');
        pubkey = root.NostrTools.getPublicKey(hex.data);
        if (await keystore.hasAccount(pubkey)) { out.present.push(pubkey); continue; }
        await keystore.importSecret(a.nsec, a.name || '');
      } catch (_) {
        out.failed.push((a && a.npub) || pubkey || '');
        continue;
      }
      out.added.push(pubkey);
      if (a.picture) {
        // Only an avatar: it comes back from the account's profile if this fails.
        try { await keystore.setProfile(pubkey, { name: a.name || '', picture: a.picture }); } catch (_) {}
      }
      if (a.nwc) {
        try { await keystore.setNwc(pubkey, a.nwc); } catch (_) { out.walletFailed.push(pubkey); }
      }
    }
    return out;
  }

  root.AccountVault = { VERSION, MIN_PASSWORD, seal, check, open, restore };
})(typeof self !== 'undefined' ? self : globalThis);
