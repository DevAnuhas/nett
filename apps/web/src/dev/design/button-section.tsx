import { ArrowDownToLine, Search, Undo2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { DesignSection } from './design-section';
import { Specimen } from './specimen';

export function ButtonSection() {
  return (
    <DesignSection
      id="buttons"
      title="Buttons"
      note="One primary action per screen. Every size keeps a 44 px target; small ones extend their hit area invisibly. Pending buttons say what they are doing instead of spinning."
    >
      <div className="flex flex-wrap gap-6">
        <Specimen label="Primary">
          <Button>Import a statement</Button>
        </Specimen>
        <Specimen label="Outline">
          <Button variant="outline">Choose a file</Button>
        </Specimen>
        <Specimen label="Secondary">
          <Button variant="secondary">Skip</Button>
        </Specimen>
        <Specimen label="Ghost">
          <Button variant="ghost">Cancel</Button>
        </Specimen>
        <Specimen label="Destructive (careful, not red)">
          <Button variant="destructive">Void transaction</Button>
        </Specimen>
        <Specimen label="Link">
          <Button variant="link">See all questions</Button>
        </Specimen>
      </div>
      <div className="flex flex-wrap gap-6">
        <Specimen label="With icon">
          <Button>
            <ArrowDownToLine aria-hidden="true" />
            Import
          </Button>
        </Specimen>
        <Specimen label="Pending">
          <Button disabled aria-busy="true">
            Checking the file
          </Button>
        </Specimen>
        <Specimen label="Disabled">
          <Button disabled>Save count</Button>
        </Specimen>
        <Specimen label="Small">
          <Button size="sm" variant="outline">
            <Undo2 aria-hidden="true" />
            Undo
          </Button>
        </Specimen>
        <Specimen label="Large">
          <Button size="lg">Explore the demo</Button>
        </Specimen>
        <Specimen label="Icon">
          <Button size="icon" variant="ghost" aria-label="Search">
            <Search aria-hidden="true" />
          </Button>
          <Button size="icon" variant="outline" aria-label="Close">
            <X aria-hidden="true" />
          </Button>
        </Specimen>
        <Specimen label="Shortcut hint">
          <span className="flex items-center gap-1.5 text-sm text-subtle">
            <Kbd>1</Kbd>–<Kbd>4</Kbd> answer
          </span>
        </Specimen>
      </div>
    </DesignSection>
  );
}
