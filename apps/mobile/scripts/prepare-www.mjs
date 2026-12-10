// Copies the shared "connect to your server" page into www/, with TRACKR_URL as the default server if given.
import fs from 'node:fs'
import path from 'node:path'

const here = path.dirname(new URL(import.meta.url).pathname)
const root = path.resolve(here, '..')
const www = path.join(root, 'www')
fs.mkdirSync(www, { recursive: true })
let html = fs.readFileSync(path.resolve(root, '../shared/connect.html'), 'utf8')
const url = (process.env.TRACKR_URL || '').trim().replace(/\/+$/, '')
if (url) {
	if (!/^https?:\/\/[^\s"'<>]+$/.test(url)) throw new Error(`TRACKR_URL is not an http(s) address: ${url}`)
	html = html.replace('<script>', `<script>window.TRACKR_DEFAULT_URL = ${JSON.stringify(url)};</script>\n<script>`)
}
fs.writeFileSync(path.join(www, 'index.html'), html)
console.log(`www/index.html written${url ? ` (default server ${url})` : ''}`)
