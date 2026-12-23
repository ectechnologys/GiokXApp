/// <reference types="node" />
import fs from 'node:fs';
import path from 'node:path';
import type { ExpoConfig } from 'expo/config';

/**
 * One codebase, one branded app per cleaning company.
 *
 * Pick the company with the TENANT environment variable (default: chiamstest,
 * the test company):
 *   TENANT=chiams npx expo start   # live Chiam's Cleaning
 * Each company lives in tenants/<slug>/: tenant.json plus, optionally, its own
 * icon.png / adaptive-icon.png / splash.png. Missing images fall back to the
 * shared ones in assets/images.
 */
export interface TenantConfig {
  slug: string;
  name: string;
  /** tenants.id — for reading the company's public settings. */
  tenantId: string;
  /** The tenant's web address. The backend identifies the company by it. */
  host: string;
  androidPackage: string;
  iosBundleId: string;
  scheme: string;
  primaryColor: string;
  /** Website accent (tenant_site.theme.accent): account + booking pages. */
  accent?: string;
  /** Adaptive-icon background behind the logo (default: primaryColor). */
  iconBackground?: string;
  /** Google Maps key restricted to this Android app (map, address search, geocoding). */
  googleMapsKey?: string;
  /** Same, restricted to this iOS app's bundle id (address search on iPhone). */
  googleMapsKeyIos?: string;
  /** SHA-1 of the key the APK is signed with, sent with Google web-service
   *  calls so the Android-app restriction on the key accepts them. */
  androidCertSha1?: string;
  version: string;
  /** iPhone build number: raise it for every App Store Connect upload of the same version. */
  iosBuildNumber?: number;
  /** Android version code: raise it for every Play Store upload. */
  androidVersionCode?: number;
}

// Default is the TEST company, so development never touches live customers.
// Build the live app with TENANT=chiams.
const slug = process.env.TENANT ?? 'chiamstest';
const dir = path.join(__dirname, 'tenants', slug);
const file = path.join(dir, 'tenant.json');
if (!fs.existsSync(file)) {
  throw new Error(`Unknown tenant "${slug}": ${file} does not exist.`);
}
// keys.json (git-ignored) holds the company's API keys, kept out of the repo.
const keysFile = path.join(dir, 'keys.json');
const tenant: TenantConfig = {
  ...JSON.parse(fs.readFileSync(file, 'utf8')),
  ...(fs.existsSync(keysFile) ? JSON.parse(fs.readFileSync(keysFile, 'utf8')) : {}),
};

// The screens show the company's logo too. Metro can only bundle images it
// can see at a fixed path, so the tenant's icon is copied to assets/tenant/
// (git-ignored, regenerated on every start / build).
fs.mkdirSync(path.join(__dirname, 'assets', 'tenant'), { recursive: true });
const tenantImage = (name: string, fallback: string) =>
  fs.copyFileSync(
    fs.existsSync(path.join(dir, name)) ? path.join(dir, name) : path.join(__dirname, 'assets', 'images', fallback),
    path.join(__dirname, 'assets', 'tenant', name === 'icon.png' ? 'logo.png' : name),
  );
tenantImage('icon.png', 'icon.png');
// The company's wide logo (as on its website); falls back to the square icon.
tenantImage('wordmark.png', 'icon.png');

/** Tenant's own image if it has one, otherwise the shared default. */
const asset = (name: string, fallback: string) =>
  fs.existsSync(path.join(dir, name)) ? `./tenants/${slug}/${name}` : `./assets/images/${fallback}`;

const config: ExpoConfig = {
  name: tenant.name,
  slug: `giokx-${tenant.slug}`,
  version: tenant.version,
  orientation: 'portrait',
  icon: asset('icon.png', 'icon.png'),
  scheme: tenant.scheme,
  // The website is light-only; the app matches it.
  userInterfaceStyle: 'light',
  ios: {
    bundleIdentifier: tenant.iosBundleId,
    // Each upload to App Store Connect needs a higher build number than the
    // last for the same version: raise iosBuildNumber in tenant.json.
    buildNumber: String(tenant.iosBuildNumber ?? 1),
    // HTTPS only, no own encryption: skips the export-compliance question
    // on every TestFlight upload.
    config: { usesNonExemptEncryption: false },
    entitlements: {
      // Team arrived gets through Focus / Do Not Disturb (server sends it as
      // time-sensitive). Needs the capability on the App ID.
      'com.apple.developer.usernotifications.time-sensitive': true,
    },
  },
  android: {
    package: tenant.androidPackage,
    versionCode: tenant.androidVersionCode ?? 1,
    adaptiveIcon: {
      backgroundColor: tenant.iconBackground ?? tenant.primaryColor,
      // A tenant's own background layer (e.g. a soft glow), drawn over the colour.
      ...(fs.existsSync(path.join(dir, 'adaptive-icon-background.png'))
        ? { backgroundImage: `./tenants/${slug}/adaptive-icon-background.png` } : {}),
      foregroundImage: asset('adaptive-icon.png', 'android-icon-foreground.png'),
      monochromeImage: asset('adaptive-icon-monochrome.png', 'android-icon-monochrome.png'),
    },
    // On: Android then says which edge a Back swipe came from (plugins/withEdgeSwipes).
    predictiveBackGestureEnabled: true,
    // Push notifications (Firebase). Git-ignored, one per tenant: the app id
    // inside it must match this tenant's package. Without it the app builds
    // but can't receive pushes.
    ...(fs.existsSync(path.join(dir, 'google-services.json'))
      ? { googleServicesFile: `./tenants/${slug}/google-services.json` } : {}),
  },
  web: {
    favicon: './assets/images/favicon.png',
  },
  plugins: [
    'expo-router',
    './plugins/withHttpConcurrency',
    './plugins/withEdgeSwipes',
    // Upload key from tenants/<slug>/signing.json (git-ignored), if present.
    ['./plugins/withReleaseSigning', { tenantDir: dir }],
    ['expo-secure-store', { faceIDPermission: false }],
    // The notification sounds (lib/push): each plays through its own Android
    // channel, so customers can mute or change one kind on its own.
    [
      'expo-notifications',
      {
        // Small status-bar icon: Android uses only its shape (alpha).
        icon: asset('adaptive-icon-monochrome.png', 'android-icon-monochrome.png'),
        color: tenant.accent ?? tenant.primaryColor,
        sounds: [
          './assets/sounds/msg_push.wav',
          './assets/sounds/arrived_loop.wav',
          // iPhone: the same ring cut to 28.8 s (iOS plays the default sound
          // for anything over 30 s, and can't loop it).
          './assets/sounds/arrived_ios.wav',
          './assets/sounds/status_progress.wav',
          './assets/sounds/booking_confirmed.wav',
          // The short sound for a message in the chat on screen (2026-12-17).
          './assets/sounds/msg_inapp.wav',
        ],
      },
    ],
    // Short sounds while the app is open, and voice messages in chats: the
    // microphone only while recording one, no background audio.
    ['expo-audio', { microphonePermission: `${tenant.name} uses the microphone so you can send voice messages in chats.`, enableBackgroundPlayback: false }],
    [
      'expo-image-picker',
      {
        photosPermission: `${tenant.name} uses your photos so you can share pictures of the areas to clean.`,
        cameraPermission: `${tenant.name} uses the camera so you can share pictures of the areas to clean.`,
        // Not false: that would block RECORD_AUDIO, which voice messages need.
        microphonePermission: `${tenant.name} uses the microphone so you can send voice messages in chats.`,
      },
    ],
    [
      'expo-location',
      {
        locationWhenInUsePermission: `${tenant.name} uses your location to fill in your address so our team can find you.`,
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        motionUsagePermission: false,
      },
    ],
    ['react-native-maps', { androidGoogleMapsApiKey: tenant.googleMapsKey }],
    [
      'expo-build-properties',
      {
        android: {
          // Release builds shrink code with R8. WorkManager (pulled in by
          // Google Play services) opens its Room database by reflection, so
          // the generated *_Impl classes must survive shrinking or the app
          // crashes on start ("Failed to create an instance of WorkDatabase").
          extraProguardRules: [
            '-keep class * extends androidx.room.RoomDatabase { <init>(); }',
            '-keep class androidx.work.impl.WorkDatabase_Impl { *; }',
            '-keep class androidx.work.** { *; }',
          ].join('\n'),
        },
      },
    ],
    [
      'expo-splash-screen',
      {
        // Plain charcoal (the sign-in page's ground) with no logo: the app's
        // opening draws the one logo itself. A logo here would be mid-way
        // through Android's zoom-from-the-icon when the app takes over and
        // show as a doubled "shadow" next to the app's own.
        backgroundColor: '#1d1d22',
        image: './assets/images/splash-blank.png',
        imageWidth: 1,
      },
    ],
    ['./plugins/withIosPermissions', { appName: tenant.name }],
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
  extra: { tenant },
};

export default config;
