// iPhone permission texts: App Review rejects generic "Allow … to access"
// texts and asks about any permission the app doesn't use. Libraries add
// their defaults (and a reused ios folder keeps old ones), so this sets the
// texts the app needs and removes the rest.
//   Kept: camera, photos, location while using, microphone (voice messages in
//   chats) (set by their plugins), and calendars (Add to calendar opens the
//   system's event sheet).
const { withInfoPlist } = require('expo/config-plugins');

const UNUSED = [
  'NSFaceIDUsageDescription',
  'NSMotionUsageDescription',
  'NSLocationAlwaysUsageDescription',
  'NSLocationAlwaysAndWhenInUseUsageDescription',
  'NSRemindersUsageDescription',
  'NSRemindersFullAccessUsageDescription',
  'NSCalendarsFullAccessUsageDescription',
];

module.exports = function withIosPermissions(config, { appName }) {
  return withInfoPlist(config, cfg => {
    for (const k of UNUSED) delete cfg.modResults[k];
    const calendar = `${appName} adds your booking to your calendar when you ask it to.`;
    cfg.modResults.NSCalendarsUsageDescription = calendar;
    cfg.modResults.NSCalendarsWriteOnlyAccessUsageDescription = calendar;
    // The app only plays short sounds while it's open.
    const modes = (cfg.modResults.UIBackgroundModes ?? []).filter(m => m !== 'audio');
    if (modes.length) cfg.modResults.UIBackgroundModes = modes;
    else delete cfg.modResults.UIBackgroundModes;
    return cfg;
  });
};
