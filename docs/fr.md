# Astuce Rouen

Les prochains passages du **métro**, du **TEOR** et des **bus** du réseau Astuce (Métropole Rouen Normandie) à vos arrêts, en temps réel, dans Gladys.

Les données viennent des données ouvertes officielles du réseau, publiées sur [transport.data.gouv.fr](https://transport.data.gouv.fr/datasets/donnees-statiques-et-temps-reel-du-reseau-astuce-metropole-rouen-normandie) sous Licence Ouverte 2.0 : **pas de compte, pas de clé d'API**. L'intégration a besoin d'une connexion Internet (service cloud).

## Installation

1. Dans Gladys, ouvrez **Intégrations**, puis le store des intégrations externes.
2. Cherchez **Astuce Rouen** et cliquez sur **Installer**.
3. Attendez le démarrage du conteneur : l'intégration apparaît dans la liste.

## Configuration

Ouvrez l'onglet **Configuration** de l'intégration :

| Champ                              | Description                                                                                                                        |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Arrêts**                         | Noms des arrêts à suivre, séparés par des points-virgules, ex. `Théâtre des Arts; Boulingrin`. Accents et majuscules indifférents. |
| **Lignes (facultatif)**            | Ne proposer que ces lignes, ex. `Métro; T1; F5`. Vide : toutes les lignes des arrêts.                                              |
| **Alerte de retard**               | Retard, en minutes, à partir duquel le déclencheur « Départ retardé » se déclenche (5 par défaut).                                 |
| **Intervalle de rafraîchissement** | Fréquence de lecture des données temps réel, en secondes (60 par défaut, 30 minimum).                                              |

Vous ne connaissez pas le nom exact d'un arrêt ? Utilisez le bouton **Rechercher un arrêt** : saisissez une partie du nom (`theatre`, `mairie`…), l'intégration liste les arrêts correspondants et leurs lignes.

Le bouton **Mettre à jour les horaires maintenant** télécharge à nouveau les horaires du réseau (sinon fait une fois par jour).

## Appareils

Enregistrez la configuration, puis ouvrez l'onglet **Découverte** : l'intégration propose un **tableau de départs** par ligne et par direction desservant vos arrêts, ex. `Théâtre des Arts · Métro → Georges Braque / Technopôle`. Ajoutez ceux qui vous intéressent.

Chaque tableau a quatre fonctionnalités :

| Fonctionnalité                           | Contenu                                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------------- |
| **Next departure** (prochain départ)     | Minutes avant le prochain départ (arrondies à l'inférieur : 0 = le véhicule est à quai).    |
| **Following departure** (départ suivant) | Minutes avant le départ d'après.                                                            |
| **Destination**                          | Destination du prochain véhicule (une ligne peut avoir plusieurs branches, comme le Métro). |
| **Disruption** (perturbation)            | Alerte trafic en cours sur la ligne, l'arrêt ou tout le réseau, `—` s'il n'y en a pas.      |

Les départs suivis en temps réel utilisent les horaires prévus (avec leur retard) ; les autres, les horaires théoriques.

## Scènes et tableaux de bord

### Déclencheurs de scène

- **Perturbation signalée** : une alerte trafic concernant un tableau suivi est apparue. Filtre par tableau ; variables : ligne, arrêt, direction, message de l'alerte.
- **Fin de perturbation** : l'alerte a été levée. Mêmes filtre et variables.
- **Départ retardé** : un véhicule suivi en temps réel a au moins le retard configuré (une fois par véhicule). Variables : ligne, arrêt, direction, destination, retard (min), départ dans (min), heure de départ.

Pour être prévenu qu'il est temps de partir, utilisez le déclencheur **valeur d'un appareil** de Gladys sur la fonctionnalité **Next departure** (ex. « inférieur à 8 minutes »).

### Actions de scène

- **Lire les prochains départs** : lit un tableau et renvoie les minutes avant le prochain départ, son heure, sa destination, s'il est suivi en temps réel, le départ suivant, la perturbation en cours et une **phrase de résumé** (dans la langue choisie), prête à envoyer dans un message : `Métro → Georges Braque / Technopôle : dans 4 min (08:12), puis 9 min.`
- **Actualiser les départs** : lit les données temps réel tout de suite et met à jour tous les tableaux.

### Widget de tableau de bord

Le widget **Départs Astuce** affiche, pour chaque tableau, la ligne, la destination, le prochain départ (vert : temps réel, gris : théorique, orange : perturbation) et, d'un clic, les prochains départs. Choisissez un tableau dans les réglages du widget pour l'afficher seul, avec ses comptes à rebours en direct et la liste de ses départs. Un bouton **Actualiser** lit les données temps réel tout de suite.

## Bon à savoir

- Les flux temps réel couvrent les trajets de l'heure à venir ; les départs plus lointains viennent des horaires théoriques (marqués « théorique »).
- Si les flux temps réel sont injoignables, les tableaux continuent avec les horaires théoriques et l'écran de configuration le signale.
- Les horaires (environ 5 Mo) sont gardés dans le volume de données de l'intégration et téléchargés à nouveau une fois par jour.

## Aide

Une question, un problème ? Posez-la sur le [forum de la communauté Gladys](https://community.gladysassistant.com) ou ouvrez une issue sur le [dépôt GitHub](https://github.com/prohand/gladys-astuce-rouen/issues).

Cette intégration est indépendante : elle n'est affiliée ni à la Métropole Rouen Normandie ni aux exploitants du réseau. Données © Métropole Rouen Normandie, Licence Ouverte 2.0.
