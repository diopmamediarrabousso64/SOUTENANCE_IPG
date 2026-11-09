# 🏥 MediCare Pro

> **Système de gestion hospitalière** — Projet de soutenance L3, Institut Polytechnique de Guinée (IPG)

Application web full-stack de gestion hospitalière, développée à partir du rapport de modélisation UML : **6 acteurs, 21 classes, 7 fonctionnalités**. Backend en **Node.js** (HTTP natif, sans framework), base de données **PostgreSQL 16**.

---

## 📋 Table des matières

- [Fonctionnalités](#-fonctionnalités)
- [Architecture technique](#-architecture-technique)
- [Prérequis](#-prérequis)
- [Démarrage rapide — Docker](#-démarrage-rapide-docker--recommandé)
- [Démarrage local — sans Docker](#-démarrage-local-sans-docker)
- [Variables d'environnement](#-variables-denvironnement)
- [Comptes de démonstration](#-comptes-de-démonstration)
- [API REST](#-api-rest)
- [Tests](#-tests)
- [Structure du projet](#-structure-du-projet)
- [Correspondance UML](#-correspondance-avec-le-rapport-uml)
- [Sécurité](#-sécurité)

---

## ✨ Fonctionnalités

| Module | Description |
|---|---|
| 🔐 **Authentification** | Connexion par email/mot de passe, JWT signé HMAC-SHA256, inscription patient |
| 👥 **Gestion des utilisateurs** | 6 rôles : Patient, Médecin, Infirmier, Pharmacien, Comptable, Administrateur |
| 📅 **Rendez-vous** | Planification, confirmation, report, annulation, vérification de disponibilité en temps réel |
| 🩺 **Consultations** | Création du compte-rendu, diagnostic, notes cliniques |
| 📹 **Téléconsultation** | Session vidéo via **Jitsi Meet** (iframe), messagerie en session, partage de documents |
| 📁 **Dossier médical** | Allergies, antécédents, historique des consultations, groupe sanguin |
| 💊 **Prescriptions** | Création par le médecin, génération d'ordonnance, délivrance par le pharmacien |
| 🧾 **Facturation** | Émission de factures, prestations, suivi des paiements |
| 🛡️ **Contrôle d'accès RBAC** | 26 permissions granulaires (14 principales + 12 secondaires), vérifiées à chaque requête |
| 📊 **Tableau de bord** | Vue personnalisée selon le rôle connecté |

### Dossier médical enrichi

| Section | Contenu |
|---|---|
| **1.1 Informations générales** | Nom, prénom, date de naissance (et âge), sexe, téléphone, adresse, e-mail, **personne à contacter** (nom, lien, téléphone). Modifiable par le patient (ses propres informations) et par le médecin. Les champs vides affichent « À renseigner ». |
| **1.2 Antécédents médicaux** | Type (médical, chirurgical, hospitalisation, familial, autre), description, date de diagnostic (année ou date complète) et observation du médecin. |
| **1.3 Allergies et intolérances** | Type (médicamenteuse, alimentaire, autre), réaction, gravité, date de déclaration, source (patient, médecin, document médical) et statut **confirmée / suspectée**. Statuts globaux : *aucune allergie connue* et *information non renseignée*. |
| **1.4 Constantes vitales** | Température, tension, fréquences cardiaque et respiratoire, saturation, poids, taille (+ IMC indicatif), chacune avec date, auteur et contexte. Saisie par médecin et infirmier ; **graphiques d'évolution** (poids, tension, température, etc.) filtrables sur 3 mois, 6 mois, 1 an ou tout l'historique, et historique détaillé. |

Le résumé imprimable du dossier reprend ces informations. Le schéma, les permissions (`constante.consulter`, `constante.saisir`) et les données de démonstration sont créés automatiquement au démarrage, y compris sur une base existante.

### Fonctionnalités secondaires (hors périmètre obligatoire du mémoire)

| Module | Description |
|---|---|
| 🛏️ **Hospitalisations** | Admission, suivi (observations + constantes : température, pouls, tension, SpO₂), changement de lit, sortie avec résumé. Un patient n'a qu'un séjour actif, un lit n'accueille qu'un séjour actif (garanti par index uniques). |
| 🏨 **Chambres et lits** | Plan des lits, affectation simple (pas d'algorithme de disponibilité), lit hors service, ajout de chambres/lits par l'administrateur. |
| 💊 **Pharmacie complémentaire** | Stock et seuils d'alerte, mouvements (entrée, sortie, inventaire), délivrance qui décrémente le stock (partielle si rupture) et suivi des ordonnances dispensées. |
| 🧪 **Résultats d'analyses** | Saisie par médecin/infirmier, consultation par le patient concerné, interprétation normal / anormal / critique, filtre sur les résultats anormaux. |
| 📈 **Statistiques** | Indicateurs simples selon le rôle (administrateur, médecin, comptable) : rendez-vous, consultations, occupation des lits, facturation. |
| 🖨️ **Documents administratifs** | Impression / PDF : ordonnance, facture, compte rendu, historique, résumé du dossier, résultats d'analyses, attestation et bulletin de sortie. Exports CSV (compatibles Excel). |

Ces modules s'ajoutent sans toucher aux 7 fonctionnalités principales : schéma, permissions et données de démonstration sont créés automatiquement au démarrage (idempotent, y compris sur une base existante).

---

## 🏗️ Architecture technique

```
medicare-pro/
├── server/
│   ├── index.js      # Serveur HTTP natif Node.js + toutes les routes REST
│   ├── db.js         # Couche d'accès PostgreSQL (pg), schéma SQL et migrations
│   ├── secondaires/  # Fonctionnalités secondaires (schema.js, routes.js)
│   ├── dossier/      # Dossier médical enrichi (schema.js, routes.js)
│   ├── seed.js       # Données de démonstration (rôles, permissions, utilisateurs)
│   └── auth.js       # Hachage PBKDF2, signature et vérification JWT
├── public/
│   ├── index.html    # SPA — point d'entrée
│   ├── app.js        # Interface utilisateur (JS vanilla, grille bento)
│   ├── app.css       # Styles CSS (mobile-first)
│   ├── secondaires.js  # Interface des fonctionnalités secondaires
│   ├── secondaires.css
│   ├── dossier.js, dossier.css  # Dossier médical enrichi
│   └── theme.js, theme.css      # Mode clair / sombre
├── test/
│   ├── api.test.js   # Tests de bout en bout (Node.js built-in test runner)
│   ├── secondaires.test.js
│   └── dossier.test.js
├── Dockerfile
└── docker-compose.yml
```

**Stack :**
- **Runtime** : Node.js ≥ 22.5 — serveur HTTP, crypto et fs **natifs**, zéro framework
- **Base de données** : PostgreSQL 16 via `node-postgres` (`pg`)
- **Authentification** : JWT maison (HMAC-SHA256) + PBKDF2 pour les mots de passe
- **Frontend** : SPA HTML/CSS/JS vanilla (pas de build nécessaire)
- **Visioconférence** : Jitsi Meet intégré en iframe

---

## ✅ Prérequis

### Avec Docker (recommandé)
- [Docker Desktop](https://www.docker.com/products/docker-desktop) ≥ 20 (inclut Docker Compose)

### Sans Docker
- [Node.js](https://nodejs.org/) ≥ 22.5
- [PostgreSQL](https://www.postgresql.org/) ≥ 14, démarré localement sur le port `5432`

---

## 🐳 Démarrage rapide — Docker (recommandé)

> Lance **automatiquement** PostgreSQL et l'application, sans rien installer d'autre.

```bash
# Cloner le projet
git clone <url-du-repo>
cd medicare-pro

# Démarrer (base de données + application)
docker compose up --build
```

L'application est accessible sur : **http://localhost:3000**

```bash
# Arrêter
docker compose down

# Repartir d'une base totalement vide
docker compose down -v && docker compose up --build
```

---

## 💻 Démarrage local — sans Docker

> ⚠️ PostgreSQL doit être **installé et démarré** avant de lancer l'application.

### 1. Créer la base de données

```sql
-- Dans psql ou pgAdmin :
CREATE USER medicare WITH PASSWORD 'medicare_secret';
CREATE DATABASE medicare OWNER medicare;
```

### 2. Installer les dépendances

```bash
npm install
```

### 3. Démarrer l'application

```bash
npm start
```

Cette commande initialise le schéma, insère les données de démonstration (si la base est vide), puis démarre le serveur sur **http://localhost:3000**.

### 4. Réinitialiser les données de démonstration

```bash
npm run seed
```

---

## ⚙️ Variables d'environnement

| Variable | Défaut | Description |
|---|---|---|
| `DATABASE_URL` | `postgres://medicare:medicare_secret@localhost:5432/medicare` | URL de connexion PostgreSQL |
| `PORT` | `3000` | Port d'écoute du serveur HTTP |
| `MEDICARE_SECRET` | *(généré automatiquement en dev)* | Clé secrète pour signer les tokens JWT |
| `JITSI_DOMAIN` | `meet.jit.si` | Domaine Jitsi pour les téléconsultations |

> ⚠️ **En production**, définissez `MEDICARE_SECRET` avec une chaîne aléatoire d'au moins 32 caractères et passez en HTTPS.

---

## 👤 Comptes de démonstration

Mot de passe commun : **`medicare123`**

| Rôle | Email |
|---|---|
| 👨‍⚕️ Médecin | `medecin@medicare.pro` (autre : `medecin2@medicare.pro`) |
| 🤒 Patient | `patient@medicare.pro` (autres : `patient2/3/4@medicare.pro`) |
| 👩‍⚕️ Infirmier | `infirmier@medicare.pro` |
| 💊 Pharmacien | `pharmacien@medicare.pro` |
| 🧾 Comptable | `comptable@medicare.pro` |
| 🔧 Administrateur | `admin@medicare.pro` |

---

## 🔌 API REST

Toutes les routes (sauf `/api/login` et `/api/inscription`) nécessitent :

```
Authorization: Bearer <token>
```

### Authentification

| Méthode | Route | Description |
|---|---|---|
| `POST` | `/api/login` | Connexion — retourne un token JWT |
| `POST` | `/api/inscription` | Inscription d'un nouveau patient |
| `POST` | `/api/logout` | Déconnexion |
| `GET` | `/api/me` | Profil de l'utilisateur connecté |
| `PUT` | `/api/me` | Mise à jour du profil |

### Tableau de bord

| Méthode | Route | Description |
|---|---|---|
| `GET` | `/api/dashboard` | Vue personnalisée selon le rôle |

### Patients & Dossiers médicaux

| Méthode | Route | Description |
|---|---|---|
| `GET` | `/api/patients` | Liste des patients |
| `GET` | `/api/medecins` | Liste des médecins |
| `GET` | `/api/patients/:id/dossier` | Dossier médical complet |
| `POST` | `/api/patients/:id/dossier/completer` | Ajouter allergie / antécédent / groupe sanguin |

### Rendez-vous

| Méthode | Route | Description |
|---|---|---|
| `GET` | `/api/rdv` | Liste des rendez-vous |
| `POST` | `/api/rdv` | Planifier un rendez-vous (`type` : `consultation` ou `teleconsultation`) |
| `GET` | `/api/rdv/disponibilite` | Vérifier la disponibilité d'un médecin |
| `POST` | `/api/rdv/:id/confirmer` | Confirmer |
| `POST` | `/api/rdv/:id/annuler` | Annuler |
| `POST` | `/api/rdv/:id/reporter` | Reporter |
| `POST` | `/api/rdv/:id/rappel` | Marquer le rappel comme envoyé |

### Consultations

| Méthode | Route | Description |
|---|---|---|
| `GET` | `/api/consultations` | Liste des consultations d'un patient |
| `POST` | `/api/consultations` | Créer une consultation |
| `PUT` | `/api/consultations/:id` | Mettre à jour le compte-rendu |

### Téléconsultations

| Méthode | Route | Description |
|---|---|---|
| `GET` | `/api/tele/:id` | Infos de session (lien Jitsi) |
| `POST` | `/api/tele/:id/terminer` | Terminer la session |
| `GET` | `/api/tele/:id/messages` | Messages de la session |
| `POST` | `/api/tele/:id/messages` | Envoyer un message |
| `POST` | `/api/tele/:id/documents` | Uploader un document |

### Prescriptions

| Méthode | Route | Description |
|---|---|---|
| `GET` | `/api/prescriptions` | Liste des prescriptions |
| `POST` | `/api/prescriptions` | Créer une prescription |
| `POST` | `/api/prescriptions/:id/ordonnance` | Générer l'ordonnance |
| `POST` | `/api/prescriptions/:id/traiter` | Traiter (délivrance pharmacien) |

### Facturation

| Méthode | Route | Description |
|---|---|---|
| `GET` | `/api/factures` | Liste des factures |
| `POST` | `/api/factures` | Créer une facture |
| `POST` | `/api/factures/:id/prestations` | Ajouter une prestation |
| `POST` | `/api/factures/:id/payer` | Marquer comme payée |

### Dossier médical enrichi

| Méthode | Route | Description |
|---|---|---|
| `PUT` | `/api/patients/:id/informations` | Modifier les informations générales et la personne à contacter |
| `POST` | `/api/patients/:id/dossier/completer` | Groupe sanguin, allergie (type, statut, source), antécédent (observation), statut « aucune allergie connue » |
| `POST` | `/api/allergies/:id/statut` | Confirmer ou rétrograder une allergie (`confirmee` / `suspectee`) |
| `GET` / `POST` | `/api/patients/:id/constantes` | Historique des mesures / enregistrer une prise de constantes |

### Fonctionnalités secondaires

| Méthode | Route | Description |
|---|---|---|
| `GET` / `POST` | `/api/chambres` | Plan des chambres et lits / créer une chambre |
| `POST` | `/api/chambres/:id/lits` | Ajouter un lit à une chambre |
| `GET` | `/api/lits?disponibles=1` | Lits (libres et en service) |
| `POST` | `/api/lits/:id/actif` | Mettre un lit hors service / en service |
| `GET` / `POST` | `/api/hospitalisations` | Liste (filtres `statut`, `patient`) / admission |
| `GET` | `/api/hospitalisations/:id` | Détail et suivi d'un séjour |
| `POST` | `/api/hospitalisations/:id/affecter` | Affecter ou changer de lit |
| `POST` | `/api/hospitalisations/:id/suivi` | Ajouter une observation (constantes facultatives) |
| `POST` | `/api/hospitalisations/:id/sortie` | Clôturer avec résumé de sortie (médecin) |
| `GET` | `/api/pharmacie/stock` | Catalogue et état du stock |
| `POST` | `/api/pharmacie/medicaments` | Ajouter un médicament |
| `POST` | `/api/pharmacie/medicaments/:id/mouvement` | Entrée, sortie ou inventaire |
| `GET` | `/api/pharmacie/mouvements` · `/delivrances` | Historique des mouvements / ordonnances dispensées |
| `GET` / `POST` | `/api/analyses` | Résultats d'un patient / enregistrer un résultat |
| `GET` | `/api/statistiques` | Indicateurs et graphiques selon le rôle |
| `GET` | `/api/export` · `/api/export/:type` | Exports disponibles / téléchargement CSV |

> `POST /api/prescriptions/:id/traiter` délivre désormais les médicaments : le stock est décrémenté et la délivrance tracée.

### Administration

| Méthode | Route | Description |
|---|---|---|
| `GET` | `/api/utilisateurs` | Liste des utilisateurs |
| `POST` | `/api/utilisateurs` | Créer un utilisateur |
| `PUT` | `/api/utilisateurs/:id` | Modifier un utilisateur |
| `POST` | `/api/utilisateurs/:id/toggle` | Activer / désactiver un compte |
| `GET` | `/api/roles` | Liste des rôles et permissions |

---

## 🧪 Tests

Tests de bout en bout avec le **test runner natif de Node.js** (aucune dépendance externe). Ils **réinitialisent** la base désignée par `DATABASE_URL` : utilisez une base de test (ex. `postgres://medicare:medicare_secret@localhost:5432/medicare_test`).

```bash
npm test
```

Scénarios couverts :
- Authentification (refus mauvais identifiants, protection des routes)
- Gestion des rendez-vous (planification, confirmation, conflit de créneaux)
- Téléconsultation (démarrage, messagerie, clôture)
- Prescriptions et ordonnances
- Facturation
- Fonctionnalités secondaires : hospitalisations (lit unique, patient unique), pharmacie (stock, délivrance partielle), analyses, statistiques, exports CSV, migration idempotente

---

## 📁 Structure du projet

```
medicare-pro/
├── public/                 # Frontend SPA (servi statiquement par Node)
│   ├── index.html
│   ├── app.js              # Interface (JS vanilla, grille bento, mobile-first)
│   ├── app.css
│   ├── secondaires.js      # Interface des fonctionnalités secondaires
│   ├── secondaires.css
│   ├── dossier.js          # Interface du dossier médical enrichi (graphiques SVG)
│   ├── dossier.css
│   ├── theme.js            # Bascule mode clair / sombre
│   └── theme.css
├── server/                 # Backend Node.js
│   ├── index.js            # Serveur HTTP + toutes les routes REST
│   ├── db.js               # Accès PostgreSQL + schéma SQL
│   ├── secondaires/        # Fonctionnalités secondaires (schema.js, routes.js)
│   ├── dossier/            # Dossier médical enrichi (schema.js, routes.js)
│   ├── seed.js             # Données de démonstration
│   └── auth.js             # JWT + PBKDF2
├── test/
│   ├── api.test.js
│   ├── secondaires.test.js
│   └── dossier.test.js
├── data/
│   └── uploads/            # Documents uploadés en téléconsultation
├── Dockerfile              # Image node:22-alpine
├── docker-compose.yml      # app + PostgreSQL 16
└── package.json
```

---

## 📐 Correspondance avec le rapport UML

| Fonctionnalité | Cas d'utilisation couverts | Implémentation |
|---|---|---|
| Authentification & accès | Se connecter ; Gérer les rôles/permissions | `server/auth.js`, `POST /api/login`, page Rôles |
| Patient & dossier médical | Consulter (Patient, Infirmier) ; Compléter (Médecin) | `GET /api/patients/:id/dossier`, `POST …/dossier/completer` |
| Rendez-vous & consultations | Prendre, gérer, confirmer, reporter, annuler ; Réaliser | `/api/rdv`, `/api/consultations` |
| Prescriptions & ordonnances | Créer ; Générer ordonnance ; Consulter ; Traiter | `/api/prescriptions` |
| Facturation | Créer facture ; Ajouter prestation ; Payer | `/api/factures` |
| Administration utilisateurs | Créer, modifier, désactiver | `/api/utilisateurs` |
| Téléconsultation | Démarrer ; Participer ; Messagerie ; Documents | `/api/tele` |

**Choix d'implémentation notables :**
- Une table par classe du diagramme ; spécialisation d'`Utilisateur` par tables séparées par sous-type
- Compositions en `ON DELETE CASCADE`, agrégation Facture–Prestation en `ON DELETE SET NULL`
- Table `tele_messages` pour « Communiquer à distance », `infirmier_consulte` pour l'association Infirmier–Dossier
- Désactivation du compte (pas suppression) pour préserver l'historique médical
- Jitsi Meet : limite de 5 min sur `meet.jit.si` public en iframe ; configurer `JITSI_DOMAIN` pour un serveur auto-hébergé ou JaaS sans limite

---

## 🔒 Sécurité

- Mots de passe hachés avec **PBKDF2** (SHA-256, 100 000 itérations, sel aléatoire 32 octets)
- Tokens **JWT** signés HMAC-SHA256, validité 8 heures
- Contrôle d'accès **RBAC** granulaire : 14 permissions, 6 rôles, vérification à chaque requête
- Rate-limiting sur l'inscription (8 tentatives / 15 min par IP)
- Validation stricte des entrées ; requêtes SQL entièrement paramétrées
- En-têtes de sécurité HTTP (CSP stricte, pas d'iframe tiers hors Jitsi configuré)

> ⚠️ Avant tout usage réel avec des données de santé : HTTPS obligatoire, changer tous les mots de passe de démonstration, définir `MEDICARE_SECRET`, ajouter une journalisation d'audit et respecter les exigences légales applicables (hébergement agréé, consentement, etc.).

---

*Projet académique — Soutenance L3, Institut Polytechnique de Guinée (IPG)*
