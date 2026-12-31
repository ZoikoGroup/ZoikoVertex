// Preview stub for next/navigation. refresh() reloads the page so a language change is
// applied the way the real app's server re-render applies it (from the locale cookie).
export function useRouter() {
  return { refresh() { location.reload(); }, push() {}, replace() {}, back() {}, prefetch() {} };
}
export function usePathname() { return location.hash.slice(1) || "/preview"; }
export function useSearchParams() { return new URLSearchParams(location.search); }
