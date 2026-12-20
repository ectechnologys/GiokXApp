// The web's sessionStorage 'admin_signed_out_reason': set when this phone was
// signed out because the account signed in on another device (the plan's
// device limit), read by the admin sign-in page to say why. Memory only, as
// the web's lasts for the browser tab.
let reason: 'device' | null = null;
export const setSignedOutReason = (r: 'device' | null) => { reason = r; };
export const signedOutReason = () => reason;
