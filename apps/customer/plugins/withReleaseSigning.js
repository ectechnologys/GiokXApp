// Signs Android release builds (APK and the Play Store .aab) with the
// tenant's upload key instead of the debug key.
//
// The key and its password live in tenants/<slug>/upload.jks and
// tenants/<slug>/signing.json, both git-ignored. Gradle reads signing.json
// at build time, so the password is never written into android/. A tenant
// without signing.json keeps the debug key (fine for local test APKs; Play
// rejects them).
const fs = require('node:fs');
const path = require('node:path');
const { withAppBuildGradle } = require('expo/config-plugins');

const MARK = '// giokx: release signing';

module.exports = function withReleaseSigning(config, { tenantDir }) {
  return withAppBuildGradle(config, cfg => {
    let src = cfg.modResults.contents;
    const signing = path.join(tenantDir, 'signing.json');
    if (src.includes(MARK) || !fs.existsSync(signing)) return cfg;
    const json = JSON.stringify(signing);
    src = src.replace(
      /(signingConfigs \{\n)/,
      `$1        ${MARK}\n` +
        '        release {\n' +
        `            def s = new groovy.json.JsonSlurper().parse(new File(${json}))\n` +
        `            storeFile new File(new File(${json}).parentFile, s.storeFile)\n` +
        '            storePassword s.storePassword\n' +
        '            keyAlias s.keyAlias\n' +
        '            keyPassword s.keyPassword\n' +
        '        }\n',
    );
    src = src.replace(
      /(release \{\n(?:\s*\/\/[^\n]*\n)*\s*)signingConfig signingConfigs\.debug/,
      '$1signingConfig signingConfigs.release',
    );
    if (!src.includes(MARK) || !src.includes('signingConfig signingConfigs.release')) {
      throw new Error('withReleaseSigning: app/build.gradle layout changed');
    }
    cfg.modResults.contents = src;
    return cfg;
  });
};
