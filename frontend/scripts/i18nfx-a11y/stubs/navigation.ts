// Harness stub for next/navigation.
export function useRouter() {
  return { refresh() {}, push() {}, replace() {}, back() {}, prefetch() {} };
}
export function usePathname() { return "/harness"; }
export function useSearchParams() { return new URLSearchParams(location.search); }
