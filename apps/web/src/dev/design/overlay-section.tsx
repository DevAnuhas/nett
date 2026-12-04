import { DesignSection } from './design-section';
import { SheetDemo } from './sheet-demo';
import { Specimen } from './specimen';
import { ToastDemo } from './toast-demo';

export function OverlaySection({ sheetOpen, toastOnLoad }: { sheetOpen: boolean; toastOnLoad: boolean }) {
  return (
    <DesignSection
      id="overlays"
      title="Toasts and sheets"
      note="Every action answers back: a toast says what changed and offers Undo where it can. Detail opens in a sheet so the list stays put."
    >
      <div className="flex flex-wrap gap-6">
        <Specimen label="Toast with Undo (shown bottom right, above the tab bar on phones)">
          <ToastDemo onLoad={toastOnLoad} />
        </Specimen>
        <Specimen label="Sheet: bottom drawer on phones, side panel from 768 px">
          <SheetDemo initiallyOpen={sheetOpen} />
        </Specimen>
      </div>
    </DesignSection>
  );
}
