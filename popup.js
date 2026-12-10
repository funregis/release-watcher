import { repoStatus, repoLabel, formatSize, formatRelative, h } from './lib.js';

const send = msg => chrome.runtime.sendMessage(msg);
const $ = id => document.getElementById(id);

const STATUS = {
  update:   { badge: 'MISE À JOUR',     cls: 'badge',          order: 0 },
  never:    { badge: 'NON TÉLÉCHARGÉ',  cls: 'badge pre',      order: 1 },
  unknown:  { badge: null,              cls: '',               order: 2 },
  uptodate: { badge: 'À JOUR',          cls: 'badge okb',      order: 3 },
};

function setChecking(on) {
  $('check').disabled = on;
  $('checkIcon').classList.toggle('spin', on);
}

/** Une ligne par dépôt : Dépôt | Statut | Dernière | Ta version | Téléchargement | Release | Déjà installée */
function row(r) {
  const st = repoStatus(r);
  const l = r.latest;
  const a = l?.asset;
  const s = STATUS[st];

  const status = r.error
    ? h('span', { class: 'badge errb', title: r.error }, '⚠ ERREUR')
    : s.badge ? h('span', { class: s.cls }, s.badge) : h('span', { class: 'muted' }, '…');

  const latest = l
    ? h('span', { class: 'cell tag', title: `${l.name} — publiée ${formatRelative(l.published)}${l.prerelease ? ' (pré-version)' : ''}` },
        l.tag, l.prerelease ? h('sup', { class: 'muted' }, ' β') : null)
    : h('span', { class: 'cell muted' }, '—');

  const mine = h('span', {
    class: 'cell' + (st === 'update' ? ' old' : ' muted'),
    title: r.downloadedAt ? `Téléchargée ${formatRelative(r.downloadedAt)}` : 'Jamais téléchargée via l\'extension',
  }, r.downloadedTag || '—');

  const dl = a
    ? h('a', {
        class: 'btn dl' + (st === 'uptodate' ? '' : ' primary'),
        href: a.url, target: '_blank',
        title: `Télécharger ${a.name}${a.size ? ` (${formatSize(a.size)})` : ''}` +
          (a.guessed ? '\nDeviné : aucun fichier ne mentionne Windows. Filtre d\'asset réglable dans les options.' : ''),
        onclick: () => send({ type: 'markDownloaded', id: r.id, tag: l.tag }),
      }, `⬇ ${a.guessed ? '? ' : ''}${a.name}`)
    : h('span', { class: 'cell muted', title: l?.assetCount ? `${l.assetCount} fichier(s), aucun pour Windows` : '' },
        l ? 'pas d\'asset Windows' : '');

  const rel = l ? h('a', { class: 'btn icon', href: l.url, target: '_blank', title: 'Voir la release' }, '↗') : h('span');
  const have = l && st !== 'uptodate'
    ? h('button', {
        class: 'icon', title: `Déjà installée : enregistrer ${l.tag} comme ta version`,
        onclick: () => send({ type: 'markDownloaded', id: r.id, tag: l.tag }),
      }, '✓')
    : h('span');

  return h('div', { class: 'row' + (st === 'update' ? ' new' : '') },
    h('a', { class: 'cell name', href: r.url, target: '_blank', title: repoLabel(r) },
      r.path.split('/').pop(),
      h('span', { class: 'owner' }, ' · ' + repoLabel(r).split('/').slice(0, -1).join('/'))),
    status, latest, mine, dl, rel, have);
}

async function render() {
  const { repos, lastRun, checking } = await send({ type: 'getState' });
  setChecking(checking);
  const list = $('list');
  list.replaceChildren();

  if (!repos.length) {
    list.append(h('div', { class: 'empty muted' },
      'Aucun dépôt suivi.', h('br'), h('br'),
      h('button', { class: 'primary', onclick: () => chrome.runtime.openOptionsPage() }, 'Ajouter des dépôts')));
  }

  const sorted = [...repos].sort((x, y) =>
    (STATUS[repoStatus(x)].order - STATUS[repoStatus(y)].order) ||
    (!!y.error - !!x.error) || repoLabel(x).localeCompare(repoLabel(y)));
  if (repos.length) {
    list.append(h('div', { class: 'row head' },
      h('span', {}, 'Dépôt'), h('span', {}, 'Statut'), h('span', {}, 'Dernière'),
      h('span', {}, 'Ta version'), h('span', {}, 'Asset Windows'), h('span'), h('span')));
  }
  for (const r of sorted) list.append(row(r));

  const nUpd = repos.filter(r => repoStatus(r) === 'update').length;
  $('footer').textContent = `${repos.length} dépôt(s) · ${nUpd} mise(s) à jour à faire` +
    (lastRun ? ` · vérifié ${formatRelative(lastRun)}` : '');
}

$('check').addEventListener('click', async () => {
  setChecking(true);
  await send({ type: 'checkNow' });
});
$('opts').addEventListener('click', () => chrome.runtime.openOptionsPage());

chrome.storage.onChanged.addListener(() => render());
chrome.runtime.onMessage.addListener(m => { if (m?.type === 'checking') setChecking(m.value); });

render();
