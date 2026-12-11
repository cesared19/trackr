// Gives the connect page and Trackr's web app the few desktop actions they use (window.trackrNative).
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('trackrNative', {
	platform: process.platform,
	getServer: () => ipcRenderer.invoke('trackr:get-server'),
	setServer: (url) => ipcRenderer.invoke('trackr:set-server', url),
	open: (url) => ipcRenderer.send('trackr:open', url),
	changeServer: () => ipcRenderer.send('trackr:change-server'),
	// single sign-on in the default browser; the app comes back through trackr://signed-in (main.cjs)
	signIn: (provider, next) => ipcRenderer.invoke('trackr:sign-in', provider, next),
})
