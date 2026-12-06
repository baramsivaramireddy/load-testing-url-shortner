const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const sqlite3 = require('sqlite3');
const {
  CodeGeneratorService,
  RepositoryService,
  createAppServer,
} = require('../dist/server.js');

let db;
let server;
let baseUrl;
const codeGenerator = new CodeGeneratorService();

before(async () => {
  db = new sqlite3.Database(':memory:');
  await new RepositoryService(db).initialize();
  server = createAppServer(db).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve, reject) => db.close((error) => error ? reject(error) : resolve()));
});

test('Base62 codes are seven characters and use the supported alphabet', () => {
  assert.equal(codeGenerator.encode(0), 'AAAAAAA');
  assert.equal(codeGenerator.encode(61), 'AAAAAA9');
  assert.match(codeGenerator.generateCode(), /^[A-Za-z0-9]{7}$/);
});

test('creates a short link and redirects using both supported routes', async () => {
  const createResponse = await fetch(`${baseUrl}/api/links`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ long_url: 'https://example.com/some/path' }),
  });
  const created = await createResponse.json();

  assert.equal(createResponse.status, 201);
  assert.match(created.code, /^[A-Za-z0-9]{7}$/);
  assert.equal(created.short_url, `${baseUrl}/${created.code}`);

  for (const route of [`/${created.code}`, `/api/links/${created.code}`]) {
    const redirect = await fetch(`${baseUrl}${route}`, { redirect: 'manual' });
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get('location'), 'https://example.com/some/path');
  }
});

test('rejects invalid URLs and returns not found for missing codes', async () => {
  const invalid = await fetch(`${baseUrl}/api/links`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ long_url: 'javascript:alert(1)' }),
  });
  assert.equal(invalid.status, 400);

  const malformed = await fetch(`${baseUrl}/api/links`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{',
  });
  assert.equal(malformed.status, 400);
  assert.deepEqual(await malformed.json(), { error: 'Request body must be valid JSON.' });

  const missing = await fetch(`${baseUrl}/api/links/AAAAAAA`, { redirect: 'manual' });
  assert.equal(missing.status, 404);
});

test('retries code collisions three times then reports a conflict', async () => {
  const first = await fetch(`${baseUrl}/api/links`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ long_url: 'https://example.com/first' }),
  });
  assert.equal(first.status, 201);
  const { code } = await first.json();

  let attempts = 0;
  const collisionServer = createAppServer(db, {
    generateCode: () => {
      attempts += 1;
      return code;
    },
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => collisionServer.once('listening', resolve));

  try {
    const response = await fetch(`http://127.0.0.1:${collisionServer.address().port}/api/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ long_url: 'https://example.com/second' }),
    });
    assert.equal(response.status, 409);
    assert.equal(attempts, 3);
  } finally {
    await new Promise((resolve) => collisionServer.close(resolve));
  }
});
