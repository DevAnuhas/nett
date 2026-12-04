/** A gap the owner fills before a legal page takes effect (D-108): a name, an address, a period. */
export function Placeholder({ children }: { children: string }) {
  return <mark className="rounded-sm bg-warning-tint px-1 font-medium text-warning">[{children}]</mark>;
}
