/**
 * supabaseClient.js - Supabase Cloud Client, Silent Anonymous Auth & Super Admin Role Manager
 *
 * Responsibilities:
 * - Initializes the Supabase client via CDN ES module
 * - Automatically establishes a persistent silent anonymous session on first visit
 * - Queries public.user_roles to detect Super Admin / Owner privileges (role === 'owner')
 * - Exposes currentUser, isOwner, auth listeners, and Owner Sign-In / Sign-Out helpers
 */

import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm';

export const SUPABASE_URL = 'https://hinjgjljjxhcwzekhfal.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_NHCi24G56cl76LkjcrildA_RSbJZSqZ';

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false
  }
});

export let currentUser = null;
export let isOwner = false;
export let isAuthReady = false;

const authListeners = new Set();
let initPromise = null;
let isSigningOutToGuest = false;

function buildAuthSnapshot() {
  return {
    currentUser,
    isOwner,
    isAnonymous: Boolean(currentUser && currentUser.is_anonymous),
    email: (currentUser && currentUser.email) || null,
    isAuthReady
  };
}

function notifyAuthListeners() {
  const snapshot = buildAuthSnapshot();
  authListeners.forEach((listener) => {
    try {
      listener(snapshot);
    } catch (err) {
      console.warn('[SupabaseAuth] Listener error:', err);
    }
  });
}

/**
 * Check public.user_roles for role === 'owner' on the given user UUID
 */
export async function checkUserIsOwner(userId) {
  if (!userId) return false;
  try {
    const { data, error } = await supabase
      .from('user_roles')
      .select('role')
      .eq('user_id', userId);

    if (error || !Array.isArray(data)) {
      return false;
    }
    return data.some((row) => row && row.role === 'owner');
  } catch (_) {
    return false;
  }
}

async function syncUserAndRole(user) {
  currentUser = user || null;
  isOwner = currentUser ? await checkUserIsOwner(currentUser.id) : false;
  isAuthReady = true;
  notifyAuthListeners();
  return buildAuthSnapshot();
}

/**
 * Initialize session on startup:
 * 1) Reuses existing stored session (anonymous guest or signed-in Owner)
 * 2) If none exists, silently signs in anonymously in the background
 */
export function initSupabaseAuth() {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      let session = sessionData && sessionData.session;

      if (!session) {
        const { data: anonData, error: anonErr } = await supabase.auth.signInAnonymously();
        if (anonErr) {
          console.warn('[SupabaseAuth] Silent anonymous sign-in failed:', anonErr.message);
        } else {
          session = anonData && anonData.session;
        }
      }

      await syncUserAndRole(session ? session.user : null);
    } catch (err) {
      console.warn('[SupabaseAuth] Initialization warning:', err);
      isAuthReady = true;
      notifyAuthListeners();
    }

    // Subscribe to subsequent auth state changes (deferred outside GoTrue lock to avoid deadlocks)
    supabase.auth.onAuthStateChange((_event, session) => {
      if (isSigningOutToGuest) return;
      setTimeout(() => {
        syncUserAndRole(session ? session.user : null);
      }, 0);
    });

    return buildAuthSnapshot();
  })();

  return initPromise;
}

/**
 * Ensure a valid user session exists (e.g., right before publishing if initial network was offline)
 */
export async function ensureAuthenticatedUser() {
  if (currentUser) return currentUser;
  await initSupabaseAuth();
  if (currentUser) return currentUser;

  const { data, error } = await supabase.auth.signInAnonymously();
  if (!error && data && data.user) {
    await syncUserAndRole(data.user);
  }
  return currentUser;
}

/**
 * Subscribe to auth & role state changes. Returns an unsubscribe function.
 */
export function onAuthStateChanged(listener) {
  if (typeof listener !== 'function') return () => {};
  authListeners.add(listener);
  if (isAuthReady) {
    listener(buildAuthSnapshot());
  }
  return () => {
    authListeners.delete(listener);
  };
}

export function getAuthState() {
  return buildAuthSnapshot();
}

/**
 * Sign in with Owner / Super Admin email & password
 */
export async function signInAsOwner(email, password) {
  const cleanEmail = (email || '').trim();
  if (!cleanEmail || !password) {
    return { ok: false, error: 'Please enter both email and password.' };
  }

  const { data, error } = await supabase.auth.signInWithPassword({
    email: cleanEmail,
    password
  });

  if (error) {
    return { ok: false, error: error.message || 'Sign-in failed.' };
  }

  const snapshot = await syncUserAndRole(data ? data.user : null);
  return {
    ok: true,
    ...snapshot
  };
}

/**
 * Sign out of Owner account and seamlessly restore a fresh silent anonymous guest session
 */
export async function signOutToGuest() {
  isSigningOutToGuest = true;
  try {
    await supabase.auth.signOut();
    const { data } = await supabase.auth.signInAnonymously();
    const nextUser = data && data.user ? data.user : null;
    const snapshot = await syncUserAndRole(nextUser);
    return { ok: true, ...snapshot };
  } catch (err) {
    await syncUserAndRole(null);
    return { ok: false, error: err && err.message ? err.message : 'Sign-out failed.' };
  } finally {
    isSigningOutToGuest = false;
  }
}
