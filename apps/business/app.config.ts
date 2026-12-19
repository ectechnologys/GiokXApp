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
 */
const priv = path.join(__dirname, 'private');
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
    predictiveBackGestureEnabled: false,
    ...(fs.existsSync(path.join(priv, 'google-services.json'))
      ? { googleServicesFile: './private/google-services.json' } : {}),
  },
  web: { favicon: './assets/images/favicon.png' },
  plugins: [
    'expo-router',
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
    [
      'expo-splash-screen',
      { backgroundColor: '#f6f6f8', image: './assets/images/splash-blank.png', imageWidth: 1 },
    ],
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
};

export default config;
