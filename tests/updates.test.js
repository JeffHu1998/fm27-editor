'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { candidate, download, checkLatest } = require('../core/updates')
const data = Buffer.from('mock package')
const asset = {
  name: 'FM27Editor-v1.10.0-win-x64.zip', size: data.length,
  digest: 'sha256:' + createHash('sha256').update(data).digest('hex'),
}
const release = { tag_name: 'v1.10.0', assets: [asset] }
test('updates require a newer stable release, fixed repo, matching name and SHA-256', async () => {
  for (const version of ['1.10.0', '2.0.0', '1.10.1']) assert.equal(candidate(release, version), null)
  const next = await checkLatest(async () => Response.json(release), '1.9.9')
  assert.equal(next.url, 'https://github.com/JeffHu1998/fm27-editor/releases/download/v1.10.0/' + asset.name)
  for (const other of [{ draft: true }, { prerelease: true }, { tag_name: 'v1.10.0-rc1' },
    { assets: [] }, { assets: [{ ...asset, digest: null }] }])
    assert.throws(() => candidate({ ...release, ...other }, '1.0.0'))
  await assert.rejects(checkLatest(async () => new Response(null, { status: 403 }), '1.0.0'))
})
test('verified download refuses mismatched hashes, truncated files and overwrites', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm27-update-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'test.zip')
  const fetch = async () => new Response(data)
  await download(fetch, asset, file)
  await assert.rejects(download(fetch, asset, file))
  assert.deepEqual(fs.readFileSync(file), data)
  await assert.rejects(download(fetch, { ...asset, digest: '' }, file + '.bad'), /校验/)
  await assert.rejects(download(fetch, { ...asset, size: 100 }, file + '.short'), /校验/)
  await assert.rejects(download(fetch, { ...asset, size: 1 }, file + '.long'), /超出/)
})
