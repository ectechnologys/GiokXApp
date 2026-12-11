// Colours the shared chat pieces (copied from the customer app) ask for, in
// the GiokX Business blue.
export const accent = '#1f80ff';
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export const rgba = (hex: string, a: number) => `rgba(${rgb(hex).join(',')},${a})`;
export const accentDeep = '#1565d8';
export const bf = { ground: '#f9fafb' };
