// Expo's default Metro config, plus the admin's dark mode: every file under
// src/admin/, src/components/ and the staff screens (except src/admin/theme/) gets src/admin/theme's versions of
// react-native, lucide-react-native, expo-linear-gradient and expo-image, which swap the
// light colours for dark ones while the admin's Dark mode is on (the web's
// admin-theme.css). Staff screens and everything else use the real modules.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

const ADMIN = path.join(__dirname, 'src', 'admin') + path.sep;
// The shared chat pieces the admin's Chats reuse. They only change inside the
// admin's dark mode, so the staff screens that use them are untouched.
const SHARED = path.join(__dirname, 'src', 'components') + path.sep;
// The team and driver screens, for their own Dark mode (Profile tab switch).
const STAFF = [path.join(__dirname, 'src', 'app', '(tabs)') + path.sep, path.join(__dirname, 'src', 'app', 'chat') + path.sep];
const THEME = path.join(ADMIN, 'theme') + path.sep;
const SHIMS = {
  'react-native': path.join(THEME, 'rn.tsx'),
  'lucide-react-native': path.join(THEME, 'icons.js'),
  'expo-linear-gradient': path.join(THEME, 'gradient.tsx'),
  'expo-image': path.join(THEME, 'image.tsx'),
};

const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const from = context.originModulePath || '';
  if (SHIMS[moduleName] && (from.startsWith(ADMIN) || from.startsWith(SHARED) || STAFF.some((d) => from.startsWith(d))) && !from.startsWith(THEME)) {
    return { type: 'sourceFile', filePath: SHIMS[moduleName] };
  }
  return (upstream || context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
