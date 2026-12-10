import {
  DEFAULT_SETTINGS, parseRepo, fetchLatestRelease, needsUpdate, repoLabel,
} from './lib.js';

const ALARM = 'release-check';
let lock = Promise.resolve();
let checking = false;

/** Sérialise les écritures dans le stockage (évite qu'une vérif écrase une action de l'utilisateur). */
function withLock(fn) {
  const p = lock.then(fn);
  lock = p.catch(() => {});
  return p;
}

async function load() {
  const d = await chrome.storage.local.get(['repos', 'settings', 'lastRun']);
  // Migration v1 → v2 : l'ancienne référence « vue » (seenTag) n'est pas un téléchargement.
  const repos = (d.repos || []).map(r => {
    if (!('downloadedTag' in r)) {
      const { seenTag, ...rest } = r;
      return { ...rest, downloadedTag: null, downloadedAt: null };
    }
    return r;
  });
  return {
    repos,
    settings: { ...DEFAULT_SETTINGS, ...(d.settings || {}) },
    lastRun: d.lastRun || null,
  };
}

async function saveRepos(repos) {
  await chrome.storage.local.set({ repos });
  await updateBadge(repos);
}

async function updateBadge(repos) {
  if (!repos) repos = (await load()).repos;
  const n = repos.filter(needsUpdate).length;
  await chrome.action.setBadgeText({ text: n ? String(n) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#e0533d' });
  await chrome.action.setTitle({
    title: n ? `Release Watcher — ${n} mise(s) à jour à faire` : 'Release Watcher',
  });
}

async function scheduleAlarm(hours) {
  await chrome.alarms.clear(ALARM);
  const period = Math.max(0.25, Number(hours) || DEFAULT_SETTINGS.intervalHours) * 60;
  await chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: period });
}

async function mapPool(items, size, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return out;
}

async function checkAll(ids) {
  checking = true;
  chrome.runtime.sendMessage({ type: 'checking', value: true }).catch(() => {});
  try {
    const { repos, settings } = await load();
    const targets = ids ? repos.filter(r => ids.includes(r.id)) : repos;
    const results = await mapPool(targets, 4, async r => {
      try {
        return { id: r.id, latest: await fetchLatestRelease(r, settings) };
      } catch (e) {
        return { id: r.id, error: e.message || String(e) };
      }
    });

    const toNotify = await withLock(async () => {
      const { repos: current } = await load(); // relu : l'utilisateur a pu agir entre-temps
      const notify = [];
      for (const res of results) {
        const r = current.find(x => x.id === res.id);
        if (!r) continue;
        r.lastCheck = Date.now();
        if (res.error) { r.error = res.error; continue; }
        r.error = null;
        r.latest = res.latest;
        // Notifie seulement si une version plus récente que celle TÉLÉCHARGÉE vient d'apparaître.
        if (needsUpdate(r) && r.notifiedTag !== r.latest.tag) {
          r.notifiedTag = r.latest.tag;
          notify.push({ ...r });
        }
      }
      await saveRepos(current);
      if (!ids) await chrome.storage.local.set({ lastRun: Date.now() });
      return notify;
    });

    if (settings.notify) for (const r of toNotify) notifyNew(r);
  } finally {
    checking = false;
    chrome.runtime.sendMessage({ type: 'checking', value: false }).catch(() => {});
  }
}

function notifyNew(r) {
  const a = r.latest.asset;
  chrome.notifications.create(`rw|${r.id}`, {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: `Mise à jour disponible : ${repoLabel(r)}`,
    message: `${r.latest.tag} (votre version : ${r.downloadedTag})\n` +
      (a ? `Windows : ${a.name}` : 'Aucun asset Windows détecté'),
    buttons: a
      ? [{ title: 'Télécharger (Windows)' }, { title: 'Voir la release' }]
      : [{ title: 'Voir la release' }],
    priority: 1,
  });
}

async function findRepo(notifId) {
  const id = notifId.startsWith('rw|') ? notifId.slice(3) : null;
  if (!id) return null;
  return (await load()).repos.find(r => r.id === id) || null;
}

chrome.notifications.onClicked.addListener(async nid => {
  const r = await findRepo(nid);
  if (r?.latest) chrome.tabs.create({ url: r.latest.url });
  chrome.notifications.clear(nid);
});

chrome.notifications.onButtonClicked.addListener(async (nid, idx) => {
  const r = await findRepo(nid);
  if (!r?.latest) return;
  const a = r.latest.asset;
  if (a && idx === 0) {
    chrome.tabs.create({ url: a.url });
    await markDownloaded(r.id, r.latest.tag);
  } else {
    chrome.tabs.create({ url: r.latest.url });
  }
  chrome.notifications.clear(nid);
});

/** Enregistre la version téléchargée (tag explicite, sinon la dernière release connue). */
function markDownloaded(id, tag) {
  return withLock(async () => {
    const { repos } = await load();
    const r = repos.find(x => x.id === id);
    const t = tag || r?.latest?.tag;
    if (r && t) {
      r.downloadedTag = t;
      r.downloadedAt = Date.now();
      chrome.notifications.clear(`rw|${id}`);
    }
    await saveRepos(repos);
  });
}

async function addRepos(entries) {
  const errors = [];
  const added = await withLock(async () => {
    const { repos } = await load();
    const newIds = [];
    for (const e of entries) {
      try {
        const p = parseRepo(e.input, e.provider);
        if (repos.some(r => r.id === p.id)) { errors.push(`Déjà suivi : ${p.path}`); continue; }
        repos.push({
          ...p,
          includePrerelease: !!e.includePrerelease,
          assetPattern: e.assetPattern || '',
          downloadedTag: null, downloadedAt: null, latest: null, lastCheck: null, error: null,
          addedAt: Date.now(),
        });
        newIds.push(p.id);
      } catch (err) {
        errors.push(err.message);
      }
    }
    await saveRepos(repos);
    return newIds;
  });
  if (added.length) await checkAll(added);
  return { added: added.length, errors };
}

async function updateRepo(id, patch) {
  const allowed = {};
  if ('includePrerelease' in patch) allowed.includePrerelease = !!patch.includePrerelease;
  if ('assetPattern' in patch) allowed.assetPattern = String(patch.assetPattern || '');
  if ('downloadedTag' in patch) {
    allowed.downloadedTag = String(patch.downloadedTag || '').trim() || null;
    allowed.downloadedAt = allowed.downloadedTag ? Date.now() : null;
    allowed.notifiedTag = null;
  }
  await withLock(async () => {
    const { repos } = await load();
    const r = repos.find(x => x.id === id);
    if (r) Object.assign(r, allowed);
    await saveRepos(repos);
  });
  await checkAll([id]);
}

async function removeRepo(id) {
  await withLock(async () => {
    const { repos } = await load();
    await saveRepos(repos.filter(r => r.id !== id));
  });
}

async function saveSettings(s) {
  const { settings } = await load();
  const next = {
    ...settings,
    intervalHours: Math.max(0.25, Number(s.intervalHours) || settings.intervalHours),
    githubToken: String(s.githubToken ?? settings.githubToken).trim(),
    notify: s.notify ?? settings.notify,
  };
  await chrome.storage.local.set({ settings: next });
  await scheduleAlarm(next.intervalHours);
  return next;
}

const handlers = {
  getState: async () => ({ ...(await load()), checking }),
  checkNow: async m => { await checkAll(m.ids); return { ok: true }; },
  addRepos: m => addRepos(m.entries || []),
  updateRepo: async m => { await updateRepo(m.id, m.patch || {}); return { ok: true }; },
  removeRepo: async m => { await removeRepo(m.id); return { ok: true }; },
  markDownloaded: async m => { await markDownloaded(m.id, m.tag); return { ok: true }; },
  saveSettings: m => saveSettings(m.settings || {}),
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const fn = handlers[msg?.type];
  if (!fn || sender.id !== chrome.runtime.id) return false;
  Promise.resolve(fn(msg))
    .then(sendResponse)
    .catch(e => sendResponse({ error: e.message || String(e) }));
  return true;
});

chrome.alarms.onAlarm.addListener(a => {
  if (a.name === ALARM) checkAll();
});

chrome.runtime.onInstalled.addListener(async () => {
  const { settings } = await load();
  await scheduleAlarm(settings.intervalHours);
  await updateBadge();
  checkAll();
});

chrome.runtime.onStartup.addListener(async () => {
  const { settings } = await load();
  if (!(await chrome.alarms.get(ALARM))) await scheduleAlarm(settings.intervalHours);
  await updateBadge();
});
