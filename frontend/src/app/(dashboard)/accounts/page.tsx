"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  Plus, Trash2, AlertCircle, X, Shield,
  RefreshCw, Link2, CheckCircle2, Zap,
  ChevronDown, ChevronRight,
} from "lucide-react";
import Image from "next/image";
import { supabase } from "@/lib/supabase";
import { api } from "@/lib/api";
import { useRoles } from "@/lib/hooks/useRoles";
import Toast from "@/components/Toast";
import Money from "@/components/i18n/Money";

/* ─── Types ──────────────────────────────────────────────────────────────── */
interface ConnectedAccount {
  id: string;
  platform: "facebook" | "instagram" | "linkedin" | "twitter" | "pinterest" | "threads" | "youtube";
  account_name: string;
  account_handle?: string;
  avatar_url?: string;
  ad_account_id?: string | null;
  status: string;
  expires_at?: string;
}

interface MetaAdAcct { id: string; name: string; currency: string; amount_spent: string; }

/* ─── Platform Config ────────────────────────────────────────────────────── */
/* Only pass http(s) or local paths to next/image — malformed stored values
   (e.g. a literal "null") would otherwise throw during render. */
function isRenderableSrc(src: string | null | undefined): src is string {
  return !!src && (/^https?:\/\//i.test(src) || src.startsWith("/"));
}

const PLATFORMS = [
  {
    id: "facebook",
    name: "Facebook",
    description: "Pages, Groups & Ad Accounts",
    descriptionKey: "descFacebook",
    color: "#1877F2",
    lightBg: "bg-blue-500/10",
    border: "border-blue-500/20",
    text: "text-blue-400",
    oauth: true,
    comingSoon: false,
    Icon: () => (
      <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
        <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
      </svg>
    ),
  },
  {
    id: "instagram",
    name: "Instagram",
    description: "Business & Creator Profiles (via Facebook OAuth)",
    descriptionKey: "descInstagram",
    color: "#E4405F",
    lightBg: "bg-pink-500/10",
    border: "border-pink-500/20",
    text: "text-pink-400",
    oauth: true,
    comingSoon: false,
    Icon: () => (
      <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
        <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/>
      </svg>
    ),
  },
  {
    id: "linkedin",
    name: "LinkedIn",
    description: "Company Pages & Personal Profiles",
    descriptionKey: "descLinkedin",
    color: "#0A66C2",
    lightBg: "bg-sky-500/10",
    border: "border-sky-500/20",
    text: "text-sky-400",
    oauth: true,
    comingSoon: false,
    Icon: () => (
      <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
        <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/>
      </svg>
    ),
  },
  {
    id: "twitter",
    name: "X / Twitter",
    description: "Public Posts & Thread Campaigns",
    descriptionKey: "descTwitter",
    color: "#18181b",
    lightBg: "bg-zinc-500/10",
    border: "border-zinc-500/20",
    text: "text-foreground-muted",
    oauth: true,
    comingSoon: false,
    Icon: () => (
      <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.744l7.737-8.835L1.254 2.25H8.08l4.253 5.622zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>
      </svg>
    ),
  },
  {
    id: "pinterest",
    name: "Pinterest",
    description: "Boards, Pins & Visual Campaigns",
    descriptionKey: "descPinterest",
    color: "#BD081C",
    lightBg: "bg-red-500/10",
    border: "border-red-500/20",
    text: "text-red-400",
    oauth: true,
    comingSoon: false,
    Icon: () => (
      <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
        <path d="M12 0C5.373 0 0 5.373 0 12c0 5.084 3.163 9.426 7.627 11.174-.105-.949-.2-2.405.042-3.441.218-.937 1.407-5.965 1.407-5.965s-.359-.719-.359-1.782c0-1.668.967-2.914 2.171-2.914 1.023 0 1.518.769 1.518 1.69 0 1.029-.655 2.568-.994 3.995-.283 1.194.599 2.169 1.777 2.169 2.133 0 3.772-2.249 3.772-5.495 0-2.873-2.064-4.882-5.012-4.882-3.414 0-5.418 2.561-5.418 5.207 0 1.031.397 2.138.893 2.738.098.119.112.224.083.345l-.333 1.36c-.053.22-.174.267-.402.161-1.499-.698-2.436-2.889-2.436-4.649 0-3.785 2.75-7.262 7.929-7.262 4.163 0 7.398 2.967 7.398 6.931 0 4.136-2.607 7.464-6.227 7.464-1.216 0-2.359-.632-2.75-1.378l-.748 2.853c-.271 1.043-1.002 2.35-1.492 3.146C9.57 23.812 10.763 24 12 24c6.627 0 12-5.373 12-12S18.627 0 12 0z"/>
      </svg>
    ),
  },
  {
    id: "threads",
    name: "Threads",
    description: "Text & Conversational Content",
    descriptionKey: "descThreads",
    color: "#18181b",
    lightBg: "bg-zinc-500/10",
    border: "border-zinc-500/20",
    text: "text-foreground-muted",
    oauth: true,
    comingSoon: false,
    Icon: () => (
      <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
        <path d="M12.186 24h-.007c-3.581-.024-6.334-1.205-8.184-3.509C2.35 18.44 1.5 15.586 1.472 12.01v-.017c.03-3.579.879-6.43 2.525-8.482C5.845 1.205 8.6.024 12.18 0h.014c2.746.02 5.043.725 6.826 2.098 1.677 1.29 2.858 3.13 3.509 5.467l-2.04.569c-1.104-3.96-3.898-5.984-8.304-6.015-2.91.022-5.11.936-6.54 2.717C4.307 6.504 3.616 8.914 3.589 12c.027 3.086.718 5.496 2.057 7.164 1.43 1.783 3.631 2.698 6.54 2.717 2.623-.02 4.358-.631 5.8-2.045 1.647-1.613 1.618-3.593 1.09-4.798-.31-.71-.873-1.3-1.634-1.75-.192 1.352-.622 2.446-1.284 3.272-.886 1.102-2.14 1.704-3.73 1.79-1.202.065-2.361-.218-3.259-.801-1.063-.689-1.685-1.74-1.752-2.964-.065-1.19.408-2.285 1.33-3.082.88-.76 2.119-1.207 3.583-1.291a13.853 13.853 0 0 1 3.02.142c-.126-.742-.375-1.332-.75-1.757-.513-.586-1.284-.883-2.292-.887h-.1c-.96 0-1.941.292-2.74 1.019l-1.378-1.487c1.171-1.081 2.641-1.616 4.2-1.616h.143c3.179.013 5.024 1.913 5.382 5.375.368.085.724.194 1.062.33 1.409.568 2.485 1.553 3.113 2.844.897 1.843.886 4.453-.984 6.274-1.978 1.935-4.355 2.77-7.534 2.793zm.058-9.013c-.042 0-.083 0-.124.002-1.19.066-2.087.425-2.604.957-.392.4-.565.922-.535 1.553.063 1.193 1.026 1.972 2.45 1.9 1.146-.063 1.984-.538 2.491-1.41.345-.586.544-1.362.596-2.352a11.546 11.546 0 0 0-2.274-.65z"/>
      </svg>
    ),
  },
  {
    id: "youtube",
    name: "YouTube",
    description: "Video Content & Shorts",
    descriptionKey: "descYoutube",
    color: "#FF0000",
    lightBg: "bg-red-500/10",
    border: "border-red-500/20",
    text: "text-red-400",
    oauth: true,
    comingSoon: false,
    Icon: () => (
      <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
        <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
      </svg>
    ),
  },
];

/* ─── Accounts cache (sessionStorage) ──────────────────────────────────── */
// The cache belongs to one user. It used to be a bare list under a fixed key, so
// after signing up / switching user in the same tab the previous user's
// connected accounts (another workspace) were shown. Entries now carry the
// user id and are only used for that same user.
const ACCOUNTS_CACHE_KEY = 'zv_accounts_cache_v2';

function readAccountsCache(userId: string): ConnectedAccount[] {
  if (typeof window === 'undefined' || !userId) return [];
  try {
    const raw = sessionStorage.getItem(ACCOUNTS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { userId?: string; data?: ConnectedAccount[] };
    return parsed.userId === userId && Array.isArray(parsed.data) ? parsed.data : [];
  } catch {
    return [];
  }
}

function writeAccountsCache(userId: string, data: ConnectedAccount[]) {
  try {
    sessionStorage.removeItem('zv_accounts_cache'); // old, user-less format
    sessionStorage.setItem(ACCOUNTS_CACHE_KEY, JSON.stringify({ userId, data }));
  } catch {}
}

async function currentUserId(): Promise<string> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.user?.id ?? '';
  } catch {
    return '';
  }
}

/* ─── Component ─────────────────────────────────────────────────────────── */
export default function AccountsPage() {
  const t = useTranslations("accountsPage");
  const [accounts, setAccounts]                         = useState<ConnectedAccount[]>([]);
  const [loading, setLoading]                           = useState(true);
  const [error, setError]                               = useState<string | null>(null);
  const [success, setSuccess]                           = useState<string | null>(null);
  const { role: userRole, isSuperAdmin, isLoading } = useRoles();
  const canManageAccounts = isSuperAdmin || ['PUBLISHER','CAMPAIGN_MANAGER','ADMIN','WORKSPACE_OWNER'].includes(userRole ?? '');
  const [isSubmitting, setIsSubmitting]                 = useState<string | null>(null);
  const [disconnecting, setDisconnecting]               = useState<string | null>(null);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState<string | null>(null);
  const [liPageSession, setLiPageSession]               = useState<string | null>(null);
  const [liPages, setLiPages]                           = useState<{ id: string; name: string; urn: string }[]>([]);
  const [selectedPageIds, setSelectedPageIds]           = useState<Set<string>>(new Set());
  const [savingPages, setSavingPages]                   = useState(false);
  const [expandedPlatforms, setExpandedPlatforms]       = useState<Record<string, boolean>>({});
  const [brokenAvatars, setBrokenAvatars]               = useState<Record<string, boolean>>({});
  const hasCachedData = useRef(false);

  // Meta ad account linking (for Facebook accounts)
  const [adFetchLoading,  setAdFetchLoading]  = useState<string | null>(null);
  const [adFetchList,     setAdFetchList]     = useState<Record<string, MetaAdAcct[]>>({});
  const [adFetchErr,      setAdFetchErr]      = useState<string | null>(null);

  const fetchMetaAdAccounts = async (accountId: string) => {
    setAdFetchLoading(accountId); setAdFetchErr(null);
    try {
      const r = await api.post(`/api/v1/campaigns/meta/accounts/${accountId}/fetch-ad-accounts`, {});
      if (r.success) setAdFetchList(prev => ({ ...prev, [accountId]: r.data?.ad_accounts || [] }));
      else setAdFetchErr(r.error || t("fetchAdAccountsFailed"));
    } catch { setAdFetchErr(t("metaUnreachable")); }
    finally { setAdFetchLoading(null); }
  };

  const [adLinkSaving, setAdLinkSaving] = useState<string | null>(null);

  const linkMetaAdAccount = async (connectedId: string, adId: string, adName: string) => {
    setAdLinkSaving(adId); setAdFetchErr(null);
    try {
      const r = await api.post(`/api/v1/campaigns/meta/accounts/${connectedId}/set-ad-account`, {
        ad_account_id:   adId,
        ad_account_name: adName,
      });
      if (!r.success) {
        setAdFetchErr(r.error || t("linkAdAccountFailed"));
        return;
      }
      // Close the picker and refresh accounts list
      setAdFetchList(prev => { const n = { ...prev }; delete n[connectedId]; return n; });
      await fetchAccounts();
    } catch {
      setAdFetchErr(t("linkAdAccountFailedRetry"));
    } finally {
      setAdLinkSaving(null);
    }
  };

  const togglePlatform = (platformId: string) => {
    setExpandedPlatforms((prev) => ({
      ...prev,
      [platformId]: !prev[platformId],
    }));
  };

  const searchParams = useSearchParams();
  const router = useRouter();

  const fetchAccounts = useCallback(async () => {
    // Only show the full skeleton on a cold load (no cached data yet)
    const userId = await currentUserId();
    // Show this user's own cached list while refreshing (never another user's).
    const cachedList = readAccountsCache(userId);
    if (cachedList.length > 0) {
      setAccounts(cachedList);
      hasCachedData.current = true;
    }
    if (!hasCachedData.current) setLoading(true);
    setError(null);
    try {
      const result = await api.get("/api/v1/accounts");
      if (result.success) {
        const data: ConnectedAccount[] = result.data || [];
        setAccounts(data);
        if (userId) writeAccountsCache(userId, data);
        hasCachedData.current = true;
      }
    } catch {
      setError(t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (!isLoading) {
      fetchAccounts();
    }
  }, [fetchAccounts, isLoading]);

  useEffect(() => {
    const status = searchParams.get("status");
    const platform = searchParams.get("platform");
    const reason = searchParams.get("reason");
    if (!status) return;

    if (status === "success" && platform) {
      setSuccess(t("accountConnected", { platform: platform.charAt(0).toUpperCase() + platform.slice(1) }));
      fetchAccounts();
    } else if (status === "linkedin_pages") {
      const session = searchParams.get("session");
      if (session) {
        router.replace("/accounts");
        api.get(`/api/v1/accounts/linkedin/pages?session=${session}`).then((res) => {
          if (res.success && res.data?.length > 0) {
            setLiPages(res.data);
            setSelectedPageIds(new Set(res.data.map((p: { id: string }) => p.id)));
            setLiPageSession(session);
          } else {
            setError(t("noLinkedinPages"));
          }
        });
        return;
      }
    } else if (status === "error") {
      setError(reason ? decodeURIComponent(reason) : t("connectFailed"));
    }
    router.replace("/accounts");
  }, [searchParams, router, fetchAccounts, t]);

  const saveSelectedPages = async () => {
    if (!liPageSession || selectedPageIds.size === 0) return;
    setSavingPages(true);
    try {
      const res = await api.post("/api/v1/accounts/linkedin/pages", {
        session: liPageSession,
        selectedPageIds: Array.from(selectedPageIds),
      });
      if (res.success) {
        setSuccess(t("linkedinPagesConnected", { count: String(res.data?.count || selectedPageIds.size) }));
        setLiPageSession(null);
        setLiPages([]);
        setSelectedPageIds(new Set());
        fetchAccounts();
      } else {
        setError(res.error?.message || t("savePagesFailed"));
      }
    } catch {
      setError(t("savePagesFailedRetry"));
    } finally {
      setSavingPages(false);
    }
  };

  const disconnectAccount = async (id: string) => {
    setConfirmingDisconnect(null);
    setDisconnecting(id);
    try {
      await api.delete(`/api/v1/accounts/${id}`);
      const userId = await currentUserId();
      setAccounts(prev => {
        const next = prev.filter(a => a.id !== id);
        if (userId) writeAccountsCache(userId, next);
        return next;
      });
    } catch {
      setError(t("disconnectFailed"));
    } finally {
      setDisconnecting(null);
    }
  };

  const handleConnect = async (platformId: string) => {
    setIsSubmitting(platformId);
    setError(null);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("User session not found.");

      // The backend decides which workspace the account is connected to (the one the
      // user is signed in to) and returns it with the OAuth nonce. Using any other value
      // in the OAuth state makes the callback fail with "Invalid session".
      let workspaceId = "";

      const backendUrl =
        process.env.NEXT_PUBLIC_OAUTH_BACKEND_URL ||
        process.env.NEXT_PUBLIC_BACKEND_URL ||
        "http://localhost:5006";

      // Get CSRF nonce + the signed-in workspace for the OAuth state.
      // Every OAuth callback requires this nonce, so stop here if it can't be issued.
      let nonce = "";
      if (platformId !== "twitter") {
        const nj = await api.post('/api/auth/oauth/nonce', {});
        if (!nj.success || !nj.data?.nonce || !nj.data?.workspaceId) {
          setError(nj.error || t("startConnectionFailed"));
          setIsSubmitting(null);
          return;
        }
        nonce = nj.data.nonce;
        workspaceId = nj.data.workspaceId;
      }

      if (platformId === "facebook" || platformId === "instagram") {
        const appId = process.env.NEXT_PUBLIC_META_APP_ID || "";
        if (!appId) {
          setError(t("metaNotConfigured"));
          setIsSubmitting(null);
          return;
        }
        const redirectUri = encodeURIComponent(`${backendUrl}/api/auth/facebook/callback`);
        const scope = [
          "public_profile","email",
          // Pages
          "pages_show_list","pages_read_engagement","pages_manage_posts",
          "pages_read_user_content","pages_manage_engagement","read_insights",
          // pages_manage_ads — required to create ad creatives on behalf of a Page
          // (ads_management alone does NOT cover object_story_spec creative creation)
          "pages_manage_ads",
          // Instagram
          "instagram_basic","instagram_content_publish",
          "instagram_manage_comments","instagram_manage_insights",
          // Ads — required for campaign creation and ad account access
          "ads_management","ads_read",
          // Business
          "business_management",
        ].join(",");
        const state = encodeURIComponent(JSON.stringify({ workspaceId, platform: platformId, nonce }));
        window.location.assign(`https://www.facebook.com/dialog/oauth?client_id=${appId}&redirect_uri=${redirectUri}&scope=${scope}&state=${state}&response_type=code`);
      } else if (platformId === "linkedin") {
        const clientId = process.env.NEXT_PUBLIC_LINKEDIN_PERSONAL_CLIENT_ID || process.env.NEXT_PUBLIC_LINKEDIN_CLIENT_ID || "";
        const redirectUri = encodeURIComponent(`${backendUrl}/api/auth/linkedin/callback`);
        const state = encodeURIComponent(JSON.stringify({ workspaceId, platform: "linkedin", nonce }));
        const scope = encodeURIComponent("openid profile email w_member_social");
        window.location.assign(`https://www.linkedin.com/oauth/v2/authorization?response_type=code&client_id=${clientId}&redirect_uri=${redirectUri}&state=${state}&scope=${scope}`);
      } else if (platformId === "linkedin_page") {
        const clientId = process.env.NEXT_PUBLIC_LINKEDIN_CLIENT_ID || "";
        const redirectUri = encodeURIComponent(`${backendUrl}/api/auth/linkedin/callback`);
        const state = encodeURIComponent(JSON.stringify({ workspaceId, platform: "linkedin", flowType: "page", nonce }));
        // *_feed scopes are required for reading/writing comments and reactions on the page's posts.
        const scope = encodeURIComponent("r_organization_social w_organization_social rw_organization_admin r_organization_social_feed w_organization_social_feed");
        window.location.assign(`https://www.linkedin.com/oauth/v2/authorization?response_type=code&client_id=${clientId}&redirect_uri=${redirectUri}&state=${state}&scope=${scope}`);
      } else if (platformId === "pinterest") {
        const clientId = process.env.NEXT_PUBLIC_PINTEREST_APP_ID || "";
        if (!clientId) {
          setError(t("pinterestNotConfigured"));
          setIsSubmitting(null);
          return;
        }
        const redirectUri = encodeURIComponent(`${backendUrl}/api/auth/pinterest/callback`);
        const state = encodeURIComponent(JSON.stringify({ workspaceId, nonce }));
        window.location.assign(`https://www.pinterest.com/oauth/?client_id=${clientId}&redirect_uri=${redirectUri}&response_type=code&scope=boards:read,boards:write,pins:read,pins:write,user_accounts:read&state=${state}`);
      } else if (platformId === "threads") {
        const appId = process.env.NEXT_PUBLIC_THREADS_APP_ID || "";
        if (!appId) {
          setError(t("threadsNotConfigured"));
          setIsSubmitting(null);
          return;
        }
        const redirectUri = encodeURIComponent(`${backendUrl}/api/auth/threads/callback`);
        const state = encodeURIComponent(JSON.stringify({ workspaceId, nonce }));
        window.location.assign(`https://threads.net/oauth/authorize?client_id=${appId}&redirect_uri=${redirectUri}&scope=threads_basic,threads_content_publish,threads_manage_replies,threads_read_replies,threads_manage_insights&state=${state}&response_type=code`);
      } else if (platformId === "twitter") {
        const clientId = process.env.NEXT_PUBLIC_TWITTER_CLIENT_ID || "";
        if (!clientId) {
          setError(t("twitterNotConfigured"));
          setIsSubmitting(null);
          return;
        }
        const redirectUri = encodeURIComponent(`${backendUrl}/api/auth/twitter/callback`);
        const scope = encodeURIComponent("tweet.read tweet.write dm.read dm.write users.read media.write offline.access");
        const initRes = await api.post('/api/auth/twitter/init', {});
        if (initRes.success === false || !initRes.data?.nonce) { setError(initRes.error || t("twitterOauthFailed")); setIsSubmitting(null); return; }
        const { nonce: twNonce, codeVerifier } = initRes.data;
        // state is just the nonce: X can re-encode a JSON state on the way back, which
        // broke the callback ("Invalid session"). The backend keeps the workspace and
        // PKCE verifier against this nonce.
        const state = encodeURIComponent(twNonce);
        window.location.assign(`https://twitter.com/i/oauth2/authorize?response_type=code&client_id=${clientId}&redirect_uri=${redirectUri}&scope=${scope}&state=${state}&code_challenge=${codeVerifier}&code_challenge_method=plain`);
      } else if (platformId === "youtube") {
        const clientId = process.env.NEXT_PUBLIC_YOUTUBE_CLIENT_ID || "";
        if (!clientId) {
          setError(t("youtubeNotConfigured"));
          setIsSubmitting(null);
          return;
        }
        const redirectUri = encodeURIComponent(`${backendUrl}/api/auth/youtube/callback`);
        const state = encodeURIComponent(JSON.stringify({ workspaceId, nonce }));
        const scope = encodeURIComponent("https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.force-ssl https://www.googleapis.com/auth/yt-analytics.readonly");
        window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?client_id=${clientId}&redirect_uri=${redirectUri}&response_type=code&scope=${scope}&access_type=offline&prompt=consent&state=${state}`);
      } else {
        setError(t("integrationComingSoon", { platform: platformId.charAt(0).toUpperCase() + platformId.slice(1) }));
        setIsSubmitting(null);
      }
    } catch {
      setError(t("connectFailed"));
      setIsSubmitting(null);
    }
  };

  const oauthPlatforms    = PLATFORMS.filter(p => p.oauth);
  const connectedPlatforms = oauthPlatforms.filter(p => accounts.some(a => a.platform === p.id)).length;
  const totalAccounts      = accounts.length;

  /* ── Skeleton — only on cold load (no cached data) ── */
  if (loading && accounts.length === 0) {
    return (
      <div className="max-w-6xl mx-auto px-4 md:px-8 space-y-6">
        <div className="space-y-2">
          <div className="h-8 w-56 skeleton-shimmer rounded-xl" />
          <div className="h-4 w-72 skeleton-shimmer rounded-lg" />
        </div>
        <div className="space-y-px">
          {[1,2,3,4,5,6].map(i => (
            <div key={i} className="h-16 skeleton-shimmer rounded-2xl" style={{ animationDelay: `${i * 60}ms` }} />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 md:px-8 space-y-6 pb-20">

      {/* ── Header ── */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[var(--foreground)]">{t("title")}</h1>
        <p className="text-[var(--foreground-muted)] text-sm mt-1">
          {t("subtitle")}
        </p>
      </div>

      {/* ── Stats ── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3">
        {[
          { label: "Platforms Connected",   labelKey: "statPlatformsConnected", value: connectedPlatforms,                      icon: Link2,        color: "text-info-text",  bg: "bg-info-text/10"  },
          { label: "Total Accounts",         labelKey: "statTotalAccounts",      value: totalAccounts,                            icon: CheckCircle2, color: "text-success-text", bg: "bg-success-text/10" },
          { label: "Available",              labelKey: "statAvailable",          value: oauthPlatforms.length - connectedPlatforms, icon: Zap,       color: "text-warning-text",   bg: "bg-warning-text/10"   },
        ].map((s) => {
          const Icon = s.icon;
          return (
            <div key={s.label} className="bg-[var(--card)] border border-[var(--border)] rounded-xl p-3 sm:p-3.5 flex items-center gap-2 sm:gap-3">
              <div className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg ${s.bg} flex items-center justify-center shrink-0`}>
                <Icon className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${s.color}`} />
              </div>
              <div className="min-w-0">
                <p className="text-base sm:text-lg font-black text-[var(--foreground)] tabular-nums leading-none">{s.value}</p>
                <p className="text-[10px] sm:text-[11px] text-[var(--foreground-muted)] mt-0.5 leading-tight">{t(s.labelKey)}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Platform List ── */}
      <div className="bg-[var(--card)] border border-[var(--border)] rounded-2xl overflow-hidden divide-y divide-[var(--border)]">
        {PLATFORMS.map((platform) => {
          const Icon = platform.Icon;
          const platformAccounts = accounts.filter(a => a.platform === platform.id);
          const isConnecting = isSubmitting === platform.id;
          const hasAccounts = platformAccounts.length > 0;
          const isExpanded = !!expandedPlatforms[platform.id];
          const isDarkThemePlatform = platform.id === "twitter" || platform.id === "threads";

          return (
            <div key={platform.id}>

              {/* Platform row */}
              <div
                className="flex items-center gap-3 px-4 sm:px-5 py-4 transition-colors duration-150 cursor-pointer hover:bg-[var(--surface-hover)]"
                onClick={(e) => {
                  if (!(e.target as HTMLElement).closest('button')) {
                    togglePlatform(platform.id);
                  }
                }}
              >
                {/* Chevron dropdown toggle */}
                <div className="flex items-center justify-center shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePlatform(platform.id);
                    }}
                    className="text-[var(--foreground-muted)] hover:text-[var(--foreground)] p-1 rounded-lg hover:bg-[var(--border)] transition-all duration-150"
                  >
                    {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  </button>
                </div>

                {/* Platform icon */}
                <div
                  className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center shrink-0 shadow-sm ${
                    platform.comingSoon && platformAccounts.length === 0 ? "opacity-40" : ""
                  } ${
                    isDarkThemePlatform
                      ? "bg-black dark:bg-surface-hover text-foreground dark:text-foreground border border-border dark:border-border"
                      : "text-foreground"
                  }`}
                  style={isDarkThemePlatform ? {} : { backgroundColor: platform.color }}
                >
                  <Icon />
                </div>

                {/* Name + badge + description */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <p className={`font-semibold text-sm${platform.comingSoon && platformAccounts.length === 0 ? " text-[var(--foreground-muted)]" : " text-[var(--foreground)]"}`}>
                      {platform.name}
                    </p>
                    {platform.comingSoon && platformAccounts.length === 0 && (
                      <span className="px-2 py-0.5 bg-warning-text/10 border border-warning-border/20 text-warning-text text-[10px] font-bold rounded-full">
                        {t("comingSoon")}
                      </span>
                    )}
                    {platformAccounts.length > 0 ? (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); togglePlatform(platform.id); }}
                        className="flex items-center gap-1 px-2 py-0.5 bg-success-text/10 border border-success-border/20 text-success-text text-[10px] font-bold rounded-full hover:bg-success-text/20 transition-colors"
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-success-text" />
                        {t("connectedCount", { count: String(platformAccounts.length) })}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); togglePlatform(platform.id); }}
                        className="flex items-center gap-1 px-2 py-0.5 bg-zinc-500/10 border border-zinc-500/20 text-[var(--foreground-muted)] text-[10px] font-bold rounded-full hover:bg-zinc-500/20 transition-colors"
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-zinc-400" />
                        {t("noAccounts")}
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-[var(--foreground-muted)] mt-0.5 leading-snug">{t(platform.descriptionKey)}</p>
                </div>

                {/* Action buttons — always on the right */}
                {!platform.comingSoon && !isLoading && canManageAccounts && (
                  <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                    {platform.id === "linkedin" && (
                      <button
                        onClick={() => handleConnect("linkedin_page")}
                        disabled={isSubmitting === "linkedin_page"}
                        className="flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3.5 py-1.5 sm:py-2 text-xs font-bold rounded-lg transition-all duration-150 disabled:opacity-60 hover:opacity-90 active:scale-95 border"
                        style={{ color: platform.color, borderColor: platform.color + "55", backgroundColor: platform.color + "11" }}
                      >
                        {isSubmitting === "linkedin_page"
                          ? <RefreshCw className="w-3 h-3 animate-spin" />
                          : <Link2 className="w-3 h-3" />
                        }
                        <span className="hidden sm:inline">{t("page")}</span>
                      </button>
                    )}
                    <button
                      onClick={() => handleConnect(platform.id)}
                      disabled={isConnecting}
                      className={`flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-xs font-bold rounded-lg transition-all duration-150 disabled:opacity-60 hover:opacity-90 active:scale-95 ${
                        isDarkThemePlatform
                          ? "bg-black dark:bg-white text-foreground dark:text-black border border-border dark:border-zinc-200"
                          : "text-foreground"
                      }`}
                      style={isDarkThemePlatform ? {} : { backgroundColor: platform.color }}
                    >
                      {isConnecting
                        ? <RefreshCw className="w-3 h-3 sm:w-3.5 sm:h-3.5 animate-spin" />
                        : <Plus className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                      }
                      <span>{t("connect")}</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Connected accounts — collapsible dropdown */}
              {isExpanded && (
                <div className="bg-[var(--surface)] border-t border-[var(--border)] divide-y divide-[var(--border)] transition-all duration-200">
                  {platformAccounts.length > 0 ? (
                    platformAccounts.map((account) => (
                      <div
                        key={account.id}
                        className="flex items-center gap-3 px-4 sm:px-5 py-3 pl-12 sm:pl-20"
                      >
                        {/* Avatar */}
                        {isRenderableSrc(account.avatar_url) && !brokenAvatars[account.id] ? (
                          <div className="w-8 h-8 rounded-full overflow-hidden border border-[var(--border)] shrink-0">
                            <Image
                              src={account.avatar_url}
                              alt={account.account_name}
                              width={32} height={32}
                              className="object-cover w-full h-full"
                              onError={() => setBrokenAvatars((prev) => ({ ...prev, [account.id]: true }))}
                            />
                          </div>
                        ) : (
                          <div className={`w-8 h-8 rounded-full ${platform.lightBg} border ${platform.border} flex items-center justify-center shrink-0`}>
                            <span className={platform.text}>
                              <platform.Icon />
                            </span>
                          </div>
                        )}

                        {/* Name + ad account (for Facebook) */}
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-[var(--foreground)] truncate">
                            {account.account_name}
                          </p>
                          <p className="text-xs text-[var(--foreground-muted)] truncate">
                            {account.account_handle
                              ? `@${account.account_handle.replace(/^@/, "")}`
                              : t("idShort", { id: account.id.substring(0, 12) })}
                          </p>

                          {/* Meta ad account linking — Facebook only */}
                          {account.platform === "facebook" && (
                            <div className="mt-1.5">
                              {account.ad_account_id ? (
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="flex items-center gap-1 text-[10px] font-semibold text-success-text">
                                    <CheckCircle2 className="w-3 h-3" /> {t("adAccount", { id: account.ad_account_id })}
                                  </span>
                                  {canManageAccounts && (
                                    <button onClick={() => fetchMetaAdAccounts(account.id)}
                                      disabled={adFetchLoading === account.id}
                                      className="text-[10px] text-foreground-muted hover:text-foreground-muted underline transition-colors">
                                      {adFetchLoading === account.id ? t("loading") : t("change")}
                                    </button>
                                  )}
                                </div>
                              ) : canManageAccounts ? (
                                <button onClick={() => fetchMetaAdAccounts(account.id)}
                                  disabled={adFetchLoading === account.id}
                                  className="flex items-center gap-1 text-[11px] text-info-text hover:text-info-text transition-colors">
                                  {adFetchLoading === account.id
                                    ? <RefreshCw className="w-3 h-3 animate-spin" />
                                    : <Link2 className="w-3 h-3" />}
                                  {t("linkAdAccount")}
                                </button>
                              ) : null}

                              {/* Ad account picker dropdown */}
                              {adFetchList[account.id]?.length > 0 && (
                                <div className="mt-2 border border-border rounded-xl overflow-hidden divide-y divide-border/60 max-w-xs">
                                  <p className="px-3 py-1.5 text-[9px] font-bold text-foreground-muted uppercase tracking-widest bg-card">
                                    {t("selectAdAccount")}
                                  </p>
                                  {adFetchList[account.id].map(ad => (
                                    <button key={ad.id} type="button"
                                      disabled={adLinkSaving === ad.id}
                                      onClick={() => linkMetaAdAccount(account.id, ad.id, ad.name)}
                                      className="w-full flex items-center justify-between px-3 py-3 text-left bg-surface hover:bg-surface-hover active:bg-surface-hover transition-colors disabled:opacity-60">
                                      <div className="min-w-0">
                                        <p className="text-sm font-semibold text-foreground truncate">{ad.name}</p>
                                        <p className="text-[11px] text-foreground-muted mt-0.5">{ad.id} · {ad.currency}</p>
                                      </div>
                                      <div className="shrink-0 ml-3 flex items-center gap-2">
                                        <span className="text-[10px] text-foreground-muted">{t.rich("amountSpent", { money: () => <Money value={ad.amount_spent} currency={ad.currency} fallback={`$${ad.amount_spent}`} compact /> })}</span>
                                        {adLinkSaving === ad.id && (
                                          <RefreshCw className="w-3 h-3 text-foreground-muted animate-spin" />
                                        )}
                                      </div>
                                    </button>
                                  ))}
                                  <button type="button"
                                    onClick={() => { setAdFetchList(prev => { const n = {...prev}; delete n[account.id]; return n; }); setAdFetchErr(null); }}
                                    className="w-full px-3 py-2 text-[11px] text-foreground-muted hover:text-foreground-muted transition-colors text-left">
                                    {t("cancel")}
                                  </button>
                                </div>
                              )}
                              {adFetchErr && (
                                <p className="text-[11px] text-error-text mt-1">{adFetchErr}</p>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Status + disconnect */}
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="hidden sm:flex items-center gap-1 text-[10px] font-semibold text-success-text">
                            <CheckCircle2 className="w-3 h-3" />
                            {t("active")}
                          </span>
                          {canManageAccounts && (
                            confirmingDisconnect === account.id ? (
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] text-[var(--foreground-muted)]">{t("removeConfirm")}</span>
                                <button
                                  onClick={() => disconnectAccount(account.id)}
                                  disabled={disconnecting === account.id}
                                  className="px-2.5 py-1.5 bg-error-text/20 hover:bg-error-text/30 border border-error-border/30 text-error-text text-[11px] font-semibold rounded-lg transition-all duration-150 disabled:opacity-50"
                                >
                                  {t("yes")}
                                </button>
                                <button
                                  onClick={() => setConfirmingDisconnect(null)}
                                  className="px-2.5 py-1.5 bg-[var(--surface)] hover:bg-[var(--border)] border border-[var(--border)] text-[var(--foreground-muted)] text-[11px] font-semibold rounded-lg transition-all duration-150"
                                >
                                  {t("cancel")}
                                </button>
                              </div>
                            ) : (
                              <button
                                onClick={() => setConfirmingDisconnect(account.id)}
                                disabled={disconnecting === account.id}
                                className="flex items-center gap-1.5 px-3 py-1.5 bg-error-text/10 hover:bg-error-text/20 border border-error-border/20 text-error-text text-[11px] font-semibold rounded-lg transition-all duration-150 disabled:opacity-50"
                              >
                                {disconnecting === account.id
                                  ? <RefreshCw className="w-3 h-3 animate-spin" />
                                  : <Trash2 className="w-3 h-3" />
                                }
                                {t("remove")}
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="flex items-center gap-2 px-4 sm:px-5 py-4 pl-12 sm:pl-20 text-xs text-[var(--foreground-muted)] italic">
                      <AlertCircle className="w-3.5 h-3.5 text-[var(--foreground-muted)] shrink-0 opacity-60" />
                      <span>{t("noAccountsConnected")}</span>
                    </div>
                  )}
                </div>
              )}

            </div>
          );
        })}
      </div>

      {/* ── LinkedIn Page Picker Modal ── */}
      {liPageSession && liPages.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-[var(--card)] border border-[var(--border)] rounded-2xl w-full max-w-md shadow-2xl">
            <div className="flex items-center justify-between px-5 pt-5 pb-4 border-b border-[var(--border)]">
              <div>
                <h2 className="text-sm font-bold text-[var(--foreground)]">{t("selectLinkedinPages")}</h2>
                <p className="text-xs text-[var(--foreground-muted)] mt-0.5">{t("selectLinkedinPagesDesc")}</p>
              </div>
              <button onClick={() => { setLiPageSession(null); setLiPages([]); setSelectedPageIds(new Set()); }} className="text-[var(--foreground-muted)] hover:text-[var(--foreground)] transition-colors">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="divide-y divide-[var(--border)] max-h-72 overflow-y-auto">
              {liPages.map((page) => {
                const checked = selectedPageIds.has(page.id);
                return (
                  <label key={page.id} className="flex items-center gap-3 px-5 py-3.5 cursor-pointer hover:bg-[var(--surface)] transition-colors">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        setSelectedPageIds(prev => {
                          const next = new Set(prev);
                          checked ? next.delete(page.id) : next.add(page.id);
                          return next;
                        });
                      }}
                      className="w-4 h-4 rounded accent-[#0A66C2]"
                    />
                    <div className="w-8 h-8 rounded-lg bg-[#0A66C2]/10 border border-[#0A66C2]/20 flex items-center justify-center shrink-0">
                      <span className="text-xs font-bold text-[#0A66C2]">{page.name.charAt(0).toUpperCase()}</span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-[var(--foreground)] truncate">{page.name}</p>
                      <p className="text-[11px] text-[var(--foreground-muted)] truncate">{page.urn}</p>
                    </div>
                  </label>
                );
              })}
            </div>

            <div className="flex items-center justify-between px-5 py-4 border-t border-[var(--border)]">
              <span className="text-xs text-[var(--foreground-muted)]">{t("selectedCount", { selected: String(selectedPageIds.size), total: String(liPages.length) })}</span>
              <button
                onClick={saveSelectedPages}
                disabled={savingPages || selectedPageIds.size === 0}
                className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-foreground bg-[#0A66C2] hover:bg-[#0A66C2]/90 rounded-lg transition-all disabled:opacity-50"
              >
                {savingPages ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                {t("connectPages", { count: selectedPageIds.size })}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Security note ── */}
      <div className="flex items-start gap-3 p-4 bg-[var(--surface)] border border-[var(--border)] rounded-xl">
        <Shield className="w-4 h-4 text-[var(--foreground-muted)] mt-0.5 shrink-0" />
        <p className="text-xs text-[var(--foreground-muted)] leading-relaxed">
          {t("securityNote")}
        </p>
      </div>

      {/* ── Toast notifications ── */}
      {success && (
        <Toast message={success} type="success" onClose={() => setSuccess(null)} />
      )}
      {error && (
        <Toast message={error} type="error" onClose={() => setError(null)} />
      )}

    </div>
  );
}
