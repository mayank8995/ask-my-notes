import { initializeApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
} from "firebase/auth";

const app = initializeApp({
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
});
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" }); // always show the account picker
export const auth = getAuth(app);
export const login = () => signInWithPopup(auth, provider);

// Load Google's login scripts before the click. By default Firebase loads them after it on
// desktop, and if that is slow the browser blocks the popup because it opens too late.
// _popupRedirectResolver is a Firebase internal: if it ever goes away, login still works,
// just without the early loading.
export function prepareLogin() {
  auth._popupRedirectResolver?._initialize?.(auth)?.catch(() => {});
}

// Message for a failed login, or "" if the user just closed the popup
export function loginErrorMessage(err) {
  switch (err.code) {
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return "";
    case "auth/popup-blocked":
      return "Your browser blocked the sign-in window. Please click the button again. If it is still blocked, allow pop-ups for this site in your browser settings.";
    case "auth/network-request-failed":
      return "Could not reach Google. Check your internet connection and try again.";
    default:
      return "Sign-in failed. Please try again.";
  }
}
export const logout = () => signOut(auth);

// Fresh token on every call; Firebase refreshes it automatically before it expires (1 hour)
export async function authHeaders() {
  const token = await auth.currentUser.getIdToken();
  return { Authorization: `Bearer ${token}` };
}
