# J1 — étapes manuelles pour Clément

Ces étapes ne peuvent être faites que par une personne de l'association. Cet agent ne crée pas de compte Atlassian, ne provisionne pas de site, et ne lance pas `forge register`, `forge deploy` ou `forge install`.

Le dépôt GitHub reste privé jusqu'au moment choisi juste avant la date limite. Ne pas changer sa visibilité. Le partage externe ci-dessous est le partage de l'app Forge dans la console développeur Atlassian. Ce n'est pas la visibilité GitHub.

Aucun jeton, mot de passe ou fichier `.forge/` ne doit être commité. Le fichier `manifest.yml` contient un identifiant d'application fictif (`00000000-0000-0000-0000-000000000000`). `forge register` le remplace.

## 1. Compte développeur de l'association

1. Créer, toi-même, le compte développeur Atlassian au nom de l'association sur https://id.atlassian.com.
2. Noter l'adresse utilisée hors du dépôt (gestionnaire de mots de passe de l'association).

## 2. Deux sites Jira Cloud

1. Provisionner un site de développement.
2. Provisionner un second site, vide, réservé à la recette (QA).
3. Noter les deux URL (`https://<site>.atlassian.net`) hors du dépôt. La clé de projet n'est pas un secret ; un jeton d'API en est un.

## 3. Forge CLI et enregistrement

Depuis la racine du dépôt, avec Node.js 22 :

```bash
npm install
npm install -g @forge/cli
forge login
forge register
```

`forge register` remplace l'identifiant fictif dans `manifest.yml`. Vérifier le diff avant de le commiter : il ne doit contenir que le nouvel `app.id`, jamais un jeton.

Périmètres déclarés : `read:jira-work`, `write:jira-work`, `storage:app`. Si `forge lint` rejette `storage:app` parce que le stockage clé-valeur courant ne l'exige pas, retirer cette ligne, relancer le lint, et le noter dans le commit.

## 4. Déploiement et installation

Le jour le jour, un environnement `development` sur le site de dev suffit. Le jalon demande aussi un déploiement de production :

```bash
forge deploy -e production
```

Confirmer les options exactes avec `forge deploy --help` si la CLI a changé.

Installer l'app sur les deux sites, produit Jira :

```bash
forge install
```

Répéter l'installation pour le site de dev et pour le site QA vide. Confirmer les drapeaux (`--site`, `--product`, `--environment`) avec `forge install --help`.

## 5. Partage externe

Dans la console développeur Atlassian : Distribution → Sharing. Activer le partage externe pour qu'un autre site Atlassian puisse installer l'app plus tard (jury, site QA distinct). Ne pas rendre le dépôt GitHub public à cette occasion.

## 6. Projet et données de démo

1. Créer un projet Jira sur chaque site. Choisir une clé qui matche `[A-Z][A-Z0-9]{1,9}`, par exemple `LAND`.
2. Le projet doit avoir un type d'incident standard (Task de préférence) et un type sous-tâche.
3. Amorcer les deux demandes, une fois l'app installée. L'amorçage est idempotent : un second appel retrouve les demandes existantes et n'en crée pas de nouvelles.

```bash
forge invoke --environment production --functionKey seed-demo-issues --payload '{"projectKey":"LAND"}'
```

Remplacer `LAND` par la clé réelle. Confirmer les drapeaux avec `forge invoke --help`. La fonction lit `projectKey` ou `payload.projectKey`.

## 7. Contrôle

1. Ouvrir chacune des deux demandes créées. Le panneau **Landfall Desk** doit afficher Ajaccio en `READY` (0,8 km, 102 jours) et Marigot en `BLOCKED` (12,9 km, 102 jours, conflit de ZEE), avec l'horloge `2026-12-06`.
2. Sur la demande Marigot, le bouton de sous-tâche crée une sous-tâche au nom de l'utilisateur courant. Un second clic ne doit pas en créer une autre (clé KVS `bm.landfall.subtask.<id>.<caseId>`).
3. Dans Rovo, demander à l'agent Landfall Desk d'évaluer Ajaccio, puis Marigot. L'action `assess-landfall` est en lecture seule : elle ne crée pas d'incident.

## 8. À ne pas faire

- Ne pas commiter de secret, de `.env`, ou de contenu de `.forge/`.
- Ne pas changer la visibilité du dépôt GitHub.
- Ne pas ajouter d'appel vers une API maritime externe : les verdicts de démo viennent du fichier embarqué.
