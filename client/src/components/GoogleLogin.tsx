import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { roleHomePath } from "@/components/ProtectedRoute";
import { useAuth } from "@/context/AuthContext";
import { apiClient, ApiClientError } from "@/services/apiClient";
import type { AuthSessionResponse } from "@/types/auth";

async function prepareGoogle() {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY?.trim();
  if (!apiKey?.startsWith("AIza")) throw new Error("Firebase configuration missing");
  const cdn = "https://www.gstatic.com/firebasejs/13.5.1/";
  const [app, sdk] = await Promise.all([
    import(/* @vite-ignore */ cdn + "firebase-app.js"),
    import(/* @vite-ignore */ cdn + "firebase-auth.js")
  ]);
  const firebase = app.initializeApp({
    apiKey,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN
  }, "metro-google");
  const auth = sdk.getAuth(firebase);
  await sdk.setPersistence(auth, sdk.inMemoryPersistence);
  const provider = new sdk.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return async () => {
    const result = await sdk.signInWithPopup(auth, provider);
    try {
      const idToken = await result.user.getIdToken();
      return (await apiClient.post<AuthSessionResponse>("/auth/google", { idToken })).data;
    } finally {
      await sdk.signOut(auth).catch(() => undefined);
    }
  };
}

let loading: ReturnType<typeof prepareGoogle> | undefined;
export function GoogleLogin() {
  const { applySession } = useAuth();
  const navigate = useNavigate();
  const [start, setStart] = useState<Awaited<ReturnType<typeof prepareGoogle>>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!import.meta.env.VITE_FIREBASE_API_KEY) return;
    loading ??= prepareGoogle();
    loading.then(fn => setStart(() => fn)).catch(() => {
      loading = undefined;
      setError("Google sign-in is unavailable. Try reloading or use email.");
    });
  }, []);
  if (!import.meta.env.VITE_FIREBASE_API_KEY) return null;
  async function login() {
    if (!start || busy) return;
    setBusy(true);
    setError("");
    try {
      const session = await start();
      applySession(session);
      navigate(roleHomePath(session.user.role), { replace: true });
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === "auth/unauthorized-domain") setError("Firebase has not approved this website yet. Use email or continue as a guest.");
      else if (code === "auth/operation-not-allowed") setError("Google sign-in is disabled for this project. Use email instead.");
      else if (code === "ACCOUNT_EXISTS") setError("Already registered? Use your MetroPulse password for this email.");
      else if (err instanceof ApiClientError) setError(err.message);
      else if (code === "auth/popup-blocked") setError("Allow pop-ups to sign in with Google.");
      else if (code !== "auth/popup-closed-by-user") setError("Google sign-in failed. Try again or use email.");
    } finally {
      setBusy(false);
    }
  }
  return <div className="mb-5 text-center">
    <button type="button" disabled={!start || busy} onClick={login}
      className="flex w-full items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60">
      <span aria-hidden="true" className="text-lg font-bold text-blue-600">G</span>
      {busy ? "Opening Google…" : !start && !error ? "Loading Google…" : "Continue with Google"}
    </button>
    {error && <p className="mt-2 text-sm text-red-500" role="alert">{error}</p>}
    <p className="mt-2 text-xs text-muted">Passengers can use a Google passkey if Google offers it. First sign-in creates a passenger account.</p>
    <div className="mt-4 text-xs text-muted">or continue with email</div>
  </div>;
}
