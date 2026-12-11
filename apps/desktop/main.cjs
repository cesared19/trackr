// Trackr desktop (macOS, Windows, Linux): a window on the team's Trackr server.
// First launch shows connect.html to choose the server; the address is kept in the user's app data folder.
const { app, BrowserWindow, Menu, shell, ipcMain, dialog } = require('electron')
const fs = require('node:fs')
const crypto = require('node:crypto')
const path = require('node:path')

const configFile = () => path.join(app.getPath('userData'), 'config.json')
function readConfig() {
	try { return JSON.parse(fs.readFileSync(configFile(), 'utf8')) } catch { return {} }
}
function writeConfig(patch) {
	const next = { ...readConfig(), ...patch }
	fs.mkdirSync(path.dirname(configFile()), { recursive: true })
	fs.writeFileSync(configFile(), JSON.stringify(next, null, 2))
	return next
}
const serverOrigin = () => {
	try { return new URL(readConfig().server).origin } catch { return null }
}
// Whether a URL belongs to the app: the connect page or the team's server (Whiteboards and Insights included)
function isInside(url) {
	if (url.startsWith('file:')) return true
	try { return new URL(url).origin === serverOrigin() } catch { return false }
}

let win = null
const showConnect = (change) => win.loadFile(path.join(__dirname, 'connect.html'), change ? { search: 'change=1' } : undefined)

function createWindow() {
	const { bounds } = readConfig()
	win = new BrowserWindow({
		width: bounds?.width || 1360,
		height: bounds?.height || 900,
		x: bounds?.x,
		y: bounds?.y,
		minWidth: 380,
		minHeight: 500,
		title: 'Trackr',
		backgroundColor: '#ffffff',
		icon: path.join(__dirname, 'build/icon.png'),
		autoHideMenuBar: process.platform !== 'darwin',
		webPreferences: {
			preload: path.join(__dirname, 'preload.cjs'),
			contextIsolation: true,
			sandbox: true,
			nodeIntegration: false,
			spellcheck: true,
		},
	})
	win.on('close', () => writeConfig({ bounds: win.getBounds() }))

	// Links to other sites (Jira, GitHub, SparkyTC…) open in the default browser
	win.webContents.setWindowOpenHandler(({ url }) => {
		if (isInside(url)) return { action: 'allow' }
		if (/^https?:|^mailto:/.test(url)) shell.openExternal(url)
		return { action: 'deny' }
	})
	win.webContents.on('will-navigate', (event, url) => {
		if (isInside(url)) return
		event.preventDefault()
		if (/^https?:|^mailto:/.test(url)) shell.openExternal(url)
	})
	win.webContents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
		if (!isMainFrame || code === -3 /* aborted */ || url.startsWith('file:')) return
		dialog
			.showMessageBox(win, {
				type: 'warning',
				message: "Can't reach Trackr",
				detail: `${url}\n${description}`,
				buttons: ['Try again', 'Change server'],
			})
			.then(({ response }) => (response === 0 ? win.loadURL(url) : showConnect(true)))
	})

	const { server } = readConfig()
	if (server) win.loadURL(server + '/your-work')
	else showConnect(false)
}

ipcMain.handle('trackr:get-server', () => readConfig().server || '')
ipcMain.handle('trackr:set-server', (_e, url) => {
	const u = new URL(url)
	if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Only http(s) addresses')
	writeConfig({ server: u.origin + u.pathname.replace(/\/+$/, '') })
})
ipcMain.on('trackr:open', (_e, url) => win?.loadURL(url + '/your-work'))

// ---- single sign-on ----
// Google doesn't allow signing in inside an app's window, so sign-in happens in the default browser, which comes back
// to trackr://signed-in with a one-time code. The code only works with a secret verifier that stays here.
const SCHEME = 'trackr'
let pendingSso = null // { verifier, server, at }
ipcMain.handle('trackr:sign-in', (_e, provider, next) => {
	const server = readConfig().server
	if (!server || !/^[a-z0-9-]+$/.test(String(provider))) throw new Error('No Trackr server chosen')
	const verifier = crypto.randomBytes(32).toString('base64url')
	const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
	pendingSso = { verifier, server, at: Date.now() }
	const back = typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') ? next : '/'
	shell.openExternal(`${server}/auth/sso/${provider}/app?challenge=${challenge}&returnTo=${encodeURIComponent(back)}`)
	return true
})
function finishSso(link) {
	let u
	try { u = new URL(link) } catch { return }
	if (u.protocol !== `${SCHEME}:` || u.host !== 'signed-in' || !win || win.isDestroyed()) return
	const pending = pendingSso
	pendingSso = null
	const server = pending?.server || readConfig().server
	if (!server) return
	const code = u.searchParams.get('code')
	const next = u.searchParams.get('next') || '/'
	if (code && pending && Date.now() - pending.at < 15 * 60 * 1000) {
		// after #, the verifier never reaches a server log; Trackr's sign-in page swaps code + verifier for a session
		win.loadURL(`${server}/login?sso=${encodeURIComponent(code)}&next=${encodeURIComponent(next)}#verifier=${pending.verifier}`)
	} else {
		win.loadURL(`${server}/login?ssoError=${encodeURIComponent(u.searchParams.get('error') || 'Signing in took too long. Try again.')}`)
	}
	if (win.isMinimized()) win.restore()
	win.focus()
}
const linkIn = (argv) => argv.find((a) => typeof a === 'string' && a.startsWith(`${SCHEME}://`))
let launchLink = linkIn(process.argv) // Windows and Linux start the app with the link as an argument
// macOS hands the link over as an event, possibly before the window exists
app.on('open-url', (event, url) => {
	event.preventDefault()
	if (win && !win.isDestroyed()) return finishSso(url)
	launchLink = url
	if (app.isReady()) { createWindow(); afterLoad() } // macOS: running, but its window was closed
})
function afterLoad() {
	if (launchLink) win.webContents.once('did-finish-load', () => { finishSso(launchLink); launchLink = null })
}
ipcMain.on('trackr:change-server', () => showConnect(true))

function buildMenu() {
	const isMac = process.platform === 'darwin'
	const go = (p) => () => { const s = readConfig().server; if (s) win?.loadURL(s + p) }
	Menu.setApplicationMenu(
		Menu.buildFromTemplate([
			...(isMac ? [{ role: 'appMenu' }] : []),
			{
				label: 'File',
				submenu: [
					{ label: 'Change server…', click: () => showConnect(true) },
					{ type: 'separator' },
					isMac ? { role: 'close' } : { role: 'quit' },
				],
			},
			{ role: 'editMenu' },
			{
				label: 'Go',
				submenu: [
					{ label: 'Your work', accelerator: 'CmdOrCtrl+1', click: go('/your-work') },
					{ label: 'Projects', accelerator: 'CmdOrCtrl+2', click: go('/projects') },
					{ label: 'Issues', accelerator: 'CmdOrCtrl+3', click: go('/issues') },
					{ label: 'Dashboards', accelerator: 'CmdOrCtrl+4', click: go('/dashboards') },
					{ label: 'Whiteboards', accelerator: 'CmdOrCtrl+5', click: go('/whiteboards') },
					{ label: 'Insights', accelerator: 'CmdOrCtrl+6', click: go('/insights') },
					{ type: 'separator' },
					{ label: 'Back', accelerator: isMac ? 'Cmd+[' : 'Alt+Left', click: () => win?.webContents.navigationHistory.goBack() },
					{ label: 'Forward', accelerator: isMac ? 'Cmd+]' : 'Alt+Right', click: () => win?.webContents.navigationHistory.goForward() },
				],
			},
			{ role: 'viewMenu' },
			{ role: 'windowMenu' },
		]),
	)
}

// One window: a second launch focuses the first
if (!app.requestSingleInstanceLock()) app.quit()
else {
	app.on('second-instance', (_e, argv) => {
		if (!win || win.isDestroyed()) return
		const link = linkIn(argv)
		if (link) return finishSso(link)
		if (win.isMinimized()) win.restore()
		win.focus()
	})
	// trackr:// links open this app (single sign-on comes back that way)
	if (process.defaultApp && process.argv.length >= 2) app.setAsDefaultProtocolClient(SCHEME, process.execPath, [path.resolve(process.argv[1])])
	else app.setAsDefaultProtocolClient(SCHEME)
	app.whenReady().then(() => {
		buildMenu()
		createWindow()
		afterLoad()
		app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow())
	})
	app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit())
}
