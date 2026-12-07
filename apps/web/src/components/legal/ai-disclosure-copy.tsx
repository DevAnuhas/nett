import { AI_DISCLOSURE } from '@nett/core/ai-disclosure.ts';

export function AiDisclosureCopy() {
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p>{AI_DISCLOSURE.intro}</p>
      <div>
        <p className="font-medium">{AI_DISCLOSURE.sentHeading}</p>
        <ul className="list-disc pl-5">
          {AI_DISCLOSURE.sent.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      <div>
        <p className="font-medium">{AI_DISCLOSURE.neverSentHeading}</p>
        <ul className="list-disc pl-5">
          {AI_DISCLOSURE.neverSent.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      <p>{AI_DISCLOSURE.control}</p>
    </div>
  );
}
