# Vyra Studio · Seedance

## Démarrage local

1. Installez **Node.js 22.12 ou ultérieur**. À la racine du projet, exécutez `npm ci`.
2. Créez une [clé fal.ai](https://fal.ai/dashboard/keys) sur un compte disposant de crédits et de l’accès Seedance. Si `.env` n’existe pas, copiez [.env.example](./.env.example) vers `.env`. Sinon, **gardez son contenu** et ajoutez ou mettez à jour la ligne `FAL_KEY=...`. `PORT` est facultatif (3000 par défaut).
3. Lancez `npm start`, puis ouvrez **http://127.0.0.1:3000** (ou le port affiché). Sous PowerShell, utilisez `npm.cmd` si l’exécution de `npm.ps1` est bloquée. Aucun serveur Python n’est nécessaire. Un double-clic sur le HTML ou Live Server ne fournit pas l’API.

Saisissez un prompt puis cliquez sur **Generate** pour soumettre une génération facturable. Sans image, le serveur utilise [text-to-video](https://fal.ai/models/bytedance/seedance-2.0/text-to-video/api) ; avec une image de départ, [image-to-video](https://fal.ai/models/bytedance/seedance-2.0/image-to-video/api) ; avec deux images, [reference-to-video](https://fal.ai/models/bytedance/seedance-2.0/reference-to-video/api). Dans ce dernier mode les images guident le début et la fin, sans imposer des images clés exactes. Cliquez sur une miniature importée pour la retirer. Si l’éditeur est masqué, agrandissez la fenêtre au-delà de 920 px.

Le bouton soleil/lune dans la barre du haut permet de passer du thème sombre au thème clair. Le navigateur mémorise ce choix ; les couleurs de la vidéo ne changent pas.

La barre latérale ouvre les pages Projects, Assets (explorateur de fichiers), Chat et Upgrade (bouton en haut à droite), ainsi que Search, Image, Edit, Upscale, Audio, Film Studio, Community, Tools, Apps et More. Ce sont des démos côté interface : projets, fichiers, pistes, publications et tarifs sont des données d'exemple, le chat et les images sont générés localement (aucune IA connectée), la lecture audio et l'upscale sont simulés et la facturation n'est pas branchée. L'adresse change (`#/chat`, `#/upgrade`…), donc le bouton Retour du navigateur fonctionne.

Le navigateur interroge le serveur toutes les 3 secondes. Les clips s’ajoutent à « Scene 1 » dans l’ordre de réception ; leurs durées viennent des métadonnées des vidéos. Quitter la page arrête le suivi local, **pas** une tâche déjà soumise à fal.ai. Les clips ne sont pas sauvegardés entre deux ouvertures de la page.

## Fichiers et API

- [server.js](./server.js) : Express et client fal.ai, uniquement côté serveur. Les trois routes sont `POST /api/upload-frame` (multipart, champ `frame`, JPEG/PNG/WebP ≤ 10 Mo → `{url}`), `POST /api/generate-video` (paramètres de l’éditeur → `{taskId, status}`) et `GET /api/generate-video/status/:taskId` (`pending`, `processing`, `completed` avec `videoUrl`, ou `failed` avec `error`).
- [ai-video-studio/](./ai-video-studio/) : interface source. Le [HTML autonome](./download/ai-video-studio-standalone.html) est aussi servi sur `/ai-video-studio-standalone.html` par le même serveur ; il n’embarque pas le backend.
- [test/server.test.js](./test/server.test.js) : tests des routes avec un faux client fal.ai. `npm test` ne lit pas `.env` et ne consomme aucun crédit.

Les images sont envoyées au stockage fal avec une expiration demandée de 24 h. Leurs URL sont publiques : n’y envoyez pas de données confidentielles. Les identifiants de suivi expirent après 24 h ou au redémarrage du serveur. Cette installation est prévue pour un usage local, pas pour un déploiement public sans authentification ni contrôle de dépenses. Ne versionnez jamais `.env` ; si une ancienne version contenant une clé a été partagée, révoquez cette clé.

Sous Windows, si npm signale `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` sur un réseau d’entreprise, Node 22.15+ peut utiliser les certificats Windows : exécutez `$env:NODE_OPTIONS='--use-system-ca'` dans le même terminal avant `npm ci` et `npm start`. Ne désactivez pas la vérification TLS.
