const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const sharp = require('sharp');
const { createApp } = require('../server');

async function setup(t, client) {
  const server = createApp(client).listen(0, '127.0.0.1');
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
