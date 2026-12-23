/// <reference types="node" />
import fs from 'node:fs';
import path from 'node:path';
import type { ExpoConfig } from 'expo/config';

/**
 * GiokX Business: one app for the staff of every company on GiokX.
 * Staff pick their company (its web address, e.g. chiams) and sign in with
 * the same PIN as the staff web page. Nothing here is company-specific.
 *
 * Git-ignored files in ./private/ (optional):
 *   signing.json + upload key   Play Store upload signing
 *   google-services.json        Firebase, for message notifications
 *   keys.json                   { "googleMapsKey": "..." } Google key restricted
 *                               to com.giokx.business (Maps SDK for Android,
 *                               Places API (New), Geocoding API), for the
 *                               admin's address search and pin map
 */
const priv = path.join(__dirname, 'private');
const keysFile = path.join(priv, 'keys.json');
const keys: { googleMapsKey?: string; googleMapsKeyIos?: string } =
  fs.existsSync(keysFile) ? JSON.parse(fs.readFileSync(keysFile, 'utf8')) : {};
/** SHA-1 of the key that signs this build (debug key until a Play upload key
 *  exists); sent with Places calls so the Android-restricted key accepts them. */
const androidCertSha1 = '5E:8F:16:06:2E:A3:CD:2C:4A:0D:54:78:76:BA:A6:F3:8C:AB:F6:25';
const version = { name: '1.0.0', code: 1 };

const config: ExpoConfig = {
  name: 'GiokX Business',
  slug: 'giokx-business',
  version: version.name,
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'giokxbusiness',
  userInterfaceStyle: 'light',
  ios: {
    bundleIdentifier: 'com.giokx.business',
    buildNumber: String(version.code),
    config: { usesNonExemptEncryption: false },
  },
  android: {
    package: 'com.giokx.business',
    versionCode: version.code,
    adaptiveIcon: {
      backgroundColor: '#202022',
      backgroundImage: './assets/images/adaptive-icon-background.png',
      foregroundImage: './assets/images/adaptive-icon.png',
      monochromeImage: './assets/images/adaptive-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: true, // tells MainActivity which edge a Back swipe came from (admin edge swipes)
    ...(fs.existsSync(path.join(priv, 'google-services.json'))
      ? { googleServicesFile: './private/google-services.json' } : {}),
  },
  web: { favicon: './assets/images/favicon.png' },
  plugins: [
    'expo-router',
    ['react-native-maps', { androidGoogleMapsApiKey: keys.googleMapsKey }],
    // Release builds shrink code with R8. WorkManager (pulled in by Google
    // Play services, with the map) opens its Room database by reflection, so
    // the generated *_Impl classes must survive shrinking or the app crashes
    // on start ("Failed to create an instance of WorkDatabase"), as in the
    // customer app.
    ['expo-build-properties', {
      android: {
        extraProguardRules: [
          '-keep class * extends androidx.room.RoomDatabase { <init>(); }',
          '-keep class androidx.work.impl.WorkDatabase_Impl { *; }',
          '-keep class androidx.work.** { *; }',
        ].join('\n'),
      },
    }],
    './plugins/withHttpConcurrency',
    ['./plugins/withReleaseSigning', { tenantDir: priv }],
    ['expo-secure-store', { faceIDPermission: false }],
    // Message notifications (lib/push): one Android channel, the customer
    // app's message sound.
    ['expo-notifications', {
      icon: './assets/images/adaptive-icon-monochrome.png',
      color: '#1f80ff',
      sounds: ['./assets/sounds/msg_push.wav', './assets/sounds/job_rising_x2.wav', './assets/sounds/msg_inapp.wav'],
    }],
    // Staff send photos and voice notes in booking chats.
    ['expo-audio', { microphonePermission: 'GiokX Business uses the microphone so you can send voice messages in job chats.', enableBackgroundPlayback: false }],
    ['expo-image-picker', {
      photosPermission: 'GiokX Business uses your photos so you can share pictures in job chats.',
      cameraPermission: 'GiokX Business uses the camera so you can share pictures in job chats.',
      microphonePermission: 'GiokX Business uses the microphone so you can send voice messages in job chats.',
    }],
    // Admin chats: "Save photo" to the gallery, and videos played in the chat.
    ['expo-media-library', { photosPermission: 'GiokX Business uses your photos so you can share pictures in job chats.', savePhotosPermission: 'GiokX Business saves chat photos to your gallery when you tap Save.', isAccessMediaLocationEnabled: false }],
    'expo-video',
    [
      'expo-splash-screen',
      // Plain charcoal with no logo, as the customer app: the app's opening
      // (components/LaunchLogo) draws the GiokX mark itself. A logo here would
      // be mid-way through Android's zoom-from-the-icon when the app takes
      // over and show as a doubled "shadow" next to the app's own.
      { backgroundColor: '#1d1d22', image: './assets/images/splash-blank.png', imageWidth: 1 },
    ],
  ],
  extra: {
    googleMapsKey: keys.googleMapsKey ?? '',
    googleMapsKeyIos: keys.googleMapsKeyIos ?? '',
    androidPackage: 'com.giokx.business',
    iosBundleId: 'com.giokx.business',
    androidCertSha1,
  },
  experiments: { typedRoutes: true, reactCompiler: true },
};

export default config;
