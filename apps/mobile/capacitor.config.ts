import type { CapacitorConfig } from '@capacitor/cli'

// TRACKR_URL (optional, at build time) pre-fills your team's server so people only sign in.
// Without it, the app asks for the server address on first launch (apps/shared/connect.html).
const config: CapacitorConfig = {
	appId: process.env.TRACKR_APP_ID || 'com.trackr.app',
	appName: 'Trackr',
	webDir: 'www',
	server: {
		// The app opens the team's own server, whatever its address: keep navigation inside the app
		allowNavigation: ['*'],
		// Self-hosted servers without HTTPS yet
		cleartext: true,
		androidScheme: 'https',
	},
	// lets Trackr's pages know they run in the app (TrackrApp/2: signs in with Google through the system browser)
	appendUserAgent: 'TrackrApp/2 (mobile)',
	android: { allowMixedContent: true },
	ios: { contentInset: 'never', limitsNavigationsToAppBoundDomains: false },
	plugins: {
		SplashScreen: { launchShowDuration: 800, backgroundColor: '#4c3fd1', showSpinner: false },
		StatusBar: { overlaysWebView: false },
	},
}

export default config
