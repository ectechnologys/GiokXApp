// The web's Add-ons icon (components/icons/AddonsIcon.tsx): three rounded
// tiles plus a "+" for the one you're adding, on lucide's own 24px grid, so
// it takes the same size / color / strokeWidth props as every other icon.
import { createLucideIcon } from 'lucide-react-native';

const tile = (x: string, y: string, key: string) =>
  ['rect', { x, y, width: '7.5', height: '7.5', rx: '2', key }] as ['rect', Record<string, string>];

export const AddonsIcon = createLucideIcon({
  name: 'addons',
  size: 24,
  node: [
    tile('3', '3', 'tl'),
    tile('13.5', '3', 'tr'),
    tile('3', '13.5', 'bl'),
    ['path', { d: 'M17.25 13.9v7', key: 'pv' }],
    ['path', { d: 'M13.75 17.4h7', key: 'ph' }],
  ],
});
