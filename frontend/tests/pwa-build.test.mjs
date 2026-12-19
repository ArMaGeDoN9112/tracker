import assert from 'node:assert/strict'
import { once } from 'node:events'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { preview } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function tags(html, name) {
  return [...html.matchAll(new RegExp('<' + name + '\\s+([^>]+)>', 'gi'))].map(match =>
    Object.fromEntries([...match[1].matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
      .map(([, key, double, single]) => [key.toLowerCase(), double ?? single])))
}

test('the production build serves the install metadata and matching PNG icons', async t => {
  const local = await preview({
    root,
    configFile: false,
    preview: { host: '127.0.0.1', port: 0, strictPort: true },
  })
  const server = local.httpServer
  try {
    if (!server.listening) await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const origin = 'http://127.0.0.1:' + address.port

    async function get(path, mediaType) {
      assert.equal(typeof path, 'string', 'Missing asset URL')
      const url = new URL(path, origin)
      assert.equal(url.origin, origin, 'Asset must be served by the build')
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5_000) })
      assert.equal(response.status, 200, url.pathname)
      assert.match(response.headers.get('content-type') ?? '', mediaType, url.pathname)
      return response
    }

    const readHtml = async path => (await get(path, /^text\/html\b/)).text()
    const html = await readHtml('/')
    const links = tags(html, 'link')
    const meta = tags(html, 'meta')
    const link = rel => {
      const matches = links.filter(item => item.rel === rel)
      assert.equal(matches.length, 1, 'Expected one ' + rel + ' link')
      return matches[0]
    }
    assert.equal(meta.find(item => item.name === 'apple-mobile-web-app-capable')?.content, 'yes')
    const appleTitle = meta.find(item => item.name === 'apple-mobile-web-app-title')?.content
    assert.ok(appleTitle?.trim(), 'Missing iOS home screen title')

    const manifestType = /^application\/(?:manifest\+json|json)\b/
    const manifestURL = new URL(link('manifest').href, origin)
    const manifest = await (await get(manifestURL.href, manifestType)).json()
    assert.equal(manifest.id, '/')
    assert.equal(manifest.name, 'Личный дневник')
    assert.equal(manifest.display, 'standalone')
    assert.equal(manifest.start_url, '/')
    assert.equal(manifest.scope, '/')
    assert.equal(manifest.short_name, appleTitle)
    const launched = await readHtml(manifest.start_url)
    const entry = tags(launched, 'script').find(item => item.type === 'module' && item.src)
    assert.match(entry?.src ?? '', /^\/assets\/[^/]+\.js$/, 'Expected built entry, not Vite source')
    await (await get(entry.src, /^(?:application|text)\/javascript\b/)).arrayBuffer()

    const icons = manifest.icons
    assert.ok(Array.isArray(icons))
    for (const [sizes, purpose] of [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]) {
      assert.ok(icons.some(icon => icon.sizes === sizes && icon.purpose === purpose), sizes + ' ' + purpose)
    }

    const apple = link('apple-touch-icon')
    assert.equal(apple.sizes, '180x180')
    assert.equal(link('icon').href, icons.find(icon => icon.sizes === '192x192' && icon.purpose === 'any')?.src)
    for (const icon of [...icons, { src: apple.href, sizes: apple.sizes, type: 'image/png' }]) {
      assert.equal(icon.type, 'image/png')
      assert.match(icon.sizes ?? '', /^[1-9]\d*x[1-9]\d*$/, icon.src)
      const png = Buffer.from(await (await get(icon.src, /^image\/png\b/)).arrayBuffer())
      assert.ok(png.length >= 33, 'Incomplete PNG header: ' + icon.src)
      assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', icon.src)
      assert.equal(png.readUInt32BE(8), 13, icon.src)
      assert.equal(png.toString('ascii', 12, 16), 'IHDR', icon.src)
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], icon.sizes.split('x').map(Number), icon.src)
    }

    for (const section of ['habits', 'books']) {
      const path = '/?section=' + section + '&day=1980-03-01'
      await t.test('retains the same install metadata at ' + path, async () => {
        const documentURL = new URL(path, origin)
        const sectionHtml = await readHtml(path)
        const sectionLinks = tags(sectionHtml, 'link')
        for (const rel of ['manifest', 'icon', 'apple-touch-icon']) {
          const selected = sectionLinks.filter(item => item.rel === rel)
          assert.equal(selected.length, 1, 'Expected one ' + rel + ' link')
          assert.equal(new URL(selected[0].href, documentURL).href, new URL(link(rel).href, origin).href)
          if (rel !== 'manifest') {
            await (await get(new URL(selected[0].href, documentURL).href, /^image\/png\b/)).arrayBuffer()
          }
        }
        const sectionMeta = tags(sectionHtml, 'meta')
        assert.equal(sectionMeta.find(item => item.name === 'apple-mobile-web-app-capable')?.content, 'yes')
        assert.equal(sectionMeta.find(item => item.name === 'apple-mobile-web-app-title')?.content, appleTitle)
        const resolvedManifestURL = new URL(sectionLinks.find(item => item.rel === 'manifest').href, documentURL)
        const sectionManifest = await (await get(resolvedManifestURL.href, manifestType)).json()
        assert.deepEqual(sectionManifest, manifest)
        for (const { src } of sectionManifest.icons) {
          await (await get(new URL(src, resolvedManifestURL).href, /^image\/png\b/)).arrayBuffer()
        }
      })
    }
  } finally {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve())
      server.closeAllConnections()
    })
  }
})
