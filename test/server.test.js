const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const sharp = require('sharp');
const { createApp } = require('../server');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const run = require('node:util').promisify(require('node:child_process').execFile);
const ffmpeg = require('@ffmpeg-installer/ffmpeg').path;
const ffprobe = require('@ffprobe-installer/ffprobe').path;

async function setup(t, client, root) {
  const server = createApp(client, root).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const api = (path, init) => fetch(`http://127.0.0.1:${server.address().port}${path}`, init);
  const submit = (body, headers) => api('/api/generate-video', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const status = id => api(`/api/generate-video/status/${id}`).then(r => r.json());
  return { api, submit, status };
}
const start = 'https://files.example/start.png', end = 'https://files.example/end.jpg';
const videoUrl = 'https://files.example/video.mp4';

const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
async function testFolder(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vyra-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('saved storyboard and generated media survive a restart without fal credentials', async t => {
  const root = await testFolder(t);
  const { api, submit, status } = await setup(t, { queue: {
    submit: () => ({ request_id: 'task' }), status: () => ({ status: 'COMPLETED' }),
    result: () => ({ data: { video: { url: videoUrl } } }),
  } }, root);
  const { taskId } = await (await submit({ prompt: 'sunrise' })).json();
  await status(taskId);
  const original = global.fetch;
  t.mock.method(global, 'fetch', (url, init) => url === videoUrl ? new Response('media') : original(url, init));
  const id = randomUUID();
  const project = { name: 'Sunrise', clips: [taskId], params: { prompt: 'sunrise', duration: 8 },
    director: { template: 0, idea: 'Morning', scenes: [{ prompt: 'sunrise', camera: 'Orbit', duration: 8,
      music: 'piano', narration: 'Welcome', transition: 'Cut' }] } };
  const route = `/api/projects/${id}`;
  assert.equal((await api(route, json('PUT', project))).status, 200);
  const reopened = await setup(t, null, root);
  assert.equal((await (await reopened.api('/api/projects')).json())[0].count, 1);
  assert.equal((await reopened.api(route, json('PUT', { ...project, clips: [videoUrl] }))).status, 400);
  assert.equal((await reopened.api(route, json('PUT', { ...project, clips: [randomUUID()] }))).status, 404);
  const saved = await (await reopened.api(route)).json();
  assert.deepEqual(saved.director, project.director);
  assert.equal(saved.params.duration, 8);
  const clip = await reopened.api(`/api/clips/${taskId}`, { headers: { Range: 'bytes=0-2' } });
  assert.equal(clip.status, 206);
  assert.equal(await clip.text(), 'med');
});

test('MP4 export joins mixed sizes, keeps audio and fills silent segments', async t => {
  const root = await testFolder(t);
  const { api } = await setup(t, null, root);
  const clips = [randomUUID(), randomUUID()];
  await run(ffmpeg, ['-f', 'lavfi', '-i', 'color=red:s=160x90:d=1', '-f', 'lavfi', '-i', 'sine=duration=1',
    path.join(root, clips[0] + '.mp4')]);
  await run(ffmpeg, ['-f', 'lavfi', '-i', 'color=blue:s=90x160:d=1', path.join(root, clips[1] + '.mp4')]);
  assert.equal((await api('/api/export', json('POST', { clips: [] }))).status, 400);
  const response = await api('/api/export', json('POST', { clips }));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /video\/mp4/);
  const file = path.join(root, 'out.mp4');
  await fs.writeFile(file, Buffer.from(await response.arrayBuffer()));
  const { stdout } = await run(ffprobe, ['-show_streams', '-of', 'json', file]);
  const { streams } = JSON.parse(stdout);
  assert.deepEqual(streams.map(s => s.codec_name), ['h264', 'aac']);
  assert.ok(streams.every(s => Math.abs(s.duration - 2) < .1));
  const { stdout: samples } = await run(ffmpeg, ['-i', file, '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { encoding: 'buffer' });
  assert.ok(samples.subarray(1000, 14000).some(x => x !== 0));
  assert.ok(samples.subarray(18000).every(x => x === 0));
});

test('routage des trois modes et suivi du bon modèle jusqu’au résultat', async t => {
  for (const [mode, frames, expected] of [
    ['text-to-video', {}, {}],
    ['image-to-video', { startFrameUrl: start }, { image_url: start }],
    ['reference-to-video', { startFrameUrl: start, endFrameUrl: end }, { image_urls: [start, end] }],
  ]) await t.test(mode, async t => {
    const model = `bytedance/seedance-2.0/${mode}`;
    let resultReads = 0;
    const steps = ['IN_QUEUE', 'IN_PROGRESS', 'COMPLETED'];
    const { submit, status } = await setup(t, { queue: {
      submit: (id, { input }) => {
        assert.equal(id, model);
        const { prompt, ...fields } = input;
        assert.match(prompt, /City.*Noir.*Orbit/s);
        assert.deepEqual(fields, { duration: '8', aspect_ratio: '4:3', resolution: '4k', codec: 'H264', ...expected });
        return { request_id: 'provider-id' };
      },
      status: (id, options) => {
        assert.equal(id, model); assert.equal(options.requestId, 'provider-id');
        return { status: steps.shift() };
      },
      result: (id, options) => {
        assert.equal(id, model); assert.equal(options.requestId, 'provider-id'); resultReads++;
        return { data: { video: { url: videoUrl } } };
      },
    } });
    const response = await submit({ prompt: 'City', duration: 8, aspectRatio: '4:3', resolution: '4K', genre: 'Noir', movement: 'Orbit', ...frames });
    assert.equal(response.status, 202);
    const { taskId } = await response.json();
    assert.deepEqual(await status(taskId), { status: 'pending' });
    assert.deepEqual(await status(taskId), { status: 'processing' });
    for (let i = 0; i < 2; i++) assert.deepEqual(await status(taskId), { status: 'completed', videoUrl });
    assert.equal(resultReads, 1);
  });
});

test('les erreurs de suivi temporaires ne perdent pas la tâche ; les refus de rendu sont terminaux', async t => {
  let first = true;
  const { submit, api, status } = await setup(t, { queue: {
    submit: () => ({ request_id: 'id' }),
    status: () => {
      if (first) { first = false; throw new DOMException('timeout', 'TimeoutError'); }
      return { status: 'COMPLETED' };
    },
    result: () => { throw Object.assign(new Error('Unprocessable Entity'), { status: 422, body: { detail: [{ type: 'content_policy_violation' }] } }); },
  } });
  const { taskId } = await (await submit({ prompt: 'test' })).json();
  assert.equal((await api(`/api/generate-video/status/${taskId}`)).status, 504);
  const task = await status(taskId);
  assert.equal(task.status, 'failed'); assert.match(task.error, /modération/);
});

test('les paramètres invalides ne soumettent rien ; le quota et la clé manquante sont explicites', async t => {
  let submits = 0;
  const { submit, api } = await setup(t, { queue: { submit: () => {
    submits++; throw Object.assign(new Error('balance'), { status: 402 });
  } } });
  for (const body of [{ prompt: '\n' }, { prompt: 'x', endFrameUrl: end }, { prompt: 'x', duration: 3 }])
    assert.equal((await submit(body)).status, 400);
  assert.equal((await submit({ prompt: 'x' }, { Origin: 'https://unrelated.example' })).status, 403);
  assert.equal(submits, 0);
  const quota = await submit({ prompt: 'x' });
  assert.equal(quota.status, 402); assert.match((await quota.json()).error, /quota/);
  assert.equal((await api('/api/generate-video/status/absent')).status, 404);
  for (const path of ['/.env', '/server.js', '/server.log']) assert.equal((await api(path)).status, 404);
  const noKey = await setup(t, null);
  assert.equal((await noKey.submit({ prompt: 'x' })).status, 503);
});

test('upload public temporaire : accepte le PNG ; rejette le faux JPEG et les fichiers trop gros', async t => {
  const { api } = await setup(t, { storage: { upload: (file, options) => {
    assert.equal(file.type, 'image/png');
    assert.equal(options.lifecycle.expiresIn, '1d');
    return start;
  } } });
  const send = (buffer, type) => {
    const form = new FormData();
    form.append('frame', new Blob([buffer], { type }), 'frame');
    return api('/api/upload-frame', { method: 'POST', body: form });
  };
  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#123456' } }).png().toBuffer();
  const res = await send(png, 'image/png');
  assert.equal(res.status, 201); assert.deepEqual(await res.json(), { url: start });
  assert.equal((await send(png, 'image/jpeg')).status, 415);
  assert.equal((await send(Buffer.from('not an image'), 'image/png')).status, 415);
  assert.equal((await send(Buffer.alloc(10 * 1024 * 1024 + 1), 'image/png')).status, 413);
});
