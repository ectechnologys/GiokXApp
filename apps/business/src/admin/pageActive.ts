import { createContext, useContext } from 'react';
/** false while this admin page is kept built but hidden (another page is on screen). */
export const PageActiveCtx = createContext(true);
export const usePageActive = () => useContext(PageActiveCtx);
