// `lucide-react-native` for the admin screens (metro.config.js): the real
// icons, but in dark mode their colour goes through the same text table as
// Text (on the web icons follow the text colour: currentColor).
const React = require('react');
const real = require('lucide-react-native');
const { isDarkMode, tablesFor, useThemeMode } = require('./dark');

const cache = new Map();
function wrapIcon(Icon, name) {
  const W = React.forwardRef((props, ref) => {
    const mode = useThemeMode();
    if (!isDarkMode(mode)) return React.createElement(Icon, { ...props, ref });
    const t = tablesFor(mode);
    return React.createElement(Icon, {
      ...props, ref,
      color: props.color == null ? t.defaultText : t.text(props.color),
      ...(props.fill != null && props.fill !== 'none' ? { fill: t.text(props.fill) } : {}),
    });
  });
  W.displayName = name;
  return W;
}

module.exports = new Proxy(real, {
  get(t, k) {
    const v = t[k];
    if (typeof k !== 'string' || !/^[A-Z]/.test(k) || v == null || (typeof v !== 'function' && typeof v !== 'object')) return v;
    if (!cache.has(k)) cache.set(k, wrapIcon(v, k));
    return cache.get(k);
  },
});
