'use client';
import { Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import type { ChangeEvent } from 'react';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { timelineHref } from '@/lib/timeline/query';
import type { TimelineQuery } from '@/lib/timeline/query';

const DEBOUNCE_MS = 250;

/** Search as you type; the URL follows after a short pause so Back still works. */
export function TimelineSearch({ query }: { query: TimelineQuery }) {
  const router = useRouter();
  const [text, setText] = useState(query.search);
  const [pending, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const next = event.currentTarget.value;
      setText(next);
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        startTransition(() => {
          router.replace(timelineHref(query, { search: next.trim() }), { scroll: false });
        });
      }, DEBOUNCE_MS);
    },
    [query, router],
  );

  return (
    <InputGroup aria-busy={pending} className="h-12">
      <InputGroupAddon>
        <Search aria-hidden="true" />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        value={text}
        onChange={handleChange}
        placeholder="Merchant or description"
        aria-label="Search transactions"
        enterKeyHint="search"
        autoComplete="off"
      />
    </InputGroup>
  );
}
