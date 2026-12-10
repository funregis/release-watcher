import { parseRepo, needsHostPermission, repoLabel, PROVIDERS, formatRelative, repoStatus, h } from './lib.js';

const send = msg => chrome.runtime.sendMessage(msg);
const $ = id => document.getElementById(id);

function showMsg(text, cls = '') {
  const m = $('msg');
  m.className = cls;
  m.textContent = text;
}

$('add').addEventListener('click', () => {
  const lines = $('inputs').value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!lines.length) return showMsg('Saisissez au moins un dépôt.', 'err');
  const provider = $('provider').value;

  // Hôtes auto-hébergés : la permission doit être demandée tout de suite (geste utilisateur).
  const origins = new Set();
  for (const l of lines) {
    try {
      const p = parseRepo(l, provider);
      if (needsHostPermission(p.host)) origins.add(`https://${p.host}/*`);
    } catch { /* l'erreur sera remontée par le service worker */ }
  }
  const granted = origins.size
    ? chrome.permissions.request({ origins: [...origins] })
    : Promise.resolve(true);

  granted.then(async ok => {
    if (!ok) return showMsg("Accès à l'hôte refusé : impossible d'interroger ce serveur.", 'err');
    $('add').disabled = true;
    showMsg('Ajout et vérification…', 'muted');
    const res = await send({
      type: 'addRepos',
      entries: lines.map(input => ({
        input, provider,
        includePrerelease: $('pre').checked,
        assetPattern: $('pattern').value.trim(),
      })),
    });
    $('add').disabled = false;
    if (res.added) $('inputs').value = '';
    showMsg(
      `${res.added} dépôt(s) ajouté(s).` + (res.errors?.length ? ' ' + res.errors.join(' · ') : ''),
      res.errors?.length ? 'err' : 'ok');
  });
});

function row(r) {
  const l = r.latest;
  const status = r.error
    ? h('span', { class: 'err' }, `⚠ ${r.error}`)
    : l
      ? h('div', {},
          h('a', { href: l.url, target: '_blank' }, l.tag),
          repoStatus(r) === 'update' ? [' ', h('span', { class: 'badge' }, 'MISE À JOUR')] : null,
          repoStatus(r) === 'uptodate' ? [' ', h('span', { class: 'badge okb' }, 'À JOUR')] : null,
          h('span', { class: 'muted' }, ` · ${formatRelative(l.published)}`),
          h('br'),
          l.asset
            ? h('a', { href: l.asset.url, target: '_blank' },
                `⬇ ${l.asset.name}${l.asset.guessed ? ' (deviné — ajoute un filtre si besoin)' : ''}`)
            : h('span', { class: 'muted' }, 'Aucun asset Windows détecté'))
      : h('span', { class: 'muted' }, 'Pas encore vérifié');

  const pattern = h('input', { type: 'text', value: r.assetPattern || '', placeholder: 'auto' });
  pattern.addEventListener('change', () => {
    try { if (pattern.value) new RegExp(pattern.value); } catch { return alert('Expression régulière invalide'); }
    send({ type: 'updateRepo', id: r.id, patch: { assetPattern: pattern.value.trim() } });
  });
  const mine = h('input', { type: 'text', value: r.downloadedTag || '', placeholder: 'jamais téléchargé', size: 12 });
  mine.addEventListener('change', () =>
    send({ type: 'updateRepo', id: r.id, patch: { downloadedTag: mine.value } }));
  const pre = h('input', { type: 'checkbox', checked: r.includePrerelease });
  pre.addEventListener('change', () =>
    send({ type: 'updateRepo', id: r.id, patch: { includePrerelease: pre.checked } }));

  return h('tr', {},
    h('td', {},
      h('a', { href: r.url, target: '_blank' }, repoLabel(r)),
      h('div', { class: 'muted' }, PROVIDERS[r.provider] || r.provider)),
    h('td', {}, status),
    h('td', {}, mine),
    h('td', {}, pre),
    h('td', {}, pattern),
    h('td', {}, h('button', {
      title: 'Ne plus suivre',
      onclick: () => { if (confirm(`Ne plus suivre ${repoLabel(r)} ?`)) send({ type: 'removeRepo', id: r.id }); },
    }, '🗑')));
}

async function render() {
  const { repos, settings } = await send({ type: 'getState' });
  const tbody = $('repos');
  // Ne pas reconstruire la table si l'utilisateur est en train d'éditer un filtre.
  if (tbody.contains(document.activeElement)) return;
  tbody.replaceChildren(...(repos.length
    ? [...repos].sort((a, b) => repoLabel(a).localeCompare(repoLabel(b))).map(row)
    : [h('tr', {}, h('td', { colspan: 6, class: 'muted' }, 'Aucun dépôt suivi pour le moment.'))]));
  return settings;
}

$('save').addEventListener('click', async () => {
  await send({
    type: 'saveSettings',
    settings: {
      intervalHours: Number($('interval').value),
      githubToken: $('token').value,
      notify: $('notify').checked,
    },
  });
  $('saved').textContent = 'Enregistré ✓';
  setTimeout(() => { $('saved').textContent = ''; }, 2000);
});

chrome.storage.onChanged.addListener((changes) => { if (changes.repos) render(); });

render().then(settings => {
  $('interval').value = settings.intervalHours;
  $('token').value = settings.githubToken;
  $('notify').checked = settings.notify;
});
