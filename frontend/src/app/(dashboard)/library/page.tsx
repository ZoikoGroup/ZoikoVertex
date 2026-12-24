"use client";

import { useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  Search, Filter, Image as ImageIcon, Video as VideoIcon,
  ExternalLink, Send, Trash2, Loader2, User, Calendar, Eye, X,
  ChevronLeft, ChevronRight, Sparkles
} from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { formatDateTime } from "@/lib/utils";
import { api } from "@/lib/api";
import ConfirmActionModal from "@/components/ConfirmActionModal";
import { MediaPreview } from "@/components/MediaPreview";
import AiImageModal from "@/components/library/AiImageModal";

/** AI-generated images are stored under library/ai/ (see backend aiImageController). */
const isAiGenerated = (url?: string) => !!url && url.includes("/library/ai/");

interface LibraryAsset {
  id: string;
  title: string;
  url: string;         // first/primary URL (backward compat)
  urls: string[];      // all URLs in the pack
  file_type: string;
  status: string;
  description?: string | null;
  uploader_id: string; // Used for ownership check
  uploader: {
    id: string;
    full_name: string;
    email: string;
  };
  created_at: string;
}

export default function MediaLibraryPage() {
  const router = useRouter();
  const [assets, setAssets] = useState<LibraryAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [userRole, setUserRole] = useState<string | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [deleteAsset, setDeleteAsset] = useState<{id: string, title: string} | null>(null);
  const [previewAsset, setPreviewAsset] = useState<LibraryAsset | null>(null);
  const [previewIndex, setPreviewIndex] = useState(0);
  // Multi-select for bulk delete
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);

  useEffect(() => {
    const fetchUserContext = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      setCurrentUserId(user.id);

      try {
        const result = await api.get('/api/v1/user/context');
        if (result.success && result.data?.role) {
          setUserRole(result.data.role);
          return;
        }
      } catch {
        // fall through to Supabase direct query
      }

      // Fallback: query workspace_members directly
      const { data: member } = await supabase
        .from('workspace_members')
        .select('role')
        .eq('user_id', user.id)
        .maybeSingle();

      if (member?.role) {
        setUserRole(member.role);
      } else {
        // Superadmin with no membership row still gets full access
        const { data: userData } = await supabase
          .from('users')
          .select('is_superadmin')
          .eq('id', user.id)
          .single();
        if (userData?.is_superadmin) setUserRole('ADMIN');
      }
    };
    fetchUserContext();
  }, []);

  const fetchLibrary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.get(`/api/v1/library?search=${encodeURIComponent(search)}&type=${filter}`);
      setAssets(Array.isArray(data) ? data : []);
    } catch (err: any) {
      console.error("Failed to fetch library", err);
      setError('Failed to load library. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [search, filter]);

  useEffect(() => {
    const timer = setTimeout(fetchLibrary, 300);
    return () => clearTimeout(timer);
  }, [search, filter, fetchLibrary]);

  const handleUseAsset = (asset: LibraryAsset) => {
    const allUrls = asset.urls?.length ? asset.urls : [asset.url];
    const params = new URLSearchParams({
      assetId: asset.id,
      assetUrls: JSON.stringify(allUrls),
      assetType: asset.file_type,
      assetTitle: asset.title
    });
    router.push(`/publish?${params.toString()}`);
  };

  useEffect(() => {
    if (!previewAsset) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [previewAsset]);

  const handleDeleteAsset = async (id: string, title: string) => {
    setDeleteAsset({ id, title });
  };

  // Same rule as the per-asset delete button (and the backend): admins/owners, or the uploader.
  const canDelete = useCallback(
    (asset: LibraryAsset) => ['ADMIN', 'WORKSPACE_OWNER'].includes(userRole ?? '') || currentUserId === asset.uploader_id,
    [userRole, currentUserId],
  );

  // Selection is scoped to the assets on screen (current search + filter).
  const deletableIds = assets.filter(canDelete).map((a) => a.id);
  const visibleSelectedIds = deletableIds.filter((id) => selectedIds.has(id));
  const allSelected = deletableIds.length > 0 && visibleSelectedIds.length === deletableIds.length;
  const someSelected = visibleSelectedIds.length > 0 && !allSelected;
  const selecting = visibleSelectedIds.length > 0;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) deletableIds.forEach((id) => next.delete(id));
      else deletableIds.forEach((id) => next.add(id));
      return next;
    });
  };

  // One request for all selected assets (POST /library/bulk-delete).
  const confirmBulkDeleteAssets = async () => {
    const ids = visibleSelectedIds;
    if (ids.length === 0) return;
    setBulkDeleting(true);
    setError(null);
    setNotice(null);
    try {
      const r = await api.post('/api/v1/library/bulk-delete', { ids });
      if (!r.success) {
        setError(r.error || 'Failed to delete the selected assets. Please try again.');
        return;
      }
      const deletedIds: string[] = Array.isArray(r.deleted_ids) ? r.deleted_ids : ids;
      const gone = new Set(deletedIds);
      setAssets((prev) => prev.filter((a) => !gone.has(a.id)));
      setSelectedIds((prev) => new Set([...prev].filter((id) => !gone.has(id))));
      const skipped = ids.length - deletedIds.length;
      setNotice(`Deleted ${deletedIds.length} asset${deletedIds.length !== 1 ? 's' : ''}${skipped > 0 ? ` — ${skipped} could not be deleted` : ''}.`);
    } catch {
      setError('Failed to delete the selected assets. Please try again.');
    } finally {
      setBulkDeleting(false);
      setConfirmBulkDelete(false);
    }
  };

  const confirmDeleteAsset = async () => {
    if (!deleteAsset) return;
    try {
      await api.delete(`/api/v1/library/${deleteAsset.id}`);
      setAssets(prev => prev.filter(a => a.id !== deleteAsset.id));
    } catch (err: any) {
      setError('Failed to delete asset. Please try again.');
    }
    finally { setDeleteAsset(null); }
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto">
      <div className="flex flex-col md:flex-row md:items-center justify-between mb-8 gap-4">
        <div>
          <h1 className="text-3xl font-bold text-[var(--foreground)] mb-2">Common Media Library</h1>
          <p className="text-[var(--foreground-muted)]">Browse and pick assets uploaded by Creators to start publishing.</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={() => setAiOpen(true)}
          className="bg-info-text/15 hover:bg-info-text/25 border border-info-border/40 text-[var(--foreground)] px-6 py-3 rounded-2xl font-medium transition-all flex items-center gap-2"
        >
          <Sparkles className="w-5 h-5 text-info-text" />
          Generate with AI
        </button>
        <button
          onClick={() => router.push('/library/upload')}
          className="bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--foreground)] px-6 py-3 rounded-2xl font-medium transition-all flex items-center gap-2"
        >
          <ImageIcon className="w-5 h-5" />
          Add New Media
        </button>
        </div>
      </div>

      <AiImageModal
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        onSaved={(msg) => { setNotice(msg); fetchLibrary(); }}
        references={assets
          .filter((a) => !a.file_type?.startsWith('video'))
          .map((a) => ({ url: (a.urls?.length ? a.urls[0] : a.url), title: a.title }))}
      />

      {/* Search & Filter Bar */}
      <div className="flex flex-col md:flex-row gap-4 mb-8">
        <div className="flex-1 relative">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-[var(--foreground-muted)]" />
          <input
            type="text"
            placeholder="Search by title or creator..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-[var(--card)] border border-[var(--border)] rounded-2xl py-4 pl-12 pr-4 text-[var(--foreground)] focus:ring-2 focus:ring-info-text transition-all outline-none"
          />
        </div>

        <div className="flex bg-[var(--card)] border border-[var(--border)] rounded-2xl p-1">
          {['all', 'image', 'video'].map((t) => (
            <button
              key={t}
              onClick={() => setFilter(t)}
              className={`px-6 py-3 rounded-xl text-sm font-medium transition-all ${filter === t ? 'bg-info-text text-foreground shadow-lg shadow-info-text/20' : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
                }`}
            >
              {t.charAt(0).toUpperCase() + t.slice(1)}s
            </button>
          ))}
        </div>
      </div>

      {/* Error state */}
      {error && (
        <div className="mb-6 p-4 rounded-2xl bg-error-text/10 border border-error-border/20 text-error-text text-sm font-medium flex items-center gap-3">
          <span>⚠</span>
          <span>{error}</span>
          <button onClick={fetchLibrary} className="ml-auto text-error-text hover:text-white underline text-xs">Retry</button>
        </div>
      )}

      {notice && (
        <div className="mb-6 p-4 rounded-2xl bg-success-text/10 border border-success-border/20 text-success-text text-sm font-medium flex items-center gap-3">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="ml-auto text-success-text hover:opacity-80" aria-label="Dismiss"><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Bulk selection bar — appears once at least one asset is selected
          (select an asset with the checkbox on its card to start). */}
      {!loading && selecting && (
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6 px-4 py-3 bg-[var(--card)] border border-info-border/40 rounded-2xl animate-in fade-in duration-200">
          <label className="flex items-center gap-3 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={allSelected}
              // "Partly selected" exists only as a DOM property; set it on every render.
              ref={(el) => { if (el) el.indeterminate = someSelected; }}
              onChange={toggleSelectAll}
              aria-label="Select all assets"
              className="w-4 h-4 accent-[var(--info-text)] cursor-pointer"
            />
            <span className="text-sm font-semibold text-[var(--foreground)]">Select all ({deletableIds.length})</span>
            <span className="text-xs text-[var(--foreground-muted)]">{visibleSelectedIds.length} selected</span>
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="px-3 py-1.5 text-xs font-semibold text-[var(--foreground-muted)] hover:text-[var(--foreground)] rounded-lg transition-colors"
            >
              Clear selection
            </button>
            <button
              type="button"
              onClick={() => setConfirmBulkDelete(true)}
              disabled={bulkDeleting}
              className="flex items-center gap-2 px-3 py-1.5 bg-error-text/10 border border-error-border/30 text-error-text text-xs font-bold rounded-lg hover:bg-error-text/20 transition-all disabled:opacity-50"
            >
              {bulkDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              Delete selected ({visibleSelectedIds.length})
            </button>
          </div>
        </div>
      )}

      {/* Gallery Grid */}
      {loading ? (
        <div className="flex flex-col items-center justify-center py-24 gap-4">
          <Loader2 className="w-12 h-12 text-info-text animate-spin" />
          <p className="text-[var(--foreground-muted)]">Loading your library...</p>
        </div>
      ) : assets.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
          {assets.map((asset) => (
            <div key={asset.id} className={`group relative bg-[var(--card)] border rounded-3xl overflow-hidden transition-all hover:shadow-2xl hover:shadow-info-text/10 ${
              selectedIds.has(asset.id) ? 'border-info-border ring-2 ring-info-border/40' : 'border-[var(--border)] hover:border-info-border/50'
            }`}>
              {/* Selection checkbox — only on assets the user may delete; visible on
                  hover / keyboard focus, and always while selecting */}
              {canDelete(asset) && (
                <label
                  className={`absolute top-3 left-3 z-20 flex items-center justify-center w-8 h-8 rounded-xl bg-black/60 backdrop-blur-sm cursor-pointer transition-opacity ${
                    selectedIds.has(asset.id) || selecting ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                  }`}
                  title={selectedIds.has(asset.id) ? 'Deselect asset' : 'Select asset'}
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    type="checkbox"
                    checked={selectedIds.has(asset.id)}
                    onChange={() => toggleSelect(asset.id)}
                    aria-label={`Select ${asset.title}`}
                    className="w-4 h-4 accent-[var(--info-text)] cursor-pointer"
                  />
                </label>
              )}
              {/* Media Preview — shows carousel thumbnail with pack badge */}
              <div className="aspect-square relative overflow-hidden bg-black">
                {(() => {
                  const allUrls = asset.urls?.length ? asset.urls : [asset.url];
                  const primary = allUrls[0];
                  return (
                    <>
                      {asset.file_type?.startsWith('video') ? (
                        <div className="w-full h-full flex items-center justify-center">
                          <VideoIcon className="w-12 h-12 text-[var(--foreground-muted)]" />
                          <video className="absolute inset-0 w-full h-full object-cover opacity-60" onError={(e) => { (e.currentTarget as HTMLVideoElement).style.display = 'none'; }}>
                            <source src={primary} />
                          </video>
                        </div>
                      ) : (
                        <MediaPreview
                          src={primary}
                          alt={asset.title}
                          className="absolute inset-0 w-full h-full group-hover:scale-110 transition-transform duration-500"
                          fit="cover"
                        />
                      )}
                      {isAiGenerated(primary) && (
                        <div className="absolute bottom-3 left-3 bg-black/70 backdrop-blur-sm text-white text-[10px] font-bold px-2 py-1 rounded-lg flex items-center gap-1 z-10">
                          <Sparkles className="w-3 h-3" /> AI-generated
                        </div>
                      )}
                      {allUrls.length > 1 && (
                        <div className={`absolute top-3 ${canDelete(asset) ? 'left-14' : 'left-3'} bg-black/70 backdrop-blur-sm text-foreground text-xs font-bold px-2 py-1 rounded-lg flex items-center gap-1`}>
                          <ImageIcon className="w-3 h-3" />
                          {allUrls.length}
                        </div>
                      )}


                      {/* Delete Action - Only for Admin or Owner */}
                      {(['ADMIN','WORKSPACE_OWNER'].includes(userRole ?? '') || currentUserId === asset.uploader_id) && (
                        <button
                          onClick={(e) => { e.stopPropagation(); handleDeleteAsset(asset.id, asset.title); }}
                          className="absolute top-3 right-3 p-2 bg-error-text/10 hover:bg-error-text text-error-text hover:text-white rounded-xl backdrop-blur-md border border-error-border/20 transition-all opacity-0 group-hover:opacity-100 z-10"
                          title="Delete Asset"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </>
                  );
                })()}

                {/* Overlay on hover */}
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex flex-col justify-end p-6 gap-2">
                  <button
                    onClick={(e) => { e.stopPropagation(); setPreviewAsset(asset); setPreviewIndex(0); }}
                    className="w-full bg-black/60 backdrop-blur-sm text-white border border-white/20 py-2.5 rounded-xl font-medium flex items-center justify-center gap-2 hover:bg-black/80 hover:border-white/40 transition-all transform translate-y-4 group-hover:translate-y-0 duration-300"
                  >
                    <Eye className="w-4 h-4" />
                    Preview
                  </button>
                  {userRole !== 'VIEWER' && (
                    <button
                      onClick={() => handleUseAsset(asset)}
                      className="w-full bg-white text-black py-2.5 rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-info-text hover:text-white transition-all transform translate-y-4 group-hover:translate-y-0 duration-300 delay-75"
                    >
                      <Send className="w-4 h-4" />
                      {['ADMIN', 'MANAGER', 'WORKSPACE_OWNER', 'CAMPAIGN_MANAGER', 'PUBLISHER'].includes(userRole ?? '')
                        ? 'Pick & Publish'
                        : 'Use in Post'}
                    </button>
                  )}
                </div>
              </div>

              {/* Asset Info */}
              <div className="p-4">
                <h3 className="text-[var(--foreground)] font-semibold truncate mb-1">{asset.title}</h3>
                <div className="flex items-center justify-between text-xs text-[var(--foreground-muted)]">
                  <div className="flex items-center gap-1">
                    <User className="w-3 h-3" />
                    <span className="truncate max-w-[100px]">{asset.uploader?.full_name || 'Unknown'}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Calendar className="w-3 h-3" />
                    <span>{formatDateTime(asset.created_at)}</span>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="text-center py-24 bg-[var(--card)]/30 rounded-3xl border border-dashed border-[var(--border)]">
          <div className="w-20 h-20 bg-[var(--card)] rounded-3xl flex items-center justify-center mx-auto mb-6">
            <Filter className="text-[var(--foreground-muted)] w-10 h-10" />
          </div>
          <h3 className="text-xl font-bold text-[var(--foreground)] mb-2">No assets found</h3>
          <p className="text-[var(--foreground-muted)] max-w-sm mx-auto">Try adjusting your search or ask Creators to upload new content.</p>
        </div>
      )}
      {/* Preview Modal */}
      {previewAsset && createPortal(
        <div className="fixed inset-0 z-[998] flex items-center justify-center p-4 sm:p-8 bg-black/95 backdrop-blur-md" onClick={() => setPreviewAsset(null)}>
          <div className="relative w-full max-w-5xl flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="w-full flex justify-end mb-4">
              <button
                onClick={() => setPreviewAsset(null)}
                className="p-2.5 bg-white/10 hover:bg-white/20 text-white rounded-full transition-all"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Carousel */}
            {(() => {
              const allUrls = previewAsset.urls?.length ? previewAsset.urls : [previewAsset.url];
              const total = allUrls.length;
              const currentSrc = allUrls[previewIndex];
              return (
                <div className="relative rounded-2xl overflow-hidden flex items-center justify-center w-full bg-black/40 border border-white/10 shadow-2xl min-h-50">
                  <MediaPreview
                    key={currentSrc}
                    src={currentSrc}
                    alt={`${previewAsset.title} ${previewIndex + 1} of ${total}`}
                    type={previewAsset.file_type === 'video' ? 'video' : 'image'}
                    className="max-w-full max-h-[65vh] w-full"
                    fit="contain"
                    controls={previewAsset.file_type === 'video'}
                    autoPlay={previewAsset.file_type === 'video'}
                  />

                  {/* Prev / Next arrows */}
                  {total > 1 && (
                    <>
                      <button
                        onClick={() => setPreviewIndex(i => (i - 1 + total) % total)}
                        className="absolute left-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/60 hover:bg-black/80 text-white transition-all"
                      >
                        <ChevronLeft className="w-6 h-6" />
                      </button>
                      <button
                        onClick={() => setPreviewIndex(i => (i + 1) % total)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/60 hover:bg-black/80 text-white transition-all"
                      >
                        <ChevronRight className="w-6 h-6" />
                      </button>

                      {/* Dot indicators */}
                      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5">
                        {allUrls.map((_, idx) => (
                          <button
                            key={idx}
                            onClick={() => setPreviewIndex(idx)}
                            className={`rounded-full transition-all ${idx === previewIndex ? 'w-5 h-2 bg-white' : 'w-2 h-2 bg-white/40 hover:bg-white/70'}`}
                          />
                        ))}
                      </div>

                      {/* Counter */}
                      <div className="absolute top-3 right-3 bg-black/60 text-white text-xs font-semibold px-2.5 py-1 rounded-full">
                        {previewIndex + 1} / {total}
                      </div>
                    </>
                  )}
                </div>
              );
            })()}

            <div className="w-full mt-4 flex flex-col sm:flex-row gap-4 sm:justify-between sm:items-center text-white bg-[#111] p-5 rounded-2xl border border-white/10 shadow-xl">
              <div className="flex-1 min-w-0 pr-4">
                <h2 className="text-xl font-bold truncate">{previewAsset.title}</h2>
                <p className="text-xs text-[#888] mt-1.5 truncate">
                  {previewAsset.file_type.toUpperCase()} • {(previewAsset.urls?.length ?? 1) > 1 ? `${previewAsset.urls.length} images` : ''} Uploaded by {previewAsset.uploader?.full_name || 'Unknown'}
                </p>
                {previewAsset.description && (
                  <p className="text-sm text-[#ccc] mt-3 whitespace-pre-wrap break-words max-h-32 overflow-y-auto">{previewAsset.description}</p>
                )}
              </div>
              {userRole !== 'VIEWER' && (
                <button
                  onClick={() => handleUseAsset(previewAsset)}
                  className="bg-indigo-600 hover:bg-indigo-500 text-white px-8 py-3 rounded-xl font-bold flex items-center justify-center gap-2 transition-all shadow-lg shadow-indigo-500/20 whitespace-nowrap"
                >
                  <Send className="w-4 h-4" /> Pick & Publish
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      <ConfirmActionModal
        open={!!deleteAsset}
        variant="danger"
        title="Delete asset?"
        message={deleteAsset ? `Are you sure you want to delete "${deleteAsset.title}"? This cannot be undone.` : ""}
        confirmLabel="Delete"
        onConfirm={confirmDeleteAsset}
        onCancel={() => setDeleteAsset(null)}
      />
      <ConfirmActionModal
        open={confirmBulkDelete}
        variant="danger"
        title={`Delete ${visibleSelectedIds.length} asset${visibleSelectedIds.length !== 1 ? 's' : ''}?`}
        message="The selected media and their files will be permanently deleted. This cannot be undone."
        confirmLabel={`Delete ${visibleSelectedIds.length}`}
        loading={bulkDeleting}
        onConfirm={confirmBulkDeleteAssets}
        onCancel={() => setConfirmBulkDelete(false)}
      />
    </div>
  );
}
