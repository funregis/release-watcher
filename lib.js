// Logique partagée : analyse des URL de dépôts, appels API, choix de l'asset Windows.

export const DEFAULT_SETTINGS = { intervalHours: 6, githubToken: '', notify: true };
export const BUILTIN_HOSTS = ['github.com', 'gitlab.com', 'codeberg.org'];
export const PROVIDERS = { github: 'GitHub', gitlab: 'GitLab', gitea: 'Gitea / Forgejo' };

/**
 * Accepte : "owner/repo", "https://github.com/owner/repo(.git)", "git@host:owner/repo.git",
 * "https://gitlab.com/groupe/sous-groupe/projet/-/releases", etc.
 */
export function parseRepo(input, providerHint = 'auto') {
  let s = String(input || '').trim();
  if (!s) throw new Error('Entrée vide');
  s = s.replace(/^git@([^:]+):/i, 'https://$1/');
  if (!/^https?:\/\//i.test(s)) {
    s = /^[\w.-]+\/[\w.-]+\/?$/.test(s) ? 'https://github.com/' + s : 'https://' + s;
  }
  let u;
  try { u = new URL(s); } catch { throw new Error(`URL invalide : ${input}`); }
  const host = u.host.toLowerCase();
  let parts = u.pathname.split('/').filter(Boolean).map(p => decodeURIComponent(p));
  const dash = parts.indexOf('-');
  if (dash >= 0) parts = parts.slice(0, dash);

  let provider = providerHint;
  if (!provider || provider === 'auto') {
    provider = host === 'github.com' || host.startsWith('github.') ? 'github'
      : host.includes('gitlab') ? 'gitlab'
      : 'gitea';
  }
  if (provider !== 'gitlab') parts = parts.slice(0, 2); // ignore /releases, /tree/... etc.
  if (parts.length) parts[parts.length - 1] = parts[parts.length - 1].replace(/\.git$/i, '');
  if (parts.length < 2) throw new Error(`Chemin de dépôt incomplet : ${input}`);

  const path = parts.join('/');
  return {
    id: `${provider}:${host}/${path}`.toLowerCase(),
    provider, host, path,
    url: `https://${host}/${path}`,
  };
}

export function needsHostPermission(host) {
  return !BUILTIN_HOSTS.includes(host);
}

async function getJson(url, headers = {}) {
  let res;
  try {
    res = await fetch(url, { headers, cache: 'no-store' });
  } catch {
    throw new Error("Réseau injoignable ou accès à l'hôte non autorisé");
  }
  if (res.ok) return res.json();
  if (res.status === 404) throw new Error('Dépôt introuvable ou aucune release publiée');
  if (res.status === 401) throw new Error('Authentification refusée (token invalide ?)');
  if (res.status === 403 || res.status === 429) {
    throw new Error("Accès refusé ou limite d'API atteinte (pour GitHub : ajoutez un token dans les options)");
  }
  throw new Error(`Erreur HTTP ${res.status}`);
}

/** Renvoie la dernière release normalisée : {tag, name, url, published, prerelease, asset, assetCount} */
export async function fetchLatestRelease(repo, settings = DEFAULT_SETTINGS) {
  let rel;

  if (repo.provider === 'gitlab') {
    const list = await getJson(
      `https://${repo.host}/api/v4/projects/${encodeURIComponent(repo.path)}/releases?per_page=20&order_by=released_at&sort=desc`
    );
    const r = (list || []).find(x => !x.upcoming_release);
    if (!r) throw new Error('Aucune release publiée');
    rel = {
      tag: r.tag_name,
      name: r.name || r.tag_name,
      url: r._links?.self || `${repo.url}/-/releases/${encodeURIComponent(r.tag_name)}`,
      published: r.released_at || r.created_at,
      prerelease: false,
      assets: (r.assets?.links || []).map(l => ({ name: l.name, url: l.direct_asset_url || l.url, size: null })),
    };
  } else {
    const isGh = repo.provider === 'github';
    const api = isGh
      ? (repo.host === 'github.com' ? 'https://api.github.com' : `https://${repo.host}/api/v3`)
      : `https://${repo.host}/api/v1`;
    const headers = { Accept: isGh ? 'application/vnd.github+json' : 'application/json' };
    if (isGh && repo.host === 'github.com' && settings.githubToken) {
      headers.Authorization = `Bearer ${settings.githubToken}`;
    }
    const enc = repo.path.split('/').map(encodeURIComponent).join('/');
    let r;
    if (repo.includePrerelease) {
      const list = await getJson(`${api}/repos/${enc}/releases?${isGh ? 'per_page' : 'limit'}=20`, headers);
      r = (list || []).find(x => !x.draft);
    } else {
      r = await getJson(`${api}/repos/${enc}/releases/latest`, headers);
    }
    if (!r || !r.tag_name) throw new Error('Aucune release publiée');
    rel = {
      tag: r.tag_name,
      name: r.name || r.tag_name,
      url: r.html_url || `${repo.url}/releases/tag/${encodeURIComponent(r.tag_name)}`,
      published: r.published_at || r.created_at,
      prerelease: !!r.prerelease,
      assets: (r.assets || []).map(a => ({ name: a.name, url: a.browser_download_url, size: a.size ?? null })),
    };
  }

  const { assets, ...rest } = rel;
  return { ...rest, asset: pickWindowsAsset(assets, repo.assetPattern), assetCount: assets.length };
}

const JUNK = /(\.(sha\d+(sum)?|sig|asc|minisig|blockmap|md5|txt|json|ya?ml|sbom|spdx|pem|crt|sum|intoto\.jsonl)$|checksums?|sha\d+sums)/i;
const OTHER_OS = /(linux|darwin|macos|(^|[^a-z])mac([^a-z]|$)|osx|apple|android|ios|freebsd|openbsd|netbsd|\.dmg$|\.pkg$|\.deb$|\.rpm$|\.appimage$|\.apk$|\.snap$|\.flatpak$)/i;
const WINDOWS = /(^|[^a-z])(win(dows)?(32|64)?|msvc|mingw\d*)([^a-z]|$)/i;

/** Choisit l'asset Windows le plus probable (installeur/portable x64 de préférence). */
export function pickWindowsAsset(assets, pattern) {
  if (!assets || !assets.length) return null;
  if (pattern) {
    let re = null;
    try { re = new RegExp(pattern, 'i'); } catch { /* regex invalide : on ignore */ }
    if (re) return assets.find(a => re.test(a.name)) || null;
  }
  let best = null;
  let bestScore = 0;
  for (const a of assets) {
    const n = a.name.toLowerCase();
    if (JUNK.test(n)) continue;
    let s = 0;
    const win = WINDOWS.test(n);
    if (win) s += 10;
    if (/\.(exe|msi)$/.test(n)) s += win ? 6 : 9;
    else if (/\.(msix|msixbundle|appx|appinstaller)$/.test(n)) s += win ? 5 : 8;
    else if (/\.zip$/.test(n)) s += 3;
    else if (/\.7z$/.test(n)) s += 2;
    else if (/\.(tar\.\w+|tgz)$/.test(n)) s -= 3;
    if (OTHER_OS.test(n)) s -= 20;
    if (/(x64|amd64|x86_64|win64)/.test(n)) s += 3;
    if (/(arm64|aarch64)/.test(n)) s -= 4;
    else if (/(i[36]86|x86(?!_64)|win32|32-?bit)/.test(n)) s -= 1;
    // "setup"/"installer" = convention quasi exclusivement Windows
    if (/(setup|install)/.test(n)) s += win || /\.(exe|msi)$/.test(n) ? 1 : 6;
    if (/(debug|symbols|pdb|source|src)/.test(n)) s -= 5;
    if (/(no-?avx\d*|legacy|compat)/.test(n)) s -= 2; // variantes pour vieux CPU : build standard d'abord
    if (s > bestScore) { best = a; bestScore = s; }
  }
  if (bestScore >= 8) return best;
  // Repli : aucune mention de Windows, mais une archive .zip/.7z qui ne vise pas un autre OS
  // (ports PC distribués en simple .zip, par ex.). On la propose en la signalant comme devinée.
  if (best && bestScore >= 2) return { ...best, guessed: true };
  return null;
}

/**
 * Statut par rapport à la version téléchargée par l'utilisateur :
 *  'unknown'  : pas encore vérifié
 *  'never'    : jamais téléchargé via l'extension
 *  'update'   : une version plus récente que celle téléchargée existe
 *  'uptodate' : la version téléchargée est la dernière
 */
export function repoStatus(repo) {
  if (!repo.latest) return 'unknown';
  if (!repo.downloadedTag) return 'never';
  return repo.latest.tag === repo.downloadedTag ? 'uptodate' : 'update';
}

export function needsUpdate(repo) {
  return repoStatus(repo) === 'update';
}

export function repoLabel(repo) {
  return BUILTIN_HOSTS.includes(repo.host) ? repo.path : `${repo.host}/${repo.path}`;
}

export function formatSize(bytes) {
  if (bytes == null) return '';
  const units = ['o', 'Ko', 'Mo', 'Go'];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
}

export function formatRelative(date) {
  if (!date) return '';
  const diff = (new Date(date).getTime() - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });
  const steps = [[60, 'second'], [3600, 'minute'], [86400, 'hour'], [2592000, 'day'], [31536000, 'month']];
  let prev = 1;
  for (const [limit, unit] of steps) {
    if (Math.abs(diff) < limit) return rtf.format(Math.round(diff / prev), unit);
    prev = limit;
  }
  return rtf.format(Math.round(diff / 31536000), 'year');
}

/** Petit utilitaire DOM (pas d'innerHTML : les noms viennent d'API externes). */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
