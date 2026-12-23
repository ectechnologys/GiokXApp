// Edge swipes (2026-12-23). Android turns a swipe from either screen edge into
// Back, which walked back through the tabs and then closed the app. Android
// says which edge a swipe came from (predictive back, androidx.activity 1.8+):
//   - from the right: nothing happens;
//   - from the left: JS hears "giokxBackEdge" just before the Back, so the tabs
//     can go to Home (or, on Home, do nothing) — src/lib/edgeBack.ts.
// The Back button (no edge) works as before. Needs predictiveBackGestureEnabled
// (android:enableOnBackInvokedCallback) on, set in app.config.ts.
const { withAppBuildGradle, withMainActivity } = require('expo/config-plugins');

const MARK = '// giokx: edge swipes';

function withEdgeActivity(config) {
  return withMainActivity(config, cfg => {
    let src = cfg.modResults.contents;
    if (src.includes(MARK)) return cfg;
    src = src.replace(
      /^import com\.facebook\.react\.ReactActivity$/m,
      'import androidx.activity.BackEventCompat\n' +
        'import androidx.activity.OnBackPressedCallback\n' +
        'import com.facebook.react.ReactActivity\n' +
        'import com.facebook.react.ReactApplication\n' +
        'import com.facebook.react.modules.core.DeviceEventManagerModule',
    );
    src = src.replace(
      /(\n\s*super\.onCreate\((?:null|savedInstanceState)\)\n)/,
      `$1    ${MARK}: added after React Native's own Back callback, so it hears Back first.\n` +
        '    onBackPressedDispatcher.addCallback(this, edgeCallback)\n',
    );
    src = src.replace(
      /(class MainActivity : ReactActivity\(\) \{\n)/,
      `$1  ${MARK}: a swipe from the right does nothing; one from the left is\n` +
        '  // announced to JS ("giokxBackEdge") just before its Back.\n' +
        '  private val edgeCallback = object : OnBackPressedCallback(true) {\n' +
        '    private var edge = -1\n' +
        '    override fun handleOnBackStarted(backEvent: BackEventCompat) { edge = backEvent.swipeEdge }\n' +
        '    override fun handleOnBackCancelled() { edge = -1 }\n' +
        '    override fun handleOnBackPressed() {\n' +
        '      val e = edge\n' +
        '      edge = -1\n' +
        '      if (e == BackEventCompat.EDGE_RIGHT) return\n' +
        '      if (e == BackEventCompat.EDGE_LEFT) {\n' +
        '        (application as? ReactApplication)?.reactHost?.currentReactContext\n' +
        '          ?.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)\n' +
        '          ?.emit("giokxBackEdge", "left")\n' +
        '      }\n' +
        '      isEnabled = false\n' +
        '      onBackPressedDispatcher.onBackPressed()\n' +
        '      isEnabled = true\n' +
        '    }\n' +
        '  }\n\n',
    );
    if ((src.match(new RegExp(MARK, 'g')) || []).length !== 2) throw new Error('withEdgeSwipes: MainActivity layout changed');
    cfg.modResults.contents = src;
    return cfg;
  });
}

function withActivityLib(config) {
  return withAppBuildGradle(config, cfg => {
    let src = cfg.modResults.contents;
    if (src.includes(MARK)) return cfg;
    src = src.replace(
      /(implementation\("com\.facebook\.react:react-android"\)\n)/,
      `$1    ${MARK}: BackEventCompat.swipeEdge\n    implementation("androidx.activity:activity:1.11.0")\n`,
    );
    if (!src.includes(MARK)) throw new Error('withEdgeSwipes: app/build.gradle layout changed');
    cfg.modResults.contents = src;
    return cfg;
  });
}

module.exports = function withEdgeSwipes(config) {
  return withActivityLib(withEdgeActivity(config));
};
