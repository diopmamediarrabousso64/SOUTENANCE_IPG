# MediCare Pro

Application de gestion hospitalière (périmètre principal du mémoire de Licence 3), développée à partir du rapport de modélisation UML : 6 acteurs, 21 classes, 7 fonctionnalités.

Aucune dépendance externe : Node.js 22.5 ou plus récent suffit (serveur HTTP et SQLite intégrés à Node).

## Démarrage

```bash
npm start            # initialise la base de démonstration au premier lancement, puis démarre sur http://localhost:3000
npm run seed         # réinitialise la base avec les données de démonstration
npm test             # 7 scénarios de bout en bout (API)
```

Variables d'environnement : `PORT` (défaut 3000), `JITSI_DOMAIN` (défaut `meet.jit.si`). Node affiche un avertissement « SQLite is an experimental feature » : c'est normal.

## Comptes de démonstration (mot de passe : `medicare123`)

| Rôle | E-mail |
|---|---|
| Médecin | medecin@medicare.pro (autre : medecin2@medicare.pro) |
| Patient | patient@medicare.pro (autres : patient2/3/4@medicare.pro) |
| Infirmier | infirmier@medicare.pro |
| Pharmacien | pharmacien@medicare.pro |
| Comptable | comptable@medicare.pro |
| Administrateur | admin@medicare.pro |

## Correspondance avec le rapport UML

| Fonctionnalité | Cas d'utilisation couverts | Où |
|---|---|---|
| Authentification et accès | Se connecter ; Gérer les rôles et permissions ; Contrôler les permissions | `server/auth.js`, `POST /api/login`, page Rôles |
| Patient et dossier médical | Consulter dossier (Patient, Infirmier) ; Consulter et compléter (Médecin) | `GET /api/patients/:id/dossier`, `POST …/dossier/completer` |
| Rendez-vous et consultations | Prendre / suivre / gérer les rendez-vous ; Réaliser une consultation | `/api/rdv` (type `consultation` ou `teleconsultation`, confirmer, reporter, annuler, rappel), `/api/consultations`, page « Mes rendez-vous » du médecin |
| Prescriptions et ordonnances | Créer une prescription ; Générer une ordonnance ; Consulter ; Traiter | `/api/prescriptions` |
| Facturation simplifiée | Créer une facture ; Associer une prestation ; Consulter ; Suivre le statut | `/api/factures` |
| Administration des utilisateurs | Créer, consulter, modifier, supprimer/désactiver un compte | `/api/utilisateurs` |
| Téléconsultation | Démarrer ; Participer ; Communiquer à distance ; Échanger des documents | `/api/tele` |

Les deux diagrammes de séquence sont rejoués par les tests : prise et suivi d'un rendez-vous (vérification de la disponibilité du médecin, planification, rappel, statut) et consultation médicale avec dossier (consulter, enregistrer, compte rendu, compléter).

## Choix d'implémentation à connaître

- **Classes et tables** : une table par classe du diagramme. La spécialisation d'`Utilisateur` utilise une table commune plus une table par sous-classe portant ses attributs propres. `Teleconsultation` est une table liée 1-1 à `Consultation`. Les compositions (Patient–Dossier, Dossier–Allergie/Antécédent, Prescription–Ligne) sont en `ON DELETE CASCADE` ; l'agrégation Facture–Prestation est en `ON DELETE SET NULL`.
- **Écarts avec le diagramme de classes** : une table de support `tele_messages` porte le cas « Communiquer à distance », une table `infirmier_consulte` journalise l'association Infirmier–Dossier (*/*), et `Role` est une entité à part.
- **Désactivation plutôt que suppression** : « Supprimer/Désactiver un utilisateur » désactive le compte pour préserver l'historique médical. Le jeton d'un compte désactivé est refusé immédiatement.
- **Permissions** : vérifiées côté serveur à chaque requête. Modifier les permissions d'un rôle (page Rôles) prend effet tout de suite. Un patient ne peut accéder qu'à son propre dossier, ses rendez-vous, ordonnances et factures.
- **Dispensation** : conformément au périmètre, le pharmacien consulte et traite les prescriptions, sans gestion de stock ni dispensation.
- **Téléconsultation** : messages et échange de fichiers (5 Mo max, stockés dans `data/uploads`), plus la visioconférence **Jitsi Meet intégrée en `iframe`** (`https://meet.jit.si/medicare-pro-{lienSession}`). Le nom de salle utilise le lien de session aléatoire de la consultation (et non son numéro, devinable) et n'est transmis qu'au médecin et au patient concernés. Le serveur Jitsi est configurable avec la variable `JITSI_DOMAIN` (serveur auto-hébergé ou JaaS) ; la CSP n'autorise l'iframe que pour ce domaine. **Limite connue** : sur le serveur public `meet.jit.si`, un appel intégré est coupé au bout de 5 minutes (usage « démo ») ; le bouton « Ouvrir dans un onglet » permet un appel sans limite. Les flux audio/vidéo transitent par le serveur Jitsi, pas par MediCare Pro.

## Sécurité

Mots de passe hachés (scrypt), jetons de session signés HMAC valables 8 h, requêtes SQL paramétrées, en-têtes de sécurité (CSP stricte), affichage des données par `textContent`. Le secret de signature est généré dans `data/.secret` (ou fourni par `MEDICARE_SECRET`).

**Avant tout usage réel avec des données de santé** : mettre l'application derrière HTTPS, changer tous les mots de passe de démonstration, définir `MEDICARE_SECRET`, ajouter une limitation des tentatives de connexion, une journalisation d'audit et une sauvegarde de `data/`. Les exigences légales applicables aux données de santé (hébergement agréé, consentement, etc.) restent à traiter.

## Structure

```
server/   db.js (schéma) · auth.js · seed.js · index.js (API + fichiers statiques)
public/   index.html · app.css · app.js (interface mobile-first, grille bento)
test/     api.test.js
data/     base SQLite et pièces jointes (créés au lancement)
```
