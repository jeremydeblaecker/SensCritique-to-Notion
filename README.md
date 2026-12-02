# SensCritique → Notion

Extension Firefox permettant d'ajouter rapidement des films et des séries depuis SensCritique vers des bases Notion dédiées.

L'extension détecte les informations présentes sur les fiches SensCritique, vérifie si le contenu existe déjà dans Notion, puis crée ou met à jour la page correspondante.

## Fonctionnalités

- ajout de films depuis SensCritique vers une base Notion ;
- ajout de séries vers une base Notion distincte ;
- détection et mise à jour d'un contenu déjà présent ;
- prise en charge des contenus vus ou à voir ;
- récupération des principales métadonnées disponibles ;
- ajout de l'affiche dans la propriété Notion `Affiche` lorsqu'elle est de type `files` ;
- aucune couverture de page Notion n'est ajoutée automatiquement ;
- aucune insertion automatique d’un lien « Voir sur SensCritique » dans les pages Notion ;
- vérification de la compatibilité du schéma des bases Notion ;
- configuration séparée des bases Films et Séries ;
- stockage local de la configuration dans Firefox.

## Données prises en charge

### Films

L'extension peut renseigner les propriétés suivantes lorsqu'elles existent dans la base :

- `Titre` ;
- `Titre originel` ;
- `Réalisateur` ;
- `Année` ;
- `Date de sortie` ;
- `Date de visionnage` ;
- `Nbr de visionnage` ;
- `Note` ;
- `Vu` ;
- `Affiche` en option.

### Séries

- `Nom` ;
- `Nom originel` ;
- `Réalisateur` ;
- `Date` ;
- `Nbr de saison` ;
- `Dernier épisode vu` ;
- `Note` ;
- `Statut` (`À voir`, `À venir`, `En cours`, `À jour`, `Fini`) ;
- `Vu` ;
- `Affiche` en option.

## Prérequis

- Firefox 109 ou supérieur ;
- un compte Notion ;
- une intégration Notion disposant d'un token API ;
- deux bases Notion accessibles à cette intégration : une pour les films et une pour les séries.

## Installation temporaire dans Firefox

1. Clonez ou téléchargez ce dépôt.
2. Ouvrez `about:debugging#/runtime/this-firefox`.
3. Cliquez sur **Charger un module complémentaire temporaire…**.
4. Sélectionnez le fichier `manifest.json`.
5. Ouvrez les options de l'extension pour effectuer la configuration.

L'installation temporaire disparaît au redémarrage de Firefox.

## Configuration Notion

Dans les options de l'extension, renseignez :

- le token de votre intégration Notion ;
- l'identifiant de la base Films ;
- l'identifiant de la base Séries.

Utilisez ensuite **Tester la connexion**. L'extension vérifie :

- l'accès aux deux bases ;
- la présence des propriétés attendues ;
- leur type Notion ;
- la présence éventuelle d'une propriété `Affiche` de type `files`.

Les identifiants de bases peuvent être saisis avec ou sans tirets.

## Utilisation

1. Ouvrez une fiche film ou série sur SensCritique.
2. L'extension détecte le contenu.
3. Utilisez l'interface de l'extension pour l'ajouter à Notion.
4. Si une entrée portant le même titre existe déjà, l'extension cherche à l'identifier précisément, notamment grâce à l'année.
5. L'entrée est ensuite créée ou mise à jour dans la base appropriée.

## Permissions

L'extension demande uniquement les permissions nécessaires à son fonctionnement :

- `storage` : conserver la configuration localement ;
- `https://www.senscritique.com/*` : lire les informations des fiches SensCritique ;
- `https://api.notion.com/*` : communiquer avec l'API officielle Notion.

## Confidentialité

Le token Notion et les identifiants des bases sont enregistrés dans le stockage local de Firefox via `browser.storage.local`.

Ils ne sont pas envoyés à un serveur tiers appartenant à ce projet. Le token est utilisé uniquement pour communiquer directement avec l'API Notion.

Ne partagez jamais votre token Notion et révoquez-le depuis Notion s'il est compromis.

## Structure du projet

```text
.
├── manifest.json
├── background.js
├── content.js
├── popup.html
├── popup.js
├── options.html
├── options.js
└── icons/
```

- `content.js` : extraction des informations depuis SensCritique ;
- `background.js` : communication avec Notion et transformation des données ;
- `options.*` : configuration et validation des bases ;
- `popup.*` : état de la connexion et accès aux options.

## Limites

SensCritique est une application web susceptible d'évoluer. Une modification de sa structure HTML peut nécessiter une adaptation du parseur.

De même, les propriétés des bases Notion doivent respecter les noms et types attendus pour que toutes les données puissent être synchronisées.

## Développement

Après une modification :

1. ouvrez `about:debugging#/runtime/this-firefox` ;
2. cliquez sur **Recharger** pour l'extension ;
3. rechargez la page SensCritique testée.

## Avertissement

Ce projet est indépendant et n'est affilié ni à SensCritique ni à Notion.
