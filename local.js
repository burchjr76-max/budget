// Browser-only mode: keeps your budget in this browser, locked with your password.
// The data is encrypted (AES-GCM, key made from your password with PBKDF2) before it's saved.
'use strict';
const Local = (() => {
  const STORE = 'myBudgetLocalData', KEYSLOT = 'myBudgetLocalKey', ITER = 310000;
  const enc = new TextEncoder(), dec = new TextDecoder();
  const b64 = u8 => btoa(String.fromCharCode(...u8));
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  let key = null, salt = null, worker = null, seq = 0;
  const waiting = {};

  async function deriveKey(password, saltBytes) {
    const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: saltBytes, iterations: ITER, hash: 'SHA-256' }, base,
      { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  }
  async function encrypt(obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj))));
    return { app: 'my-budget', v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct), saved: new Date().toISOString() };
  }
  async function decrypt(box, k) {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, k, unb64(box.ct));
    return JSON.parse(dec.decode(pt));
  }
  const readBox = () => { try { return JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { return null; } };
  async function remember() {
    try { sessionStorage.setItem(KEYSLOT, b64(new Uint8Array(await crypto.subtle.exportKey('raw', key))) + '.' + b64(salt)); } catch (e) { }
  }

  function call(msg) {
    return new Promise((ok, bad) => { const id = ++seq; waiting[id] = { ok, bad }; worker.postMessage(Object.assign({ id }, msg)); });
  }
  async function startWorker(sheets) {
    if (worker) worker.terminate();
    worker = new Worker('local-worker.js?v=5');
    worker.onmessage = async e => {
      const m = e.data, w = waiting[m.id]; delete waiting[m.id];
      if (!w) return;
      if (m.error) return w.bad(new Error(m.error));
      if (m.sheets) {
        try { await persist(m.sheets); } catch (err) { return w.bad(err); }
      }
      w.ok(m.value);
    };
    worker.onerror = e => { for (const id in waiting) { waiting[id].bad(new Error('Something went wrong inside the app: ' + e.message)); delete waiting[id]; } };
    await call({ op: 'init', sheets });
  }
  async function persist(sheets) {
    const box = await encrypt({ sheets });
    const old = readBox();
    if (old && old.lastBackup) box.lastBackup = old.lastBackup;
    try { localStorage.setItem(STORE, JSON.stringify(box)); }
    catch (e) { throw new Error("Your browser's storage for this site is full. Connect Google (see the README) to keep going."); }
  }

  return {
    hasData: () => !!readBox(),
    async create(password) {
      salt = crypto.getRandomValues(new Uint8Array(16));
      key = await deriveKey(password, salt);
      await persist({});
      await remember();
      await startWorker({});
    },
    async unlock(password) {
      const box = readBox();
      salt = unb64(box.salt);
      const k = await deriveKey(password, salt);
      let data;
      try { data = await decrypt(box, k); } catch (e) { throw new Error('Wrong password.'); }
      key = k; await remember(); await startWorker(data.sheets || {});
    },
    async resume() { // same tab, already unlocked: no need to type the password again
      const slot = (() => { try { return sessionStorage.getItem(KEYSLOT); } catch (e) { return null; } })();
      const box = readBox();
      if (!slot || !box) return false;
      try {
        const [k, s] = slot.split('.');
        if (s !== box.salt) return false;
        key = await crypto.subtle.importKey('raw', unb64(k), 'AES-GCM', true, ['encrypt', 'decrypt']);
        salt = unb64(s);
        await startWorker((await decrypt(box, key)).sheets || {});
        return true;
      } catch (e) { return false; }
    },
    lock() { key = null; try { sessionStorage.removeItem(KEYSLOT); } catch (e) { } if (worker) worker.terminate(); worker = null; },
    unlocked: () => !!(key && worker),
    run(path, body) { return call({ op: 'run', path, body }); },
    async changePassword(current, next) {
      const box = readBox();
      try { await decrypt(box, await deriveKey(current, unb64(box.salt))); } catch (e) { throw new Error('Your current password is wrong.'); }
      const data = await decrypt(box, key);
      salt = crypto.getRandomValues(new Uint8Array(16));
      key = await deriveKey(next, salt);
      await persist(data.sheets || {});
      await remember();
    },
    /** The backup file: the same encrypted data, so it needs your password to open. */
    backupText() {
      const box = readBox(); box.lastBackup = new Date().toISOString();
      localStorage.setItem(STORE, JSON.stringify(box));
      return JSON.stringify(box);
    },
    lastBackup: () => (readBox() || {}).lastBackup || '',
    /** Opens a backup file with its password. Returns its tables without saving anything. */
    async openBackup(text, password) {
      let box;
      try { box = JSON.parse(text); } catch (e) { throw new Error("That file isn't a My Budget backup."); }
      if (!box || box.app !== 'my-budget' || !box.ct) throw new Error("That file isn't a My Budget backup.");
      try { return (await decrypt(box, await deriveKey(password, unb64(box.salt)))).sheets || {}; }
      catch (e) { throw new Error("Wrong password for that backup. Use the password you had when you made it."); }
    },
    /** Replaces this browser's data with a backup and uses the backup's password from now on. */
    async restore(text, password) {
      const box = JSON.parse(text);
      const sheets = await this.openBackup(text, password);
      salt = unb64(box.salt); key = await deriveKey(password, salt);
      await persist(sheets); await remember(); await startWorker(sheets);
    },
    async currentTables() { const box = readBox(); return (await decrypt(box, key)).sheets || {}; },
    forget() { this.lock(); localStorage.removeItem(STORE); },
  };
})();
