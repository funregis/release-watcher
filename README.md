# Release Watcher (extension Brave / Chromium)

Surveille les releases de vos dépôts Git et vous signale toute version publiée depuis la
dernière vérification, avec un lien direct vers l'asset **Windows** de la dernière release.

Forges supportées : **GitHub** (et GitHub Enterprise), **GitLab** (gitlab.com et auto-hébergé),
**Gitea / Forgejo** (Codeberg, etc.).

## Installation

1. Ouvrir `brave://extensions`
2. Activer le **Mode développeur** (en haut à droite)
3. **Charger l'extension non empaquetée** → choisir ce dossier `brave-release-watcher`
4. Épingler l'icône dans la barre d'outils

## Utilisation

- **Options** (⚙ dans la popup) : coller une URL de dépôt par ligne, par exemple
  `https://github.com/adriadam10/mkw-recomp/releases` ou simplement `owner/repo`.
- La référence est **la version que tu as téléchargée** : cliquer sur **⬇ nom-de-l'asset**
  télécharge le fichier Windows et enregistre ce tag comme « Ta version ».
- Statuts affichés :
  - **NON TÉLÉCHARGÉ** : rien téléchargé via l'extension pour ce dépôt ;
  - **À JOUR** : ta version est la dernière release ;
  - **MISE À JOUR** : une release plus récente que ta version existe → compteur sur
    l'icône + notification.
- **✓ Déjà installée** : enregistre la dernière version comme la tienne sans la télécharger
  (si tu l'as récupérée autrement). La colonne **Ma version** des options est aussi modifiable
  à la main (vide = jamais téléchargé).
- Vérification périodique (6 h par défaut, réglable) ou via le bouton **Vérifier**.

## Choix de l'asset Windows

Détection automatique par score : `.exe`/`.msi`/`.msix`, noms contenant `win`, `windows`,
`win64`, `msvc`… ; préférence pour x64 ; exclusion des fichiers Linux/macOS, checksums et
signatures. Si le mauvais fichier est choisi, renseignez un **filtre d'asset** (regex,
insensible à la casse) pour ce dépôt, ex. `win.*x64.*\.zip$`.

## Notes

- Sans token, l'API GitHub limite à 60 requêtes/heure : ajoutez un token (fine-grained,
  sans aucune permission, suffit pour les dépôts publics) dans les options si vous suivez
  beaucoup de dépôts. Il est stocké localement (`chrome.storage.local`).
- Pour un serveur auto-hébergé, l'extension demande l'autorisation d'accès à cet hôte.
