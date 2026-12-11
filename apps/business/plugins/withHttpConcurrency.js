// Android lets the app talk to one server only 5 requests at a time (OkHttp's
// default). Every call here goes to the same Supabase host, so the booking
// calendar's ~30 day-by-day availability checks queued behind each other,
// and anything else (credits, cards, add-ons) waited behind them. This raises
// the limit to 16 for the app's network client.
const { withMainApplication } = require('expo/config-plugins');

const MARK = '// giokx: http concurrency';

module.exports = function withHttpConcurrency(config) {
  return withMainApplication(config, cfg => {
    let src = cfg.modResults.contents;
    if (src.includes(MARK)) return cfg;
    src = src.replace(
      /^import android\.app\.Application$/m,
      'import android.app.Application\nimport com.facebook.react.modules.network.OkHttpClientFactory\nimport com.facebook.react.modules.network.OkHttpClientProvider\nimport okhttp3.OkHttpClient',
    );
    src = src.replace(
      /(override fun onCreate\(\) \{\n\s*super\.onCreate\(\)\n)/,
      `$1    ${MARK}\n` +
        '    OkHttpClientProvider.setOkHttpClientFactory(object : OkHttpClientFactory {\n' +
        '      override fun createNewNetworkModuleClient(): OkHttpClient =\n' +
        '        OkHttpClientProvider.createClientBuilder(applicationContext).build().also {\n' +
        '          it.dispatcher.maxRequestsPerHost = 16\n' +
        '          it.dispatcher.maxRequests = 32\n' +
        '        }\n' +
        '    })\n',
    );
    if (!src.includes(MARK)) throw new Error('withHttpConcurrency: MainApplication layout changed');
    cfg.modResults.contents = src;
    return cfg;
  });
};
