# Resto QR — commande par QR code

Chaque table a un QR code. Le client commande depuis son téléphone, la cuisine voit la commande en temps réel, le serveur est alerté quand elle est prête. Le patron gère tables et menu depuis l'écran Admin.

## Lancer sur ton ordinateur
1. Installe Node.js (nodejs.org, version 18 ou plus).
2. Dans ce dossier : `npm install` puis `npm start`.
3. Ouvre http://localhost:3000 (codes par défaut : admin 1234, personnel 0000).

## Mettre en ligne (gratuit) avec Render + Neon
1. Crée un compte sur github.com et envoie ce dossier dans un nouveau dépôt (bouton "uploading an existing file").
2. Crée une base gratuite sur neon.tech. Copie l'adresse de connexion (commence par postgresql://).
3. Sur render.com : New > Web Service > choisis ton dépôt GitHub.
   - Build Command : `npm install`
   - Start Command : `npm start`
   - Variables d'environnement : `ADMIN_PIN` (ton code patron), `STAFF_PIN` (code cuisine/serveur), `DATABASE_URL` (l'adresse Neon).
4. Attends la fin du déploiement : Render te donne un lien public en https.

## Après la mise en ligne
1. Ouvre `ton-lien/#admin`, entre le code admin, règle le nombre de tables et modifie le menu.
2. Clique "Imprimer les QR codes" : ils pointent vers ton lien public. Réimprime-les si le lien change.
3. Cuisine : `ton-lien/#cuisine`. Serveur : `ton-lien/#serveur` (code personnel).
4. Teste avec un téléphone en données mobiles, sans Wi-Fi.

## Photos du menu
Dans Admin, chaque plat a un bouton **Photo** : prends une photo ou choisis-en une dans la galerie. Elle est réduite automatiquement et affichée aux clients. Avec `DATABASE_URL` (Neon), les photos sont conservées.

## Bon à savoir
- Offre gratuite Render : le site se met en veille après 15 min sans visite et met environ 1 minute à se réveiller. Pour l'éviter, crée un moniteur gratuit sur uptimerobot.com qui visite `ton-lien/health` toutes les 5 minutes, ou passe à l'offre payante.
- Sans `DATABASE_URL`, les données sont enregistrées dans un fichier : parfait en local, mais effacé à chaque redéploiement sur Render gratuit. Utilise Neon en production.
- Change toujours les codes `ADMIN_PIN` et `STAFF_PIN`.
