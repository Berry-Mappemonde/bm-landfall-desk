# J1 — étapes manuelles pour Clément

Ces étapes ne peuvent être faites que par une personne de l'association. Cet agent ne crée pas de compte Atlassian, ne se connecte pas à Forge, ne provisionne pas de site, et ne lance pas `forge register`, `forge deploy` ou `forge install`.

Le dépôt GitHub est public. Ne pas changer sa visibilité. Le partage externe ci-dessous est le partage de l'app Forge dans la console développeur Atlassian. Ce n'est pas la visibilité GitHub.

Aucun jeton, mot de passe ou fichier `.forge/` ne doit être commité. `manifest.yml` conserve l'identifiant `1b08a3a4-e569-4157-a084-4c6bdd3b472e` (`ari:cloud:ecosystem::app/1b08a3a4-e569-4157-a084-4c6bdd3b472e`). Ne pas le remplacer. Le jury installe la copie de partage non listée `aae023a3-fa72-4975-8450-c2eb6c3e314b` (section 5).

## État

L'app du manifeste (`1b08a3a4-e569-4157-a084-4c6bdd3b472e`) est déployée en production Forge **v5.0.0** (10 portées) le 21 décembre 2026 sur `bm-landfall-desk.atlassian.net`. Jira et Confluence sont tous les deux à jour (Up-to-date), vérifié en production sur la demande BMLT-2. Cette app est soumise au Marketplace (Listing ID 1991561333, v5.0.0 Public, [ECOHELP-201241](http://go.atlassian.com/marketplace-support/ECOHELP-201241)), ce qui désactive son lien de partage direct. Le jury installe la copie Sharing non listée `aae023a3-fa72-4975-8450-c2eb6c3e314b` (production v2.0.0 de cette copie, même commit `7a1d798`, 10 portées, License false, « Sharing with anyone »). Le lien figure dans le README, section « Install from the install link », et à la section 5. Seul prix bonus visé : **Best Agents**. ECOHELP-201241 ne change pas ce prix. Rovo n'est requis que pour l'agent. Le panneau de demande, déterministe, fonctionne sans Rovo.

## 1. Compte développeur de l'association

1. Créer, toi-même, le compte développeur Atlassian au nom de l'association sur https://id.atlassian.com.
2. Noter l'adresse utilisée hors du dépôt (gestionnaire de mots de passe de l'association).

## 2. Site de développement (démo Forge, 90 jours)

Atlassian fournit un site de démo gratuit (Jira, Confluence, JSM et Rovo, éditions Enterprise), actif 90 jours, un seul par développeur. Il remplace le site de dev manuel. Source : https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/

Le site de démo a Rovo. Le jury n'en a besoin que pour l'agent Landfall Desk. Le panneau de demande, déterministe, fonctionne sans Rovo. Un second site vide pour la recette reste optionnel : sans lui, tester l'installation par lien depuis un autre compte.

## 3. Forge CLI, connexion et enregistrement

Depuis la racine du dépôt, avec Node.js 22 :

```bash
npm install
npm install -g @forge/cli@latest
forge login          # e-mail du compte + jeton d'API avec portées, app « Forge »
forge site provision
forge register
```

Jeton : https://id.atlassian.com/manage-profile/security/api-tokens → « Create API token with scopes » → app Forge. Sans invite : `cat token.txt | forge login --email <e-mail> --read-token` (le jeton ne passe pas en argument). Source : https://developer.atlassian.com/platform/forge/getting-started/ et https://developer.atlassian.com/platform/forge/cli-reference/login/

L'identifiant d'application dans `manifest.yml` est déjà `1b08a3a4-e569-4157-a084-4c6bdd3b472e`. Ne pas le remplacer : c'est l'app en production v5.0.0, soumise au Marketplace. La copie de partage du jury est un autre identifiant, `aae023a3-fa72-4975-8450-c2eb6c3e314b` (section 5). Un diff ne doit jamais contenir de jeton autre que la signature du lien d'installation déjà publiée.

Périmètres déclarés, dans l'ordre de `manifest.yml` (10 portées) : `read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:issue-comment:jira`, `read:graph:user:atlassian`, `read:graph:project:jira`, `read:graph:page:confluence`, `read:graph:team:atlassian`, `read:graph:goal:atlassian`. `storage:app` est exigé par `@forge/kvs` (https://developer.atlassian.com/platform/forge/storage-reference/kvs/) : ne pas le retirer. Ces 10 portées sont celles de la production v5.0.0 (21 décembre 2026), avec Jira et Confluence à jour (Up-to-date). Un ajout de portée ultérieur serait une montée de version majeure Forge et exigerait un nouveau consentement administrateur au redéploiement. Les quatre hôtes de sortie déclarés dans `permissions.external.fetch.backend` sont `https://api.open-meteo.com`, `https://marine-api.open-meteo.com`, `https://api.blueintelligence.online` et `https://blueintelligence.online`. L'app les appelle.

`manifest.yml` contient `app.rovo` (obligatoire pour `rovo:mcp` à partir du 5 janvier 2027). Au 6 déc. 2026, la dernière CLI publiée (`@forge/cli` 16.0.0, `@forge/manifest` 13.9.1) ne connaît pas encore ce champ dans son schéma local : si `forge lint` ou `forge deploy` répond `app should NOT have additional property 'rovo'`, ce n'est pas une erreur du manifest. Dans ce cas, `forge deploy --no-verify` saute les contrôles locaux (https://developer.atlassian.com/platform/forge/cli-reference/deploy/), ou on retire provisoirement le bloc `app.rovo` puis on le remet avant le 5 janvier.

## 4. Déploiement et installation

L'app est déployée sur l'environnement de production Forge, version 5.0.0 (10 portées), le 21 décembre 2026. Jira et Confluence sont tous les deux à jour (Up-to-date). Les commandes ci-dessous servent à un redéploiement ou à une mise à niveau.

À l'installation, accepter les portées exactement comme dans `manifest.yml` : `read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:issue-comment:jira`, `read:graph:user:atlassian`, `read:graph:project:jira`, `read:graph:page:confluence`, `read:graph:team:atlassian`, `read:graph:goal:atlassian`.

```bash
forge lint
forge deploy -e production
forge install --demo-site          # site de démo, produit Jira
# ou : forge install --site <site>.atlassian.net --product Jira -e production
```

Source : https://developer.atlassian.com/platform/forge/cli-reference/install/. Confirmer les drapeaux avec `forge install --help` si la CLI a changé. Après un changement de portée, `forge install --upgrade`.

## 5. Partage externe et Marketplace

Deux identifiants Forge existent.

- `manifest.yml` conserve `1b08a3a4-e569-4157-a084-4c6bdd3b472e`. Cette app est déployée en production **v5.0.0** sur `bm-landfall-desk.atlassian.net` (21 décembre 2026), avec les 10 portées de `manifest.yml`. Jira et Confluence sont à jour (Up-to-date), vérifié sur BMLT-2. Elle a été soumise à l'Atlassian Marketplace, ce qui désactive les liens de partage direct Forge pour cet identifiant. L'ancien lien d'installation de cet identifiant renvoie HTTP 200 avec la mention « Now listed on Atlassian Marketplace » et le lien « Install via Atlassian Marketplace » (la console Distribution affiche « No link available » pendant que la fiche est au statut Submitted).
- La copie de partage non listée, pour le jury, est `ari:cloud:ecosystem::app/aae023a3-fa72-4975-8450-c2eb6c3e314b`. Elle est déployée depuis le même commit `main` `7a1d7989901c8ac4635a46a57c3489c5b20d95f6`, en production **v2.0.0** de cette copie, avec les mêmes 10 portées (`read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:issue-comment:jira`, `read:graph:user:atlassian`, `read:graph:project:jira`, `read:graph:page:confluence`, `read:graph:team:atlassian`, `read:graph:goal:atlassian`), License à false, distribution « Sharing with anyone ». Elle n'est pas liée au Marketplace. Le jury l'installe sans attendre l'approbation Marketplace ([Distribute your apps](https://developer.atlassian.com/platform/forge/distribute-your-apps/)).

Lien d'installation Jira en un clic, copie de partage. Le recopier tel quel :

`https://developer.atlassian.com/console/install/aae023a3-fa72-4975-8450-c2eb6c3e314b?signature=AYABeJOxROw4pm1%2FCTQ9QzomX64AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB337cKxFRax3w2GJflUU3IwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDE1QzpZzlu%2BZiawB7wIBEIA7RdzUyP5APddVj7tOv72VwWyB7c12diJPPQ6X8AuL6S7qZBeN3wR1AME40SmyD0eVbm%2FlDkDyGk3SalkAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHVNWBuT7EU2eSCKvT6OVPrAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMOCwMSHsHaBs%2BNFhxAgEQgDuk7I88jrIvCFdGSSzyE6KtEPskQ89G04BFmLqMAMwNi5CD2CnkfDTTp5KO8JqfqYVwkD053CzjHn6JkgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAVggQ%2BA9EvU6OO6MdH3sZ8QAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAw9Gb91Ma7j7eirM%2BwCARCAOwj0DN2LYmtbLjBBJuF%2F0hEOUlcmPtDQXcKu8a148TEXtZren%2F2WzKA6GtI%2FWw7YoqvCLhfrVGoNBP3lAgAAAAAMAAAQAAAAAAAAAAAAAAAAACFggi%2BhTnmMqGCI2O3P3N%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIUkgv9vGW25yZtwZAU%2FPiKfKCoj%2B2tIhJJYyuLbGR%2F%2Bp4lERGZcoazwPB7qQc8jTyK%2BaNC35pVKr3fAgAD0YmJwS0%3D&product=jira`

Revue Marketplace : Listing ID 1991561333 (v5.0.0 Public), soumis le 21 décembre 2026 sous [ECOHELP-201241](http://go.atlassian.com/marketplace-support/ECOHELP-201241). La revue habituelle dure 5 à 10 jours ouvrés. Le questionnaire Privacy & Security a été soumis le même jour sous ECOHELP-200729. Seul prix bonus visé : **Best Agents**. ECOHELP-201241 ne change pas ce prix. Rovo n'est requis que pour l'agent. Le panneau de demande, déterministe, fonctionne sans Rovo.

Ne pas changer la visibilité du dépôt GitHub. Ne pas remplacer l'identifiant dans `manifest.yml`.

## 6. Projet et données de démo

1. Créer un projet Jira sur chaque site. Choisir une clé qui matche `[A-Z][A-Z0-9]{1,9}`, par exemple `LAND`.
2. Le projet doit avoir un type d'incident standard (Task de préférence) et un type sous-tâche.
3. Optionnel : amorcer les deux demandes d'exemple, une fois l'app installée. Elles portent les preuves d'Ajaccio et de Marigot (lignes `Libellé : valeur` dans la description et propriété de demande `bm.landfall.evidence`). L'app évalue n'importe quelle demande qui porte des preuves : l'amorçage n'est qu'un jeu de données de démonstration. Il est idempotent : un second appel retrouve les demandes existantes et n'en crée pas de nouvelles.

```bash
forge invoke --environment production --functionKey seed-demo-issues --payload '{"projectKey":"LAND"}'
```

Remplacer `LAND` par la clé réelle. Confirmer les drapeaux avec `forge invoke --help`. La fonction lit `projectKey` ou `payload.projectKey`.

## 7. Contrôle

1. Ouvrir `BM-LANDFALL-AJACCIO` : le panneau **Landfall Desk** doit afficher `READY` (0,8 km, âge = jours depuis le 26 août 2026 ; l'horloge est le jour UTC courant). Ouvrir `BM-LANDFALL-MARIGOT` : `BLOCKED` (12,9 km, conflit de ZEE : zone du point d'escale 8495 contre zone de l'enregistrement 8412).
2. Sur une demande neuve sans preuves, le panneau dit ce qui manque (pas de verdict). Cliquer **Prefill: Marigot**, **Save evidence and assess** : `BLOCKED`. Modifier la position de l'enregistrement et sa zone, enregistrer : le verdict change. Vérifier dans la demande, onglet des propriétés (ou `GET /rest/api/3/issue/<clé>/properties/bm.landfall.evidence`), que la propriété est écrite.
3. Sur une demande `BLOCKED` ou `NEEDS_REVIEW`, le bouton de sous-tâche crée une sous-tâche au nom de l'utilisateur courant. Un second clic ne doit pas en créer une autre (clé KVS `bm.landfall.subtask.<id>.<verdict>`). Si le capteur est muet, le même bouton crée aussi une sous-tâche de vérification humaine (clé KVS `bm.landfall.subtask.<id>.human-verification`). Aucun bouton et aucune sous-tâche sur `READY`, même si le capteur est muet.
4. Dans Rovo, ouvrir une demande et demander à l'agent Landfall Desk « Is the landfall on this issue ready for validation? », puis nommer une autre demande par sa clé. L'action `assess-landfall` est en lecture seule : elle ne crée pas d'incident. Dans Rovo Studio, vérifier que l'outil « Landfall Desk MCP » (`rovo:mcp`) apparaît et peut être ajouté à un agent personnalisé.
5. Teamwork Graph (optionnel, n'influe pas sur le verdict) : la documentation Atlassian indique encore qu'un **administrateur d'organisation** peut être exigé pour les portées `read:graph:*` (https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/). Le 6 décembre 2026 à 14 h 55 (heure de Toronto), un `forge install` (environnement de développement) sur le site de démo `bm-landfall-desk.atlassian.net` (install `daa1e0c9-2505-4411-b2ce-b0b3cb657547`) a accepté `read:graph:issue:jira` et `read:graph:issue-comment:jira` sans administrateur d'organisation, comme le consignent les notes de projet et l'audit V9 du même jour. La production Forge v5.0.0, déployée le 21 décembre 2026, inclut les 10 portées de `manifest.yml`, y compris `read:graph:user:atlassian`, `read:graph:project:jira`, `read:graph:page:confluence`, `read:graph:team:atlassian` et `read:graph:goal:atlassian`. Jira et Confluence sont à jour (Up-to-date), vérifié sur la demande BMLT-2. Le constat du 6 décembre 2026 ci-dessus couvrait les deux premières portées graphe, sur l'environnement de développement. Sur une demande avec des commentaires de moins de 30 jours, le panneau doit les afficher, avec le nom de l'auteur lorsqu'il est disponible. Les autres escales du même projet, les pages Confluence liées, l'équipe et les objectifs s'affichent s'ils existent. Si le graphe est indisponible ou si les portées sont refusées, le verdict du panneau doit rester identique et un message l'expliquer.

## 8. À ne pas faire

- Ne pas commiter de secret, de `.env`, ou de contenu de `.forge/`.
- Ne pas changer la visibilité du dépôt GitHub.
- Ne pas ajouter d'hôte de sortie au-delà des quatre déjà déclarés dans `manifest.yml` : `https://api.open-meteo.com`, `https://marine-api.open-meteo.com`, `https://api.blueintelligence.online`, `https://blueintelligence.online`. L'app appelle ces hôtes. Les verdicts viennent des preuves portées par la demande Jira ; ces flux sont du contexte.
- Ne pas ajouter de portée sans raison. Les portées actuelles sont `read:jira-work`, `write:jira-work`, `storage:app`, plus les portées en lecture seule du graphe `read:graph:issue:jira`, `read:graph:issue-comment:jira`, `read:graph:user:atlassian`, `read:graph:project:jira`, `read:graph:page:confluence`, `read:graph:team:atlassian` et `read:graph:goal:atlassian` (voir le README, « Scopes »).


