import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, it, before, after } from 'node:test';
import express from 'express';
import { createApiRouter } from '../src/api-routes.js';
import { createTempVaultsRoot } from './helpers/temp-vault.js';

var UNKNOWN_SECTION_ERROR = 'Section "nope" not found. Valid sections: api, guides. Use the overview tool for subfolders.';

var testVault = createTempVaultsRoot({
  docs: {
    files: {
      'api/Page.md': '# Page\n\nApiRouteNeedle',
      'guides/Intro.md': '# Intro\n\nApiRouteNeedle',
    },
  },
});
var vault = { toolPrefix: 'docs', name: 'Docs', description: '', path: join(testVault.root, 'docs') };
var server;
var baseUrl;

before(async function () {
  var app = express();
  app.use(createApiRouter([vault], null));
  await new Promise(function (resolve) {
    server = app.listen(0, resolve);
  });
  baseUrl = `http://localhost:${server.address().port}`;
});

after(async function () {
  await new Promise(function (resolve) {
    server.close(resolve);
  });
  testVault.cleanup();
});

describe('vault API parameters', function () {
  it('rejects a repeated section parameter in overview', async function () {
    var response = await fetch(`${baseUrl}/api/docs/overview?section=api&section=guides`);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'section parameter must be a string' });
  });

  it('rejects a repeated section parameter in search', async function () {
    var response = await fetch(`${baseUrl}/api/docs/search?query=ApiRouteNeedle&section=api&section=guides`);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'section parameter must be a string' });
  });

  it('rejects a repeated subfolder parameter in list', async function () {
    var response = await fetch(`${baseUrl}/api/docs/list?section=api&subfolder=a&subfolder=b`);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'subfolder parameter must be a string' });
  });

  it('reports an unknown overview section like list and search', async function () {
    var overview = await fetch(`${baseUrl}/api/docs/overview?section=nope`);
    var list = await fetch(`${baseUrl}/api/docs/list?section=nope`);
    var search = await fetch(`${baseUrl}/api/docs/search?query=ApiRouteNeedle&section=nope`);

    assert.equal(overview.status, 400);
    assert.deepEqual(await overview.json(), { error: UNKNOWN_SECTION_ERROR });
    assert.equal(list.status, 400);
    assert.deepEqual(await list.json(), { error: UNKNOWN_SECTION_ERROR });
    assert.equal(search.status, 400);
    assert.deepEqual(await search.json(), { error: UNKNOWN_SECTION_ERROR });
  });
});
