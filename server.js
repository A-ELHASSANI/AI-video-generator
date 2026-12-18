const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const { createWriteStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { exportVideo } = require('./media');
const { randomUUID } = require('node:crypto');
const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const { createFalClient } = require('@fal-ai/client');

const MODEL = 'bytedance/seedance-2.0';
const DAY = 24 * 60 * 60 * 1000;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0, parts: 2 },
}).single('frame');

class ApiProblem extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function publicProblem(err) {
  if (err instanceof ApiProblem) return err;
  if (err instanceof multer.MulterError) return err.code === 'LIMIT_FILE_SIZE'
    ? new ApiProblem(413, 'Image trop volumineuse (10 Mo maximum).')
    : new ApiProblem(400, 'Envoyez une seule image dans le champ « frame ».');
  if (err.type === 'entity.parse.failed') return new ApiProblem(400, 'Le JSON reçu est invalide.');
  if (err.type === 'entity.too.large') return new ApiProblem(413, 'Requête trop volumineuse.');
  // Les détails bruts du fournisseur peuvent contenir le prompt ou des données privées.
  const detail = `${err.message} ${JSON.stringify(err.body?.detail ?? '')} ${err.body?.error_type ?? ''}`;
  if (err.status === 402 || /quota|insufficient.*(credit|balance)|exhausted balance|billing/i.test(detail))
    return new ApiProblem(402, 'Crédits fal.ai insuffisants ou quota dépassé.');
  if (/content.policy|content.checker|moderation|safety|sensitive|prompt.*reject/i.test(detail))
    return new ApiProblem(422, 'Prompt ou image rejeté par la modération Seedance.');
  if (err.status === 429) return new ApiProblem(429, 'Limite de requêtes fal.ai atteinte. Réessayez plus tard.');
  if (err.name === 'TimeoutError' || err.name === 'AbortError' || [408, 504].includes(err.status) || /timed? ?out|timeout/i.test(detail))
    return new ApiProblem(504, 'Délai de réponse de fal.ai dépassé.');
  if ([401, 403].includes(err.status)) return new ApiProblem(503, 'Accès Seedance refusé. Vérifiez la clé et les droits du compte fal.ai.');
  if ([400, 422].includes(err.status)) return new ApiProblem(422, 'Seedance a refusé le prompt, les images ou les paramètres.');
  return new ApiProblem(502, 'Le service fal.ai est indisponible ou a renvoyé une réponse invalide.');
}

function httpsUrl(value) {
  if (typeof value !== 'string' || value.length > 8192 || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password;
}

function buildJob(body) {
  const { prompt, startFrameUrl, endFrameUrl, duration = 4, aspectRatio = '16:9',
    resolution = '720p', genre = 'None', movement = 'None' } = body ?? {};
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000)
    throw new ApiProblem(400, 'Saisissez un prompt de 1 à 4 000 caractères.');
  if ([startFrameUrl, endFrameUrl].some(url => url != null && !httpsUrl(url)))
    throw new ApiProblem(400, 'Une image doit avoir une URL HTTPS publique.');
  if (endFrameUrl && !startFrameUrl) throw new ApiProblem(400, 'Ajoutez une image de départ avant l’image de fin.');
  if (!['string', 'number'].includes(typeof duration) || !/^(?:[4-9]|1[0-5])$/.test(String(duration)) ||
      !['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'].includes(aspectRatio) ||
      !['480p', '720p', '1080p', '4K', '4k'].includes(resolution) ||
      [genre, movement].some(v => typeof v !== 'string' || v.length > 80))
    throw new ApiProblem(400, 'Durée, format, résolution, genre ou mouvement invalide.');

  const instructions = [prompt.trim()];
  if (genre && genre !== 'None') instructions.push(`Genre: ${genre}.`);
  if (movement && movement !== 'None') instructions.push(`Camera movement: ${movement}.`);
  if (endFrameUrl) instructions.push('Use @Image1 as the opening reference and @Image2 as the closing reference.');
  const input = {
    prompt: instructions.join('\n'), duration: String(duration), aspect_ratio: aspectRatio,
    resolution: resolution.toLowerCase(), codec: 'H264',
  };
  if (endFrameUrl) return { model: `${MODEL}/reference-to-video`, input: { ...input, image_urls: [startFrameUrl, endFrameUrl] } };
  if (startFrameUrl) return { model: `${MODEL}/image-to-video`, input: { ...input, image_url: startFrameUrl } };
  return { model: `${MODEL}/text-to-video`, input };
}

async function uploadFrame(client, file) {
  if (!file) throw new ApiProblem(400, 'Sélectionnez une image JPEG, PNG ou WebP.');
  let metadata;
  try { metadata = await sharp(file.buffer, { limitInputPixels: 40_000_000 }).metadata(); }
  catch { throw new ApiProblem(415, 'Image illisible ou invalide. Utilisez un JPEG, PNG ou WebP.'); }
  const type = `image/${metadata.format}`;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(type) || file.mimetype !== type)
    throw new ApiProblem(415, 'Format image invalide. Utilisez un JPEG, PNG ou WebP.');
  const blob = new File([file.buffer], `frame.${metadata.format}`, { type });
  const url = await client.storage.upload(blob, { lifecycle: { expiresIn: '1d' } });
  if (!httpsUrl(url)) throw new ApiProblem(502, 'Le stockage fal.ai n’a pas fourni d’URL publique.');
  return url;
}

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
function checkId(id) {
  if (typeof id !== 'string' || !uuid.test(id)) throw new ApiProblem(400, 'Identifiant invalide.');
}
function projectData(body) {
  const { name, params, director, clips } = body ?? {};
  const text = (s, max) => typeof s === 'string' && s.length <= max;
  const cameras = ['None', 'Zoom in', 'Zoom out', 'Pan left', 'Pan right', 'Dolly in', 'Orbit', 'Crane up'];
  const durations = [4, 5, 8, 10, 12];
  if (!text(name, 80) || !name.trim() || !text(params?.prompt, 4000) ||
      !text(director?.idea, 500) || !Number.isInteger(director.template) || director.template < 0 || director.template > 3 ||
      !Array.isArray(director.scenes) || director.scenes.length > 12 ||
      !director.scenes.every(s => text(s?.prompt, 4000) && cameras.includes(s.camera) && text(s.narration, 500) &&
        text(s.music, 500) && text(s.transition, 100) && durations.includes(s.duration)))
    throw new ApiProblem(400, 'Projet ou storyboard invalide.');
  const { prompt, duration = 4, aspectRatio = '16:9', resolution = '720p', genre = 'None', movement = 'None' } = params;
  if (!durations.includes(duration) || !cameras.includes(movement) ||
      !['16:9', '9:16', '1:1', '4:3', '21:9'].includes(aspectRatio) || !['720p', '1080p', '4K'].includes(resolution) ||
      !['None', 'Cinematic', 'Sci-Fi', 'Noir', 'Documentary', 'Music video'].includes(genre))
    throw new ApiProblem(400, 'Paramètres du projet invalides.');
  return { name: name.trim(), params: { prompt, duration, aspectRatio, resolution, genre, movement }, director, clips };
}

function createApp(client, root = path.join(os.homedir(), '.vyra-studio')) {
  const app = express();
  const tasks = new Map();
  app.disable('x-powered-by');
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const origin = req.get('origin');
    if (!['localhost', '127.0.0.1'].includes(req.hostname) || (origin && origin !== `${req.protocol}://${req.get('host')}`))
      throw new ApiProblem(403, 'Utilisez l’interface servie par le serveur local.');
    next();
  });
  const clipPath = id => path.join(root, `${id}.mp4`);
  const projectPath = id => path.join(root, `${id}.json`);
  async function localClips(ids) {
    if (!Array.isArray(ids) || ids.length > 50) throw new ApiProblem(400, '50 clips maximum par projet.');
    ids.forEach(checkId);
    for (const id of ids) {
      const file = clipPath(id);
      try { await fs.access(file); continue; }
      catch (err) { if (err.code !== 'ENOENT') throw err; }
      const url = tasks.get(id)?.result?.videoUrl;
      if (!url) throw new ApiProblem(404, 'Clip manquant ou tâche expirée.');
      const tmp = path.join(root, randomUUID() + '.part');
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(180000) });
        if (!response.ok || !response.body) throw new ApiProblem(502, 'Téléchargement du clip impossible.');
        await pipeline(response.body, createWriteStream(tmp));
        await fs.rename(tmp, file);
      } finally {
        await fs.rm(tmp, { force: true });
      }
    }
    return ids.map(clipPath);
  }
  const json = express.json({ limit: '512kb' });
  app.use(['/api/projects', '/api/clips', '/api/export'], async (req, res, next) => {
    await fs.mkdir(root, { recursive: true });
    next();
  });
  app.get('/api/projects', async (req, res) => {
    const projects = [];
    for (const file of await fs.readdir(root)) {
      if (!file.endsWith('.json') || !uuid.test(file.slice(0, -5))) continue;
      const { id, name, clips, updated } = JSON.parse(await fs.readFile(path.join(root, file), 'utf8'));
      projects.push({ id, name, count: clips.length, updated });
    }
    res.json(projects.sort((a, b) => b.updated - a.updated));
  });
  app.get('/api/projects/:id', async (req, res) => {
    checkId(req.params.id);
    res.json(JSON.parse(await fs.readFile(projectPath(req.params.id), 'utf8')));
  });
  app.put('/api/projects/:id', json, async (req, res) => {
    const { id } = req.params;
    checkId(id);
    const project = projectData(req.body);
    await localClips(project.clips);
    const tmp = path.join(root, randomUUID() + '.part');
    try {
      await fs.writeFile(tmp, JSON.stringify({ ...project, id, updated: Date.now() }));
      await fs.rename(tmp, projectPath(id));
    } finally {
      await fs.rm(tmp, { force: true });
    }
    res.json({ id });
  });
  app.get('/api/clips/:id', (req, res) => {
    checkId(req.params.id);
    res.sendFile(clipPath(req.params.id), { dotfiles: 'allow' });
  });
  app.post('/api/export', json, async (req, res) => {
    const files = await localClips(req.body?.clips);
    if (!files.length) throw new ApiProblem(400, 'Ajoutez un clip avant l’export.');
    const output = path.join(root, `${randomUUID()}.export.mp4`);
    try {
      await exportVideo(files, output);
      await new Promise((resolve, reject) => res.download(output, 'Vyra.mp4', { dotfiles: 'allow' },
        err => err ? reject(err) : resolve()));
    } catch (err) {
      console.error('Export FFmpeg:', err.message);
      throw new ApiProblem(500, 'Export MP4 impossible. Vérifiez les clips et l’espace disque.');
    } finally {
      await fs.rm(output, { force: true });
    }
  });
  app.use(['/api/projects', '/api/clips', '/api/export'], (err, req, res, next) => {
    if (err instanceof ApiProblem || err.type?.startsWith('entity.')) return next(err);
    if (err.code === 'ENOENT') return next(new ApiProblem(404, 'Projet ou clip introuvable.'));
    console.error('Stockage local:', err.message);
    next(new ApiProblem(500, 'Impossible de lire ou enregistrer le projet et ses clips.'));
  });
  app.use(['/api/upload-frame', '/api/generate-video'], (req, res, next) => {
    if (!client) throw new ApiProblem(503, 'Clé fal.ai manquante. Configurez FAL_KEY dans le .env du serveur, puis redémarrez-le.');
    next();
  });
  app.post('/api/upload-frame', upload, async (req, res) => {
    res.status(201).json({ url: await uploadFrame(client, req.file) });
  });
  app.post('/api/generate-video', express.json({ limit: '32kb' }), async (req, res) => {
    const { model, input } = buildJob(req.body);
    const { request_id: requestId } = await client.queue.submit(model, {
      input, abortSignal: AbortSignal.timeout(30_000), startTimeout: 900,
    });
    if (!requestId) throw new ApiProblem(502, 'fal.ai n’a pas confirmé la mise en file.');
    for (const [id, task] of tasks) if (task.expires <= Date.now()) tasks.delete(id);
    const taskId = randomUUID();
    tasks.set(taskId, { model, requestId, expires: Date.now() + DAY });
    res.status(202).json({ taskId, status: 'pending' });
  });
  app.get('/api/generate-video/status/:taskId', async (req, res) => {
    const task = tasks.get(req.params.taskId);
    if (!task || task.expires <= Date.now()) throw new ApiProblem(404, 'Tâche inconnue ou expirée.');
    if (task.result) return res.json(task.result);
    const options = { requestId: task.requestId, abortSignal: AbortSignal.timeout(30_000) };
    let terminalFailure = false;
    try {
      const progress = await client.queue.status(task.model, options);
      if (progress.status === 'IN_QUEUE') return res.json({ status: 'pending' });
      if (progress.status === 'IN_PROGRESS') return res.json({ status: 'processing' });
      if (progress.error || progress.status === 'FAILED') {
        terminalFailure = true;
        throw new Error(`${progress.error_type || ''} ${progress.error || ''}`);
      }
      if (progress.status !== 'COMPLETED') throw new ApiProblem(502, 'Statut fal.ai inattendu.');
      const { data } = await client.queue.result(task.model, options);
      if (!httpsUrl(data?.video?.url)) {
        terminalFailure = true;
        throw new ApiProblem(502, 'Seedance n’a pas renvoyé de vidéo lisible.');
      }
      task.result = { status: 'completed', videoUrl: data.video.url };
    } catch (err) {
      const problem = publicProblem(err);
      // Une panne de lecture du résultat ne transforme pas un rendu terminé en échec.
      if (!terminalFailure && ![400, 402, 422].includes(problem.status)) throw problem;
      task.result = { status: 'failed', error: problem.message };
    }
    res.json(task.result);
  });
  for (const file of ['index.html', 'styles.css', 'app.js']) {
    app.get(file === 'index.html' ? ['/', '/index.html'] : `/${file}`,
      (_, res) => res.sendFile(path.join(__dirname, 'ai-video-studio', file)));
  }
  app.get('/ai-video-studio-standalone.html', (_, res) =>
    res.sendFile(path.join(__dirname, 'download', 'ai-video-studio-standalone.html')));
  app.use((_, res) => res.status(404).json({ error: 'Route introuvable.' }));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const problem = publicProblem(err);
    res.status(problem.status).json({ error: problem.message });
  });
  return app;
}

if (require.main === module) {
  const key = process.env.FAL_KEY?.trim();
  const port = Number(process.env.PORT || 3000);
  if (!key) console.warn('FAL_KEY absente : la génération et les envois sont désactivés.');
  // Le SDK de stockage n’accepte pas de signal par upload ; borner aussi ses requêtes HTTP.
  const client = key && createFalClient({ credentials: key, fetch: (url, init = {}) =>
    fetch(url, { ...init, signal: init.signal || AbortSignal.timeout(30_000) }) });
  createApp(client)
    .listen(port, '127.0.0.1', () => console.log(`Vyra Studio : http://127.0.0.1:${port}`));
}
module.exports = { createApp };
