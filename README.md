# Vyra Studio · Seedance

## Démarrage local

L’accueil (`#/home`) présente une animation 3D en parallaxe. **Open video studio** ouvre l’éditeur (`#/studio`) ; le logo Vyra permet de revenir à l’accueil sans recharger le projet.

1. Installez **Node.js 22.12 ou ultérieur**. À la racine du projet, exécutez `npm ci`.
2. Pour générer des vidéos ou envoyer des images, créez une [clé fal.ai](https://fal.ai/dashboard/keys) sur un compte disposant de crédits et de l’accès Seedance. Si `.env` n’existe pas, copiez [.env.example](./.env.example) vers `.env`. Sinon, **gardez son contenu** et ajoutez ou mettez à jour la ligne `FAL_KEY=...`. `PORT` est facultatif (3000 par défaut). Les fonctions locales ci-dessous ne nécessitent pas de clé.
3. Lancez `npm start`, puis ouvrez **http://127.0.0.1:3000** (ou le port affiché). Sous PowerShell, utilisez `npm.cmd` si l’exécution de `npm.ps1` est bloquée. Aucun serveur Python n’est nécessaire. Un double-clic sur le HTML ou Live Server ne fournit pas l’API.

Saisissez un prompt puis cliquez sur **Generate** pour soumettre une génération facturable. Sans image, le serveur utilise [text-to-video](https://fal.ai/models/bytedance/seedance-2.0/text-to-video/api) ; avec une image de départ, [image-to-video](https://fal.ai/models/bytedance/seedance-2.0/image-to-video/api) ; avec deux images, [reference-to-video](https://fal.ai/models/bytedance/seedance-2.0/reference-to-video/api). Dans ce dernier mode les images guident le début et la fin, sans imposer des images clés exactes. Cliquez sur une miniature importée pour la retirer. Si l’éditeur est masqué, agrandissez la fenêtre au-delà de 920 px.

Le bouton soleil/lune dans la barre du haut permet de passer du thème sombre au thème clair. Le navigateur mémorise ce choix ; les couleurs de la vidéo ne changent pas.

## Storyboard, projets et export local

1. **AI Director** (`#/director`) : saisissez une idée, choisissez un modèle local et cliquez sur **Build storyboard**. Les quatre scènes sont modifiables. **Send to studio** transfère le prompt, la durée et le mouvement de caméra sans lancer de génération. Cliquez sur **Generate** pour chaque scène voulue, dans l’ordre.
2. **Save project** : nommez le projet au premier enregistrement. Le serveur copie les clips terminés, le storyboard, le prompt et les paramètres de génération dans `.vyra-studio` sous votre dossier utilisateur Windows. Enregistrez à nouveau après chaque modification et avant de quitter ou de redémarrer le serveur. **Projects** permet de rouvrir le projet. Les images de référence temporaires doivent être réimportées.
3. **Export MP4** : FFmpeg et FFprobe, installés avec `npm ci`, assemblent jusqu’à 50 clips dans l’ordre de la timeline, aux dimensions du premier clip (bandes si nécessaire), en H.264 à 30 i/s avec son AAC. Les clips muets restent silencieux. La narration, la musique et les transitions du storyboard sont des notes, pas des effets appliqués. L’export conserve aussi les copies locales des clips, mais ne sauvegarde pas le projet.

Le navigateur interroge le serveur toutes les 3 secondes. Les clips s’ajoutent à « Scene 1 » dans l’ordre de réception. Quitter la page arrête le suivi local, **pas** une tâche déjà soumise à fal.ai. Les projets marqués Sample, Assets, Chat, Image, Edit, Upscale, Audio, Community et les tarifs restent des démonstrations.

## Fichiers et API

- [server.js](./server.js) : Express et client fal.ai, uniquement côté serveur. Routes fal.ai : `POST /api/upload-frame` (multipart, champ `frame`, JPEG/PNG/WebP ≤ 10 Mo → `{url}`), `POST /api/generate-video` (paramètres de l’éditeur → `{taskId, status}`) et `GET /api/generate-video/status/:taskId` (`pending`, `processing`, `completed` avec `videoUrl`, ou `failed` avec `error`).
- Routes locales : `GET /api/projects`, `GET` et `PUT /api/projects/:id`, `GET /api/clips/:id`, `POST /api/export` (`{clips: [id, ...]}` → MP4 via [media.js](./media.js)).
- [ai-video-studio/](./ai-video-studio/) : interface source. Le [HTML autonome](./download/ai-video-studio-standalone.html) est aussi servi sur `/ai-video-studio-standalone.html` par le même serveur ; il n’embarque pas le backend.
- [test/server.test.js](./test/server.test.js) : tests des routes avec un faux client fal.ai. `npm test` ne lit pas `.env` et ne consomme aucun crédit.

Les images sont envoyées au stockage fal avec une expiration demandée de 24 h. Leurs URL sont publiques : n’y envoyez pas de données confidentielles. Les identifiants de suivi expirent après 24 h ou au redémarrage du serveur. Cette installation est prévue pour un usage local, pas pour un déploiement public sans authentification ni contrôle de dépenses. Ne versionnez jamais `.env` ; si une ancienne version contenant une clé a été partagée, révoquez cette clé.

Sous Windows, si npm signale `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` sur un réseau d’entreprise, Node 22.15+ peut utiliser les certificats Windows : exécutez `$env:NODE_OPTIONS='--use-system-ca'` dans le même terminal avant `npm ci` et `npm start`. Ne désactivez pas la vérification TLS.
